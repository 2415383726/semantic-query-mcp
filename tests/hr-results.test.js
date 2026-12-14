import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { Catalog } from "../dist/server/hr/catalog.js";
import { HrService } from "../dist/server/hr/service.js";
import { createHttpApplication } from "../dist/server/main.js";

const dataset = "ROSTER";
const OWNER = "0001";
const OTHER = "0002";

async function fixture(t, { empty = false } = {}) {
  const observed = [];
  const database = {
    async query(sql, binds = []) {
      if (sql.includes("V_MCP_HR_EMPLOYEE_ROLE")) return [{ ROLE_ID: "reader" }];
      if (sql.includes("MCP_HR_DATA_PERMISSION")) return [{ DEPT_ID: "010" }];
      observed.push({ sql, binds });
      if (sql.includes("SELECT DISTINCT")) return [{ VALUE: "正式" }];
      if (empty) return [];
      if (sql.includes("GROUP BY")) {
        if (sql.includes("TRUNC")) return [{ HIRED_ON: "2025-02-01 00:00:00", people: 2 }];
        return [{ CATEGORY: "正式", people: 2 }, { CATEGORY: "合同", people: 1 }];
      }
      return [{ PSN_CODE: "0001", CATEGORY: "正式" }, { PSN_CODE: "0002", CATEGORY: "合同" }];
    },
    async *stream() {},
  };
  const catalog = new Catalog(":memory:");
  catalog.saveDataset({
    id: dataset, name: dataset, schema: "HR_FIX", label: "在职名册", description: "所有在职员工",
    scope: "department", grain: "一人一行", sortFields: ["PSN_CODE"],
    fields: [
      { id: "PSN_CODE", name: "PSN_CODE", label: "工号", description: "", dataType: "VARCHAR", filterValues: false },
      { id: "CATEGORY", name: "CATEGORY", label: "人员类别", description: "人员类别口径", dataType: "VARCHAR", filterValues: true },
      { id: "HIRED_ON", name: "HIRED_ON", label: "入职月", description: "", dataType: "DATE", filterValues: false },
    ],
  });
  catalog.replaceGrants("reader", [{ datasetId: dataset, fieldIds: ["PSN_CODE", "CATEGORY", "HIRED_ON"] }]);
  const application = await createHttpApplication({
    hr: new HrService(database, catalog, "HR_FIX", "AUTH_FIX"),
    apiKeys: ["fixture"],
  });
  const server = application.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    catalog.close();
  });
  const endpoint = "http://127.0.0.1:" + server.address().port + "/mcp";
  async function rpc(method, params, employeeId = OWNER) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        ...(employeeId ? { "x-api-key": "fixture", "x-employee-id": employeeId } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = await response.text();
    assert.equal(response.status, 200, body);
    const payload = body.startsWith("{") ? body : body.split("\n").find((part) => part.startsWith("data:")).slice(5);
    return JSON.parse(payload).result;
  }
  return { catalog, observed, rpc, call: (name, args, employeeId) => rpc("tools/call", { name, arguments: args }, employeeId) };
}

test("筛选候选值使用工号的部门范围，指南只提供有权读取的术语", async (t) => {
  const app = await fixture(t);
  const values = await app.call("hr_get_filter_values", { dataset, field: "CATEGORY", search: "正_%" });
  assert.deepEqual(values.structuredContent.values, [{ value: "正式", label: "正式" }]);
  assert.deepEqual(app.observed[0].binds, ["010", "%正!_!%%"]);
  const disabled = await app.call("hr_get_filter_values", { dataset, field: "PSN_CODE", search: "科技" });
  assert.equal(disabled.isError, true);
  assert.equal(disabled.structuredContent.error.code, "FILTER_VALUES_DISABLED");
  assert.match(disabled.content[0].text, /query.filter/u);
  assert.equal(app.observed.length, 1);
  const glossary = await app.call("hr_learn", { topic: "glossary", dataset, term: "类别" });
  assert.deepEqual(glossary.structuredContent.definitions, [{ label: "人员类别", description: "人员类别口径" }]);
  const catalogGlossary = await app.call("hr_learn", { topic: "glossary", term: "人员" });
  assert.deepEqual(catalogGlossary.structuredContent.definitions, [{ label: "人员类别", description: "人员类别口径" }]);
  const guide = await app.call("hr_learn", { topic: "statistics" });
  assert.match(guide.content[0].text, /countDistinct/u);
});

