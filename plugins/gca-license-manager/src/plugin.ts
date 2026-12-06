import { createFrontendPlugin } from '@backstage/frontend-plugin-api';
import { createPlugin } from '@backstage/core-plugin-api';
import { GCA_LICENSE_MANAGER_PLUGIN_ID } from '@belayline/backstage-plugin-gca-license-manager-common';

/**
 * Frontend plugin of the GCA license manager (new frontend system).
 *
 * @public
 */
export const gcaLicenseManagerPlugin = createFrontendPlugin({
  pluginId: GCA_LICENSE_MANAGER_PLUGIN_ID,
  info: { packageJson: () => import('../package.json') },
  extensions: [],
});

/**
 * Legacy frontend system export of the same plugin (SUITE.md §3), for apps not yet on the new frontend system.
 *
 * @public
 */
export const gcaLicenseManagerLegacyPlugin = createPlugin({
  id: GCA_LICENSE_MANAGER_PLUGIN_ID,
});
