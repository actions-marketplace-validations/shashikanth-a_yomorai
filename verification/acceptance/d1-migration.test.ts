import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SqlMetadataStore } from '@yomorai/storage';
import { MIGRATION_FILE, MIGRATION_TIMESTAMP, schemaSql } from '../../docs/scripts/d1-schema.ts';
import { nodeSqliteDriver } from '../../packages/adapters-node/src/storage/index.ts';

describe('D1 migration', () => {
  it('[DEPLOYOPS-005] the committed migration is generated from the storage migrations', () => {
    expect(readFileSync(MIGRATION_FILE, 'utf8')).toBe(schemaSql(MIGRATION_TIMESTAMP));
  });

  it('[DEPLOYOPS-005] a database migrated by wrangler with that file is up to date for the Worker', async () => {
    const driver = nodeSqliteDriver(':memory:');
    for (const statement of readFileSync(MIGRATION_FILE, 'utf8').split(/;\s*\n/).map((x) => x.replace(/^--.*$/gm, '').trim()).filter(Boolean)) {
      await driver.run(statement);
    }
    const store = new SqlMetadataStore(driver, { clock: { now: () => Date.now() } });
    expect(await store.schemaStatus()).toMatchObject({ upToDate: true });
  });

  it('[DEPLOYOPS-002] wrangler is pointed at the migrations directory', () => {
    const wrangler = readFileSync(fileURLToPath(new URL('../../apps/worker/wrangler.jsonc', import.meta.url)), 'utf8');
    expect(wrangler).toMatch(/"migrations_dir":\s*"migrations"/);
  });
});