test("MCP App 加载结果资源并按工号读取表格和统计图", async (t) => {
  const { call, rpc, catalog } = await fixture(t);
  const detail = await call("hr_query", { query: { dataset, fields: ["PSN_CODE", "CATEGORY"] }, validateOnly: true });
  const queryRef = detail.structuredContent.queryRef;
  const table = await call("hr_visualize_query", { queryRef });
  assert.deepEqual(table.structuredContent, { queryRef, display: "table" });
  const list = await rpc("tools/list", {});
  const tool = list.tools.find(({ name }) => name === "hr_visualize_query");
  const app = await rpc("resources/read", { uri: tool._meta.ui.resourceUri }, null);
  assert.equal(app.contents[0].mimeType, "text/html;profile=mcp-app");
  assert.match(app.contents[0].text, /hr_read_visualization/u);
  assert.equal((await call("hr_read_visualization", { queryRef, display: "table" })).structuredContent.rows.length, 2);
  assert.equal((await call("hr_read_visualization", { queryRef, display: "table" }, OTHER)).isError, true);

  const grouped = await call("hr_query", { query: {
    dataset, groupBy: [{ field: "CATEGORY" }], aggregations: [{ op: "countDistinct", field: "PSN_CODE", as: "people" }],
  }, pageSize: 1 });
  assert.equal(grouped.structuredContent.rows.length, 1);
  for (const display of ["pie", "bar"]) {
    const chart = await call("hr_read_visualization", { queryRef: grouped.structuredContent.queryRef, display });
    assert.deepEqual(chart.structuredContent.points, [{ label: "正式", value: 2 }, { label: "合同", value: 1 }]);
  }
  const monthly = await call("hr_query", { query: {
    dataset, groupBy: [{ field: "HIRED_ON", bucket: "month" }], aggregations: [{ op: "count", as: "people" }],
  }, validateOnly: true });
  const line = await call("hr_read_visualization", { queryRef: monthly.structuredContent.queryRef, display: "line" });
  assert.deepEqual(line.structuredContent.points, [{ label: "2025-02", value: 2 }]);

  catalog.replaceGrants("reader", []);
  assert.equal((await call("hr_read_visualization", { queryRef, display: "table" })).isError, true);
});

test("工具清单公开且精简，错位条件和无效类型不取数，纯文本足以继续翻页", async (t) => {
  const { rpc, call, observed } = await fixture(t);
  const { tools } = await rpc("tools/list", {}, null);
  assert.equal(
    tools.some((x) => x.name.startsWith("demo")),
    false,
  );
  const schema = tools.find((x) => x.name === "hr_query").inputSchema;
  assert.ok(!JSON.stringify(tools).includes("ROSTER"));
  assert.equal(schema.additionalProperties, false);
  if (process.env.HR_INLINE_SCHEMA !== "1") assert.ok(schema.$defs);
  t.diagnostic(
    "HR 工具清单 UTF-8 字节 " +
      Buffer.byteLength(JSON.stringify(tools)) +
      "，查询 Schema " +
      Buffer.byteLength(JSON.stringify(schema)),
  );
  const bad = await call("hr_query", { query: { dataset }, filter: { field: "CATEGORY", op: "eq", value: "正式" } });
  assert.equal(bad.isError, true);
  assert.equal(bad.structuredContent.error.expectedPath, "query.filter");
  const wrong = await call("hr_query", { query: { dataset, filter: { field: "PSN_CODE", op: "eq", value: 1 } } });
  assert.equal(wrong.structuredContent.error.code, "TYPE_MISMATCH");
  assert.equal(observed.length, 0);
  const first = await call("hr_query", { intent: { dataset: "在职名册", fields: ["工号", "人员类别"] }, pageSize: 1 });
  assert.match(first.content[0].text, /正式/u);
  assert.ok(first.content[0].text.includes(first.structuredContent.nextCursor));
  assert.ok(first.content[0].text.includes(first.structuredContent.queryRef));
});

