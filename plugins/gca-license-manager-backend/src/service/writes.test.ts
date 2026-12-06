import { mockServices } from '@backstage/backend-test-utils';
import { guardedShadowWrite } from './writes';

const failingAudit = {
  append: jest.fn(async () => {
    throw new Error('audit table unavailable');
  }),
  list: jest.fn(),
  iterate: jest.fn(),
} as any;

describe('guardedShadowWrite (defect class 7)', () => {
  it('reports an executed write as executed when only its audit fails', async () => {
    const write = jest.fn(async () => 'ok');
    const logger = mockServices.logger.mock();
    const r = await guardedShadowWrite({
      shadowMode: false,
      logger,
      audit: failingAudit,
      action: 'gca.license.assign',
      target: 'jane.doe@example.com',
      actor: 'system:test',
      write,
    });
    expect(r).toEqual({ executed: true, result: 'ok' });
    expect(write).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalled();
  });

  it('still fails when the write itself fails', async () => {
    await expect(
      guardedShadowWrite({
        shadowMode: false,
        logger: mockServices.logger.mock(),
        action: 'gca.license.assign',
        target: 'jane.doe@example.com',
        actor: 'system:test',
        write: async () => {
          throw new Error('HTTP 500');
        },
      }),
    ).rejects.toThrow('HTTP 500');
  });
});
