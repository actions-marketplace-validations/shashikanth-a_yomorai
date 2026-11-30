/**
 * Synchronous key-value storage, as a Durable Object with SQLite storage
 * provides it. Because reads and writes are synchronous, a coordinator
 * transition and the writes that record it happen in one turn with nothing
 * in between, and the platform commits them together.
 */
export interface SyncKv {
  get(key: string): string | null;
  put(key: string, value: string): void;
  delete(key: string): void;
  /** Entries whose key starts with `prefix`, in key order. */
  list(prefix: string): [string, string][];
}

/** The synchronous SQL API of a SQLite-backed Durable Object (`ctx.storage.sql`), declared structurally. */
export interface SqlStorageLike {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}

/**
 * `SyncKv` on `ctx.storage.sql`.
 * https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
 */
export function sqlKv(sql: SqlStorageLike, table = 'yomorai_kv'): SyncKv {
  if (!/^[a-z_]+$/.test(table)) throw new Error('invalid table name');
  sql.exec(`CREATE TABLE IF NOT EXISTS ${table} (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID`);
  return {
    get(key) {
      const row = sql.exec(`SELECT value FROM ${table} WHERE key = ?`, key).toArray()[0];
      return row ? String(row.value) : null;
    },
    put(key, value) {
      sql.exec(`INSERT INTO ${table} (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, key, value);
    },
    delete(key) {
      sql.exec(`DELETE FROM ${table} WHERE key = ?`, key);
    },
    list(prefix) {
      // The upper bound is the prefix followed by the highest code point, so LIKE wildcards in keys cannot matter.
      return sql
        .exec(`SELECT key, value FROM ${table} WHERE key >= ? AND key < ? ORDER BY key`, prefix, prefix + '\u{10FFFF}')
        .toArray()
        .map((row) => [String(row.key), String(row.value)]);
    },
  };
}

/** `SyncKv` on a map. The map is the "disk": hand the same map to a new object to model a restart. */
export function memoryKv(disk: Map<string, string> = new Map()): SyncKv {
  return {
    get: (key) => disk.get(key) ?? null,
    put: (key, value) => void disk.set(key, value),
    delete: (key) => void disk.delete(key),
    list: (prefix) => [...disk.entries()].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  };
}
