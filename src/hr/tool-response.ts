import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { z } from "zod/v4";
import { QueryError } from "./query-compiler.js";

export function toolFailure(text: string, code = "TOOL_ERROR", details: Record<string, unknown> = {}) {
  if (process.env.HR_TOOL_LOG === "1") console.info(JSON.stringify({ failure: code }));
  return {
    isError: true as const,
    content: [{ type: "text" as const, text }],
    structuredContent: { error: { code, message: text, ...details } },
  };
}

export function failureFor(error: unknown, fallback: string) {
  return error instanceof QueryError ? toolFailure(error.message, error.code, error.details) : toolFailure(fallback);
}

// Keep Zod as the runtime validator. Pass its discriminated result to the
// handler so that invalid arguments can return a structured repair hint.
export function toolInput<T extends z.ZodType>(
  schema: T,
): StandardSchemaWithJSON<unknown, z.ZodSafeParseResult<z.output<T>>> {
  const input = () =>
    z.toJSONSchema(schema, { io: "input", reused: process.env.HR_INLINE_SCHEMA === "1" ? "inline" : "ref" });
  return {
    "~standard": {
      version: 1 as const,
      vendor: "hr",
      jsonSchema: { input, output: input },
      validate: (raw: unknown) => ({ value: schema.safeParse(raw) }),
    },
  };
}

export function invalidInput(error: z.ZodError) {
  const issue = error.issues[0]!;
  const path = issue.path.join(".");
  if (!path && issue.code === "unrecognized_keys" && issue.keys.includes("filter")) {
    return toolFailure(
      "筛选条件位置错误。请保留条件并移到 query.filter，业务简写使用 intent.filters。",
      "MISPLACED_ARGUMENT",
      { path: "filter", expectedPath: "query.filter" },
    );
  }
  const hint = issue.code === "custom" ? issue.message : "请核对字段、类型和参数层级，必要时调用 hr_learn 查看示例。";
  return toolFailure((path || "请求参数") + " 格式不正确。" + hint, "INVALID_ARGUMENT", { path });
}
