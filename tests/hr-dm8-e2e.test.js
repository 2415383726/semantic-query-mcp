import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { configureHr } from "../dist/server/hr/config.js";
import { createHttpApplication } from "../dist/server/main.js";

const enabled = process.env.HR_DM8_E2E === "1";
const credentials = { username: "dm8-e2e-admin", password: "dm8-e2e-only" };
const apiKey = "dm8-e2e-key";
const datasets = {
  V_HR_ROSTER: {
    sortFields: ["PSN_CODE"],
    fields: ["PSN_CODE", "DEPT_ID", "NAME", "EMPLOYMENT_TYPE", "HIRED_ON", "INTERNAL_NOTE"],
  },
  V_HR_ASSIGNMENTS: {
    sortFields: ["ASSIGNMENT_ID"],
    fields: ["ASSIGNMENT_ID", "PSN_CODE", "DEPT_ID", "TITLE"],
  },
  V_HR_ALLOWANCES: {
    sortFields: ["ALLOWANCE_ID"],
    fields: ["ALLOWANCE_ID", "ASSIGNMENT_ID", "DEPT_ID", "AMOUNT"],
  },
};

async function listen(testContext) {
  assert.equal(process.env.DM_BUSINESS_SCHEMA, "HR_FIX");
  assert.equal(process.env.DM_PERMISSION_SCHEMA, "AUTH_FIX");
  const state = await mkdtemp(join(tmpdir(), "hr-dm8-e2e-"));
  let app;
  let hr;
  let server;
  testContext.after(async () => {
    try {
      if (server) await new Promise((resolve) => server.close(resolve));
      await app?.closeExports();
    } finally {
      try {
        await hr?.close();
      } finally {
        await rm(state, { recursive: true, force: true });
      }
    }
  });
  const options = await configureHr({
    ...process.env,
    HR_STATE_DIR: state,
    HR_PUBLIC_BASE_URL: "http://127.0.0.1",
    HR_ADMIN_USER: credentials.username,
    HR_ADMIN_PASSWORD: credentials.password,
  });
  hr = options.hr;
  assert.ok(hr);
  app = await createHttpApplication({ ...options, apiKeys: [apiKey] });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

function jsonRequest(method, body, headers = {}) {
  return {
    method,
    headers: { "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

async function adminClient(origin) {
  const response = await fetch(origin + "/admin/api/session", jsonRequest("POST", credentials));
  assert.equal(response.status, 204, await response.text());
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  return async (path, method = "GET", body) => {
    const reply = await fetch(origin + "/admin/api" + path, jsonRequest(method, body, { cookie }));
    const text = await reply.text();
    assert.ok(reply.ok, text);
    return text ? JSON.parse(text) : undefined;
  };
}

async function tool(origin, name, args, employeeId = "0001") {
  const response = await fetch(origin + "/mcp", jsonRequest("POST", {
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args },
  }, {
    accept: "application/json, text/event-stream",
    "x-api-key": apiKey,
    "x-employee-id": employeeId,
  }));
  const text = await response.text();
  assert.equal(response.status, 200, text);
  const message = response.headers.get("content-type")?.includes("text/event-stream")
    ? text.split(/\r?\n/u).find((line) => line.startsWith("data:"))?.slice(5)
    : text;
  assert.ok(message, text);
  const envelope = JSON.parse(message);
  assert.ok(envelope.result, message);
  return envelope.result;
}

async function runQuery(origin, input, employeeId) {
  const result = await tool(origin, "hr_query", input, employeeId);
  assert.notEqual(result.isError, true, JSON.stringify(result));
  assert.ok(result.structuredContent, JSON.stringify(result));
  return result.structuredContent;
}

async function publishFixture(admin) {
  for (const [name, { sortFields, fields }] of Object.entries(datasets)) {
    await admin("/datasets", "PUT", {
      name,
      scope: "department",
      sortFields,
      fields: fields.map((name) => ({ name, filterValues: name === "EMPLOYMENT_TYPE" })),
    });
  }
  await admin("/roles/base/grants", "PUT", {
    grants: Object.entries(datasets).map(([datasetId, { fields }]) => ({
      datasetId,
      fieldIds: fields.filter((name) => name !== "INTERNAL_NOTE" && name !== "HIRED_ON"),
    })),
  });
  await admin("/roles/detail/grants", "PUT", {
    grants: [{ datasetId: "V_HR_ROSTER", fieldIds: ["HIRED_ON"] }],
  });
  for (const relation of [
    { id: "roster-assignments", label: "人员任职", fromDataset: "V_HR_ROSTER", fromField: "PSN_CODE", toDataset: "V_HR_ASSIGNMENTS", toField: "PSN_CODE" },
    { id: "assignments-allowances", label: "任职津贴", fromDataset: "V_HR_ASSIGNMENTS", fromField: "ASSIGNMENT_ID", toDataset: "V_HR_ALLOWANCES", toField: "ASSIGNMENT_ID" },
  ]) {
    await admin("/relationships", "PUT", { ...relation, kind: "left", cardinality: "one-to-many" });
  }
}

async function finishedExport(origin, exportId) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const result = await tool(origin, "hr_get_export_status", { exportId });
    assert.notEqual(result.isError, true, JSON.stringify(result));
    const status = result.structuredContent;
    if (status.status !== "queued" && status.status !== "running") return status;
    await delay(150);
  }
  assert.fail("Excel 任务未在测试时间内完成。");
}

test("达梦 8 端到端验证授权查询、联查统计、可视化和文件交付", {
  skip: enabled ? false : "设置 HR_DM8_E2E=1 后连接独立达梦测试实例",
  timeout: 45_000,
}, async (t) => {
  const origin = await listen(t);
  const admin = await adminClient(origin);
  const { objects } = await admin("/objects");
  assert.equal(objects.find(({ name }) => name === "V_HR_ROSTER")?.description, "在职人员名册");
  const { columns } = await admin("/objects/V_HR_ROSTER/columns");
  assert.equal(columns.find(({ name }) => name === "EMPLOYMENT_TYPE")?.description, "人员类别");
  await publishFixture(admin);

  const query = {
    dataset: "V_HR_ROSTER",
    fields: ["PSN_CODE", "DEPT_ID", "HIRED_ON"],
    filter: { field: "NAME", op: "eq", value: "同名" },
    orderBy: [{ field: "NAME" }],
  };
  const first = await runQuery(origin, { query, pageSize: 1 });
  assert.deepEqual(first.rows, [{ PSN_CODE: "0001", DEPT_ID: "010", HIRED_ON: "2024-01-01" }]);
  assert.equal(first.truncated, true);
  assert.ok(first.nextCursor);
  const borrowed = await tool(origin, "hr_query", { cursor: first.nextCursor }, "0002");
  assert.equal(borrowed.isError, true);
  const next = await runQuery(origin, { cursor: first.nextCursor });
  assert.deepEqual(next.rows, [{ PSN_CODE: "0004", DEPT_ID: "010", HIRED_ON: "2024-01-15" }]);
  assert.equal(next.truncated, false);
  assert.equal(
    (await tool(origin, "hr_query", { query: { dataset: "V_HR_ROSTER", fields: ["INTERNAL_NOTE"] } })).isError,
    true,
  );
  const other = await runQuery(origin, { query: { dataset: "V_HR_ROSTER", fields: ["PSN_CODE"] } }, "0002");
  const noScope = await runQuery(origin, { query: { dataset: "V_HR_ROSTER", fields: ["PSN_CODE"] } }, "0003");
  assert.deepEqual(other.rows, [{ PSN_CODE: "0002" }]);
  assert.deepEqual(noScope.rows, []);
  const noScopeCount = await runQuery(origin, {
    query: { dataset: "V_HR_ROSTER", aggregations: [{ op: "count", as: "total" }] },
  }, "0003");
  assert.deepEqual(noScopeCount.rows, [{ total: 0 }]);

  const joins = [{ relation: "roster-assignments" }, { relation: "assignments-allowances" }];
  const amount = "V_HR_ALLOWANCES.AMOUNT";
  const joined = await runQuery(origin, {
    query: { dataset: "V_HR_ROSTER", fields: ["PSN_CODE", amount], joins },
  });
  assert.deepEqual(joined.rows.map((row) => [row.PSN_CODE, row[amount]]), [
    ["0001", 100.5],
    ["0001", 80],
    ["0004", 50.5],
    ["0005", null],
  ]);

  const grouped = await runQuery(origin, {
    query: {
      dataset: "V_HR_ROSTER",
      joins,
      groupBy: [{ field: "EMPLOYMENT_TYPE" }],
      aggregations: [{ op: "countDistinct", field: "PSN_CODE", as: "people" }, { op: "sum", field: amount, as: "allowances" }],
    },
  });
  assert.deepEqual(
    Object.fromEntries(grouped.rows.map((row) => [row.EMPLOYMENT_TYPE, [row.people, row.allowances]])),
    { "正式": [2, 180.5], "合同": [1, 50.5] },
  );
  const candidates = await tool(origin, "hr_get_filter_values", { dataset: "V_HR_ROSTER", field: "EMPLOYMENT_TYPE" });
  assert.deepEqual(new Set(candidates.structuredContent.values.map(({ value }) => value)), new Set(["正式", "合同"]));
  const searched = await tool(origin, "hr_get_filter_values", { dataset: "V_HR_ROSTER", field: "EMPLOYMENT_TYPE", search: "正" });
  assert.deepEqual(searched.structuredContent.values, [{ value: "正式", label: "正式" }]);

  const counts = await runQuery(origin, {
    query: {
      dataset: "V_HR_ROSTER",
      joins,
      groupBy: [{ field: "EMPLOYMENT_TYPE" }],
      aggregations: [{ op: "countDistinct", field: "PSN_CODE", as: "people" }],
    },
    pageSize: 1,
  });
  assert.equal(counts.truncated, true);
  const pie = await tool(origin, "hr_visualize_query", { queryRef: counts.queryRef, display: "pie" });
  assert.deepEqual(pie.structuredContent, { queryRef: counts.queryRef, display: "pie" });
  const appData = await tool(origin, "hr_read_visualization", pie.structuredContent);
  assert.deepEqual(Object.fromEntries(appData.structuredContent.points.map(({ label, value }) => [label, value])),
    { "正式": 2, "合同": 1 });

  const queued = await tool(origin, "hr_export_query", { queryRef: counts.queryRef });
  assert.ok(queued.structuredContent?.exportId, JSON.stringify(queued));
  const exported = await finishedExport(origin, queued.structuredContent.exportId);
  assert.equal(exported.status, "completed", JSON.stringify(exported));
  assert.equal(exported.rows, 2);
  const download = new URL(new URL(exported.downloadUrl).pathname, origin);
  const fetchFile = (employeeId) => fetch(download, {
    headers: { "x-api-key": apiKey, "x-employee-id": employeeId },
  });
  assert.equal((await fetchFile("0002")).status, 404);
  const file = await fetchFile("0001");
  assert.equal(file.status, 200);
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await file.arrayBuffer()));
  const sheet = workbook.worksheets[0];
  const excelGroups = [];
  sheet.eachRow((row, number) => {
    if (number > 1) excelGroups.push([row.getCell(1).value, row.getCell(2).value]);
  });
  assert.deepEqual(Object.fromEntries(excelGroups), { "正式": 2, "合同": 1 });
  await admin("/roles/base/grants", "PUT", { grants: [] });
  assert.equal((await fetchFile("0001")).status, 403);
});
