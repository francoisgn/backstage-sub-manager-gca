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
