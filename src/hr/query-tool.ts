import type { McpServer } from "@modelcontextprotocol/server";
import { queryInputSchema } from "./query-schema.js";
import type { QueryService, QueryResponse } from "./query-service.js";
import { failureFor, invalidInput, toolFailure, toolInput } from "./tool-response.js";
import { normalizeQuery } from "./query-normalize.js";

const inputSchema = toolInput(queryInputSchema, normalizeQuery);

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
  if (result.suggestion) lines.push("未精确匹配。请用户确认以下候选值，不要自动替换。候选 " + JSON.stringify(result.suggestion));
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
        "简单明细和指标优先用 intent（业务名、别名或标识），复杂筛选与联查用 query（标识），queryRef 重查或配合 refine 追问，cursor 翻页。四选一。" +
        ' 未使用的参数请省略。示例 {"intent":{"dataset":"名册","fields":["姓名"],"filters":[{"field":"类别","value":"正式"}]}}。精确筛选用 query.filter，例如 {"query":{"dataset":"对象标识","fields":["字段标识"],"filter":{"field":"字段标识","op":"eq","value":"实际值"}},"pageSize":10}。文本包含用 contains，模式匹配用 like。',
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
