import { resolvePackagePath } from '@backstage/backend-plugin-api';
import { Knex } from 'knex';

/** Knex migrations of the plugin (shipped in the package `files`). */
export const MIGRATIONS_DIRECTORY = resolvePackagePath(
  '@gcp-backstage/backstage-plugin-gca-license-manager-backend',
  'migrations',
);

/** Runs the pending migrations; called on start (SUITE.md §3). */
export async function applyMigrations(knex: Knex): Promise<void> {
  await knex.migrate.latest({
    directory: MIGRATIONS_DIRECTORY,
    loadExtensions: ['.js'],
  });
}
