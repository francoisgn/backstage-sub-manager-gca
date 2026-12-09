/**
 * *Run now* (spec §5.4, issue #19): `POST /v1/admin/jobs/:name/run`, super admins only
 * (`gca.superadmin.jobs.trigger`). The run is synchronous: the response carries the `job_runs` result; a job that is
 * already running answers 409 with its `SKIPPED_LOCKED` row.
 */
import type {
  HttpAuthService,
  PermissionsService,
} from '@backstage/backend-plugin-api';
import { AuthorizeResult } from '@backstage/plugin-permission-common';
import { gcaPermissions } from '@gcp-backstage/backstage-plugin-gca-license-manager-common';
import {
  GcpCoreError,
  toErrorBody,
} from '@gcp-backstage/backstage-plugin-gcp-core-common';
import type { UserIdentityResolver } from '@gcp-backstage/backstage-plugin-gcp-core-node';
import type { Request, Response } from 'express';
import Router from 'express-promise-router';
import type { JobRunner } from './runner';

function fail(res: Response, error: GcpCoreError) {
  res.status(error.status).json(toErrorBody(error));
}

export function createJobsRouter(opts: {
  runner: Pick<JobRunner, 'has' | 'run'>;
  httpAuth: HttpAuthService;
  permissions: PermissionsService;
  /** The actor recorded on the run is the caller's lowercased e-mail (SUITE.md §5), else its entity ref. */
  identity: UserIdentityResolver;
}) {
  const router = Router();
  router.post(
    '/v1/admin/jobs/:name/run',
    async (req: Request<{ name: string }>, res: Response) => {
      const credentials = await opts.httpAuth.credentials(req, {
        allow: ['user'],
      });
      const [decision] = await opts.permissions.authorize(
        [{ permission: gcaPermissions.jobsTrigger }],
        { credentials },
      );
      if (decision.result !== AuthorizeResult.ALLOW) {
        fail(
          res,
          new GcpCoreError('FORBIDDEN', 'gca.superadmin.jobs.trigger required'),
        );
        return;
      }
      const name = req.params.name;
      if (!opts.runner.has(name)) {
        fail(res, new GcpCoreError('NOT_FOUND', `unknown job ${name}`));
        return;
      }
      const { email } = await opts.identity.resolve(credentials);
      const result = await opts.runner.run(name, {
        trigger: 'MANUAL',
        actor: email
          ? email.trim().toLowerCase()
          : credentials.principal.userEntityRef,
      });
      res.status(result.status === 'SKIPPED_LOCKED' ? 409 : 200).json(result);
    },
  );
  return router;
}