test("搜索和动态示例只基于可见定义，同名指标先澄清，自动推荐统计图", async (t) => {
  const { catalog, call, observed } = await fixture(t);
  const metric = {
    id: "people",
    label: "在职人数",
    datasetId: dataset,
    op: "countDistinct",
    field: "PSN_CODE",
    description: "按工号",
  };
  catalog.saveMetric(metric);
  const extra = { ...catalog.findDataset(dataset), id: "SECOND", name: "SECOND", label: "另一名册" };
  catalog.saveDataset(extra);
  catalog.saveMetric({ ...metric, datasetId: "SECOND" });
  const grants = catalog.grants("reader");
  catalog.replaceGrants("reader", [...grants, { datasetId: "SECOND", fieldIds: ["PSN_CODE"] }]);
  const intent = { metric: "在职人数", groupBy: ["人员类别"] };
  const ambiguous = await call("hr_query", { intent });
  assert.equal(ambiguous.structuredContent.error.code, "AMBIGUOUS_NAME");
  assert.equal(observed.length, 0);
  catalog.replaceGrants("reader", grants);
  const found = await call("hr_list_datasets", { search: "在职人数" });
  assert.deepEqual(
    found.structuredContent.matches.map((m) => m.dataset),
    [dataset],
  );
  const help = await call("hr_learn", { topic: "statistics", dataset });
  assert.deepEqual(help.structuredContent.examples.statistics.query.aggregations, [{ metric: "people" }]);
  const result = await call("hr_query", { intent });
  assert.equal(result.structuredContent.recommendedDisplay, "bar");
  const { queryRef } = result.structuredContent;
  const view = await call("hr_visualize_query", { queryRef, display: "auto" });
  assert.equal(view.structuredContent.display, "bar");
  const chart = await call("hr_read_visualization", view.structuredContent);
  assert.equal(chart.structuredContent.points[0].value, 2);
  catalog.saveMetric({ ...metric, condition: { field: "HIRED_ON", value: "2025-01-01" } });
  catalog.replaceGrants("reader", [{ datasetId: dataset, fieldIds: ["CATEGORY", "PSN_CODE"] }]);
  assert.equal((await call("hr_query", { queryRef })).isError, true);
  assert.deepEqual((await call("hr_list_datasets", { search: "在职人数" })).structuredContent.matches, []);
});

test("大目录与关键词检索有界分页，越权字段不进结果或联查路径", async (t) => {
  const { catalog, call } = await fixture(t);
  const base = catalog.findDataset(dataset);
  const grants = catalog.grants("reader");
  for (let n = 0; n < 25; n++) {
    const id = "R" + String(n).padStart(2, "0");
    catalog.saveDataset({ ...base, id, name: id, label: "样例" + n, personField: "PSN_CODE" });
    grants.push({ datasetId: id, fieldIds: ["CATEGORY"] });
  }
  catalog.replaceGrants("reader", grants);
  catalog.saveRelation({
    id: "blocked",
    label: "受限匹配",
    fromDataset: dataset,
    toDataset: "R00",
    fromField: "CATEGORY",
    toField: "CATEGORY",
    extraKeys: [{ fromField: "PSN_CODE", toField: "PSN_CODE" }],
    kind: "inner",
    cardinality: "one-to-one",
  });
  const list = (await call("hr_list_datasets", {})).structuredContent;
  assert.equal(list.datasets.length, 20);
  assert.equal(list.nextOffset, 20);
  const matches = (await call("hr_list_datasets", { search: "样例", offset: 5 })).structuredContent;
  assert.equal(matches.matches[0].dataset, "R05");
  assert.equal(matches.nextOffset, 10);
  const detail = (await call("hr_describe_dataset", { datasetId: "R00", joinTo: dataset })).structuredContent.dataset;
  assert.deepEqual(detail.joinPlan.paths, []);
  assert.ok(!JSON.stringify(detail).includes("PSN_CODE"));
  assert.equal((await call("hr_list_datasets", { search: "工号" })).structuredContent.matches.length, 1);
});

