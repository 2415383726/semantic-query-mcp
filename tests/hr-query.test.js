import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, beforeEach, test } from "node:test";
import { Catalog } from "../dist/server/hr/catalog.js";
import { HrService } from "../dist/server/hr/service.js";
import { createHttpApplication } from "../dist/server/main.js";

const apiKey = "test-hr-query";
const hrDataset = "V_HR_ROSTER";
const published = {
  id: hrDataset,
  schema: "HR_FIX",
  name: hrDataset,
  scope: "department",
  label: "名册",
  description: "",
  grain: "一人一行",
  sortFields: ["PSN_CODE"],
  fields: ["PSN_CODE", "NAME", "NOTE"].map((name) => ({
    id: name, name, label: name, dataType: "VARCHAR", description: "", filterValues: false,
  })),
};
const normalRows = [
  { PSN_CODE: "0001", NAME: "同名", NOTE: null },
  { PSN_CODE: "0002", NAME: "同名", NOTE: null },
  { PSN_CODE: "0003", NAME: "李华", NOTE: null },
];

let queryCalls;
let rows;
let dataset;
let departments;
let endpoint;
let server;
let hr;

before(async () => {
  const database = {
    async query(sql, binds) {
      queryCalls.push({ sql, binds });
      const match = /LIMIT (\d+) OFFSET (\d+)$/u.exec(sql);
      assert.ok(match, "后端只能读取该页结果及探测行");
      if (binds[0] === null) return [];
      const [, limit, offset] = match.map(Number);
      return rows.slice(offset, offset + limit);
    },
  };
  hr = new HrService(database, new Catalog(":memory:"), "HR_FIX", "AUTH_FIX");
  hr.access = async () => ({ datasets: [dataset], departmentIds: departments });
  const app = await createHttpApplication({ apiKeys: [apiKey], hr });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  endpoint = `http://127.0.0.1:${server.address().port}/mcp`;
});

beforeEach(() => {
  queryCalls = [];
  rows = normalRows;
  dataset = structuredClone(published);
  departments = ["010", "011"];
});

after(async () => {
  if (server) await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  await hr?.close();
});

async function callQuery(args, employeeId = "0001") {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "x-api-key": apiKey,
      "x-employee-id": employeeId,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "hr_query", arguments: args },
    }),
  });
  const body = await response.text();
  assert.equal(response.status, 200, body);
  const data = response.headers.get("content-type")?.includes("text/event-stream")
    ? body.split(/\r?\n/u).find((line) => line.startsWith("data:"))?.slice(5)
    : body;
  assert.ok(data, body);
  return JSON.parse(data);
}

async function result(args, employeeId) {
  const payload = await callQuery(args, employeeId);
  assert.ok(payload.result?.structuredContent, JSON.stringify(payload));
  return payload.result.structuredContent;
}

test("名册按工号绑定的原查询继续分页，刚好满页时给出正确截断状态", async () => {
  const query = { dataset: hrDataset, fields: ["PSN_CODE", "NAME"], orderBy: [{ field: "NAME" }] };
  const first = await result({ query, pageSize: 1 });
  assert.deepEqual(first.rows, normalRows.slice(0, 1).map(({ PSN_CODE, NAME }) => ({ PSN_CODE, NAME })));
  assert.ok(first.nextCursor);
  assert.ok(first.truncated);
  assert.match(queryCalls[0].sql, /ORDER BY "[^"]+"\."NAME" ASC, "[^"]+"\."PSN_CODE" ASC/u);
  assert.deepEqual(queryCalls[0].binds, ["010", "011"]);

  const last = await result({ cursor: first.nextCursor, pageSize: 2 });
  assert.deepEqual(last.rows.map((row) => row.PSN_CODE), ["0002", "0003"]);
  assert.equal(last.queryRef, first.queryRef);
  assert.equal(last.truncated, false);
  assert.equal(last.nextCursor, undefined);
  assert.ok((await callQuery({ cursor: first.nextCursor }, "0002")).result.isError);
  assert.ok((await callQuery({ queryRef: first.queryRef }, "0002")).result.isError);
});

test("按 16 KiB 截断时使用实际发出的行数继续，超大单行提示导出", async () => {
  rows = normalRows.map((row) => ({ ...row, NOTE: "字".repeat(2_800) }));
  const query = { dataset: hrDataset };
  const first = await result({ query });
  assert.equal(first.rows.length, 1);
  assert.ok(first.nextCursor);
  assert.ok(Buffer.byteLength(JSON.stringify({ columns: first.columns, rows: first.rows })) <= 16_384);
  const second = await result({ cursor: first.nextCursor });
  assert.equal(second.rows[0].PSN_CODE, "0002");
  assert.match(queryCalls[1].sql, /OFFSET 1$/u);

  rows = [{ ...normalRows[0], NOTE: "字".repeat(6_000) }];
  const single = await result({ query });
  assert.deepEqual(single.rows, []);
  assert.equal(single.nextCursor, undefined);
  assert.match(single.warning, /单条结果.*导出/u);
});

