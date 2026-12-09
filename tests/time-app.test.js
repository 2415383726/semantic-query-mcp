import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { createHttpApplication } from "../dist/server/main.js";

const apiKey = "test-time-app-key";
let endpoint;
let server;

before(async () => {
  const app = await createHttpApplication({ apiKeys: [apiKey] });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  endpoint = `http://127.0.0.1:${server.address().port}/mcp`;
});

after(async () => {
  await new Promise((resolve, reject) => server?.close((error) => {
    if (error) reject(error);
    else resolve();
  }) ?? resolve());
});

function post(method, params, headers = {}) {
  return fetch(endpoint, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

async function resultOf(response) {
  const text = await response.text();
  assert.equal(response.status, 200, text);
  const data = response.headers.get("content-type")?.includes("text/event-stream")
    ? text.split(/\r?\n/u).find((line) => line.startsWith("data:"))?.slice(5)
    : text;
  assert.ok(data, text);
  const payload = JSON.parse(data);
  assert.ok(payload.result, data);
  return payload.result;
}

test("网关可无用户凭据初始化并读取建好的 App 页面", async () => {
  const initialized = await resultOf(await post("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "local-mcp-host", version: "1.0.0" },
  }));
  assert.equal(initialized.serverInfo.name, "hr-mcp-admin");

  const gatewayHeaders = { authorization: "Bearer gateway-discovery-token" };
  const listed = await resultOf(await post("tools/list", {}, gatewayHeaders));
  assert.equal(listed.tools.length, 1);
  const [tool] = listed.tools;
  assert.equal(tool.name, "demo_show_current_time");
  const uri = tool._meta.ui.resourceUri;
  const { contents } = await resultOf(await post("resources/read", { uri }, gatewayHeaders));
  const [app] = contents;
  assert.equal(app.uri, uri);
  assert.equal(app.mimeType, "text/html;profile=mcp-app");
  assert.match(app.text, /<h1 id="card-title">当前时间<\/h1>/u);
  assert.match(app.text, /ui\/notifications\/tool-result/u);
  assert.doesNotMatch(app.text, /<script\b[^>]*\bsrc=/u);

  const unlisted = await post("resources/read", { uri: "ui://hr-mcp-admin/other" });
  assert.equal(unlisted.status, 401);
  await unlisted.text();
});

const timeCall = { name: "demo_show_current_time", arguments: {} };

test("一个有效 API Key 可代表不同的合法工号调用时间工具", async () => {
  for (const employeeId of ["00123", "hr.admin-9"]) {
    const result = await resultOf(await post("tools/call", timeCall, {
      "x-api-key": apiKey,
      "x-employee-id": employeeId,
    }));
    const output = result.structuredContent;
    assert.match(output.time, /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/u);
    assert.equal(output.timezone, "Asia/Shanghai");
    assert.equal(result.content[0].text, `当前时间：${output.time}（Asia/Shanghai）`);
  }
});

test("时间工具拒绝缺少任一有效凭据的请求", async () => {
  for (const headers of [
    {},
    { authorization: "Bearer user-token" },
    { "x-api-key": "invalid", "x-employee-id": "00123" },
    { "x-api-key": apiKey },
    { "x-api-key": apiKey, "x-employee-id": "invalid value" },
  ]) {
    const response = await post("tools/call", timeCall, headers);
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, "invalid_token");
  }
});
