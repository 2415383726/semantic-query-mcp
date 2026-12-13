import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SqlValue } from "./database.js";
import { mapPlanRows } from "./query-compiler.js";
import { ExportContentError, MAX_EXCEL_ROWS, writeExportWorkbook } from "./xlsx-export.js";
import type { ExportColumn } from "./xlsx-export.js";

const LEASE_MS = 2 * 60_000;
const MAINTENANCE_MS = 30_000;
const DOWNLOAD_TTL_MS = 15 * 60_000;
const ERROR_TTL_MS = 24 * 60 * 60_000;
const DOWNLOAD_PATH = "exports/";
export const EXPORT_DOWNLOAD_ROUTE = "/exports/:exportId";

interface ExportPlan {
  sql: string;
  binds: readonly SqlValue[];
  columns: readonly ExportColumn[];
  columnAliases?: Record<string, string>;
  query: unknown;
  departmentIds: readonly string[];
  hasDepartmentSources: boolean;
  authorizationSignature: string;
}

interface ExportOptions<Query> {
  stateDir: string;
  publicBaseUrl: string;
  queries: {
    resolve(employeeId: string, queryRef: string): Query;
    prepare(employeeId: string, query: Query): Promise<ExportPlan>;
  };
  database: {
    stream(sql: string, binds: readonly SqlValue[]): AsyncIterable<Record<string, unknown>>;
  };
  now?: () => number;
}

export type ExportStatus =
  | { exportId: string; status: "queued" | "running" }
  | { exportId: string; status: "failed"; message: string }
  | { exportId: string; status: "completed"; rows: number; downloadUrl: string; expiresAt: string };

interface ExportJob {
  exportId: string;
  employeeId: string;
  queryJson: string;
  status: ExportStatus["status"];
  attempt: string | null;
  rows: number | null;
  expiresAt: number | null;
  departmentIdsJson: string | null;
  signature: string | null;
  columnIdsJson: string | null;
  message: string | null;
}

export class ExportAccessError extends Error {
  constructor(readonly status: 403 | 404, message: string) {
    super(message);
  }
}

function notFound(): ExportAccessError {
  return new ExportAccessError(404, "导出任务或文件不存在、已过期，或不属于当前工号。");
}

function changedPermissions(): ExportAccessError {
  return new ExportAccessError(403, "当前权限已变化，请重新发起导出。");
}

export function parseExportBaseUrl(value: string): URL {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("HR_PUBLIC_BASE_URL must be an HTTP(S) base URL without credentials, query or fragment");
  }
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url;
}

export class ExportService<Query> {
  readonly #state: DatabaseSync;
  readonly #files: string;
  readonly #baseUrl: URL;
  readonly #options: ExportOptions<Query>;
  readonly #now: () => number;
  readonly #maintenance: NodeJS.Timeout;
  #active?: Promise<void>;
  #scheduleRequested = false;
  #closed = false;

  constructor(options: ExportOptions<Query>) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#baseUrl = parseExportBaseUrl(options.publicBaseUrl);

