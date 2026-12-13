import type { McpServer } from "@modelcontextprotocol/server";
import { queryInputSchema } from "./query-schema.js";
import type { QueryService, QueryResponse } from "./query-service.js";
import { failureFor, invalidInput, toolFailure, toolInput } from "./tool-response.js";

const inputSchema = toolInput(queryInputSchema);

function render(result: QueryResponse) {
  const lines = [
    result.warning,
    result.rows
      ? `本页 ${result.rows.length} 行，${result.truncated ? "结果已截断" : "已到末页"}。`
      : "仅校验通过，尚未取数。",
    "查询依据 " + JSON.stringify(result.basis),
  ];
  if (result.rows?.length) {
    if (result.rows.length <= 5 && result.columns.length <= 5) {
      for (const row of result.rows) {
        lines.push(result.columns.map((c) => JSON.stringify(c.label) + " = " + JSON.stringify(row[c.id])).join("，"));
      }
    } else {
      lines.push(JSON.stringify(result.columns.map((c) => c.label)));
      for (const row of result.rows) lines.push(JSON.stringify(result.columns.map((c) => row[c.id])));
    }
  }
  lines.push("queryRef " + result.queryRef);
  if (result.nextCursor) lines.push("nextCursor " + result.nextCursor);
  return lines.filter(Boolean).join("\n");
}

export function registerQueryTool(server: McpServer, service: QueryService, employeeId?: string) {
  server.registerTool(
    "hr_query",
    {
      title: "查询 HR 数据",
      description:
        "查名册或统计。intent 用业务名，query 用标识，queryRef 重查或配合 refine 追问，cursor 翻页。四选一。",
      inputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) => {
      if (!employeeId) return toolFailure("需要已认证的工号。");
      if (!input.success) return invalidInput(input.error);
      try {
        const result = await service.execute(employeeId, input.data);
        return { content: [{ type: "text", text: render(result) }], structuredContent: { ...result } };
      } catch (error) {
        return failureFor(error, "HR 查询失败，请稍后重试。");
      }
    },
  );
}
