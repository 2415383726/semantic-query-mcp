import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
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
    scope: "department",
    sortFields: ["PSN_CODE"],
    fields: ["PSN_CODE", "DEPT_ID", "NAME", "EMPLOYMENT_TYPE", "HIRED_ON", "INTERNAL_NOTE"],
  },
  V_HR_ASSIGNMENTS: {
    scope: "department",
    sortFields: ["ASSIGNMENT_ID"],
    fields: ["ASSIGNMENT_ID", "PSN_CODE", "DEPT_ID", "TITLE"],
  },
  V_HR_ALLOWANCES: {
    scope: "department",
    sortFields: ["ALLOWANCE_ID"],
    fields: ["ALLOWANCE_ID", "ASSIGNMENT_ID", "DEPT_ID", "AMOUNT"],
  },
  HR_EMPLOYMENT_TYPE: {
    scope: "shared",
    sortFields: [],
    fields: ["TYPE_NAME", "TYPE_GROUP"],
  },
  V_HR_EXPORT_ROWS: {
    scope: "department",
    sortFields: ["ROW_ID"],
    fields: ["ROW_ID", "DEPT_ID", "LABEL"],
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
  return { origin: "http://127.0.0.1:" + server.address().port, stateDir: state };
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
  for (const [name, { scope, sortFields, fields }] of Object.entries(datasets)) {
    await admin("/datasets", "PUT", {
      name,
      scope,
      sortFields,
      fields: fields.map((field) => ({ name: field, filterValues: field === "EMPLOYMENT_TYPE" || field === "HIRED_ON" })),
    });
  }
  await admin("/roles/base/grants", "PUT", {
    grants: Object.entries(datasets)
      .filter(([, { scope }]) => scope === "department")
      .map(([datasetId, { fields }]) => ({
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
    { id: "roster-type", label: "人员类别", fromDataset: "V_HR_ROSTER", fromField: "EMPLOYMENT_TYPE", toDataset: "HR_EMPLOYMENT_TYPE", toField: "TYPE_NAME" },
  ]) {
    await admin("/relationships", "PUT", { ...relation, kind: "left", cardinality: "one-to-many" });
  }
}

async function finishedExport(origin, exportId, attempts = 40) {
  for (let attempt = 0; attempt < attempts; attempt++) {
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
  const { origin } = await listen(t);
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
  const hiredOn = await tool(origin, "hr_get_filter_values", { dataset: "V_HR_ROSTER", field: "HIRED_ON" });
  assert.deepEqual(hiredOn.structuredContent.values.map(({ value }) => value), ["2024-01-01", "2024-01-15", "2025-02-01"]);

  const coded = await runQuery(origin, {
    query: { dataset: "V_HR_ROSTER", joins: [{ relation: "roster-type" }], fields: ["PSN_CODE", "TYPE_GROUP"] },
  });
  assert.deepEqual(coded.rows.map(({ PSN_CODE, TYPE_GROUP }) => [PSN_CODE, TYPE_GROUP]).sort(), [
    ["0001", "在岗"],
    ["0004", "在岗"],
    ["0005", "在岗"],
  ]);
  const codedOther = await runQuery(origin, {
    query: { dataset: "V_HR_ROSTER", joins: [{ relation: "roster-type" }], fields: ["PSN_CODE", "TYPE_GROUP"] },
  }, "0002");
  assert.deepEqual(codedOther.rows, [{ PSN_CODE: "0002", TYPE_GROUP: "派驻" }]);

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
  const file = await fetch(download);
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
  const stillDownloadable = await fetch(download);
  assert.equal(stillDownloadable.status, 200);
  await stillDownloadable.arrayBuffer();
});

test("达梦 8 大导出与并发查询", {
  skip: enabled ? false : "设置 HR_DM8_E2E=1 后连接独立达梦测试实例",
  timeout: 180_000,
}, async (t) => {
  const { origin, stateDir } = await listen(t);
  const admin = await adminClient(origin);
  await publishFixture(admin);

  const enqueue = async (query) => {
    const validated = await tool(origin, "hr_query", { query, validateOnly: true });
    assert.notEqual(validated.isError, true, JSON.stringify(validated));
    assert.ok(validated.structuredContent?.queryRef, JSON.stringify(validated));
    const queued = await tool(origin, "hr_export_query", { queryRef: validated.structuredContent.queryRef });
    assert.notEqual(queued.isError, true, JSON.stringify(queued));
    assert.ok(queued.structuredContent?.exportId, JSON.stringify(queued));
    return queued.structuredContent.exportId;
  };
  const statusOf = async (exportId) => {
    const result = await tool(origin, "hr_get_export_status", { exportId });
    assert.notEqual(result.isError, true, JSON.stringify(result));
    return result.structuredContent;
  };

  const started = Date.now();
  const firstId = await enqueue({
    dataset: "V_HR_EXPORT_ROWS",
    fields: ["ROW_ID"],
    filter: { field: "ROW_ID", op: "lte", value: 200000 },
  });
  let status = await statusOf(firstId);
  let concurrent = 0;
  for (let attempt = 0; attempt < 500 && (status.status === "queued" || status.status === "running"); attempt++) {
    const counted = await runQuery(origin, {
      query: { dataset: "V_HR_ROSTER", aggregations: [{ op: "count", as: "total" }] },
    });
    assert.deepEqual(counted.rows, [{ total: 3 }]);
    concurrent++;
    await delay(200);
    status = await statusOf(firstId);
  }
  assert.ok(concurrent > 0, "大导出期间普通查询仍可完成");
  assert.equal(status.status, "completed", JSON.stringify(status));
  assert.equal(status.rows, 200_000);

  const failedId = await enqueue({ dataset: "V_HR_EXPORT_ROWS", fields: ["ROW_ID"] });
  const failed = await finishedExport(origin, failedId, 500);
  assert.equal(failed.status, "failed", JSON.stringify(failed));
  assert.match(failed.message, /200,000/u);
  const files = await readdir(join(stateDir, "export-files"));
  assert.equal(files.some((name) => name.startsWith(failedId)), false, files.join(","));

  console.info(`达梦 8 大导出与并发查询：${Date.now() - started} ms，maxRSS ${process.resourceUsage().maxRSS} KB，导出期间并发查询 ${concurrent} 次`);
});

test(
  "达梦 8 按名称检索、条件指标、复合联查、追问和直接导出",
  {
    skip: !enabled,
    timeout: 45_000,
  },
  async (t) => {
    const { origin } = await listen(t);
    const admin = await adminClient(origin);
    await publishFixture(admin);
    const dataset = "V_HR_ROSTER";
    const roster = datasets[dataset];
    await admin("/datasets", "PUT", {
      ...roster,
      name: dataset,
      label: "在职名册",
      aliases: ["花名册"],
      personField: "PSN_CODE",
      grainType: "person",
      fields: roster.fields.map((name) =>
        name === "EMPLOYMENT_TYPE"
          ? { name, label: "类别", aliases: ["用工"], filterValues: true, valueLabels: { 正式: "正式员工" } }
          : { name },
      ),
    });
    const metric = {
      id: "formal",
      label: "正式人数",
      datasetId: dataset,
      field: "PSN_CODE",
      op: "countDistinct",
      description: "在职名册正式人员",
      condition: { field: "EMPLOYMENT_TYPE", value: "正式" },
    };
    await admin("/metrics", "PUT", metric);
    const byName = await runQuery(origin, { intent: { metric: "正式人数" } });
    assert.deepEqual(byName.rows, [{ formal: 2 }]);
    const search = await tool(origin, "hr_list_datasets", { search: "正式人数" });
    const [match] = search.structuredContent.matches;
    assert.deepEqual((await runQuery(origin, match.example)).rows, byName.rows);
    const plan = (await tool(origin, "hr_describe_dataset", { datasetId: dataset, joinTo: "V_HR_ALLOWANCES" }))
      .structuredContent.dataset.joinPlan;
    assert.deepEqual(plan.paths, [[{ relation: "roster-assignments" }, { relation: "assignments-allowances" }]]);
    const names = await tool(origin, "hr_get_filter_values", {
      dataset,
      field: "EMPLOYMENT_TYPE",
      search: "员工",
      filters: [{ field: "DEPT_ID", value: "010" }],
    });
    assert.deepEqual(names.structuredContent.values, [{ value: "正式", label: "正式员工" }]);
    const refined = await runQuery(origin, {
      queryRef: byName.queryRef,
      refine: { addFilter: { field: "DEPT_ID", op: "eq", value: "010" } },
    });
    assert.deepEqual(refined.rows, [{ formal: 1 }]);
    assert.notEqual(refined.queryRef, byName.queryRef);
    assert.deepEqual((await runQuery(origin, { queryRef: byName.queryRef })).rows, byName.rows);

    await admin("/relationships", "PUT", {
      id: "same-department",
      label: "本部门任职",
      fromDataset: dataset,
      fromField: "PSN_CODE",
      toDataset: "V_HR_ASSIGNMENTS",
      toField: "PSN_CODE",
      extraKeys: [{ fromField: "DEPT_ID", toField: "DEPT_ID" }],
      kind: "inner",
      cardinality: "one-to-many",
    });
    const same = await runQuery(origin, {
      query: { dataset, joins: [{ relation: "same-department" }], fields: ["ASSIGNMENT_ID"] },
    });
    assert.deepEqual(
      same.rows.map((x) => x.ASSIGNMENT_ID),
      [1, 4, 5],
    );
    const args = {
      intent: { dataset: "花名册", fields: ["PSN_CODE"], filters: [{ field: "用工", value: "正式员工" }] },
      waitSeconds: 5,
      requestId: "direct",
    };
    const first = await tool(origin, "hr_export_query", args);
    assert.equal(first.structuredContent.rows, 2, JSON.stringify(first));
    assert.equal(
      (await tool(origin, "hr_export_query", args)).structuredContent.exportId,
      first.structuredContent.exportId,
    );
    await admin("/metrics", "PUT", { ...metric, condition: { field: "EMPLOYMENT_TYPE", value: "合同" } });
    assert.equal(
      (await tool(origin, "hr_query", { queryRef: byName.queryRef })).structuredContent.error.code,
      "DEFINITION_CHANGED",
    );
  },
);
