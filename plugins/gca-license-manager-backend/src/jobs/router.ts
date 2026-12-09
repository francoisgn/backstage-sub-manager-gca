/**
 * *Run now* (spec §5.4, issue #19): `POST /v1/admin/jobs/:name/run`, super admins only
 * (`gca.superadmin.jobs.trigger`). The run is synchronous: the response carries the `job_runs` result; a job that is
 * already running answers 409 with its `SKIPPED_LOCKED` row.
 */
import type {
  BackstageCredentials,
  BackstageUserPrincipal,
  HttpAuthService,
  PermissionsService,
} from '@backstage/backend-plugin-api';
import { AuthorizeResult } from '@backstage/plugin-permission-common';
import { gcaPermissions } from '@gcp-backstage/backstage-plugin-gca-license-manager-common';
import {
  GcpCoreError,
  isGcpCoreError,
  toErrorBody,
} from '@gcp-backstage/backstage-plugin-gcp-core-common';
import type { UserIdentityResolver } from '@gcp-backstage/backstage-plugin-gcp-core-node';
import type { Request, Response } from 'express';
import Router from 'express-promise-router';
import type { JobRunner } from './runner';

/**
 * The caller's lowercased e-mail, else its entity ref. The gcp-core resolver never answers an identity without an
 * e-mail: it rejects with UNAUTHENTICATED when the user entity has no `spec.profile.email` (issue #48). The caller is
 * already authenticated and authorized here, so that rejection only means "no e-mail"; any other error (catalog
 * unreachable) still fails the request.
 */
async function actorOf(
  identity: UserIdentityResolver,
  credentials: BackstageCredentials<BackstageUserPrincipal>,
): Promise<string> {
  try {
    const { email } = await identity.resolve(credentials);
    return email.trim().toLowerCase();
  } catch (e) {
    if (isGcpCoreError(e) && e.code === 'UNAUTHENTICATED')
      return credentials.principal.userEntityRef;
    throw e;
  }
}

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
      const result = await opts.runner.run(name, {
        trigger: 'MANUAL',
        actor: await actorOf(opts.identity, credentials),
      });
      res.status(result.status === 'SKIPPED_LOCKED' ? 409 : 200).json(result);
    },
  );
  return router;
}
