import { DatabaseSync } from 'node:sqlite';
import type { SqlDriver, SqlStatement, SqlValue } from '@yomorai/storage';

export interface NodeSqliteDriver extends SqlDriver {
  close(): void;
}

/**
 * `SqlDriver` on Node's built-in SQLite (no native dependency). Pass a file
 * path for a durable database (opened in WAL mode) or ':memory:'.
 */
export function nodeSqliteDriver(pathOrMemory: string): NodeSqliteDriver {
  const db = new DatabaseSync(pathOrMemory);
  if (pathOrMemory !== ':memory:' && pathOrMemory !== '') db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');

  const run = (sql: string, params: readonly SqlValue[] = []): { changes: number } => ({
    changes: Number(db.prepare(sql).run(...params).changes),
  });

  return {
    async run(sql, params) {
      return run(sql, params);
    },
    async all<T = Record<string, unknown>>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
      return db.prepare(sql).all(...params) as T[];
    },
    // The whole transaction runs synchronously, so nothing can interleave with it.
    async batch(statements: readonly SqlStatement[]) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => run(s.sql, s.params));
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close() {
      db.close();
    },
  };
}
