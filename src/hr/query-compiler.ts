import { DEPARTMENT_COLUMN, type PublishedDataset } from "./catalog.js";
import { qualifiedName, quoteIdentifier } from "./database.js";
import type { DbRow, SqlValue } from "./database.js";
import type { Filter, QuerySpec } from "./query-schema.js";
import type { HrAccess } from "./service.js";
import { orient, relationKeys, type PublishedRelation } from "./relations.js";

export class QueryError extends Error {
  constructor(message: string, readonly code = "INVALID_QUERY", readonly details: Record<string, unknown> = {}) {
    super(message);
  }
}

type PublishedField = PublishedDataset["fields"][number];

export interface QueryColumn {
  id: string;
  label: string;
  dataType: string;
}

export interface FieldSource {
  dataset: string;
  field: string;
}

export interface PreparedQuery {
  query: QuerySpec;
  pinnedFields: Record<string, FieldSource>;
  definitions?: string;
}

export interface ColumnPlan {
  columns: readonly { id: string }[];
  columnAliases?: Record<string, string>;
}

export interface QueryPlan {
  sql: string;
  binds: SqlValue[];
  columns: QueryColumn[];
  columnAliases: Record<string, string>;
  query: PreparedQuery;
  stable: boolean;
  departmentIds: string[];
  hasDepartmentSources: boolean;
  authorizationSignature: string;
  warnings: string[];
  basis: Record<string, unknown>;
}

export function mapPlanRow(row: DbRow, plan: ColumnPlan): DbRow {
  return Object.fromEntries(plan.columns.map(({ id }) => [id, row[plan.columnAliases?.[id] ?? id]]));
}

export async function* mapPlanRows(rows: AsyncIterable<DbRow>, plan: ColumnPlan): AsyncIterable<DbRow> {
  for await (const row of rows) yield mapPlanRow(row, plan);
}

export function accessibleDataset(access: HrAccess, id: string): PublishedDataset {
  const dataset = access.datasets.find((entry) => entry.id === id);
  if (!dataset) throw new QueryError("发布对象不存在或当前工号无访问权限。");
  return dataset;
}

export function accessibleField(dataset: PublishedDataset, id: string): PublishedField {
  const field = dataset.fields.find((entry) => entry.id === id);
  if (!field) {
    const term = id.toLowerCase();
    const choices = dataset.fields.filter(f => [f.id, f.label, ...f.aliases ?? []].some(name =>
      name.toLowerCase().includes(term) || term.includes(name.toLowerCase()))).slice(0, 3).map(f => f.id);
    throw new QueryError("字段不存在或当前工号无访问权限。请用 hr_describe_dataset 核对字段标识。" +
      (choices.length ? "可见候选 " + JSON.stringify(choices) : ""), "NOT_RESOLVED", { choices });
  }
  return field;
}

export function columnSql(alias: string, column: string): string {
  return `${quoteIdentifier(alias)}.${quoteIdentifier(column)}`;
}