test("不可稳定排序的首屏明确提示已截断", async () => {
  dataset.sortFields = [];
  const preview = await result({ query: { dataset: hrDataset }, pageSize: 1 });
  assert.equal(preview.truncated, true);
  assert.equal(preview.nextCursor, undefined);
  assert.match(preview.warning, /稳定续页/u);
});

test("预校验与续页重新检查授权，筛选值与 SQL 分开传递", async () => {
  const name = "有'号的姓名";
  const query = {
    dataset: hrDataset,
    fields: ["PSN_CODE"],
    filter: { op: "and", filters: [
      { field: "NAME", op: "eq", value: name },
      { field: "NOTE", op: "isNull" },
    ] },
  };
  const validated = await result({ query, validateOnly: true });
  assert.equal(validated.rows, undefined);
  assert.equal(queryCalls.length, 0);
  const preview = await result({ queryRef: validated.queryRef, pageSize: 1 });
  assert.deepEqual(queryCalls[0].binds, ["010", "011", name]);
  assert.ok(!queryCalls[0].sql.includes(name));

  departments = ["011"];
  assert.match((await callQuery({ cursor: preview.nextCursor })).result.content[0].text, /部门权限/u);
  dataset.fields = dataset.fields.filter((field) => field.id !== "NOTE");
  const rejected = await callQuery({ queryRef: validated.queryRef });
  assert.equal(rejected.result.isError, true);
  assert.match(rejected.result.content[0].text, /字段/u);
  assert.equal(queryCalls.length, 1);
  assert.equal((await callQuery({ query, queryRef: validated.queryRef })).result.isError, true);
});

test("未授予部门范围的工号没有可见业务记录", async () => {
  departments = [];
  const output = await result({ query: { dataset: hrDataset } });
  assert.deepEqual(output.rows, []);
  assert.equal(output.truncated, false);
});

test("新增条件保留原筛选和原引用，引用可在重建服务后按同一工号读取", async () => {
  const { QueryService } = await import("../dist/server/hr/query-service.js");
  const query = { dataset: hrDataset, fields: ["NAME"], filter: { field: "NAME", op: "eq", value: "同名" } };
  const first = await result({ query, validateOnly: true });
  const second = await result({
    queryRef: first.queryRef,
    refine: {
      addFilter: { field: "PSN_CODE", op: "eq", value: "0001" },
      orderBy: [{ field: "NAME", direction: "desc" }],
    },
  });
  assert.deepEqual(queryCalls[0].binds, ["010", "011", "同名", "0001"]);
  assert.match(queryCalls[0].sql, /NAME" DESC/u);
  const restarted = new QueryService(hr);
  assert.equal(restarted.resolve("0001", first.queryRef).query.filter.value, "同名");
  assert.throws(() => restarted.resolve("0002", second.queryRef));
});

test("联查检测分支放大，反向内联查、属性变更与多路径提示", async () => {
  const { compileQuery } = await import("../dist/server/hr/query-compiler.js");
  const { joinPaths } = await import("../dist/server/hr/relations.js");
  const sources = ["A", "B", "C"].map((id) => ({
    ...published,
    id,
    name: id,
    fields: [...published.fields, { id: "AMOUNT", name: "AMOUNT", dataType: "NUMBER", label: "金额" }],
  }));
  const relations = ["B", "C"].map((id) => ({
    id,
    fromDataset: "A",
    toDataset: id,
    fromField: "PSN_CODE",
    toField: "PSN_CODE",
    cardinality: "one-to-many",
    kind: "inner",
  }));
  const access = { datasets: sources, departmentIds: ["01"], relations };
  const query = {
    dataset: "A",
    joins: [{ relation: "B" }],
    aggregations: [{ op: "sum", field: "B.AMOUNT", as: "amt" }],
  };
  assert.ok(compileQuery(query, access));
  query.joins.push({ relation: "C" });
  assert.throws(
    () => compileQuery(query, access),
    (e) => e.code === "FANOUT_RISK",
  );
  const [joins] = joinPaths(relations, "B", "C").paths;
  assert.deepEqual(joins, [{ relation: "B", reverse: true }, { relation: "C" }]);
  assert.match(compileQuery({ dataset: "B", joins, fields: ["C.NAME"] }, access).sql, /INNER JOIN/u);
  relations.push({ ...relations[1], id: "direct", fromDataset: "B" });
  assert.equal(joinPaths(relations, "B", "C").paths.length, 2);
  relations[0].kind = "left";
  assert.throws(() => compileQuery({ dataset: "B", joins }, access));
});
