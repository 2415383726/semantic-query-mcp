import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { test } from "node:test";
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import ExcelJS from "exceljs";
import { authenticatedEmployeeId, createAuthentication } from "../dist/server/auth.js";
import { EXPORT_DOWNLOAD_ROUTE, createExportService } from "../dist/server/hr/export-service.js";
import { createExportDownloadHandler, registerExportTools } from "../dist/server/hr/export-tools.js";

const apiKey = "local-test-key";
const employeeId = "0001";
const queryRef = randomUUID();
const headersFor = (employee = employeeId) => ({ "x-api-key": apiKey, "x-employee-id": employee });
const query = { dataset: "ROSTER", fields: ["EMPLOYEE_CODE", "NAME", "AMOUNT"], orderBy: [{ field: "EMPLOYEE_CODE" }] };
const columns = [
  { id: "EMPLOYEE_CODE", label: "工号", dataType: "VARCHAR" },
  { id: "NAME", label: "姓名", dataType: "VARCHAR" },
  { id: "AMOUNT", label: "金额", dataType: "DECIMAL" },
];

async function fixture(t, options = {}) {
  const stateDir = await mkdtemp(join(tmpdir(), "hr-export-test-"));
  const state = { signature: "[ROSTER]", departmentIds: ["010", "011"], now: 1_780_100_000_000 };
  const serviceOptions = {
    stateDir,
    publicBaseUrl: options.publicBaseUrl ?? "https://example.test/mcp-admin/",
    now: () => state.now,
    queries: {
      resolve(owner, reference) {
        if (owner !== employeeId || reference !== queryRef) throw new Error("Invalid reference");
        return query;
      },
      async prepare(owner, resolved) {
        assert.equal(owner, employeeId);
        assert.deepEqual(resolved, query);
        return {
          sql: "SELECT EMPLOYEE_CODE, NAME, AMOUNT FROM ROSTER WHERE EMPLOYEE_CODE=? ORDER BY EMPLOYEE_CODE",
          binds: ["00123"],
          query: resolved,
          columns,
          hasDepartmentSources: !options.shared,
          departmentIds: options.shared ? [] : state.departmentIds,
          authorizationSignature: state.signature,
        };
      },
    },
    database: {
      async *stream(sql, binds) {
        assert.match(sql, /ORDER BY EMPLOYEE_CODE LIMIT 200001$/u);
        assert.deepEqual(binds, ["00123"]);
        yield* options.rows?.() ?? [{ EMPLOYEE_CODE: "00123", NAME: "=1+1", AMOUNT: 123.45 }];
      },
    },
  };
  const service = createExportService(serviceOptions);
  t.after(async () => {
    await service.close();
    await rm(stateDir, { recursive: true, force: true });
  });
  return { service, state, stateDir, serviceOptions };
}

async function waitForStatus(service, exportId, expected) {
  const timeoutAt = Date.now() + 25_000;
  while (Date.now() < timeoutAt) {
    const status = await service.status(employeeId, exportId);
    if (status.status === expected) return status;
    assert.notEqual(status.status, "failed", status.message);
    assert.notEqual(status.status, "completed");
    await setTimeout(20);
  }
  assert.fail(`Export did not reach ${expected}`);
}

