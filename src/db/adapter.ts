import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";
import type { SqlValue } from "./rows.js";

export interface SqlAdapter {
  readonly dialect: "sqlite" | "postgres";
  exec(sql: string): Promise<void>;
  all(sql: string, params?: SqlValue[]): Promise<Record<string, unknown>[]>;
  get(sql: string, params?: SqlValue[]): Promise<Record<string, unknown> | undefined>;
  run(sql: string, params?: SqlValue[]): Promise<void>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function createSqliteAdapter(filename: string): SqlAdapter {
  if (filename !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  }
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  if (filename !== ":memory:") db.exec("PRAGMA journal_mode = WAL");

  const bind = (params?: SqlValue[]) => params ?? [];
  return {
    dialect: "sqlite",
    async exec(sql) {
      db.exec(sql);
    },
    async all(sql, params) {
      return db.prepare(sql).all(...bind(params)) as Record<string, unknown>[];
    },
    async get(sql, params) {
      const row = db.prepare(sql).get(...bind(params));
      return row as Record<string, unknown> | undefined;
    },
    async run(sql, params) {
      db.prepare(sql).run(...bind(params));
    },
    async transaction(fn) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = await fn();
        db.exec("COMMIT");
        return result;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
    async close() {
      db.close();
    },
  };
}

export function createPostgresAdapter(connectionString: string): SqlAdapter {
  const pool = new pg.Pool({
    connectionString,
    max: 4,
    application_name: "discord-mcp",
  });
  let client: pg.PoolClient | null = null;

  const query = async (sql: string, params: SqlValue[] = []) => {
    const text = toPostgres(sql);
    const runner = client ?? pool;
    return runner.query(text, params);
  };

  return {
    dialect: "postgres",
    async exec(sql) {
      await query(sql);
    },
    async all(sql, params) {
      const result = await query(sql, params);
      return result.rows as Record<string, unknown>[];
    },
    async get(sql, params) {
      const result = await query(sql, params);
      return (result.rows[0] as Record<string, unknown> | undefined) ?? undefined;
    },
    async run(sql, params) {
      await query(sql, params);
    },
    async transaction(fn) {
      const held = await pool.connect();
      client = held;
      try {
        await held.query("BEGIN");
        const result = await fn();
        await held.query("COMMIT");
        return result;
      } catch (err) {
        await held.query("ROLLBACK");
        throw err;
      } finally {
        client = null;
        held.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

function toPostgres(sql: string): string {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

export function resolveDatabaseUrl(input: string): { kind: "sqlite"; path: string } | { kind: "postgres"; url: string } {
  const value = input.trim();
  if (value.startsWith("postgres://") || value.startsWith("postgresql://")) {
    return { kind: "postgres", url: value };
  }
  if (value === ":memory:" || value === "file::memory:" || value === "sqlite::memory:") {
    return { kind: "sqlite", path: ":memory:" };
  }
  let file = value;
  if (file.startsWith("sqlite:")) file = file.slice("sqlite:".length);
  if (file.startsWith("file:")) {
    file = file.slice("file:".length);
    if (file.startsWith("//")) {
      const rest = file.slice(2);
      const slash = rest.indexOf("/");
      file = slash === -1 ? rest : rest.slice(slash);
    }
  }
  if (!file) throw new Error(`Could not read a SQLite path from DATABASE_URL (${input})`);
  return { kind: "sqlite", path: file };
}
