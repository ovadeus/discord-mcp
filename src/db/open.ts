import { createPostgresAdapter, createSqliteAdapter, resolveDatabaseUrl } from "./adapter.js";
import { SqlStore } from "./store.js";

export async function openStore(databaseUrl: string): Promise<SqlStore> {
  const target = resolveDatabaseUrl(databaseUrl);
  const adapter = target.kind === "postgres" ? createPostgresAdapter(target.url) : createSqliteAdapter(target.path);
  const store = new SqlStore(adapter);
  await store.migrate();
  return store;
}

export { resolveDatabaseUrl };
