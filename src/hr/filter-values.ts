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
import type { HrService, HrAccess } from "./service.js";
import type { Intent } from "./query-schema.js";

const MAX_FILTER_VALUES = 20;

// Both explicit lookup and intent suggestions use the same grants, scope and limits.
export async function filterValues(
  hr: HrService, access: HrAccess, dataset: string, field: string,
  search?: string, filters?: Intent["filters"],
) {
  const source = accessibleDataset(access, dataset);
  const selected = accessibleField(source, field);
  if (!selected.filterValues) {
    throw new QueryError(
      "该字段未启用候选值查询。请勿重试或猜测编码。已知实际存储值时用 hr_query 的 query.filter 精确匹配，否则请用户确认实际值或联系管理员启用候选值。",
      "FILTER_VALUES_DISABLED",
    );
  }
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
  return { values, truncated };
}
