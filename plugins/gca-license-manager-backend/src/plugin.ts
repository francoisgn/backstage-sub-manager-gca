import {
  coreServices,
  createBackendPlugin,
} from '@backstage/backend-plugin-api';
import {
  GCA_LICENSE_MANAGER_PLUGIN_ID,
  gcaLicenseManagerPermissions,
} from '@belayline/backstage-plugin-gca-license-manager-common';
import Router from 'express-promise-router';

/**
 * Backend plugin of the GCA license manager (New Backend System, ADR 0001).
 *
 * @public
 */
export const gcaLicenseManagerPlugin = createBackendPlugin({
  pluginId: GCA_LICENSE_MANAGER_PLUGIN_ID,
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        logger: coreServices.logger,
        permissionsRegistry: coreServices.permissionsRegistry,
      },
      async init({ httpRouter, logger, permissionsRegistry }) {
        permissionsRegistry.addPermissions(gcaLicenseManagerPermissions);
        const router = Router();
        // SUITE.md §5: `GET /v1/health` is public.
        router.get('/v1/health', (_req, res) => {
          res.json({ status: 'ok' });
        });
        httpRouter.use(router);
        httpRouter.addAuthPolicy({
          path: '/v1/health',
          allow: 'unauthenticated',
        });
        logger.info('gca-license-manager backend started');
      },
    });
  },
});
