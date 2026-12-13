import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod/v4";
import { QueryError } from "./query-compiler.js";
import { recommendedDisplay, type QueryService } from "./query-service.js";
import type { QuerySpec } from "./query-schema.js";
import { toolFailure } from "./tool-response.js";

export const QUERY_APP_URI = "ui://hr-mcp-admin/query/results/app.html";
const MIME_TYPE = "text/html;profile=mcp-app";
const display = z.enum(["table", "line", "pie", "bar"]);
type Display = z.infer<typeof display>;

const chartLimit = { line: 60, pie: 12, bar: 40 };

function chartFields(query: QuerySpec) {
  const group = query.groupBy?.[0];
  const aggregate = query.aggregations?.[0];
  if (!group || !aggregate || query.groupBy?.length !== 1 || query.aggregations?.length !== 1) {
    throw new QueryError("图表需要一个分组字段和一个统计值。可以调整查询，或使用表格。");
  }
  return { group, aggregate: "metric" in aggregate ? {as: aggregate.metric} : aggregate };
}

function chartLabel(value: unknown, bucket?: string): string {
  if (value === null || value === undefined) return "未填写";
  const label = value instanceof Date ? value.toISOString() : String(value);
  if (bucket && /^\d{4}-\d{2}/u.test(label)) return label.slice(0, bucket === "month" ? 7 : 4);
  return label.slice(0, 160);
}

function failure(error: unknown) {
  return toolFailure(error instanceof QueryError ? error.message : "暂时无法读取结果，请回到对话重新查询。");
}

async function chartData(service: QueryService, employeeId: string, queryRef: string, mode: Exclude<Display, "table">) {
  const prepared = service.resolve(employeeId, queryRef);
  const query = prepared.query;
  const { group, aggregate } = chartFields(query);
  if (mode === "line" && !group.bucket) {
    throw new QueryError("折线图需要按年或月分组。可以调整查询，或改用柱状图。");
  }
  const sorted = mode === "line" ? [{ field: group.field, direction: "asc" as const }] : query.orderBy;
  const plan = await service.prepare(employeeId, {
    query: { ...query, orderBy: sorted },
    pinnedFields: prepared.pinnedFields, definitions: prepared.definitions,
  });
  const limit = chartLimit[mode];
  const rows = await service.hr.database.query(plan.sql + " LIMIT " + (limit + 1), plan.binds);
  if (rows.length > limit) {
    throw new QueryError("图表分组过多。请缩小筛选范围，或使用表格查阅完整结果。");
  }
  const valueKey = plan.columnAliases[aggregate.as] ?? aggregate.as;
  const labelKey = plan.columnAliases[group.field] ?? group.field;
  const points = rows.map((row) => {
    const raw = row[valueKey];
    const value = typeof raw === "number" || typeof raw === "bigint" ||
      (typeof raw === "string" && raw.trim()) ? Number(raw) : NaN;
    if (!Number.isFinite(value) || (mode === "pie" && value < 0)) {
      throw new QueryError("当前统计结果无法绘制此图表。请选择合适的数值统计，或使用表格。");
    }
    return { label: chartLabel(row[labelKey], group.bucket), value };
  });
  if (mode === "pie" && points.length && !points.some(({ value }) => value > 0)) {
    throw new QueryError("饼图需要至少一个大于零的统计值。");
  }
  return { points, valueLabel: plan.columns.find(({ id }) => id === aggregate.as)?.label ?? "统计值" };
}

export function registerVisualization(
  server: McpServer, queries: QueryService, html: string, employeeId?: string,
): void {
  server.registerResource("hr/query/results", QUERY_APP_URI, {
    title: "HR 查询结果",
    mimeType: MIME_TYPE,
  }, async () => ({ contents: [{ uri: QUERY_APP_URI, mimeType: MIME_TYPE, text: html }] }));

  server.registerTool("hr_visualize_query", {
    title: "打开 HR 查询结果",
    description: "用 queryRef 打开表格或统计图。auto 自动选择。",
    inputSchema: z.strictObject({ queryRef: z.uuid(), display: z.enum(["auto", ...display.options]).default("table") }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: QUERY_APP_URI } },
  }, async ({ queryRef, display: mode }) => {
    if (!employeeId) return failure(new QueryError("需要已认证的工号。"));
    try {
      const prepared = queries.resolve(employeeId, queryRef);
      await queries.prepare(employeeId, prepared);
      if (mode === "auto") mode = recommendedDisplay(prepared.query);
      if (mode !== "table" && !chartFields(prepared.query).group.bucket && mode === "line")
        throw new QueryError("折线图需要按年或月分组。");
      return {
        content: [{ type: "text", text: "已打开查询结果 App。" }],
        structuredContent: { queryRef, display: mode },
      };
    } catch (error) {
      return failure(error);
    }
  });

  server.registerTool("hr_read_visualization", {
    title: "读取 HR 结果 App 数据",
    description: "仅供结果 App 取数。",
    inputSchema: z.strictObject({ queryRef: z.uuid(), display, cursor: z.uuid().optional() }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: { ui: { visibility: ["app"] } },
  }, async ({ queryRef, display: mode, cursor }) => {
    if (!employeeId) return failure(new QueryError("需要已认证的工号。"));
    try {
      queries.resolve(employeeId, queryRef);
      if (mode === "table") {
        const result = await queries.execute(employeeId, cursor ? { cursor } : { queryRef });
        if (result.queryRef !== queryRef) throw new QueryError("续页游标与当前查询不匹配。");
        return { content: [{ type: "text", text: "已返回数据。" }], structuredContent: { ...result } };
      }
      const result = await chartData(queries, employeeId, queryRef, mode);
      return { content: [{ type: "text", text: "已返回统计数据。" }], structuredContent: result };
    } catch (error) {
      return failure(error);
    }
  });
}
