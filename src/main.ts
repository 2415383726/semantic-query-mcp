import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { authenticatedEmployeeId, createAuthentication } from "./auth.js";
import { createTimeServer, TIME_APP_URI } from "./time-app.js";
import { createAdminRouter, type AdminCredentials } from "./hr/admin.js";
import { configureHr, type ExportFileConfiguration } from "./hr/config.js";
import { registerAssistanceTools } from "./hr/assistance.js";
import { registerDiscoveryTools } from "./hr/discovery.js";
import { createExportService, EXPORT_DOWNLOAD_ROUTE } from "./hr/export-service.js";
import { createExportDownloadHandler, registerExportTools } from "./hr/export-tools.js";
import { QueryService } from "./hr/query-service.js";
import { registerQueryTool } from "./hr/query-tool.js";
import type { HrService } from "./hr/service.js";
import { QUERY_APP_URI, registerVisualization } from "./hr/visualization.js";

export async function createHttpApplication(options: {
  apiKeys: readonly string[];
  introspectUrl?: string;
  timeZone?: string;
  host?: string;
  hr?: HrService;
  admin?: AdminCredentials;
  exportFiles?: ExportFileConfiguration;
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
  const { hr, admin, exportFiles } = options;
  const resultsHtml = hr && await readFile(new URL("../query-app/index.html", import.meta.url), "utf8");
  const queries = hr && new QueryService(hr);
  const exportService = hr && queries && exportFiles
    ? createExportService({ ...exportFiles, queries, database: hr.database })
    : undefined;
  if (hr && admin) app.use("/admin", createAdminRouter(hr, admin));
  const handler = toNodeHandler(createMcpHandler(
    ({ authInfo }) => {
      const employeeId = authenticatedEmployeeId(authInfo);
      const server = createTimeServer({ employeeId, html, timeZone, hideDemo: Boolean(hr) });
      if (hr) {
        registerDiscoveryTools(server, hr, employeeId);
        registerAssistanceTools(server, hr, employeeId);
      }
      if (queries) registerQueryTool(server, queries, employeeId);
      if (queries && resultsHtml) registerVisualization(server, queries, resultsHtml, employeeId);
      if (exportService) registerExportTools(server, exportService, employeeId, queries);
      return server;
    },
    { legacy: "stateless" },
  ));

  const authentication = {
    apiKeys: options.apiKeys,
    publicAppUris: hr ? [TIME_APP_URI, QUERY_APP_URI] : [TIME_APP_URI],
    introspectUrl,
  };
  if (exportService) {
    app.get(EXPORT_DOWNLOAD_ROUTE, createExportDownloadHandler(exportService));
  }
  app.all("/mcp", createAuthentication(authentication), async (request, response) => {
    // Authentication has consumed the gateway envelope. Never pass it to business schemas.
    const params = request.body?.params;
    if (request.body?.method === "tools/call" && params?.arguments && typeof params.arguments === "object") {
      delete params.arguments.__forwardHeaders;
    }
    if (process.env.HR_TOOL_LOG === "1" && request.body?.method === "tools/call") {
      const started = performance.now();
      const name = ["hr_list_datasets", "hr_describe_dataset", "hr_query", "hr_get_filter_values", "hr_learn",
        "hr_read_visualization", "hr_visualize_query", "hr_export_query", "hr_get_export_status"]
        .includes(params.name) ? params.name : "other";
      response.on("finish", () => console.info(JSON.stringify({tool: name, status: response.statusCode,
        elapsedMs: Math.round(performance.now() - started)})));
    }
    await handler(request, response, request.body);
  });
  return Object.assign(app, {
    async closeExports() {
      await exportService?.close();
    },
  });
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
      void app.closeExports().finally(() => hrOptions.hr?.close()).catch(() => { process.exitCode = 1; });
    });
    process.once("SIGTERM", close);
    process.once("SIGINT", close);
  }
}
