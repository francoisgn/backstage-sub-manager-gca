/**
 * REST client of the backend's end-user routes (`/api/gca-license-manager/v1/me/*`, spec §9.2), through the
 * discovery and the authenticated fetch of the host app. Errors carry the code of the gcp-core error envelope
 * `{ error: { code, message } }`, `HTTP_<status>` without one, or `NETWORK` when the backend was not reached.
 */
import {
  createApiRef,
  DiscoveryApi,
  FetchApi,
} from '@backstage/core-plugin-api';
import {
  DirectoryCheckBody,
  EscalateBody,
  GCA_LICENSE_MANAGER_PLUGIN_ID,
  MeStatus,
  RenewBody,
  RequestResult,
} from '@gcp-backstage/backstage-plugin-gca-license-manager-common';

/** @public */
export interface GcaLicenseManagerApi {
  getStatus(): Promise<MeStatus>;
  /** Steps 1-4 of the wizard, then the directory check (step 5). */
  createRequest(body: DirectoryCheckBody): Promise<RequestResult>;
  submit(requestId: number): Promise<RequestResult>;
  escalate(requestId: number, body: EscalateBody): Promise<RequestResult>;
  withdraw(requestId: number): Promise<RequestResult>;
  leaveQueue(): Promise<RequestResult>;
  renew(body: RenewBody): Promise<RequestResult>;
}

/** @public */
export const gcaLicenseManagerApiRef = createApiRef<GcaLicenseManagerApi>({
  id: 'plugin.gca-license-manager.api',
});

/** An error of the backend, with the code shown to the user. @public */
export class GcaApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'GcaApiError';
  }
}

/** @public */
export class GcaLicenseManagerClient implements GcaLicenseManagerApi {
  constructor(
    private readonly deps: {
      discoveryApi: Pick<DiscoveryApi, 'getBaseUrl'>;
      fetchApi: FetchApi;
    },
  ) {}

  getStatus(): Promise<MeStatus> {
    return this.call('/v1/me/status');
  }

  createRequest(body: DirectoryCheckBody): Promise<RequestResult> {
    return this.post('/v1/me/requests', body);
  }

  submit(requestId: number): Promise<RequestResult> {
    return this.call(`/v1/me/requests/${requestId}/submit`, {
      method: 'POST',
    });
  }

  escalate(requestId: number, body: EscalateBody): Promise<RequestResult> {
    return this.post(`/v1/me/requests/${requestId}/escalate`, body);
  }

  withdraw(requestId: number): Promise<RequestResult> {
    return this.call(`/v1/me/requests/${requestId}/withdraw`, {
      method: 'POST',
    });
  }

  leaveQueue(): Promise<RequestResult> {
    return this.call('/v1/me/queue', { method: 'DELETE' });
  }

  renew(body: RenewBody): Promise<RequestResult> {
    return this.post('/v1/me/renew', body);
  }

  private post<T>(path: string, body: unknown): Promise<T> {
    return this.call(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  private async call<T>(path: string, init?: RequestInit): Promise<T> {
    const base = await this.deps.discoveryApi.getBaseUrl(
      GCA_LICENSE_MANAGER_PLUGIN_ID,
    );
    let res: Response;
    try {
      res = await this.deps.fetchApi.fetch(`${base}${path}`, init);
    } catch (e) {
      throw new GcaApiError(
        'NETWORK',
        e instanceof Error ? e.message : String(e),
      );
    }
    if (res.ok) return (await res.json()) as T;
    let code = `HTTP_${res.status}`;
    let message = res.statusText || code;
    try {
      const body = await res.json();
      if (typeof body?.error?.code === 'string') code = body.error.code;
      if (typeof body?.error?.message === 'string')
        message = body.error.message;
    } catch {
      // Not the JSON envelope: the HTTP status is the code.
    }
    throw new GcaApiError(code, message, res.status);
  }
}
