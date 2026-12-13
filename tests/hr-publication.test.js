import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createHttpApplication } from "../dist/server/main.js";
import { Catalog } from "../dist/server/hr/catalog.js";
import { HrService } from "../dist/server/hr/service.js";

const credentials = { username: "steward", password: "test-only-password" };
const apiKey = "test-publication-key";
const roster = [
  { COLUMN_NAME: "PSN_CODE", DATA_TYPE: "VARCHAR" },
  { COLUMN_NAME: "DEPT_ID", DATA_TYPE: "VARCHAR" },
  { COLUMN_NAME: "NAME", DATA_TYPE: "VARCHAR", COMMENTS: "人员姓名" },
  { COLUMN_NAME: "INTERNAL_NOTE", DATA_TYPE: "VARCHAR" },
];
const codebook = [{ COLUMN_NAME: "TYPE_NAME", DATA_TYPE: "VARCHAR" }];
const roles = [
  { ROLE_ID: "base", ROLE_NAME: "基本信息" },
  { ROLE_ID: "detail", ROLE_NAME: "明细" },
];

function fixture() {
  return {
    async query(sql, binds) {
      if (sql.includes("ALL_TABLES")) {
        assert.deepEqual(binds, ["HR_FIX", "HR_FIX", "HR_FIX"]);
        return [
          { OBJECT_NAME: "ROSTER", OBJECT_KIND: "view", COMMENTS: "在职人员名册" },
          { OBJECT_NAME: "CODEBOOK", OBJECT_KIND: "table", COMMENTS: "人员类别" },
        ];
      }
      if (sql.includes("ALL_TAB_COLUMNS")) {
        assert.equal(binds[0], "HR_FIX");
        return binds[1] === "ROSTER" ? roster : codebook;
      }
      if (sql.includes('"AUTH_FIX"."V_MCP_HR_EMPLOYEE_ROLE"')) {
        if (sql.includes("MIN(") || binds[0] === "0001") return roles;
        return binds[0] === "0002" ? roles.slice(0, 1) : [];
      }
      if (sql.includes('"AUTH_FIX"."MCP_HR_DATA_PERMISSION"')) return [{ DEPT_ID: "010" }];
      throw new Error("Unhandled fixture query");
    },
    async *stream() {},
  };
}

