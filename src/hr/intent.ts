import type { HrAccess } from "./service.js";
import type { Intent, QuerySpec, Filter } from "./query-schema.js";
import { QueryError } from "./query-compiler.js";

type Named = { id: string; label: string; aliases?: string[] };
function matches(entry: Named, name: string) {
  return [entry.id, entry.label, ...(entry.aliases ?? [])].includes(name.trim());
}

function unique<T extends Named>(items: T[], kind: string): T {
  if (items.length === 1) return items[0]!;
  if (!items.length)
    throw new QueryError(kind + "未匹配。请用 hr_list_datasets 的 search 搜索可见名称。", "NOT_RESOLVED");
  const choices = items.slice(0, 3).map(({ id, label }) => ({ id, label }));
  throw new QueryError(
    kind + "有多个匹配，请明确来源或使用 query 指定标识。" + JSON.stringify(choices),
    "AMBIGUOUS_NAME",
    { choices },
  );
}

export function resolveIntent(intent: Intent, access: HrAccess): QuerySpec {
  const sources = intent.dataset
    ? [
        unique(
          access.datasets.filter((d) => matches(d, intent.dataset!)),
          "对象",
        ),
      ]
    : access.datasets;
  const source = intent.metric
    ? unique(
        sources.filter((d) => d.metrics?.some((m) => matches(m, intent.metric!))),
        "指标来源",
      )
    : sources[0]!;
  const field = (name: string) =>
    unique(
      source.fields.filter((f) => matches(f, name)),
      "字段",
    );
  const filters = intent.filters?.map(({ field: name, value }): Filter => {
    const selected = field(name);
    if (typeof value === "string" && selected.valueLabels) {
      const codes = Object.entries(selected.valueLabels).filter(([code, label]) => code === value || label === value);
      if (codes.length > 1) throw new QueryError("筛选值有多个编码，请用 query 指定编码。", "AMBIGUOUS_VALUE");
      if (codes.length) value = codes[0]![0];
    }
    return { field: selected.id, op: "eq", value };
  });
  return {
    dataset: source.id,
    fields: intent.fields?.map((name) => field(name).id),
    aggregations: intent.metric
      ? [
          {
            metric: unique(
              (source.metrics ?? []).filter((m) => matches(m, intent.metric!)),
              "指标",
            ).id,
          },
        ]
      : undefined,
    groupBy: intent.groupBy?.map((name) => ({ field: field(name).id })),
    filter: filters && filters.length > 1 ? { op: "and", filters } : filters?.[0],
  };
}
