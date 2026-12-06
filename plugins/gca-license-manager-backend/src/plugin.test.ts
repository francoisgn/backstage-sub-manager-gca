import { startTestBackend } from '@backstage/backend-test-utils';
import request from 'supertest';
import { gcaLicenseManagerPlugin } from './plugin';

describe('gcaLicenseManagerPlugin', () => {
  it('registers under the id gca-license-manager and answers GET /v1/health without credentials', async () => {
    const { server } = await startTestBackend({
      features: [gcaLicenseManagerPlugin],
    });

    const res = await request(server).get('/api/gca-license-manager/v1/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('gcaLicenseManagerPlugin permissions', () => {
  it('registers the permissions of spec §3.4 in the permission metadata', async () => {
    const { server } = await startTestBackend({
      features: [gcaLicenseManagerPlugin],
    });

    const res = await request(server).get(
      '/api/gca-license-manager/.well-known/backstage/permissions/metadata',
    );

    expect(res.status).toBe(200);
    const names = (res.body.permissions as Array<{ name: string }>).map(
      p => p.name,
    );
    expect(names).toContain('gca.license.self.request');
    expect(names).toContain('gca.superadmin.import.execute');
    expect(names).toHaveLength(14);
  });
});
