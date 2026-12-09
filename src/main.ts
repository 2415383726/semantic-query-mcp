import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { createAuthentication } from "./auth.js";
import { createTimeServer } from "./time-app.js";

export async function createHttpApplication(options: {
  apiKeys: readonly string[];
  timeZone?: string;
  host?: string;
}) {
  const timeZone = options.timeZone ?? "Asia/Shanghai";
  const host = options.host ?? "127.0.0.1";
  new Intl.DateTimeFormat("en-GB", { timeZone });
  const html = await readFile(new URL("../app/index.html", import.meta.url), "utf8");
  const app = createMcpExpressApp({ host });
  const handler = toNodeHandler(createMcpHandler(
    ({ authInfo }) => createTimeServer({ authInfo, html, timeZone }),
    { legacy: "stateless" },
  ));

  app.all("/mcp", createAuthentication(options.apiKeys), async (request, response) => {
    await handler(request, response, request.body);
  });
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.HOST ?? "127.0.0.1";
  const port = Number(process.env.PORT ?? "3000");
  const app = await createHttpApplication({
    host,
    apiKeys: (process.env.API_KEYS ?? "").split(",").map((key) => key.trim()).filter(Boolean),
    timeZone: process.env.APP_TIME_ZONE,
  });
  app.listen(port, host, () => {
    console.info(`HR MCP Admin listening on ${host}:${port}/mcp`);
  });
}
