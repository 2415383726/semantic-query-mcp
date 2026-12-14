import { createHash, randomUUID } from "node:crypto";
import { compileQuery, QueryError } from "./query-compiler.js";
import type { PreparedQuery, QueryColumn, QueryPlan } from "./query-compiler.js";
import type { DbRow } from "./database.js";
import { queryInputSchema, querySchema } from "./query-schema.js";
import type { QueryInput, QuerySpec } from "./query-schema.js";
import { resolveIntent, suggestIntentValues } from "./intent.js";
import type { DatabaseSync } from "node:sqlite";
import type { HrAccess, HrService } from "./service.js";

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

  constructor(private kind: string, private db?: DatabaseSync) {
    db?.exec(`CREATE TABLE IF NOT EXISTS hr_references (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, employee TEXT NOT NULL, expires INTEGER NOT NULL, payload TEXT NOT NULL
    ); CREATE INDEX IF NOT EXISTS hr_reference_expiry ON hr_references(kind, expires);`);
  }

  put(employeeId: string, value: T): string {
    const id = randomUUID();
    if (this.db) {
      this.db.prepare("DELETE FROM hr_references WHERE expires <= ?").run(Date.now());
      this.db.prepare("INSERT INTO hr_references VALUES (?, ?, ?, ?, ?)").run(
        id, this.kind, employeeId, Date.now() + TTL_MS, JSON.stringify(value));
      this.db.prepare(`DELETE FROM hr_references WHERE id IN (SELECT id FROM hr_references
        WHERE kind=? ORDER BY expires DESC, rowid DESC LIMIT -1 OFFSET ?)`).run(this.kind, MAX_STORED_REFERENCES);
      return id;
    }
    while (this.#entries.size >= MAX_STORED_REFERENCES) {
      const oldestKey = this.#entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.#entries.delete(oldestKey);
    }
    this.#entries.set(id, { employeeId, expiresAt: Date.now() + TTL_MS, value });
    return id;
  }

  require(employeeId: string, id: string): T {
    if (this.db) {
      const row = this.db.prepare("SELECT payload FROM hr_references WHERE id=? AND kind=? AND employee=? AND expires>?")
        .get(id, this.kind, employeeId, Date.now());
      if (row) return JSON.parse(String(row.payload)) as T;
    }
    const entry = this.#entries.get(id);
    if (entry && entry.expiresAt <= Date.now()) this.#entries.delete(id);
    if (!entry || entry.expiresAt <= Date.now() || entry.employeeId !== employeeId) {
      throw new QueryError("查询引用或游标无效，可能已过期。请重新执行查询。", "INVALID_REFERENCE");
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
  suggestion?: Awaited<ReturnType<typeof suggestIntentValues>>;
  basis: QueryPlan["basis"];
  recommendedDisplay: "table" | "line" | "bar";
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

export function recommendedDisplay(query: QuerySpec): QueryResponse["recommendedDisplay"] {
  if (query.groupBy?.length !== 1 || query.aggregations?.length !== 1) return "table";
  return query.groupBy[0]?.bucket ? "line" : "bar";
}

export class QueryService {
  readonly #references: References<PreparedQuery>;
  readonly #cursors: References<Cursor>;

  constructor(readonly hr: HrService) {
    this.#references = new References("query", hr.catalog?.database);
    this.#cursors = new References("cursor", hr.catalog?.database);
  }

  resolve(employeeId: string, queryRef: string): PreparedQuery {
    return structuredClone(this.#references.require(employeeId, queryRef));
  }

  async prepare(employeeId: string, input: QuerySpec | PreparedQuery): Promise<QueryPlan> {
    return this.compile(await this.hr.access(employeeId), "query" in input ? input : { query: input, pinnedFields: {} });
  }

  private compile(access: HrAccess, prepared: PreparedQuery) {
    const parsed = querySchema.safeParse(prepared.query);
    if (!parsed.success) throw new QueryError("查询条件格式不正确，请检查要查询的对象、字段与筛选条件。");
    const plan = compileQuery(parsed.data, access, prepared.pinnedFields);
    if (prepared.definitions && prepared.definitions !== plan.query.definitions) {
      throw new QueryError("指标、对象或联查关系已变化，请重新查询。", "DEFINITION_CHANGED");
    }
    return plan;
  }

  async execute(employeeId: string, input: QueryInput): Promise<QueryResponse> {
    const parsed = queryInputSchema.safeParse(input);
    if (!parsed.success) throw new QueryError(parsed.error.issues[0]?.message ?? "查询参数格式不正确。");
    input = parsed.data;
    const cursor = input.cursor ? this.#cursors.require(employeeId, input.cursor) : undefined;
    let reference = input.queryRef ?? cursor?.queryRef;
    const saved = reference && this.resolve(employeeId, reference);
    const access = await this.hr.access(employeeId);
    const requested = input.query?.dataset;
    if (input.query && requested && !access.datasets.some(d => d.id === requested)) {
      const name = requested.toLowerCase();
      const matches = access.datasets.filter(d => d.id.toLowerCase() === name);
      if (matches.length > 1) throw new QueryError("对象标识有多个大小写匹配，请提供准确标识。", "AMBIGUOUS_NAME",
        { path: "query.dataset", choices: matches.slice(0, 3).map(d => d.id) });
      if (matches.length === 1) input.query.dataset = matches[0]!.id;
    }
    const prepared = saved || {
      query: input.intent ? resolveIntent(input.intent, access) : input.query!, pinnedFields: {},
    };
    if (input.refine) {
      const { addFilter, orderBy } = input.refine;
      const q = prepared.query;
      if (addFilter) {
        if (!q.filter) q.filter = addFilter;
        else if ("filters" in q.filter && q.filter.op === "and") q.filter.filters.push(addFilter);
        else q.filter = { op: "and", filters: [q.filter, addFilter] };
      }
      if (orderBy) q.orderBy = orderBy;
      reference = undefined;
    }
    const plan = this.compile(access, prepared);
    const info = { columns: plan.columns, basis: plan.basis, recommendedDisplay: recommendedDisplay(plan.query.query),
      warning: plan.warnings.join(" ") || undefined };
    const scopeAndOrder = createHash("sha256").update(JSON.stringify([plan.sql, plan.departmentIds])).digest("hex");
    if (cursor && (!plan.stable || scopeAndOrder !== cursor.scopeAndOrder)) {
      throw new QueryError("部门权限或可用排序已变化，请从查询首页重新开始。");
    }

    if (input.validateOnly) {
      return { queryRef: this.#references.put(employeeId, plan.query), ...info };
    }

    const pageSize = input.pageSize ?? cursor?.pageSize ?? DEFAULT_PAGE_SIZE;
    const offset = cursor?.offset ?? 0;
    const rawRows = await this.hr.database.query(
      `${plan.sql} LIMIT ${pageSize + 1} OFFSET ${offset}`,
      plan.binds,
    );
    const { rows, truncated } = previewPage(plan, rawRows, pageSize);
    const queryRef = reference ?? this.#references.put(employeeId, plan.query);
    const result = { queryRef, ...info, rows, truncated };
    if (!rawRows.length && input.intent?.filters) {
      try {
        const suggestion = await suggestIntentValues(this.hr, access, plan.query.query);
        if (suggestion) return { ...result, suggestion };
      } catch {
        // Optional lookup must not turn a successful empty page into a failed query.
        if (process.env.HR_TOOL_LOG === "1") console.info(JSON.stringify({ failure: "SUGGESTION_UNAVAILABLE" }));
      }
    }
    if (!truncated) return result;
    if (rows.length === 0) {
      return { ...result, warning: (info.warning ?? "") + "单条结果超出预览大小上限，请减少预览字段或导出 Excel。" };
    }
    if (!plan.stable) {
      return { ...result, warning: (info.warning ?? "") + "结果已截断，当前查询没有可用于稳定续页的排序。可缩小查询范围或导出 Excel。" };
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
