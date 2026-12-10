import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { Catalog } from "../dist/server/hr/catalog.js";
import { HrService } from "../dist/server/hr/service.js";
import { createHttpApplication } from "../dist/server/main.js";

const dataset = "ROSTER";
const OWNER = "0001";
const OTHER = "0002";

async function fixture(t) {
  const observed = [];
  const database = {
    async query(sql, binds = []) {
      if (sql.includes("V_MCP_HR_EMPLOYEE_ROLE")) return [{ ROLE_ID: "reader" }];
      if (sql.includes("MCP_HR_DATA_PERMISSION")) return [{ DEPT_ID: "010" }];
      observed.push({ sql, binds });
      if (sql.includes("SELECT DISTINCT")) return [{ VALUE: "正式" }];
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
  assert.equal((await app.call("hr_get_filter_values", { dataset, field: "PSN_CODE" })).isError, true);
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
