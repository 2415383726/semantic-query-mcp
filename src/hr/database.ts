import { randomUUID } from "node:crypto";
import dmdb from "dmdb";

export type DbRow = Record<string, unknown>;
export type SqlValue = string | number | boolean | null;

export interface Database {
  query(sql: string, binds?: readonly SqlValue[]): Promise<DbRow[]>;
  stream(sql: string, binds?: readonly SqlValue[]): AsyncIterable<DbRow>;
  close?(): Promise<void>;
}

export interface DamengOptions {
  host: string;
  port: number;
  user: string;
  password: string;
}

export function quoteIdentifier(value: string): string {
  return '"' + value.replaceAll('"', '""') + '"';
}

export function qualifiedName(schema: string, name: string): string {
  return [schema, name].map(quoteIdentifier).join(".");
}

export async function connectDameng(options: DamengOptions): Promise<Database> {
  // Keep DM DATE and TIMESTAMP values in database notation without a JS timezone conversion.
  if (!dmdb.fetchAsString.includes(dmdb.DATE)) dmdb.fetchAsString = [...dmdb.fetchAsString, dmdb.DATE];
  const host = options.host.includes(":") && !options.host.startsWith("[") ? `[${options.host}]` : options.host;
  const settings = new URLSearchParams({ user: options.user, password: options.password, connectTimeout: "10000", socketTimeout: "60000" });
  const connection: dmdb.PoolAttributes = {
    connectString: `dm://${host}:${options.port}?${settings}`,
    poolMin: 1,
    poolTimeout: 60,
    queueTimeout: 10_000,
    testOnBorrow: true,
    validationQuery: "SELECT 1 FROM DUAL",
  };
  const queryPool = await dmdb.createPool({ ...connection, poolAlias: randomUUID(), poolMax: 4 });
  let exportPool: dmdb.Pool;
  try {
    exportPool = await dmdb.createPool({ ...connection, poolAlias: randomUUID(), poolMax: 1 });
  } catch (error) {
    await queryPool.close();
    throw error;
  }

  return {
    async query(sql, binds = []) {
      const client = await queryPool.getConnection();
      try {
        const result = await client.execute<DbRow>(sql, [...binds], { outFormat: dmdb.OUT_FORMAT_OBJECT });
        return result.rows ?? [];
      } finally {
        await client.close();
      }
    },

    async *stream(sql, binds = []) {
      const client = await exportPool.getConnection();
      try {
        const result = await client.execute<DbRow>(sql, [...binds], {
          outFormat: dmdb.OUT_FORMAT_OBJECT,
          resultSet: true,
        });
        const rows = result.resultSet;
        if (!rows) return;
        try {
          for (;;) {
            const batch = await rows.getRows(128);
            if (batch.length === 0) break;
            yield* batch;
          }
        } finally {
          await rows.close();
        }
      } finally {
        await client.close();
      }
    },

    async close() {
      await Promise.all([queryPool.close(), exportPool.close()]);
    },
  };
}