const comparisonSql = { eq: "=", ne: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;

export function compileFilter(
  filter: Filter,
  fieldSql: (id: string) => string,
  binds: SqlValue[],
): string {
  if ("filters" in filter) {
    const separator = filter.op === "and" ? " AND " : " OR ";
    return `(${filter.filters.map((part) => compileFilter(part, fieldSql, binds)).join(separator)})`;
  }
  const field = fieldSql(filter.field);
  switch (filter.op) {
    case "contains":
      binds.push("%" + filter.value.replace(/[!%_]/gu, "!$&") + "%");
      return field + " LIKE ? ESCAPE '!'";
    case "like":
      binds.push(filter.value);
      return field + " LIKE ?";
    case "isNull":
      return `${field} IS NULL`;
    case "isNotNull":
      return `${field} IS NOT NULL`;
    case "in":
    case "notIn":
      binds.push(...filter.value);
      return `${field} ${filter.op === "in" ? "IN" : "NOT IN"} (${filter.value.map(() => "?").join(", ")})`;
    case "between":
      binds.push(...filter.value);
      return `${field} BETWEEN ? AND ?`;
    default:
      binds.push(filter.value);
      return `${field} ${comparisonSql[filter.op]} ?`;
  }
}

export function departmentFilter(
  dataset: PublishedDataset,
  alias: string,
  departmentIds: readonly string[],
  binds: SqlValue[],
): string | undefined {
  if (dataset.scope === "shared") return;
  const column = columnSql(alias, DEPARTMENT_COLUMN);
  if (departmentIds.length === 0) {
    // A bound NULL matches no department without DM rewriting an empty source to SYS.SYSDUAL.
    binds.push(null);
    return column + " = ?";
  }
  const clauses: string[] = [];
  for (let offset = 0; offset < departmentIds.length; offset += 500) {
    const chunk = departmentIds.slice(offset, offset + 500);
    binds.push(...chunk);
    clauses.push(`${column} IN (${chunk.map(() => "?").join(", ")})`);
  }
  return `(${clauses.join(" OR ")})`;
}

interface Source {
  dataset: PublishedDataset;
  alias: string;
  join?: { relation: PublishedRelation; from: Source };
}

function querySources(query: QuerySpec, access: HrAccess & { relations?: PublishedRelation[] }): Source[] {
  const sources: Source[] = [{ dataset: accessibleDataset(access, query.dataset), alias: "S0" }];
  for (const selected of query.joins ?? []) {
    const registered = access.relations?.find(({ id }) => id === selected.relation);
    const relation = registered && orient(registered, selected.reverse);
    const from = relation && sources.find(({ dataset }) => dataset.id === relation.fromDataset);
    if (!relation || !from || sources.some(({ dataset }) => dataset.id === relation.toDataset)) {
      throw new QueryError("联查关系不可用。请用 hr_describe_dataset 的 joinTo 查看路径，反向仅支持内联查。", "INVALID_JOIN");
    }
    sources.push({
      dataset: accessibleDataset(access, relation.toDataset),
      alias: "S" + sources.length,
      join: { relation, from },
    });
  }
  return sources;
}

function sourceField(source: Source, id: string) {
  const field = accessibleField(source.dataset, id);
  return { source, field, sql: columnSql(source.alias, field.name) };
}

function scopedSource(source: Source, departmentIds: string[], binds: SqlValue[]): string {
  const relation = qualifiedName(source.dataset.schema, source.dataset.name);
  const condition = departmentFilter(source.dataset, "D", departmentIds, binds);
  if (!condition) return relation + " " + quoteIdentifier(source.alias);
  return "(SELECT * FROM " + relation + ' "D" WHERE ' + condition + ") " + quoteIdentifier(source.alias);
}

function sourceSql(sources: Source[], departmentIds: string[], binds: SqlValue[]): string {
  return sources.map((source) => {
    const table = scopedSource(source, departmentIds, binds);
    if (!source.join) return table;
    const { relation, from } = source.join;
    const match = relationKeys(relation).map(key =>
      sourceField(from, key.fromField).sql + " = " + sourceField(source, key.toField).sql);
    return (relation.kind === "left" ? "LEFT JOIN " : "INNER JOIN ") + table + " ON " + match.join(" AND ");
  }).join(" ");
}

// A source row can be duplicated by any outward "many" edge, including
// a sibling branch or the reverse direction of a many-to-one join.
function multiplies(sources: Source[], origin: Source): boolean {
  const reached = new Set([origin]);
  for (const current of reached) {
    for (const child of sources) {
      if (!child.join) continue;
      const { relation, from } = child.join;
      if (from !== current && child !== current) continue;
      const next = current === from ? child : from;
      if (reached.has(next)) continue;
      if (relation.cardinality === "many-to-many" ||
          relation.cardinality === (current === from ? "one-to-many" : "many-to-one")) return true;
      reached.add(next);
    }
  }
  return false;
}

export const numeric = /^(DEC|NUM|INT|BIGINT|SMALLINT|TINYINT|DOUBLE|FLOAT|REAL)/iu;

export function validateValue(field: PublishedField, value: unknown) {
  if (numeric.test(field.dataType) && !(typeof value === "number" ||
    (typeof value === "string" && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu.test(value)))) {
    throw new QueryError(field.label + " 需要数值。", "TYPE_MISMATCH");
  }
  if (/^(DATE|DATETIME|TIMESTAMP)/iu.test(field.dataType) &&
      (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/u.test(value))) {
    throw new QueryError(field.label + " 请使用 YYYY-MM-DD 或完整日期时间。", "TYPE_MISMATCH");
  }
  if (/CHAR|CLOB|TEXT/iu.test(field.dataType) && typeof value !== "string")
    throw new QueryError(field.label + " 请使用字符串，编码保留前导零。", "TYPE_MISMATCH");
}

interface Projection extends QueryColumn {
  sql: string;
}

const aggregateLabels = { count: "计数", countDistinct: "去重计数", sum: "合计", avg: "平均", min: "最小", max: "最大" };
const aggregateNames = { count: "COUNT", countDistinct: "COUNT", sum: "SUM", avg: "AVG", min: "MIN", max: "MAX" };
const MAX_SQL_IDENTIFIER_BYTES = 128;

export function compileQuery(
  query: QuerySpec,
  access: HrAccess & { relations?: PublishedRelation[] },
  pinnedFields?: Record<string, FieldSource>,
): QueryPlan {
  const sources = querySources(query, access);
  const primary = sources[0]!;
  const resolvedPins: Record<string, FieldSource> = Object.create(null);
  const pin = (id: string, source: Source, fieldId: string) => {
    resolvedPins[id] = { dataset: source.dataset.id, field: fieldId };
    return sourceField(source, fieldId);
  };
  const resolveField = (id: string) => {
    const pinned = pinnedFields && Object.hasOwn(pinnedFields, id) ? pinnedFields[id] : undefined;
    if (pinned) {
      const source = sources.find(({ dataset }) => dataset.id === pinned.dataset);
      if (!source) throw new QueryError(`字段 ${id} 的来源对象已不可用，请重新查询。`);
      return pin(id, source, pinned.field);
    }
    const qualified = sources
      .filter((source) => id.startsWith(source.dataset.id + "."))
      .sort((left, right) => right.dataset.id.length - left.dataset.id.length)[0];
    if (qualified) {
      const name = id.slice(qualified.dataset.id.length + 1);
      if (qualified.dataset.fields.some(f => f.id === name)) return pin(id, qualified, name);
    }
    if (!qualified && primary.dataset.fields.some((field) => field.id === id)) return pin(id, primary, id);
    const joined = qualified ? [] : sources.slice(1).filter((source) => source.dataset.fields.some((field) => field.id === id));
    if (joined.length === 1) return pin(id, joined[0]!, id);
    if (joined.length > 1) throw new QueryError(`字段 ${id} 在多个联查对象中都存在，请使用“对象标识.字段标识”指定来源。`);
    const folded = id.toLowerCase();
    const matches = sources.flatMap(source => source.dataset.fields
      .filter(f => (!qualified && f.id.toLowerCase() === folded) ||
        (source.dataset.id + "." + f.id).toLowerCase() === folded)
      .map(field => ({ source, field })));
    if (matches.length > 1) throw new QueryError("字段大小写有多个匹配，请指定准确的对象和字段标识。", "AMBIGUOUS_NAME");
    if (matches.length === 1) {
      const { source, field } = matches[0]!;
      return pin(id, source, field.id);
    }
    if (qualified) return pin(id, qualified, id.slice(qualified.dataset.id.length + 1));
    return pin(id, primary, id);
  };

  const groups = (query.groupBy ?? []).map(({ field: id, bucket }): Projection => {
    const field = resolveField(id);
    if (bucket && !/^(DATE|DATETIME|TIMESTAMP)/iu.test(field.field.dataType)) {
      throw new QueryError("按年或月分组需要日期字段。");
    }
    const expression = bucket ? "TRUNC(" + field.sql + ", '" + (bucket === "month" ? "MM" : "YYYY") + "')" : field.sql;
    return { id, label: field.field.label, dataType: field.field.dataType, sql: expression };
  });

  const warnings: string[] = [];
  const binds: SqlValue[] = [];
  const metrics = (query.aggregations ?? []).map(item => {
    if (!("metric" in item)) return item;
    const found = primary.dataset.metrics?.find(m => m.id === item.metric);
    if (!found) throw new QueryError("指标不可用，请重新查看主对象的指标。", "NOT_RESOLVED");
    return { op: found.op, as: found.id, field: found.field, condition: found.condition, metric: found.id };
  });
  const aggregates = metrics.map((item): Projection => {
    const { as, op, field: id } = item;
    if (!id && op !== "count") throw new QueryError("所选聚合需要指定字段。");
    const published = "metric" in item;
    const field = id === undefined ? undefined : published ? sourceField(primary, id) : resolveField(id);
    const source = field?.source ?? primary;
    if ((op === "sum" || op === "avg") && !numeric.test(field?.field.dataType ?? "")) {
      throw new QueryError("求和和平均需要数值字段。");
    }
    if (["sum", "avg", "count"].includes(op) && multiplies(sources, source)) {
      if (id) throw new QueryError("联查可能重复计算 " + id +
        "。请移除放大行数的关系、按标识去重计数或使用预汇总视图。", "FANOUT_RISK");
      warnings.push("count(*) 统计联查结果行数，不能作为人数。");
    }
    let expression = field?.sql ?? "*";
    if ("condition" in item && item.condition) {
      const condition = sourceField(primary, item.condition.field);
      validateValue(condition.field, item.condition.value);
      binds.push(item.condition.value);
      expression = "CASE WHEN " + condition.sql + " = ? THEN " + expression + " END";
    }
    const value = (op === "countDistinct" ? "DISTINCT " : "") + expression;
    const dataType = op === "min" || op === "max" ? field!.field.dataType : "NUMBER";
    const metric = primary.dataset.metrics?.find(m => m.id === as && m.op === op && m.field === id &&
      (published || (!m.condition && source === primary)));
    return { id: as, label: metric?.label ?? aggregateLabels[op], dataType, sql: aggregateNames[op] + "(" + value + ")" };
  });

  const aggregated = groups.length > 0 || aggregates.length > 0;
  if (aggregated && query.fields) throw new QueryError("统计查询请在 groupBy 指定要返回的分组字段。");
  const detailIds = aggregated ? [] : query.fields ?? primary.dataset.fields.map(({ id }) => id);
  if (detailIds.length > 100) throw new QueryError("请显式选择不超过 100 个明细字段。");
  const projection = aggregated ? [...groups, ...aggregates] : detailIds.map((id): Projection => {
    const { field, sql } = resolveField(id);
    return { id, label: field.label, dataType: field.dataType, sql };
  });
  if (!projection.length || new Set(projection.map(({ id }) => id.toUpperCase())).size !== projection.length) {
    throw new QueryError("至少查询一列，且结果列标识不能重复。");
  }

  const hasDepartmentSources = sources.some(({ dataset }) => dataset.scope === "department");
  const departmentIds = hasDepartmentSources ? [...new Set(access.departmentIds)].sort() : [];
  const from = sourceSql(sources, departmentIds, binds);
  if (hasDepartmentSources && !departmentIds.length) warnings.push("没有已授权部门，不能据此判断实际人数。");
  function checkFilter(filter: Filter): void {
    if ("filters" in filter) return filter.filters.forEach(checkFilter);
    if ("value" in filter) {
      const field = resolveField(filter.field).field;
      if ((filter.op === "contains" || filter.op === "like") && !/CHAR|CLOB|TEXT/iu.test(field.dataType)) {
        throw new QueryError("contains 和 like 仅适用于文本字段，请核对字段类型。", "TYPE_MISMATCH");
      }
      for (const value of Array.isArray(filter.value) ? filter.value : [filter.value]) validateValue(field, value);
    }
  }
  if (query.filter) checkFilter(query.filter);
  const where = query.filter ? " WHERE " + compileFilter(query.filter, (id) => resolveField(id).sql, binds) : "";
  const grouped = groups.length ? " GROUP BY " + groups.map(({ sql }) => sql).join(", ") : "";

  const sortFields = new Map<string, string>();
  const outputField = new Map(projection.map(({ id, sql }) => [id, sql]));
  for (const { field, direction = "asc" } of query.orderBy ?? []) {
    const expression = aggregated ? outputField.get(field) : resolveField(field).sql;
    if (!expression) throw new QueryError("统计查询只能按分组字段或聚合结果排序。");
    if (sortFields.has(expression)) throw new QueryError("排序字段不能重复。");
    sortFields.set(expression, direction.toUpperCase());
  }

  const keySources = sources.filter((source) => !source.join || ["one-to-many", "many-to-many"].includes(source.join.relation.cardinality));
  const stable = aggregated || keySources.every(({ dataset }) => dataset.sortFields.length > 0 &&
    dataset.sortFields.every((key) => dataset.fields.some(({ id }) => id === key)));
  const keys = aggregated ? groups.map(({ sql }) => sql)
    : stable ? keySources.flatMap((source) => source.dataset.sortFields.map((id) => sourceField(source, id).sql)) : [];
  for (const key of keys) if (!sortFields.has(key)) sortFields.set(key, "ASC");
  const order = sortFields.size ? " ORDER BY " + [...sortFields].map(([field, direction]) => field + " " + direction).join(", ") : "";
  const columnAliases: Record<string, string> = Object.create(null);
  const usedAliases = new Set(projection.map(({ id }) => id.toUpperCase()));
  let aliasIndex = 0;
  for (const { id } of projection) {
    if (Buffer.byteLength(id, "utf8") <= MAX_SQL_IDENTIFIER_BYTES) {
      columnAliases[id] = id;
      continue;
    }
    let alias: string;
    do {
      alias = "hr_col_" + aliasIndex++;
    } while (usedAliases.has(alias.toUpperCase()));
    usedAliases.add(alias.toUpperCase());
    columnAliases[id] = alias;
  }
  const select = projection.map(({ id, sql }) => sql + " AS " + quoteIdentifier(columnAliases[id]!)).join(", ");

  const fieldSignature = Object.keys(resolvedPins).sort().map((id) => [
    id, resolvedPins[id]!.dataset, resolvedPins[id]!.field,
  ]);
  const definitions = JSON.stringify({
    sources: sources.map(({dataset, join}) => [dataset.schema, dataset.name, dataset.scope,
      join && [join.relation.id, join.from.dataset.id, relationKeys(join.relation), join.relation.kind, join.relation.cardinality]]),
    metrics: metrics.filter(m => "metric" in m),
  });
  return {
    warnings,
    basis: { dataset: primary.dataset.label, datasetId: primary.dataset.id, grain: primary.dataset.grain,
      scope: hasDepartmentSources ? (departmentIds.length ? "当前授权部门" : "无授权部门") : "共享码表",
      joins: query.joins, filter: query.filter, groupBy: query.groupBy, aggregations: metrics, orderBy: query.orderBy },
    sql: "SELECT " + select + " FROM " + from + where + grouped + order,
    binds,
    columns: projection.map(({ id, label, dataType }) => ({ id, label, dataType })),
    columnAliases,
    query: {
      query: aggregated ? query : { ...query, fields: detailIds },
      pinnedFields: resolvedPins, definitions,
    },
    stable,
    departmentIds,
    hasDepartmentSources,
    authorizationSignature: JSON.stringify({
      sources: sources.map(({ dataset, join }) => [
        dataset.schema, dataset.name, dataset.scope, [...(join ? [
          join.relation.id, join.relation.fromDataset, join.relation.fromField, join.relation.toField, join.relation.kind,
        ] : [])],
      ]),
      fields: fieldSignature,
    }),
  };
}
