import defaultExport, { gcaLicenseManagerLegacyPlugin } from './index';
import { gcaLicenseManagerPlugin } from './plugin';

describe('gca-license-manager frontend plugin', () => {
  it('is the default export, with the plugin id gca-license-manager', () => {
    expect(defaultExport).toBe(gcaLicenseManagerPlugin);
    expect(gcaLicenseManagerPlugin.pluginId).toBe('gca-license-manager');
  });

  it('also exports a legacy plugin with the same id', () => {
    expect(gcaLicenseManagerLegacyPlugin.getId()).toBe('gca-license-manager');
  });
});
