import { mockServices, startTestBackend } from '@backstage/backend-test-utils';
import knexFactory from 'knex';
import { gcaLicenseManagerPlugin } from '../plugin';
import {
  createTestDatabase,
  describeWithDatabase,
} from '../__testUtils__/testDatabase';

// SUITE.md §3: PostgreSQL 16 through coreServices.database, migrations on start; SQLite is never a target.
describeWithDatabase('database on start', () => {
  it('runs the migrations on start', async () => {
    const db = await createTestDatabase();
    try {
      await startTestBackend({
        features: [
          gcaLicenseManagerPlugin,
          mockServices.database.factory({ knex: db.knex }),
          // The jobs are tested on their own; here only the start matters.
          mockServices.scheduler.factory({ skipTaskRunOnStartup: true }),
        ],
      });
      expect(await db.knex.schema.hasTable('license_assignments')).toBe(true);
    } finally {
      await db.drop();
    }
  });
});

describe('database on start (no PostgreSQL)', () => {
  it('refuses SQLite', async () => {
    const sqlite = knexFactory({
      client: 'better-sqlite3',
      connection: ':memory:',
      useNullAsDefault: true,
    });
    try {
      await expect(
        startTestBackend({
          features: [
            gcaLicenseManagerPlugin,
            mockServices.database.factory({ knex: sqlite }),
          ],
        }),
      ).rejects.toThrow(/needs PostgreSQL/);
    } finally {
      await sqlite.destroy();
    }
  });
});
