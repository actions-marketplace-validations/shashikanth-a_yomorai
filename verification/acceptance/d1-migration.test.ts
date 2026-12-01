import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SqlMetadataStore } from '@yomorai/storage';
import { MIGRATIONS_DIR, MIGRATION_TIMESTAMP, migrationFiles, schemaSql } from '../../docs/scripts/d1-schema.ts';
import { nodeSqliteDriver } from '../../packages/adapters-node/src/storage/index.ts';

const statementsOf = (sql: string): string[] =>
  sql
    .split(/;\s*\n/)
    .map((x) => x.replace(/^--.*$/gm, '').trim())
    .filter(Boolean);

/** What `wrangler d1 migrations apply` does: every .sql file in the directory, in name order. */
const committedFiles = (): string[] =>
  readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

async function migrate(files: string[]) {
  const driver = nodeSqliteDriver(':memory:');
  for (const file of files) {
    for (const statement of statementsOf(readFileSync(MIGRATIONS_DIR + file, 'utf8'))) await driver.run(statement);
  }
  return driver;
}

const schemaOf = async (driver: ReturnType<typeof nodeSqliteDriver>) =>
  driver.all<{ type: string; name: string; sql: string | null }>("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name");

describe('D1 migration', () => {
  it('[DEPLOYOPS-005] the committed migrations are generated from the storage migrations, one file per schema version', () => {
    const expected = migrationFiles(MIGRATION_TIMESTAMP);
    expect(committedFiles()).toEqual(expected.map((f) => f.name));
    for (const f of expected) expect(readFileSync(f.path, 'utf8')).toBe(f.sql);
  });

  it('[DEPLOYOPS-005] a database migrated by wrangler with those files is up to date for the Worker', async () => {
    const driver = await migrate(committedFiles());
    const store = new SqlMetadataStore(driver, { clock: { now: () => Date.now() } });
    expect(await store.schemaStatus()).toMatchObject({ upToDate: true });
  });

  it('[DEPLOYOPS-005] a database at version 1 is upgraded by the later files alone, to the same schema as an empty one', async () => {
    const [first, ...rest] = committedFiles();
    const upgraded = await migrate([first!]);
    expect((await upgraded.all<{ v: number }>('SELECT MAX(version) AS v FROM schema_version'))[0]!.v).toBe(1);
    for (const file of rest) for (const statement of statementsOf(readFileSync(MIGRATIONS_DIR + file, 'utf8'))) await upgraded.run(statement);
    const fresh = nodeSqliteDriver(':memory:');
    for (const statement of statementsOf(schemaSql(MIGRATION_TIMESTAMP))) await fresh.run(statement);
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(fresh));
    expect(await upgraded.all('SELECT * FROM schema_version ORDER BY version')).toEqual(await fresh.all('SELECT * FROM schema_version ORDER BY version'));
  });

  it('[DEPLOYOPS-002] wrangler is pointed at the migrations directory', () => {
    const wrangler = readFileSync(fileURLToPath(new URL('../../apps/worker/wrangler.jsonc', import.meta.url)), 'utf8');
    expect(wrangler).toMatch(/"migrations_dir":\s*"migrations"/);
  });
});