async function listen(server) {
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

function close(server) {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

function admin(base, path, { method = "GET", cookie, body } = {}) {
  return fetch(base + "/admin/api/" + path, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function envelope(response) {
  const text = await response.text();
  assert.equal(response.status, 200, text);
  const json = text.startsWith("event:") ? text.split(/\r?\n/u).find((line) => line.startsWith("data:")).slice(5) : text;
  return JSON.parse(json).result;
}

async function tool(base, name, args, auth) {
  return envelope(await fetch(base + "/mcp", {
    method: "POST",
    headers: { accept: "application/json, text/event-stream", "content-type": "application/json", ...auth },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  }));
}

const employee = (id) => ({ "x-api-key": apiKey, "x-employee-id": id });

test("管理网页发布字段和角色授权后，MCP 按当前工号渐进发现元数据", async (t) => {
  const temporary = await mkdtemp(join(tmpdir(), "hr-publication-"));
  const database = fixture();
  const filename = join(temporary, "test.sqlite");
  let hr = new HrService(database, new Catalog(filename), "HR_FIX", "AUTH_FIX");
  const introspection = createServer(async (request, response) => {
    const parts = [];
    for await (const part of request) parts.push(part);
    assert.equal(JSON.parse(Buffer.concat(parts)).token, "gateway-credential");
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ user: { username: "0001" } }));
  }).listen(0, "127.0.0.1");
  const introspectUrl = await listen(introspection);
  const start = async () => (await createHttpApplication({ apiKeys: [apiKey], admin: credentials, hr, introspectUrl }))
    .listen(0, "127.0.0.1");
  let http = await start();
  let base = await listen(http);
  t.after(async () => {
    await Promise.all([close(http), close(introspection)]);
    await hr.close();
    await rm(temporary, { recursive: true, force: true });
  });

  const page = await fetch(base + "/admin/");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'self'/u);
  const pageHtml = await page.text();
  assert.match(pageHtml, /HR 查询管理/u);
  const scriptSrc = pageHtml.match(/src="(\/admin\/assets\/[^"]+\.js)"/u)?.[1];
  const styleHref = pageHtml.match(/href="(\/admin\/assets\/[^"]+\.css)"/u)?.[1];
  assert.ok(scriptSrc, "admin index.html should reference a built JS bundle");
  assert.ok(styleHref, "admin index.html should reference a built CSS bundle");
  const clientScript = await fetch(base + scriptSrc);
  assert.equal(clientScript.status, 200);
  assert.match(await clientScript.text(), /管理员登录/u);
  const clientStyle = await fetch(base + styleHref);
  assert.equal(clientStyle.status, 200);

  assert.equal((await admin(base, "datasets")).status, 401);
  const deniedLogin = await admin(base, "session", { method: "POST", body: { ...credentials, password: "wrong" } });
  assert.equal(deniedLogin.status, 401);
  const session = await admin(base, "session", { method: "POST", body: credentials });
  assert.equal(session.status, 204);
  const sessionCookie = session.headers.get("set-cookie");
  assert.match(sessionCookie, /HttpOnly; SameSite=Strict/u);
  const cookie = sessionCookie.split(";")[0];
  const catalogObjects = await (await admin(base, "objects", { cookie })).json();
  assert.equal(catalogObjects.objects[0].description, "在职人员名册");

  const writeDataset = (body) => admin(base, "datasets", { method: "PUT", cookie, body });
  const writeGrant = (role, grants) => admin(base, "roles/" + role + "/grants", { method: "PUT", cookie, body: { grants } });
  const defaults = { name: "ROSTER", scope: "department", sortFields: ["PSN_CODE"], grain: "一人一行" };
  const selected = [
    { name: "PSN_CODE" },
    { name: "NAME" },
    { name: "DEPT_ID", description: "归属单位" },
  ];
  const published = await (await writeDataset({ ...defaults, fields: selected })).json();
  assert.equal(published.dataset.description, "在职人员名册");
  assert.equal(published.dataset.fields[1].description, "人员姓名");
  assert.equal(published.dataset.fields[2].description, "归属单位");

  assert.equal((await writeDataset({ name: "CODEBOOK", scope: "department", sortFields: [], fields: codebook.map(({ COLUMN_NAME }) => ({ name: COLUMN_NAME })) })).status, 400);
  assert.equal((await writeDataset({ name: "CODEBOOK", scope: "shared", sortFields: [], fields: [{ name: "TYPE_NAME" }] })).status, 200);
  assert.equal((await writeGrant("base", [{ datasetId: "ROSTER", fieldIds: ["PSN_CODE", "NAME"] }])).status, 204);
  assert.equal((await writeGrant("detail", [{ datasetId: "ROSTER", fieldIds: ["DEPT_ID"] }])).status, 204);

  const { structuredContent: list } = await tool(base, "hr_list_datasets", {}, employee("0001"));
  assert.deepEqual(list.datasets.map(({ id }) => id), ["CODEBOOK", "ROSTER"]);
  assert.deepEqual(Object.keys(list.datasets[1]), ["id", "label", "description"]);
  assert.deepEqual((await tool(base, "hr_list_datasets", {}, { token: "gateway-credential" })).structuredContent, list);
  assert.deepEqual((await tool(base, "hr_list_datasets", {}, employee("9999"))).structuredContent.datasets.map(({ id }) => id), ["CODEBOOK"]);

  const describe = async (id) => (await tool(base, "hr_describe_dataset", { datasetId: "ROSTER" }, employee(id))).structuredContent.dataset;
  assert.deepEqual((await describe("0001")).fields.map(({ id }) => id), ["PSN_CODE", "NAME", "DEPT_ID"]);
  assert.deepEqual((await describe("0002")).fields.map(({ id }) => id), ["PSN_CODE", "NAME"]);
  assert.equal((await tool(base, "hr_describe_dataset", { datasetId: "ROSTER" }, employee("9999"))).isError, true);

  await writeDataset({ ...defaults, fields: [...selected, { name: "INTERNAL_NOTE" }] });
  assert.deepEqual((await describe("0001")).fields.map(({ id }) => id), ["PSN_CODE", "NAME", "DEPT_ID"]);

  await close(http);
  await hr.close();
  hr = new HrService(database, new Catalog(filename), "HR_FIX", "AUTH_FIX");
  http = await start();
  base = await listen(http);
  assert.deepEqual((await describe("0001")).fields.map(({ id }) => id), ["PSN_CODE", "NAME", "DEPT_ID"]);
  assert.equal((await admin(base, "datasets", { cookie })).status, 401);
});

test("透传令牌通过鉴权后从严格参数中移除，错误不回显令牌", async (t) => {
  const hr = new HrService(fixture(), new Catalog(":memory:"), "HR_FIX", "AUTH_FIX");
  await hr.publish({ name: "ROSTER", scope: "department", sortFields: [], fields: [{ name: "PSN_CODE" }] });
  await hr.grant("base", [{ datasetId: "ROSTER", fieldIds: ["PSN_CODE"] }]);
  const idp = createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ user: { username: "0001" } }));
  }).listen(0, "127.0.0.1");
  const app = await createHttpApplication({ hr, apiKeys: [], introspectUrl: await listen(idp) });
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    await Promise.all([close(idp), close(server)]);
    await hr.close();
  });
  const origin = await listen(server);
  const args = {
    query: { dataset: "ROSTER", fields: ["PSN_CODE"] },
    validateOnly: true,
    __forwardHeaders: { Authorization: "Bearer gateway-credential" },
  };
  const valid = await tool(origin, "hr_query", args, {});
  assert.ok(valid.structuredContent.queryRef, JSON.stringify(valid));
  assert.ok(!JSON.stringify(valid).includes("gateway-credential"));
  const bad = await tool(origin, "hr_query", { ...args, filter: { field: "PSN_CODE", op: "eq", value: "0001" } }, {});
  assert.equal(bad.isError, true);
  assert.ok(!JSON.stringify(bad).includes("gateway-credential"));
});