    this.#files = resolve(options.stateDir, "export-files");
    mkdirSync(this.#files, { recursive: true, mode: 0o700 });
    this.#state = new DatabaseSync(join(resolve(options.stateDir), "exports.sqlite"));
    this.#state.exec(`
      PRAGMA busy_timeout=3000;
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS hr_export (
        exportId TEXT PRIMARY KEY,
        employeeId TEXT NOT NULL,
        queryJson TEXT NOT NULL,
        status TEXT NOT NULL,
        createdAt INTEGER NOT NULL,
        attempt TEXT,
        leaseUntil INTEGER,
        rows INTEGER,
        expiresAt INTEGER,
        departmentIdsJson TEXT,
        signature TEXT,
        columnIdsJson TEXT,
        message TEXT
      );
      CREATE INDEX IF NOT EXISTS hr_export_queue ON hr_export (status, createdAt);
    `);
    this.#state.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS export_requests (
        employeeId TEXT NOT NULL, requestId TEXT NOT NULL,
        exportId TEXT NOT NULL REFERENCES hr_export(exportId) ON DELETE CASCADE,
        PRIMARY KEY(employeeId, requestId)
      );`);
    this.#maintenance = setInterval(() => this.#schedule(), MAINTENANCE_MS);
    this.#maintenance.unref();
    this.#schedule();
  }

  enqueue(employeeId: string, queryRef: string, requestId?: string): ExportStatus {
    const query = this.#options.queries.resolve(employeeId, queryRef);
    const exportId = randomUUID();
    const json = JSON.stringify(query);
    this.#state.exec("BEGIN IMMEDIATE");
    try {
      if (requestId) {
        const previous = this.#state.prepare(`SELECT j.exportId, j.queryJson FROM export_requests r
          JOIN hr_export j ON j.exportId=r.exportId WHERE r.employeeId=? AND r.requestId=?`).get(employeeId, requestId);
        if (previous) {
          if (previous.queryJson !== json) throw new ExportAccessError(403, "该 requestId 已用于不同查询，请换用新的标识。");
          this.#state.exec("COMMIT");
          return {exportId: String(previous.exportId), status:"queued"};
        }
      }
      this.#state.prepare(`INSERT INTO hr_export (exportId, employeeId, queryJson, status, createdAt)
        VALUES (?, ?, ?, 'queued', ?)`).run(exportId, employeeId, json, this.#now());
      if (requestId) this.#state.prepare("INSERT INTO export_requests VALUES (?, ?, ?)").run(employeeId, requestId, exportId);
      this.#state.exec("COMMIT");
    } catch (error) {
      this.#state.exec("ROLLBACK");
      throw error;
    }
    this.#schedule();
    return { exportId, status: "queued" };
  }

  async status(employeeId: string, exportId: string): Promise<ExportStatus> {
    const job = this.#get(employeeId, exportId);
    if (job.status === "queued" || job.status === "running") return { exportId, status: job.status };
    if (job.status === "failed") return { exportId, status: "failed", message: job.message ?? "生成 Excel 失败。" };

    await this.#authorizeCompleted(job);
    return {
      exportId,
      status: "completed",
      rows: job.rows!,
      expiresAt: new Date(job.expiresAt!).toISOString(),
      downloadUrl: new URL(DOWNLOAD_PATH + exportId, this.#baseUrl).href,
    };
  }

  async downloadPath(exportId: string): Promise<string> {
    const job = this.#getByExportId(exportId);
    if (job.status !== "completed" || !job.attempt) throw notFound();
    const file = this.#path(job.exportId, job.attempt);
    if (!existsSync(file)) throw notFound();
    return file;
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#maintenance);
    await this.#active;
    this.#state.close();
  }

  #get(employeeId: string, exportId: string): ExportJob {
    const job = this.#state.prepare("SELECT * FROM hr_export WHERE exportId=? AND employeeId=?")
      .get(exportId, employeeId) as unknown as ExportJob | undefined;
    if (!job || (job.expiresAt !== null && job.expiresAt <= this.#now())) throw notFound();
    return job;
  }

  #getByExportId(exportId: string): ExportJob {
    const job = this.#state.prepare("SELECT * FROM hr_export WHERE exportId=?")
      .get(exportId) as unknown as ExportJob | undefined;
    if (!job || (job.expiresAt !== null && job.expiresAt <= this.#now())) throw notFound();
    return job;
  }

  async #authorizeCompleted(job: ExportJob): Promise<void> {
    let current: ExportPlan;
    try {
      current = await this.#options.queries.prepare(job.employeeId, JSON.parse(job.queryJson) as Query);
    } catch {
      throw changedPermissions();
    }

    const departments = new Set(current.departmentIds);
    const usedDepartments = JSON.parse(job.departmentIdsJson ?? "[]") as string[];
    if (
      current.authorizationSignature !== job.signature ||
      JSON.stringify(current.columns.map(({ id }) => id)) !== job.columnIdsJson ||
      !usedDepartments.every((department) => departments.has(department))
    ) {
      throw changedPermissions();
    }
    if (job.expiresAt! <= this.#now() || !existsSync(this.#path(job.exportId, job.attempt!))) throw notFound();
  }

  #path(exportId: string, attempt: string): string {
    return join(this.#files, `${exportId}-${attempt}.xlsx`);
  }

  #schedule(): void {
    if (this.#closed) return;
    if (this.#active) {
      this.#scheduleRequested = true;
      return;
    }
    this.#active = new Promise<void>((ready) => setImmediate(ready))
      .then(() => this.#runQueue())
      .catch(() => console.error("Excel export queue maintenance failed"))
      .finally(() => {
        this.#active = undefined;
        if (this.#scheduleRequested) {
          this.#scheduleRequested = false;
          this.#schedule();
        }
      });
  }

  async #runQueue(): Promise<void> {
    const expired = this.#state.prepare("DELETE FROM hr_export WHERE expiresAt <= ? RETURNING exportId, attempt")
      .all(this.#now()) as unknown as Array<Pick<ExportJob, "exportId" | "attempt">>;
    for (const job of expired) {
      if (job.attempt) rmSync(this.#path(job.exportId, job.attempt), { force: true });
    }

    while (!this.#closed) {
      const now = this.#now();
      const attempt = randomUUID();
      const next = this.#state.prepare(`
        SELECT exportId, attempt FROM hr_export
        WHERE status='queued' OR (status='running' AND leaseUntil <= ?)
        ORDER BY createdAt, rowid LIMIT 1
      `).get(now) as unknown as Pick<ExportJob, "exportId" | "attempt"> | undefined;
      if (!next) break;

      const job = this.#state.prepare(`
        UPDATE hr_export SET status='running', attempt=?, leaseUntil=?
        WHERE exportId=? AND (status='queued' OR (status='running' AND leaseUntil <= ?))
        RETURNING *
      `).get(attempt, now + LEASE_MS, next.exportId, now) as unknown as ExportJob | undefined;
      if (!job) continue;
      if (next.attempt) {
        const stalePath = this.#path(next.exportId, next.attempt);
        rmSync(stalePath, { force: true });
        rmSync(stalePath + ".part", { force: true });
      }
      await this.#generate(job, attempt);
    }
  }

  async #generate(job: ExportJob, attempt: string): Promise<void> {
    const { exportId } = job;
    const finalPath = this.#path(exportId, attempt);
    const partPath = finalPath + ".part";
    const renew = setInterval(() => {
      try {
        this.#state.prepare("UPDATE hr_export SET leaseUntil=? WHERE exportId=? AND attempt=?")
          .run(this.#now() + LEASE_MS, exportId, attempt);
      } catch {
        console.error("Excel export lease renewal failed");
      }
    }, MAINTENANCE_MS);
    renew.unref();
    try {
      let plan: ExportPlan;
      try {
        plan = await this.#options.queries.prepare(job.employeeId, JSON.parse(job.queryJson) as Query);
      } catch {
        throw new ExportContentError("原查询或权限已变化，请重新查询后发起导出。");
      }
      const rows = this.#options.database.stream(`${plan.sql} LIMIT ${MAX_EXCEL_ROWS + 1}`, plan.binds);
      const count = await writeExportWorkbook(partPath, plan.columns, mapPlanRows(rows, plan));
      renameSync(partPath, finalPath);
      const result = this.#state.prepare(`
        UPDATE hr_export
        SET status='completed', rows=?, expiresAt=?, queryJson=?, departmentIdsJson=?,
            signature=?, columnIdsJson=?, leaseUntil=NULL
        WHERE exportId=? AND attempt=?
      `).run(
        count, this.#now() + DOWNLOAD_TTL_MS, JSON.stringify(plan.query), JSON.stringify(plan.departmentIds),
        plan.authorizationSignature, JSON.stringify(plan.columns.map(({ id }) => id)), exportId, attempt,
      );
      if (result.changes === 0) rmSync(finalPath, { force: true });
    } catch (error) {
      rmSync(partPath, { force: true });
      rmSync(finalPath, { force: true });
      this.#state.prepare(`
        UPDATE hr_export SET status='failed', message=?, expiresAt=?, leaseUntil=NULL WHERE exportId=? AND attempt=?
      `).run(
        error instanceof ExportContentError ? error.message : "生成 Excel 失败，请稍后重试。",
        this.#now() + ERROR_TTL_MS, exportId, attempt,
      );
    } finally {
      clearInterval(renew);
    }
  }
}

export function createExportService<Query>(options: ExportOptions<Query>): ExportService<Query> {
  return new ExportService(options);
}
