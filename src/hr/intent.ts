import { filterValues } from "./filter-values.js";
import type { HrAccess, HrService } from "./service.js";
import type { Intent, QuerySpec, Filter } from "./query-schema.js";
import { QueryError } from "./query-compiler.js";

type Named = { id: string; label: string; aliases?: string[] };
function matches(entry: Named, name: string) {
  const key = name.trim().toLowerCase();
  return !!key && [entry.id, entry.label, ...(entry.aliases ?? [])].some(item => item.trim().toLowerCase() === key);
}

function unique<T extends Named>(items: T[], kind: string, path: string): T {
  if (items.length === 1) return items[0]!;
  if (!items.length)
    throw new QueryError(kind + "未匹配。请用 hr_list_datasets 的 search 搜索可见名称。", "NOT_RESOLVED", { path });
  const choices = items.slice(0, 3).map(({ id, label }) => ({ id, label }));
  throw new QueryError(
    kind + "有多个匹配，请明确来源或使用 query 指定标识。" + JSON.stringify(choices),
    "AMBIGUOUS_NAME",
    { choices, path },
  );
}

export function resolveIntent(intent: Intent, access: HrAccess): QuerySpec {
  const sources = intent.dataset
    ? [
        unique(
          access.datasets.filter((d) => matches(d, intent.dataset!)),
          "对象", "intent.dataset",
        ),
      ]
    : access.datasets;
  const source = intent.metric
    ? unique(
        sources.filter((d) => d.metrics?.some((m) => matches(m, intent.metric!))),
        "指标来源", "intent.metric",
      )
    : sources[0]!;
  const field = (name: string, path: string) =>
    unique(
      source.fields.filter((f) => matches(f, name)),
      "字段", path,
    );
  const filters = intent.filters?.map(({ field: name, value }, index): Filter => {
    const path = "intent.filters." + index;
    const selected = field(name, path + ".field");
    if (typeof value === "string" && selected.valueLabels) {
      const codes = Object.entries(selected.valueLabels).filter(([code, label]) => code === value || label === value);
      if (codes.length > 1) throw new QueryError("筛选值有多个编码，请用 query 指定编码。", "AMBIGUOUS_VALUE", { path: path + ".value" });
      if (codes.length) value = codes[0]![0];
    }
    return { field: selected.id, op: "eq", value };
  });
  return {
    dataset: source.id,
    fields: intent.fields?.map((name, i) => field(name, "intent.fields." + i).id),
    aggregations: intent.metric
      ? [
          {
            metric: unique(
              (source.metrics ?? []).filter((m) => matches(m, intent.metric!)),
              "指标", "intent.metric",
            ).id,
          },
        ]
      : undefined,
    groupBy: intent.groupBy?.map((name, i) => ({ field: field(name, "intent.groupBy." + i).id })),
    filter: filters && filters.length > 1 ? { op: "and", filters } : filters?.[0],
  };
}

// Never replace an equality with a partial match. On an empty detail page,
// offer one bounded lookup, retaining the other equality predicates.
export async function suggestIntentValues(hr: HrService, access: HrAccess, query: QuerySpec) {
  const source = access.datasets.find(d => d.id === query.dataset);
  if (!source || !query.filter || !query.fields) return;
  const conditions = query.filter.op === "and" ? query.filter.filters : [query.filter];
  const filters = conditions.flatMap(f => f.op === "eq" ? [{ field: f.field, value: f.value }] : []);
  if (filters.length !== conditions.length) return;
  for (const item of filters) {
    const field = source.fields.find(f => f.id === item.field);
    if (!field?.filterValues || typeof item.value !== "string" || !item.value.trim() || item.value.length > 100) continue;
    const { values } = await filterValues(hr, access, source.id, field.id, item.value, filters.filter(f => f !== item));
    if (values.length) return { field: field.id, choices: values.slice(0, 3) };
    return;
  }
}
