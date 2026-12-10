import { DEPARTMENT_COLUMN, type PublishedDataset } from "./catalog.js";
import { qualifiedName, quoteIdentifier } from "./database.js";
import type { DbRow, SqlValue } from "./database.js";
import type { Filter, QuerySpec } from "./query-schema.js";
import type { HrAccess } from "./service.js";
import type { PublishedRelation } from "./relations.js";

export class QueryError extends Error {}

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
  if (!field) throw new QueryError("字段不存在或当前工号无访问权限。");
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
    const relation = access.relations?.find(({ id }) => id === selected.relation);
    const from = relation && sources.find(({ dataset }) => dataset.id === relation.fromDataset);
    if (!relation || !from || sources.some(({ dataset }) => dataset.id === relation.toDataset)) {
      throw new QueryError("联查关系不可用。请按对象详情中可用的关系从主对象依次联查。");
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
  return { field, sql: columnSql(source.alias, field.name) };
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
    const left = sourceField(from, relation.fromField);
    const right = sourceField(source, relation.toField);
    return (relation.kind === "left" ? "LEFT JOIN " : "INNER JOIN ") + table + " ON " + left.sql + " = " + right.sql;
  }).join(" ");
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
  const resolvedPins: Record<string, FieldSource> = {};
  const pin = (id: string, source: Source, fieldId: string) => {
    resolvedPins[id] = { dataset: source.dataset.id, field: fieldId };
    return sourceField(source, fieldId);
  };
  const resolveField = (id: string) => {
    const pinned = pinnedFields?.[id];
    if (pinned) {
      const source = sources.find(({ dataset }) => dataset.id === pinned.dataset);
      if (!source) throw new QueryError(`字段 ${id} 的来源对象已不可用，请重新查询。`);
      return pin(id, source, pinned.field);
    }
    const qualified = sources
      .filter((source) => id.startsWith(source.dataset.id + "."))
      .sort((left, right) => right.dataset.id.length - left.dataset.id.length)[0];
    if (qualified) return pin(id, qualified, id.slice(qualified.dataset.id.length + 1));
    if (primary.dataset.fields.some((field) => field.id === id)) return pin(id, primary, id);
    const joined = sources.slice(1).filter((source) => source.dataset.fields.some((field) => field.id === id));
    if (joined.length === 1) return pin(id, joined[0]!, id);
    if (joined.length > 1) throw new QueryError(`字段 ${id} 在多个联查对象中都存在，请使用“对象标识.字段标识”指定来源。`);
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

  const aggregates = (query.aggregations ?? []).map(({ as, op, field: id }): Projection => {
    if (!id && op !== "count") throw new QueryError("所选聚合需要指定字段。");
    const field = id === undefined ? undefined : resolveField(id);
    if ((op === "sum" || op === "avg") && !/^(DEC|NUM|INT|BIGINT|SMALLINT|TINYINT|DOUBLE|FLOAT|REAL)/iu.test(field?.field.dataType ?? "")) {
      throw new QueryError("求和和平均需要数值字段。");
    }
    const value = (op === "countDistinct" ? "DISTINCT " : "") + (field?.sql ?? "*");
    const dataType = op === "min" || op === "max" ? field!.field.dataType : "NUMBER";
    const metric = primary.dataset.metrics?.find((entry) => entry.id === as && entry.op === op && entry.field === id);
    return { id: as, label: metric?.label ?? aggregateLabels[op], dataType, sql: aggregateNames[op] + "(" + value + ")" };
  });

  const aggregated = groups.length > 0 || aggregates.length > 0;
  if (aggregated && query.fields) throw new QueryError("统计查询请在 groupBy 指定要返回的分组字段。");
  const detailIds = aggregated ? [] : [...new Set(query.fields ?? primary.dataset.fields.map(({ id }) => id))];
  const projection = aggregated ? [...groups, ...aggregates] : detailIds.map((id): Projection => {
    const { field, sql } = resolveField(id);
    return { id, label: field.label, dataType: field.dataType, sql };
  });
  if (!projection.length || new Set(projection.map(({ id }) => id.toUpperCase())).size !== projection.length) {
    throw new QueryError("至少查询一列，且结果列标识不能重复。");
  }

  const binds: SqlValue[] = [];
  const hasDepartmentSources = sources.some(({ dataset }) => dataset.scope === "department");
  const departmentIds = hasDepartmentSources ? [...new Set(access.departmentIds)].sort() : [];
  const from = sourceSql(sources, departmentIds, binds);
  const where = query.filter ? " WHERE " + compileFilter(query.filter, (id) => resolveField(id).sql, binds) : "";
  const grouped = groups.length ? " GROUP BY " + groups.map(({ sql }) => sql).join(", ") : "";

  const sortFields = new Map<string, string>();
  const outputField = new Map(projection.map(({ id, sql }) => [id, sql]));
  for (const { field, direction = "asc" } of query.orderBy ?? []) {
    const expression = aggregated ? outputField.get(field) : resolveField(field).sql;
    if (!expression) throw new QueryError("统计查询只能按分组字段或聚合结果排序。");
    sortFields.set(expression, direction.toUpperCase());
  }

  const keySources = sources.filter((source) => !source.join || ["one-to-many", "many-to-many"].includes(source.join.relation.cardinality));
  const stable = aggregated || keySources.every(({ dataset }) => dataset.sortFields.length > 0 &&
    dataset.sortFields.every((key) => dataset.fields.some(({ id }) => id === key)));
  const keys = aggregated ? groups.map(({ sql }) => sql)
    : stable ? keySources.flatMap((source) => source.dataset.sortFields.map((id) => sourceField(source, id).sql)) : [];
  for (const key of keys) if (!sortFields.has(key)) sortFields.set(key, "ASC");
  const order = sortFields.size ? " ORDER BY " + [...sortFields].map(([field, direction]) => field + " " + direction).join(", ") : "";
  const columnAliases: Record<string, string> = {};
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
  return {
    sql: "SELECT " + select + " FROM " + from + where + grouped + order,
    binds,
    columns: projection.map(({ id, label, dataType }) => ({ id, label, dataType })),
    columnAliases,
    query: {
      query: aggregated ? query : { ...query, fields: detailIds },
      pinnedFields: resolvedPins,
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
