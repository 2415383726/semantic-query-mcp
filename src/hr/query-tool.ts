import type { McpServer } from "@modelcontextprotocol/server";
import { QueryError } from "./query-compiler.js";
import { queryInputSchema } from "./query-schema.js";
import type { QueryService } from "./query-service.js";

export function registerQueryTool(server: McpServer, service: QueryService, employeeId?: string) {
  server.registerTool(
    "hr_query",
    {
      title: "查询 HR 数据",
      description: "使用可访问的对象和字段执行结构化查询。query、queryRef、cursor 三选一。支持先用 validateOnly 检查新查询并取得导出引用。",
      inputSchema: queryInputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) => {
      if (employeeId === undefined) {
        return { isError: true, content: [{ type: "text", text: "需要已认证的工号。" }] };
      }
      try {
        const result = await service.execute(employeeId, input);
        const message = result.warning ?? (result.rows ? `本页 ${result.rows.length} 行。` : "查询校验通过。");
        return { content: [{ type: "text", text: message }], structuredContent: { ...result } };
      } catch (error) {
        const message = error instanceof QueryError ? error.message : "HR 查询失败，请稍后重试。";
        return { isError: true, content: [{ type: "text", text: message }] };
      }
    },
  );
}
