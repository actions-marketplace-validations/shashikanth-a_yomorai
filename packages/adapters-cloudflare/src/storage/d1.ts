import type { SqlDriver, SqlStatement, SqlValue } from '@yomorai/storage';

/**
 * The part of the D1 binding this driver uses, declared structurally so that
 * nothing here depends on the platform's type packages.
 */
export interface D1ResultLike<T = unknown> {
  results?: T[];
  meta?: { changes?: number };
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
  run(): Promise<D1ResultLike>;
}

export interface D1DatabaseLike {
  prepare(sql: string): D1PreparedStatementLike;
  /** Runs the statements in order as one transaction; a failure rolls all of them back. */
  batch(statements: D1PreparedStatementLike[]): Promise<D1ResultLike[]>;
}

/** `SqlDriver` on a D1 database (STORE-001). */
export function d1Driver(db: D1DatabaseLike): SqlDriver {
  const prepare = (sql: string, params: readonly SqlValue[] = []): D1PreparedStatementLike =>
    params.length > 0 ? db.prepare(sql).bind(...params) : db.prepare(sql);
  const changes = (result: D1ResultLike | undefined): { changes: number } => ({ changes: Number(result?.meta?.changes ?? 0) });

  return {
    async run(sql, params) {
      return changes(await prepare(sql, params).run());
    },
    async all<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T[]> {
      return (await prepare(sql, params).all<T>()).results ?? [];
    },
    async batch(statements: readonly SqlStatement[]) {
      if (statements.length === 0) return [];
      const results = await db.batch(statements.map((s) => prepare(s.sql, s.params)));
      return statements.map((_s, i) => changes(results[i]));
    },
  };
}