test("筛选参数错误返回修正提示，不丢弃条件执行查询", async (t) => {
  const { call, observed } = await fixture(t);
  const filter = { field: "CATEGORY", op: "eq", value: "正式" };
  const query = { dataset, fields: ["PSN_CODE"] };
  for (const [extra, expected] of [
    [{ filter, filters: [filter] }, "query.filter"],
    [{ limit: 10 }, "pageSize"],
    [{ pageSize: 10 }, "pageSize"],
  ]) {
    const result = await call("hr_query", { query: { ...query, ...extra }, pageSize: 5 });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error.expectedPath, expected);
  }
  for (const invalid of [[filter, filter], { ...filter, op: "unknown" }]) {
    const result = await call("hr_query", { query: { ...query, filter: invalid } });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /query\.filter.*eq.*and.*or/u);
    assert.equal(result.structuredContent.error.retryable, true);
    assert.equal(result.structuredContent.error.example.op, "eq");
  }
  assert.equal(observed.length, 0);
  const valid = await call("hr_query", { query: { ...query, filter }, pageSize: 10 });
  assert.ok(valid.structuredContent.queryRef);
  assert.ok(observed[0].binds.includes("正式"));
});

test("hr_query 仅忽略随 query 传入的空 intent，保留筛选并拒绝冲突", async (t) => {
  const { call, observed } = await fixture(t);
  const query = { dataset, fields: ["PSN_CODE"], filter: { field: "CATEGORY", op: "eq", value: "正式" } };
  for (const intent of ["查科技部", [], { filters: [{ field: "类别", value: "合同" }] },
    { dataset: "在职名册", fields: ["工号"] }]) {
    const result = await call("hr_query", { query, intent });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error.code, "INVALID_ARGUMENT");
    assert.ok(!JSON.stringify(result).includes("查科技部"));
  }
  assert.equal((await call("hr_query", { intent: null })).isError, true);
  assert.equal((await call("hr_query", { query: { ...query, filter: null }, intent: null })).isError, true);
  assert.equal(observed.length, 0);
  for (const intent of [null, "", {}]) {
    const result = await call("hr_query", { query, intent });
    assert.ok(result.structuredContent.queryRef);
    assert.deepEqual(observed.at(-1).binds, ["010", "正式"]);
  }
  assert.equal(observed.length, 3);
});

test("规范化字符串、大小写、分页和比较操作符，保留权限与嵌套筛选", async (t) => {
  const { call, observed } = await fixture(t);
  const query = { dataset: "roster", fields: ["psn_code"], orderBy: [{ field: "psn_code", direction: "DESC" }] };
  const filters = [
    { field: "category", op: "equals", value: "正式" },
    { field: "psn_code", op: ">=", value: "0001" },
  ];
  const result = await call("hr_query", { query: JSON.stringify({ ...query, filters: [{ op: "AND", filters }], limit: 1 }) });
  assert.ok(result.structuredContent.nextCursor);
  assert.deepEqual(observed[0].binds, ["010", "正式", "0001"]);
  assert.match(observed[0].sql, /"CATEGORY" = \? AND .*"PSN_CODE" >= \?.*DESC LIMIT 2 OFFSET 0/u);
  const follow = await call("hr_query", { queryRef: result.structuredContent.queryRef,
    refine: { addFilter: { field: "CATEGORY", op: "==", value: '{"a":"b"}' } } });
  assert.ok(follow.structuredContent.queryRef);
  assert.deepEqual(observed[1].binds, ["010", "正式", "0001", '{"a":"b"}']);
  for (const args of [
    { query, pageSize: 1, limit: 2 },
    { query: { ...query, limit: 51 } },
    { query: { ...query, limit: 1 }, validateOnly: true },
    { query: '{"dataset":"ROSTER","filter":{},"filter":{"field":"CATEGORY","op":"eq","value":"正式"}}' },
    { query: { ...query, filters: [] } },
    { query: { ...query, filters: [filters[0]], unknown: "x" } },
  ]) assert.equal((await call("hr_query", args)).isError, true);
  assert.equal(observed.length, 2);
});

