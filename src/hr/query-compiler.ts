import type { PublishedDataset } from "./catalog.js";
import { qualifiedName, quoteIdentifier } from "./database.js";
import type { SqlValue } from "./database.js";
import type { Filter, QuerySpec } from "./query-schema.js";
import type { HrAccess } from "./service.js";

export class QueryError extends Error {}

type PublishedField = PublishedDataset["fields"][number];

export interface QueryColumn {
  id: string;
  label: string;
  dataType: string;
}

export interface QueryPlan {
  sql: string;
  binds: SqlValue[];
  columns: QueryColumn[];
  query: QuerySpec;
  stable: boolean;
  hasDepartmentSources: boolean;
  authorizationSignature: string;
  departmentIds: string[];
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
  if (departmentIds.length === 0) return "1 = 0";
  const column = columnSql(alias, "DEPT_ID");
  const clauses: string[] = [];
  for (let offset = 0; offset < departmentIds.length; offset += 500) {
    const chunk = departmentIds.slice(offset, offset + 500);
    binds.push(...chunk);
    clauses.push(`${column} IN (${chunk.map(() => "?").join(", ")})`);
  }
  return `(${clauses.join(" OR ")})`;
}

export function compileQuery(query: QuerySpec, access: HrAccess): QueryPlan {
  const dataset = accessibleDataset(access, query.dataset);
  const fields = [...new Set(query.fields ?? dataset.fields.map(({ id }) => id))];
  if (!fields.length) throw new QueryError("发布对象没有可查询字段。");
  const columns = fields.map((id) => {
    const field = accessibleField(dataset, id);
    return { id, label: field.label, dataType: field.dataType };
  });
  const alias = "S";
  const fieldSql = (id: string) => columnSql(alias, accessibleField(dataset, id).name);
  const projection = fields.map((id) => `${fieldSql(id)} AS ${quoteIdentifier(id)}`).join(", ");
  const binds: SqlValue[] = [];
  const hasDepartmentSources = dataset.scope === "department";
  const departmentIds = hasDepartmentSources ? [...new Set(access.departmentIds)].sort() : [];
  const conditions = [departmentFilter(dataset, alias, departmentIds, binds)];
  if (query.filter) conditions.push(compileFilter(query.filter, fieldSql, binds));

  const sortFields = new Map((query.orderBy ?? []).map(({ field, direction }) => [field, direction ?? "asc"]));
  const visibleFieldIds = new Set(dataset.fields.map(({ id }) => id));
  const stable = dataset.sortFields.length > 0 && dataset.sortFields.every((id) => visibleFieldIds.has(id));
  if (stable) {
    for (const key of dataset.sortFields) {
      if (!sortFields.has(key)) sortFields.set(key, "asc");
    }
  }
  let sql = `SELECT ${projection} FROM ${qualifiedName(dataset.schema, dataset.name)} ${quoteIdentifier(alias)}`;
  const where = conditions.filter(Boolean);
  if (where.length) sql += ` WHERE ${where.join(" AND ")}`;
  if (sortFields.size) {
    const sort = Array.from(sortFields, ([field, direction]) => `${fieldSql(field)} ${direction.toUpperCase()}`);
    sql += ` ORDER BY ${sort.join(", ")}`;
  }
  return {
    sql, binds, columns, stable, hasDepartmentSources, departmentIds,
    query: { ...query, fields },
    authorizationSignature: JSON.stringify([dataset.schema, dataset.name, dataset.scope]),
  };
}
