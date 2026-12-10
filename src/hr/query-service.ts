import { randomUUID } from "node:crypto";
import { compileQuery, QueryError } from "./query-compiler.js";
import type { PreparedQuery, QueryColumn, QueryPlan } from "./query-compiler.js";
import type { DbRow } from "./database.js";
import { queryInputSchema, querySchema } from "./query-schema.js";
import type { QueryInput, QuerySpec } from "./query-schema.js";
import type { HrService } from "./service.js";

const TTL_MS = 30 * 60_000;
const MAX_STORED_REFERENCES = 2_000;
const MAX_DATA_BYTES = 16 * 1024;
const DEFAULT_PAGE_SIZE = 20;

type JsonCell = string | number | boolean | null;
type ResultRow = Record<string, JsonCell>;

interface Entry<T> {
  employeeId: string;
  expiresAt: number;
  value: T;
}

class References<T> {
  readonly #entries = new Map<string, Entry<T>>();

  put(employeeId: string, value: T): string {
    const id = randomUUID();
    while (this.#entries.size >= MAX_STORED_REFERENCES) {
      const oldestKey = this.#entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.#entries.delete(oldestKey);
    }
    this.#entries.set(id, { employeeId, expiresAt: Date.now() + TTL_MS, value });
    return id;
  }

  require(employeeId: string, id: string): T {
    const entry = this.#entries.get(id);
    if (entry && entry.expiresAt <= Date.now()) this.#entries.delete(id);
    if (!entry || entry.expiresAt <= Date.now() || entry.employeeId !== employeeId) {
      throw new QueryError("查询引用或游标无效，可能已过期。请重新执行查询。");
    }
    return entry.value;
  }
}

interface Cursor {
  queryRef: string;
  offset: number;
  pageSize: number;
  scopeAndOrder: string;
}

export interface QueryResponse {
  queryRef: string;
  columns: QueryColumn[];
  rows?: ResultRow[];
  truncated?: boolean;
  nextCursor?: string;
  warning?: string;
}

function toJsonCell(value: unknown): JsonCell {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value.toString("base64");
  throw new QueryError("查询结果包含预览不支持的数据类型，请减少预览字段。");
}

function previewPage(plan: Pick<QueryPlan, "columns" | "columnAliases">, rawRows: DbRow[], pageSize: number) {
  const rows: ResultRow[] = [];
  let bytes = Buffer.byteLength(JSON.stringify({ columns: plan.columns, rows }), "utf8");
  for (const rawRow of rawRows.slice(0, pageSize)) {
    const row = Object.fromEntries(plan.columns.map(({ id }) => [
      id, toJsonCell(rawRow[plan.columnAliases[id] ?? id]),
    ]));
    bytes += Buffer.byteLength(JSON.stringify(row), "utf8") + (rows.length > 0 ? 1 : 0);
    if (bytes > MAX_DATA_BYTES) break;
    rows.push(row);
  }
  return { rows, truncated: rawRows.length > rows.length };
}

export class QueryService {
  readonly #references = new References<PreparedQuery>();
  readonly #cursors = new References<Cursor>();

  constructor(readonly hr: HrService) {}

  resolve(employeeId: string, queryRef: string): PreparedQuery {
    return structuredClone(this.#references.require(employeeId, queryRef));
  }

  async prepare(employeeId: string, input: QuerySpec | PreparedQuery): Promise<QueryPlan> {
    const prepared = "query" in input ? input : { query: input, pinnedFields: {} };
    const parsed = querySchema.safeParse(prepared.query);
    if (!parsed.success) throw new QueryError("查询条件格式不正确，请检查要查询的对象、字段与筛选条件。");
    return compileQuery(parsed.data, await this.hr.access(employeeId), prepared.pinnedFields);
  }

  async execute(employeeId: string, input: QueryInput): Promise<QueryResponse> {
    const parsed = queryInputSchema.safeParse(input);
    if (!parsed.success) throw new QueryError(parsed.error.issues[0]?.message ?? "查询参数格式不正确。");
    const cursor = input.cursor ? this.#cursors.require(employeeId, input.cursor) : undefined;
    const reference = input.queryRef ?? cursor?.queryRef;
    const prepared = input.query
      ? { query: input.query, pinnedFields: {} }
      : reference ? this.resolve(employeeId, reference) : undefined;
    if (!prepared) throw new QueryError("请提交有效的查询、查询引用或续页游标。");

    const plan = await this.prepare(employeeId, prepared);
    const scopeAndOrder = JSON.stringify([plan.sql, plan.departmentIds]);
    if (cursor && (!plan.stable || scopeAndOrder !== cursor.scopeAndOrder)) {
      throw new QueryError("部门权限或可用排序已变化，请从查询首页重新开始。");
    }

    if (input.validateOnly) {
      return { queryRef: this.#references.put(employeeId, plan.query), columns: plan.columns };
    }

    const pageSize = input.pageSize ?? cursor?.pageSize ?? DEFAULT_PAGE_SIZE;
    const offset = cursor?.offset ?? 0;
    const rawRows = await this.hr.database.query(
      `${plan.sql} LIMIT ${pageSize + 1} OFFSET ${offset}`,
      plan.binds,
    );
    const { rows, truncated } = previewPage(plan, rawRows, pageSize);
    const queryRef = reference ?? this.#references.put(employeeId, plan.query);
    const result = { queryRef, columns: plan.columns, rows, truncated };
    if (!truncated) return result;
    if (rows.length === 0) {
      return { ...result, warning: "单条结果超出预览大小上限，请减少预览字段或导出 Excel。" };
    }
    if (!plan.stable) {
      return { ...result, warning: "结果已截断，当前查询没有可用于稳定续页的排序。可缩小查询范围或导出 Excel。" };
    }
    return {
      ...result,
      nextCursor: this.#cursors.put(employeeId, {
        queryRef,
        offset: offset + rows.length,
        pageSize,
        scopeAndOrder,
      }),
    };
  }
}
