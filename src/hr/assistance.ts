import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod/v4";
import { qualifiedName } from "./database.js";
import type { SqlValue } from "./database.js";
import { accessibleDataset, accessibleField, columnSql, departmentFilter, QueryError } from "./query-compiler.js";
import type { HrService } from "./service.js";
import { toolFailure } from "./tool-response.js";

const topics = {
  query: [
    "先用 hr_list_datasets 找到发布对象，再用 hr_describe_dataset 获取字段标识。",
    "用 hr_query 提交一个 query。单表查询示例为 {dataset:'名册对象标识', fields:['姓名字段标识'], filter:{field:'类别字段标识',op:'eq',value:'正式'}}。",
    "用下一页游标继续查看。只需要 Excel 时，可用 validateOnly 取得 queryRef 后发起导出。",
  ],
  filters: [
    "发布视图已提供人员类别、状态等显示值时，可以直接用这些值筛选。",
    "不清楚实际写法时，先确认对象详情中的字段已启用候选值，再调用 hr_get_filter_values。",
    "常见筛选包括 eq、in、between、isNull。使用 {op:'and',filters:[…]} 或 {op:'or',filters:[…]} 组合条件。",
  ],
  statistics: [
    "按类别统计时，在 groupBy 中指定类别字段，用 aggregations 定义聚合。",
    "人数用 {op:'countDistinct',field:'工号字段标识',as:'people'}。单个工号有多条任职记录时，明细仍返回这些记录。",
    "多表统计使用对象详情提供的已登记关系。先关联的对象须已经出现在当前查询路径中。",
    "联查对象的字段可直接用字段标识；当多个对象存在同名字段时用 对象标识.字段标识。",
  ],
} as const;

const MAX_FILTER_VALUES = 20;

export function registerAssistanceTools(server: McpServer, hr: HrService, employeeId?: string): void {
  server.registerTool("hr_get_filter_values", {
    title: "查找筛选候选值",
    description: "仅在不清楚已发布筛选值的写法时使用。对象详情会提示字段是否支持候选值。",
    inputSchema: z.object({
      dataset: z.string().min(1).max(128),
      field: z.string().min(1).max(128),
      search: z.string().trim().min(1).max(100).optional(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ dataset, field, search }) => {
    if (!employeeId) return toolFailure("需要已认证的工号。");
    try {
      const access = await hr.access(employeeId);
      const source = accessibleDataset(access, dataset);
      const selected = accessibleField(source, field);
      if (!selected.filterValues) return toolFailure("该字段未启用候选值查询。");
      const alias = "C";
      const expression = columnSql(alias, selected.name);
      const binds: SqlValue[] = [];
      const scope = departmentFilter(source, alias, [...new Set(access.departmentIds)], binds);
      const predicates = [expression + " IS NOT NULL"];
      if (scope) predicates.push(scope);
      if (search) {
        predicates.push("LOWER(CAST(" + expression + " AS VARCHAR(4000))) LIKE LOWER(?) ESCAPE '!'");
        binds.push("%" + search.replace(/[!%_]/gu, "!$&") + "%");
      }
      const sql = 'SELECT DISTINCT ' + expression + ' AS "VALUE" FROM ' + qualifiedName(source.schema, source.name) +
        ' "C" WHERE ' + predicates.join(" AND ") + ' ORDER BY "VALUE" LIMIT ' + (MAX_FILTER_VALUES + 1);
      const result = await hr.database.query(sql, binds);
      const values = result.slice(0, MAX_FILTER_VALUES).flatMap<{ value: string | number; label: string }>(({ VALUE }) => {
        const value = typeof VALUE === "bigint" ? VALUE.toString() : VALUE;
        if (typeof value === "number" && Number.isFinite(value)) return [{ value, label: String(value) }];
        if (typeof value === "string" && value.length <= 256) return [{ value, label: value }];
        return [];
      });
      const truncated = result.length > values.length;
      const text = truncated ? "请使用更具体的候选值关键词。" : "候选值已返回。";
      return { content: [{ type: "text", text }], structuredContent: { values, truncated } };
    } catch (error) {
      return toolFailure(error instanceof QueryError ? error.message : "暂时无法读取筛选候选值。");
    }
  });

  server.registerTool("hr_learn", {
    title: "查看 HR 查询指南",
    description: "按需获取工具语法、筛选例子、统计说明或获授权对象的业务术语。",
    inputSchema: z.object({
      topic: z.enum(["query", "filters", "statistics", "glossary"]),
      dataset: z.string().min(1).max(128).optional(),
      term: z.string().trim().min(1).max(100).optional(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ topic, dataset, term }) => {
    if (!employeeId) return toolFailure("需要已认证的工号。");
    if (topic !== "glossary") {
      return { content: [{ type: "text", text: topics[topic].join("\n") }], structuredContent: { topic, instructions: [...topics[topic]] } };
    }
    try {
      const access = await hr.access(employeeId);
      const sources = dataset ? [accessibleDataset(access, dataset)] : access.datasets;
      const matches = (text: string) => !term || text.toLowerCase().includes(term.toLowerCase());
      const seen = new Set<string>();
      const definitions = sources.flatMap((source) => [
        { label: source.label, description: source.description || source.grain },
        ...source.fields,
        ...(source.metrics ?? []),
      ]).filter(({ label, description }) => description && matches(label + " " + description))
        .filter(({ label, description }) => {
          const key = label + "\u0000" + description;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 20).map(({ label, description }) => ({ label, description }));
      return {
        content: [{ type: "text", text: definitions.map(({ label, description }) => label + "：" + description).join("\n") || "没有匹配的术语。" }],
        structuredContent: { definitions },
      };
    } catch (error) {
      return toolFailure(error instanceof QueryError ? error.message : "暂时无法读取业务术语。");
    }
  });
}
