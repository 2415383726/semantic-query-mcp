import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod/v4";

export const TIME_APP_URI = "ui://hr-mcp-admin/demo/time/app.html";
const APP_MIME_TYPE = "text/html;profile=mcp-app";

export function createTimeServer(options: {
  html: string;
  timeZone: string;
  employeeId?: string;
  hideDemo?: boolean;
}): McpServer {
  const { html, timeZone, employeeId } = options;
  const server = new McpServer({ name: "hr-mcp-admin", version: "1.0.0" });

  if (options.hideDemo) return server;
  server.registerResource(
    "demo/time",
    TIME_APP_URI,
    { title: "当前时间", mimeType: APP_MIME_TYPE },
    async () => ({ contents: [{ uri: TIME_APP_URI, mimeType: APP_MIME_TYPE, text: html }] }),
  );

  server.registerTool(
    "demo_show_current_time",
    {
      title: "显示当前时间",
      description: "显示服务端当前时间和业务时区。",
      inputSchema: z.object({}),
      outputSchema: z.object({ time: z.string().regex(/^\d{2}:\d{2}:\d{2}$/u), timezone: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: TIME_APP_URI } },
    },
    async () => {
      if (employeeId === undefined) {
        return { isError: true, content: [{ type: "text", text: "需要已认证的工号。" }] };
      }

      const time = new Intl.DateTimeFormat("en-GB", {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }).format(new Date());
      return {
        content: [{ type: "text", text: `当前时间：${time}（${timeZone}）` }],
        structuredContent: { time, timezone: timeZone },
      };
    },
  );

  return server;
}