test("Excel 导出工具通过 MCP 创建任务，下载链接无需凭证且过期后失效", async (t) => {
  let release;
  const permission = new Promise((resolve) => { release = resolve; });
  t.after(release);
  const { service, state } = await fixture(t, {
    async *rows() {
      await permission;
      yield { EMPLOYEE_CODE: "00123", NAME: "=1+1", AMOUNT: 123.45 };
      yield { EMPLOYEE_CODE: "00124", NAME: "王 & 李", AMOUNT: 0 };
    },
  });
  const introspection = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const { token } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    response.setHeader("Content-Type", "application/json");
    if (token === "gateway-user") response.end(JSON.stringify({ user: { username: employeeId } }));
    else response.writeHead(401).end("{}");
  }).listen(0, "127.0.0.1");
  await once(introspection, "listening");
  t.after(() => new Promise((resolve) => introspection.close(resolve)));

  const app = createMcpExpressApp({ host: "127.0.0.1" });
  const auth = {
    apiKeys: [apiKey],
    publicAppUris: ["ui://hr-mcp-admin/demo/time/app.html"],
    introspectUrl: new URL(`http://127.0.0.1:${introspection.address().port}`),
  };
  const mcp = toNodeHandler(createMcpHandler(({ authInfo }) => {
    const server = new McpServer({ name: "test-exports", version: "1.0.0" });
    registerExportTools(server, service, authenticatedEmployeeId(authInfo));
    return server;
  }, { legacy: "stateless" }));
  app.post("/mcp", createAuthentication(auth), async (request, response) => mcp(request, response, request.body));
  app.get(EXPORT_DOWNLOAD_ROUTE, createExportDownloadHandler(service));
  const listener = app.listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(() => new Promise((resolve) => listener.close(resolve)));
  const origin = `http://127.0.0.1:${listener.address().port}`;

  async function call(name, args, employee = employeeId) {
    const result = await fetch(origin + "/mcp", {
      method: "POST",
      headers: { ...headersFor(employee), accept: "application/json, text/event-stream", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const body = await result.text();
    assert.equal(result.status, 200, body);
    const payload = body.startsWith("{") ? body : body.split("\n").find((line) => line.startsWith("data:"))?.slice(5);
    return JSON.parse(payload).result;
  }

  const invalid = await call("hr_export_query", { queryRef, limit: 10 });
  assert.equal(invalid.isError, true);
  assert.equal(invalid.structuredContent.error.action, "correct_arguments");
  assert.ok(!invalid.content[0].text.includes("pageSize"));
  const { structuredContent: queued } = await call("hr_export_query", { queryRef });
  assert.equal(queued.status, "queued");
  assert.equal((await call("hr_get_export_status", { exportId: queued.exportId }, "0002")).isError, true);
  const before = await service.status(employeeId, queued.exportId);
  assert.ok(["queued", "running"].includes(before.status));
  assert.equal(before.downloadUrl, undefined);
  release();

  const completed = await waitForStatus(service, queued.exportId, "completed");
  const result = (await call("hr_get_export_status", { exportId: completed.exportId })).structuredContent;
  assert.deepEqual(result, completed);
  assert.equal(result.rows, 2);
  assert.equal(result.downloadUrl, `https://example.test/mcp-admin/exports/${queued.exportId}`);
  const download = origin + "/exports/" + queued.exportId;
  const statusOf = async (headers = {}) => {
    const response = await fetch(download, { headers });
    await response.arrayBuffer();
    return response.status;
  };

  assert.equal(await statusOf(), 200);
  assert.equal(await statusOf({ authorization: "Bearer invalid" }), 200);
  assert.equal(await statusOf(headersFor("0002")), 200);
  const file = await fetch(download);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("cache-control"), "private, no-store");
  assert.match(file.headers.get("content-disposition"), /^attachment;/u);
  const workbook = await new ExcelJS.Workbook().xlsx.load(Buffer.from(await file.arrayBuffer()));
  const sheet = workbook.getWorksheet("查询结果");
  assert.deepEqual(sheet.getRow(1).values.slice(1), ["工号", "姓名", "金额"]);
  assert.deepEqual(sheet.getRow(2).values.slice(1), ["00123", "=1+1", 123.45]);
  assert.equal(sheet.getCell("B2").type, ExcelJS.ValueType.String);
  assert.equal(sheet.getCell("B3").value, "王 & 李");

  state.departmentIds = ["010"];
  assert.equal(await statusOf(), 200);
  assert.equal((await call("hr_get_export_status", { exportId: queued.exportId })).isError, true);
  state.departmentIds = ["010", "011", "012"];
  state.signature = "[DIFFERENT_RELATION_SCOPE]";
  assert.equal(await statusOf(), 200);
  state.now += 16 * 60_000;
  assert.equal(await statusOf(), 404);
});

test("流式写出 200,000 行并拒绝 200,001 行，任务依次运行且清理临时文件", async (t) => {
  let sequence = 0;
  let active = 0;
  let maxActive = 0;
  const { service, stateDir } = await fixture(t, {
    async *rows() {
      const size = 200_000 + sequence++;
      active++;
      maxActive = Math.max(active, maxActive);
      try {
        for (let index = 0; index < size; index++) {
          yield { EMPLOYEE_CODE: String(index).padStart(6, "0"), NAME: "测试", AMOUNT: index };
        }
      } finally {
        active--;
      }
    },
  });
  const first = service.enqueue(employeeId, queryRef);
  await waitForStatus(service, first.exportId, "running");
  const second = service.enqueue(employeeId, queryRef);
  assert.equal((await service.status(employeeId, second.exportId)).status, "queued");
  const completed = await waitForStatus(service, first.exportId, "completed");
  const failed = await waitForStatus(service, second.exportId, "failed");
  assert.equal(completed.rows, 200_000);
  assert.match(failed.message, /200,000 行/u);
  assert.equal(maxActive, 1);
  assert.equal(active, 0);
  const filePath = await service.downloadPath(first.exportId);
  assert.equal((await readdir(join(stateDir, "export-files"))).length, 1);
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(filePath, { worksheets: "emit" });
  let count = 0;
  let lastRow;
  for await (const worksheet of reader) {
    for await (const row of worksheet) {
      count++;
      lastRow = row;
    }
  }
  assert.equal(count, 200_001);
  assert.equal(lastRow.getCell(1).value, "199999");
  assert.equal(lastRow.getCell(3).value, 199999);
});

test("共享对象导出不依赖部门清单，完成状态可跨实例重启读取", async (t) => {
  const { service, state, serviceOptions } = await fixture(t, { shared: true });
  const job = service.enqueue(employeeId, queryRef);
  await waitForStatus(service, job.exportId, "completed");
  await service.close();

  state.departmentIds = [];
  const reopened = createExportService(serviceOptions);
  t.after(() => reopened.close());
  const status = await reopened.status(employeeId, job.exportId);
  assert.equal(status.status, "completed");
  await assert.rejects(reopened.status("0002", job.exportId), { status: 404 });
});

test("同工号重试导出只生成一次，完成后仍校验当前部门权限", async (t) => {
  let attempts = 0;
  const { service, state } = await fixture(t, {
    async *rows() {
      attempts++;
      yield { EMPLOYEE_CODE: "1" };
    },
  });
  const first = service.enqueue(employeeId, queryRef, "request-1");
  assert.equal(service.enqueue(employeeId, queryRef, "request-1").exportId, first.exportId);
  await waitForStatus(service, first.exportId, "completed");
  state.departmentIds = [];
  const repeated = service.enqueue(employeeId, queryRef, "request-1");
  assert.equal(repeated.exportId, first.exportId);
  await assert.rejects(service.status(employeeId, repeated.exportId), { status: 403 });
  assert.equal(attempts, 1);
});
