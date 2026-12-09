// Import boundary (ADR 0001): the frontend never imports the backend, the node library or any Node-side Backstage
// package; it shares types and constants through the `-common` package.
const boundary = require('../../scripts/eslint-import-boundary.cjs');

module.exports = boundary(__dirname, [
  '@gcp-backstage/backstage-plugin-gca-license-manager-backend',
  '@gcp-backstage/backstage-plugin-gca-license-manager-backend/**',
  '@gcp-backstage/backstage-plugin-gca-license-manager-node',
  '@gcp-backstage/backstage-plugin-gca-license-manager-node/**',
  '@backstage/backend-*',
  '@backstage/backend-*/**',
  '@backstage/plugin-*-backend',
  '@backstage/plugin-*-backend/**',
  '@backstage/plugin-*-backend-module-*',
  '@backstage/plugin-*-backend-module-*/**',
  '@backstage/plugin-*-node',
  '@backstage/plugin-*-node/**',
  'knex',
  'pg',
]);
