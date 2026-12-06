import { gcaLicenseManagerPermissions, gcaPermissions } from './permissions';

// spec §3.4
describe('permissions', () => {
  it('declares exactly the permissions of spec §3.4, as basic permissions', () => {
    expect(gcaLicenseManagerPermissions.map(p => p.name).sort()).toEqual(
      [
        'gca.license.self.read',
        'gca.license.self.request',
        'gca.admin.approvals.manage',
        'gca.admin.queue.manage',
        'gca.admin.licenses.manage',
        'gca.admin.allowlist.manage',
        'gca.admin.deviations.manage',
        'gca.admin.notifications.read',
        'gca.admin.audit.read',
        'gca.observability.read',
        'gca.superadmin.jobs.trigger',
        'gca.superadmin.subscriptions.refresh',
        'gca.superadmin.links.manage',
        'gca.superadmin.import.execute',
      ].sort(),
    );
    for (const p of gcaLicenseManagerPermissions) {
      expect(p.type).toBe('basic');
      expect(p.attributes.action).toBe(
        p.name.endsWith('.read') ? 'read' : 'update',
      );
    }
  });
  it('exposes each permission by a stable key', () => {
    expect(gcaPermissions.selfRequest.name).toBe('gca.license.self.request');
  });
});
