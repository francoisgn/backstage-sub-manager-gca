// Import boundary (ADR 0001): `-common` is isomorphic. It imports no Backstage backend or frontend package and none
// of the other packages of this plugin; only `@backstage/plugin-*-common` packages are allowed.
const boundary = require('../../scripts/eslint-import-boundary.cjs');

module.exports = boundary(__dirname, [
  '@gcp-backstage/backstage-plugin-gca-license-manager',
  '@gcp-backstage/backstage-plugin-gca-license-manager/**',
  '@gcp-backstage/backstage-plugin-gca-license-manager-backend',
  '@gcp-backstage/backstage-plugin-gca-license-manager-backend/**',
  '@gcp-backstage/backstage-plugin-gca-license-manager-node',
  '@gcp-backstage/backstage-plugin-gca-license-manager-node/**',
  '@backstage/backend-*',
  '@backstage/backend-*/**',
  '@backstage/plugin-*',
  '@backstage/plugin-*/**',
  '!@backstage/plugin-*-common',
  '!@backstage/plugin-*-common/**',
  '@backstage/plugin-*-backend',
  '@backstage/plugin-*-backend/**',
  '@backstage/plugin-*-node',
  '@backstage/plugin-*-node/**',
  '@backstage/core-*',
  '@backstage/core-*/**',
  '@backstage/frontend-*',
  '@backstage/frontend-*/**',
  '@backstage/plugin-*-react',
  '@backstage/plugin-*-react/**',
  'express',
  'express/**',
  'knex',
  'pg',
]);
