import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod/v4";
import { qualifiedName } from "./database.js";
import type { SqlValue } from "./database.js";
import {
  accessibleDataset,
  accessibleField,
  columnSql,
  departmentFilter,
  validateValue,
  QueryError,
} from "./query-compiler.js";
import type { HrService } from "./service.js";
import { examples } from "./discovery.js";
import { equalities } from "./query-schema.js";
import { toolFailure } from "./tool-response.js";

const topics = {
  quickstart: [
    '用 hr_list_datasets 的 search 查业务词。知道指标名称时可直接用 hr_query，例如 {"intent":{"metric":"在职人数"}}。',
    "本单位不一定等于全部授权部门，范围不清时先澄清。多种口径不要猜选。",
  ],
  joins: [
    "用 hr_describe_dataset 的 datasetId 和 joinTo 查询路径，将选定的路径传给 query.joins。",
    "有多条路径时确认业务含义。反向仅支持内联查。联查行数可能放大，人数按工号去重。",
  ],
  visualization: [
    "用 hr_visualize_query 打开 queryRef，display 可填 auto、table、bar、line、pie。折线图要求按年月分组。",
  ],
  export: [
    "用户要求 Excel 时，用 hr_export_query 提交 queryRef 或 intent。waitSeconds 最多 5 秒。",
    "未完成时用 hr_get_export_status 查询同一 exportId，避免重复建任务。下载链接请勿转发。",
  ],
  query: [
    "先用 hr_list_datasets 找到发布对象，再用 hr_describe_dataset 获取字段标识。",
    '示例 {"query":{"dataset":"名册对象标识","fields":["姓名字段标识"],"filter":{"field":"类别字段标识","op":"eq","value":"正式"}}}。',
    "追问用 queryRef 和 refine.addFilter 追加条件，或 refine.orderBy 替换排序，返回新引用。",
    "用下一页游标继续查看。只需要 Excel 时，可用 validateOnly 取得 queryRef 后发起导出。",
  ],
  filters: [
    "发布视图已提供人员类别、状态等显示值时，可以直接用这些值筛选。",
    "不清楚实际写法时，先确认对象详情中的字段已启用候选值，再调用 hr_get_filter_values。",
    "常见筛选包括 eq、in、between、isNull。使用 {op:'and',filters:[…]} 或 {op:'or',filters:[…]} 组合条件。",
  ],
  statistics: [
    '在 groupBy 中指定分组字段，aggregations 支持 {"metric":"主对象指标标识"} 或自行定义聚合。',
    "人数用 {op:'countDistinct',field:'工号字段标识',as:'people'}。单个工号有多条任职记录时，明细仍返回这些记录。",
    "多表统计使用对象详情提供的已登记关系。先关联的对象须已经出现在当前查询路径中。",
    "联查对象的字段可直接用字段标识；当多个对象存在同名字段时用 对象标识.字段标识。",
  ],
} as const;

const MAX_FILTER_VALUES = 20;

export function registerAssistanceTools(server: McpServer, hr: HrService, employeeId?: string): void {
  server.registerTool(
    "hr_get_filter_values",
    {
      title: "查找筛选候选值",
      description: "按名称或编码搜索已启用字段的可见值。",
      inputSchema: z.strictObject({
        dataset: z.string().min(1).max(256),
        field: z.string().min(1).max(256),
        filters: equalities.optional(),
        search: z.string().trim().min(1).max(100).optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ dataset, field, search, filters }) => {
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
        for (const filter of filters ?? []) {
          const target = accessibleField(source, filter.field);
          validateValue(target, filter.value);
          predicates.push(columnSql(alias, target.name) + " = ?");
          binds.push(filter.value);
        }
        const labels = new Map(Object.entries(selected.valueLabels ?? {}));
        if (search) {
          const codes = [...labels]
            .filter(([, label]) => label.toLowerCase().includes(search.toLowerCase()))
            .map(([code]) => code);
          const cast = "CAST(" + expression + " AS VARCHAR(4000))";
          const matchCodes = codes.length ? " OR " + cast + " IN (" + codes.map(() => "?").join(", ") + ")" : "";
          predicates.push("(LOWER(" + cast + ") LIKE LOWER(?) ESCAPE '!'" + matchCodes + ")");
          binds.push("%" + search.replace(/[!%_]/gu, "!$&") + "%", ...codes);
        }
        const sql =
          "SELECT DISTINCT " +
          expression +
          ' AS "VALUE" FROM ' +
          qualifiedName(source.schema, source.name) +
          ' "C" WHERE ' +
          predicates.join(" AND ") +
          ' ORDER BY "VALUE" LIMIT ' +
          (MAX_FILTER_VALUES + 1);
        const result = await hr.database.query(sql, binds);
        const values = result
          .slice(0, MAX_FILTER_VALUES)
          .flatMap<{ value: string | number; label: string }>(({ VALUE }) => {
            const value = typeof VALUE === "bigint" ? VALUE.toString() : VALUE;
            if (typeof value === "number" && Number.isFinite(value))
              return [{ value, label: labels.get(String(value)) ?? String(value) }];
            if (typeof value === "string" && value.length <= 256) return [{ value, label: labels.get(value) ?? value }];
            return [];
          });
        const truncated = result.length > values.length;
        const text = truncated ? "请使用更具体的候选值关键词。" : "候选值已返回。";
        return {
          content: [{ type: "text", text: text + JSON.stringify(values) }],
          structuredContent: { values, truncated },
        };
      } catch (error) {
        return toolFailure(error instanceof QueryError ? error.message : "暂时无法读取筛选候选值。");
      }
    },
  );

  server.registerTool(
    "hr_learn",
    {
      title: "查看 HR 查询指南",
      description: "按需查语法、示例和业务术语。",
      inputSchema: z.strictObject({
        topic: z.enum(["quickstart", "joins", "visualization", "export", "query", "filters", "statistics", "glossary"]),
        dataset: z.string().min(1).max(256).optional(),
        term: z.string().trim().min(1).max(100).optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ topic, dataset, term }) => {
      if (!employeeId) return toolFailure("需要已认证的工号。");
      try {
        if (topic !== "glossary") {
          const sample = dataset ? examples(accessibleDataset(await hr.access(employeeId), dataset)) : undefined;
          return {
            content: [{ type: "text", text: topics[topic].join("\n") + (sample ? "\n" + JSON.stringify(sample) : "") }],
            structuredContent: { topic, instructions: [...topics[topic]], examples: sample },
          };
        }
        const access = await hr.access(employeeId);
        const sources = dataset ? [accessibleDataset(access, dataset)] : access.datasets;
        const matches = (text: string) => !term || text.toLowerCase().includes(term.toLowerCase());
        const seen = new Set<string>();
        const definitions = sources
          .flatMap((source) => [
            { label: source.label, description: source.description || source.grain },
            ...source.fields,
            ...(source.metrics ?? []),
          ])
          .filter(({ label, description }) => description && matches(label + " " + description))
          .filter(({ label, description }) => {
            const key = label + "\u0000" + description;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          })
          .slice(0, 20)
          .map(({ label, description }) => ({ label, description }));
        return {
          content: [
            {
              type: "text",
              text:
                definitions.map(({ label, description }) => label + "：" + description).join("\n") ||
                "没有匹配的术语。",
            },
          ],
          structuredContent: { definitions },
        };
      } catch (error) {
        return toolFailure(error instanceof QueryError ? error.message : "暂时无法读取业务术语。");
      }
    },
  );
}
