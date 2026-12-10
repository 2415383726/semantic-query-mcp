import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { authenticatedEmployeeId, createAuthentication } from "./auth.js";
import { createTimeServer, TIME_APP_URI } from "./time-app.js";
import { createAdminRouter, type AdminCredentials } from "./hr/admin.js";
import { configureHr } from "./hr/config.js";
import { registerDiscoveryTools } from "./hr/discovery.js";
import { QueryService } from "./hr/query-service.js";
import { registerQueryTool } from "./hr/query-tool.js";
import type { HrService } from "./hr/service.js";

export async function createHttpApplication(options: {
  apiKeys: readonly string[];
  introspectUrl?: string;
  timeZone?: string;
  host?: string;
  hr?: HrService;
  admin?: AdminCredentials;
}) {
  const timeZone = options.timeZone ?? "Asia/Shanghai";
  const host = options.host ?? "127.0.0.1";
  const introspectUrl = options.introspectUrl ? new URL(options.introspectUrl) : undefined;
  if (introspectUrl && introspectUrl.protocol !== "http:" && introspectUrl.protocol !== "https:") {
    throw new Error("INTROSPECT_URL must use HTTP or HTTPS");
  }
  new Intl.DateTimeFormat("en-GB", { timeZone });
  const html = await readFile(new URL("../app/index.html", import.meta.url), "utf8");
  const app = createMcpExpressApp({ host });
  const { hr, admin } = options;
  const queries = hr && new QueryService(hr);
  if (hr && admin) app.use("/admin", createAdminRouter(hr, admin));
  const handler = toNodeHandler(createMcpHandler(
    ({ authInfo }) => {
      const employeeId = authenticatedEmployeeId(authInfo);
      const server = createTimeServer({ employeeId, html, timeZone });
      if (hr) registerDiscoveryTools(server, hr, employeeId);
      if (queries) registerQueryTool(server, queries, employeeId);
      return server;
    },
    { legacy: "stateless" },
  ));

  const authenticate = createAuthentication({ apiKeys: options.apiKeys, publicAppUri: TIME_APP_URI, introspectUrl });
  app.all("/mcp", authenticate, async (request, response) => {
    await handler(request, response, request.body);
  });
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.HOST ?? "127.0.0.1";
  const port = Number(process.env.PORT ?? "3000");
  const hrOptions = await configureHr(process.env);
  const app = await createHttpApplication({
    ...hrOptions,
    host,
    apiKeys: (process.env.API_KEYS ?? "").split(",").map((key) => key.trim()).filter(Boolean),
    introspectUrl: process.env.INTROSPECT_URL?.trim(),
    timeZone: process.env.APP_TIME_ZONE,
  });
  const listener = app.listen(port, host, () => {
    console.info(`HR MCP Admin listening on ${host}:${port}/mcp`);
  });
  if (hrOptions.hr) {
    const close = () => listener.close(() => {
      void hrOptions.hr?.close().catch(() => { process.exitCode = 1; });
    });
    process.once("SIGTERM", close);
    process.once("SIGINT", close);
  }
}
