import { mockServices } from '@backstage/backend-test-utils';
import { Knex } from 'knex';

/** A database service for tests that do not touch the database: no client call, migrations skipped. */
export const noDatabase = () =>
  mockServices.database.mock({
    getClient: async () => ({} as Knex),
    migrations: { skip: true },
  }).factory;
