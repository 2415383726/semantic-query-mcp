import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { z } from "zod/v4";
import { QueryError } from "./query-compiler.js";

export function toolFailure(text: string, code = "TOOL_ERROR", details: Record<string, unknown> = {}) {
  const clarify = ["AMBIGUOUS_NAME", "AMBIGUOUS_VALUE", "FILTER_VALUES_DISABLED"].includes(code);
  const retryable = ["INVALID_ARGUMENT", "MISPLACED_ARGUMENT", "NOT_RESOLVED", "TYPE_MISMATCH", "INVALID_JOIN"].includes(code);
  const action = clarify ? "clarify" : retryable ? "correct_arguments" : "stop";
  if (process.env.HR_TOOL_LOG === "1") console.info(JSON.stringify({ failure: code, action }));
  return {
    isError: true as const,
    content: [{ type: "text" as const, text }],
    structuredContent: { error: { code, message: text, retryable, action, ...details } },
  };
}

export function failureFor(error: unknown, fallback: string) {
  return error instanceof QueryError ? toolFailure(error.message, error.code, error.details) : toolFailure(fallback);
}

// Keep Zod as the runtime validator. Pass its discriminated result to the
// handler so that invalid arguments can return a structured repair hint.
export function toolInput<T extends z.ZodType>(
  schema: T,
  normalize: (raw: unknown) => unknown = (raw) => raw,
): StandardSchemaWithJSON<unknown, z.ZodSafeParseResult<z.output<T>>> {
  const input = () =>
    z.toJSONSchema(schema, { io: "input", reused: process.env.HR_INLINE_SCHEMA === "1" ? "inline" : "ref" });
  return {
    "~standard": {
      version: 1 as const,
      vendor: "hr",
      jsonSchema: { input, output: input },
      validate: (raw: unknown) => ({ value: schema.safeParse(normalize(raw)) }),
    },
  };
}

export function invalidInput(error: z.ZodError, tool: "hr_query" | "hr_export_query" = "hr_query") {
  const issue = error.issues[0]!;
  const path = issue.path.join(".");
  if (tool === "hr_export_query") {
    const suggestion = "导出只接受 queryRef 或 intent 之一。复杂查询先用 hr_query 校验，再传 queryRef。请保留所有筛选条件。";
    return toolFailure((path || "导出参数") + " 格式错误。" + suggestion, "INVALID_ARGUMENT",
      { path, suggestion, example: { intent: { dataset: "名册", fields: ["姓名"] } } });
  }
  if (!path && issue.code === "unrecognized_keys" && issue.keys.includes("filter")) {
    return toolFailure(
      "筛选条件位置错误。请保留条件并移到 query.filter，业务简写使用 intent.filters。",
      "MISPLACED_ARGUMENT",
      { path: "filter", expectedPath: "query.filter" },
    );
  }
  if (path === "intent" || path.startsWith("intent.filters")) {
    return toolFailure(
      path + " 格式错误。intent 与 query 二选一，请保留所有条件。明细填 dataset 和 fields，统计填 metric。intent.filters 用等值数组，例如 [{\"field\":\"类别\",\"value\":\"正式\"}]。",
      "INVALID_ARGUMENT",
      { path, suggestion: "仅等值条件用 intent.filters，复杂条件使用 query.filter。",
        example: { intent: { dataset: "名册", fields: ["姓名"], filters: [{ field: "类别", value: "正式" }] } } },
    );
  }
  if (path === "query" && issue.code === "unrecognized_keys") {
    if (issue.keys.includes("filters")) {
      return toolFailure(
        '请合并 query.filters 和 query.filter，保留所有条件。单条件用 {"field":"字段标识","op":"eq","value":"实际值"}，多条件用 {"op":"and","filters":[…]} 或 {"op":"or","filters":[…]}。',
        "MISPLACED_ARGUMENT",
        { path: "query.filters", expectedPath: "query.filter" },
      );
    }
    if (issue.keys.includes("limit") || issue.keys.includes("pageSize")) {
      return toolFailure("请只保留一个与 query 同级的 pageSize（1 至 50）。翻页大小不限制导出总量。", "MISPLACED_ARGUMENT", {
        path: issue.keys.includes("limit") ? "query.limit" : "query.pageSize",
        expectedPath: "pageSize",
      });
    }
  }
  if (path === "query.filter" || path === "refine.addFilter") {
    const example = { field: "字段标识", op: "eq", value: "实际值" };
    const suggestion = path === "refine.addFilter"
      ? "追加一个条件对象。"
      : '多个条件请明确使用 {"op":"and","filters":[…]} 或 {"op":"or","filters":[…]}，不确定时向用户确认。';
    return toolFailure(
      path + " 应为条件对象，例如 " + JSON.stringify(example) + "。" + suggestion + "文本包含用 contains，模式匹配用 like。",
      "INVALID_ARGUMENT",
      { path, suggestion, example },
    );
  }
  if (path === "pageSize" || (!path && issue.code === "unrecognized_keys" && issue.keys.includes("limit"))) {
    return toolFailure("请仅在顶层传 pageSize，整数范围 1 至 50。分页不限制导出总量。", "INVALID_ARGUMENT",
      { path: "pageSize", example: { pageSize: 10 } });
  }
  const hint = issue.code === "custom" ? issue.message : "请核对字段、类型和参数层级，必要时调用 hr_learn 查看示例。";
  return toolFailure((path || "请求参数") + " 格式不正确。" + hint, "INVALID_ARGUMENT", { path, suggestion: hint });
}
