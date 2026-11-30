/**
 * The smallest SQL surface the metadata store needs. SQLite dialect only: the
 * same statements run on Cloudflare D1 and on a local SQLite file (STORE-001).
 */
export type SqlValue = string | number | null;

export interface SqlStatement {
  sql: string;
  params?: readonly SqlValue[];
}

export interface SqlDriver {
  /** Execute one statement; `changes` is the number of rows it inserted, updated or deleted. */
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number }>;
  /** Execute one query and return every row. */
  all<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  /**
   * Execute the statements in order inside one transaction: either all of
   * them take effect or none does. Returns the change count of each statement.
   */
  batch(statements: readonly SqlStatement[]): Promise<{ changes: number }[]>;
}
