import { createBackendModule } from '@backstage/backend-plugin-api';
import { mockServices, startTestBackend } from '@backstage/backend-test-utils';
import {
  gcaEligibilityRuleExtensionPoint,
  gcaExternalGrantsSourceExtensionPoint,
} from '@gcp-backstage/backstage-plugin-gca-license-manager-node';
import { gcaLicenseManagerPlugin } from './plugin';
import { noDatabase } from './__testUtils__/testFeatures';

const rule = (id: string, order: number) => ({
  id,
  order,
  evaluate: async () => ({ eligible: true }),
});

const testModule = (
  moduleId: string,
  register: (ext: {
    rules: typeof gcaEligibilityRuleExtensionPoint.T;
    grants: typeof gcaExternalGrantsSourceExtensionPoint.T;
  }) => void,
) =>
  createBackendModule({
    pluginId: 'gca-license-manager',
    moduleId,
    register(reg) {
      reg.registerInit({
        deps: {
          rules: gcaEligibilityRuleExtensionPoint,
          grants: gcaExternalGrantsSourceExtensionPoint,
        },
        async init(ext) {
          register(ext);
        },
      });
    },
  });

// spec §8; fork-lessons-brief §1 (external grants source)
describe('extension points', () => {
  it('evaluates the custom eligibility rules in their order', async () => {
    const logger = mockServices.logger.mock();
    await startTestBackend({
      features: [
        gcaLicenseManagerPlugin,
        noDatabase(),
        logger.factory,
        testModule('rules', ext => {
          ext.rules.addRule(rule('lms', 20));
          ext.rules.addRule(rule('contractor', 10));
        }),
      ],
    });
    const info = logger.info.mock.calls.map(c => String(c[0])).join('\n');
    expect(info).toContain('custom eligibility rules: contractor, lms');
  });

  it('refuses two external grants sources', async () => {
    const source = { id: 's', listGrants: async () => [] };
    await expect(
      startTestBackend({
        features: [
          gcaLicenseManagerPlugin,
          noDatabase(),
          testModule('a', ext => ext.grants.setSource({ ...source, id: 'a' })),
          testModule('b', ext => ext.grants.setSource({ ...source, id: 'b' })),
        ],
      }),
    ).rejects.toThrow(/external grants source is already set/);
  });
});