test("contains 转义通配符，like 保留模式，拒绝非文本字段与空模式", async (t) => {
  const { call, observed } = await fixture(t);
  const search = (field, op, value) => call("hr_query", { query: { dataset, fields: ["PSN_CODE"], filter: { field, op, value } } });
  const pattern = "科%_!'技";
  const result = await search("CATEGORY", "contains", pattern);
  assert.ok(result.structuredContent.queryRef);
  assert.match(observed[0].sql, /LIKE \? ESCAPE '!'/u);
  assert.ok(!observed[0].sql.includes(pattern));
  assert.deepEqual(observed[0].binds, ["010", "%科!%!_!!'技%"]);
  assert.ok((await search("CATEGORY", "LIKE", pattern)).structuredContent.queryRef);
  assert.deepEqual(observed[1].binds, ["010", pattern]);
  assert.equal((await search("HIRED_ON", "contains", "2026")).structuredContent.error.code, "TYPE_MISMATCH");
  assert.equal((await search("CATEGORY", "like", "")).isError, true);
  assert.equal((await search("HIDDEN", "contains", pattern)).isError, true);
  assert.equal(observed.length, 2);
});

test("intent 混用别名、字段标识与编码映射，歧义不执行", async (t) => {
  const { call, catalog, observed } = await fixture(t);
  const source = catalog.findDataset(dataset);
  source.aliases = ["花名册"];
  const category = source.fields.find(f => f.id === "CATEGORY");
  category.aliases = ["用工类型"];
  category.valueLabels = { "01": "正式员工" };
  catalog.saveDataset(source);
  const intent = { dataset: "花名册", fields: ["psn_code", "人员类别"], filter: { field: "用工类型", op: "=", value: "正式员工" } };
  const result = await call("hr_query", { query: {}, intent: JSON.stringify(intent) });
  assert.ok(result.structuredContent.queryRef);
  assert.deepEqual(observed[0].binds, ["010", "01"]);
  category.valueLabels["02"] = "正式员工";
  catalog.saveDataset(source);
  const ambiguous = await call("hr_query", { intent });
  assert.equal(ambiguous.structuredContent.error.action, "clarify");
  assert.equal(ambiguous.structuredContent.error.path, "intent.filters.0.value");
  assert.equal(ambiguous.structuredContent.error.retryable, false);
  assert.equal((await call("hr_query", { intent: { ...intent, filter: { ...intent.filter, op: ">" } } })).isError, true);
  assert.equal(observed.length, 1);
});

test("空明细只建议授权候选，保留其他条件，不自动重试或探测禁用字段", async (t) => {
  const { call, observed } = await fixture(t, { empty: true });
  const exact = { field: "工号", value: "0001" };
  const intent = { dataset, fields: ["工号"], filters: [exact, { field: "人员类别", value: "正" }] };
  const page = await call("hr_query", { intent });
  assert.deepEqual(page.structuredContent.rows, []);
  assert.deepEqual(page.structuredContent.suggestion.choices, [{ value: "正式", label: "正式" }]);
  assert.match(page.content[0].text, /请用户确认/u);
  assert.deepEqual(observed[0].binds, ["010", "0001", "正"]);
  assert.deepEqual(observed[1].binds, ["010", "0001", "%正%"]);
  await call("hr_query", { intent: { ...intent, filters: [exact] } });
  await call("hr_query", { intent, validateOnly: true });
  assert.equal(observed.length, 3);
});
