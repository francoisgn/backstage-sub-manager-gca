import {
  coreServices,
  createBackendPlugin,
} from '@backstage/backend-plugin-api';
import {
  GCA_LICENSE_MANAGER_CONFIG_ROOT,
  GCA_LICENSE_MANAGER_PLUGIN_ID,
  gcaLicenseManagerPermissions,
  readGcaConfig,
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
        config: coreServices.rootConfig,
      },
      async init({ httpRouter, logger, permissionsRegistry, config }) {
        const settings = readGcaConfig(
          config.getOptional(GCA_LICENSE_MANAGER_CONFIG_ROOT),
          {
            production: process.env.NODE_ENV === 'production',
          },
        );
        for (const issue of settings.issues) {
          // The key and the rule only: a value may be a secret.
          logger.warn(`${issue.path}: ${issue.message}; the default applies`);
        }
        if (settings.fatal) {
          throw new Error(
            `gca-license-manager: invalid configuration: ${settings.issues
              .map(i => i.path)
              .join(', ')}`,
          );
        }
        if (settings.config.shadowMode) {
          logger.info(
            'gca-license-manager runs in shadow mode: no write to Google',
          );
        }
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
