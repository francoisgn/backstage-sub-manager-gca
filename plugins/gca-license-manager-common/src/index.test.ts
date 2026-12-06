import {
  GCA_LICENSE_MANAGER_CONFIG_ROOT,
  GCA_LICENSE_MANAGER_PLUGIN_ID,
} from './index';

describe('gca-license-manager-common', () => {
  it('exposes the plugin id and the configuration root of SUITE.md §1', () => {
    expect(GCA_LICENSE_MANAGER_PLUGIN_ID).toBe('gca-license-manager');
    expect(GCA_LICENSE_MANAGER_CONFIG_ROOT).toBe('gcaLicenseManager');
  });
});
