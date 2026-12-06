/**
 * Permissions of the GCA license manager (spec §3.4). Basic (resource-less) permissions: the adopter's permission
 * policy maps them to users and groups; the backend checks them on every route.
 */
import { createPermission } from '@backstage/plugin-permission-common';

const read = (name: string) =>
  createPermission({ name, attributes: { action: 'read' } });
const update = (name: string) =>
  createPermission({ name, attributes: { action: 'update' } });

/** @public */
export const gcaPermissions = {
  selfRead: read('gca.license.self.read'),
  selfRequest: update('gca.license.self.request'),
  approvalsManage: update('gca.admin.approvals.manage'),
  queueManage: update('gca.admin.queue.manage'),
  licensesManage: update('gca.admin.licenses.manage'),
  allowlistManage: update('gca.admin.allowlist.manage'),
  deviationsManage: update('gca.admin.deviations.manage'),
  notificationsRead: read('gca.admin.notifications.read'),
  auditRead: read('gca.admin.audit.read'),
  observabilityRead: read('gca.observability.read'),
  jobsTrigger: update('gca.superadmin.jobs.trigger'),
  subscriptionsRefresh: update('gca.superadmin.subscriptions.refresh'),
  linksManage: update('gca.superadmin.links.manage'),
  importExecute: update('gca.superadmin.import.execute'),
} as const;

/** Every permission, for `coreServices.permissionsRegistry.addPermissions`. @public */
export const gcaLicenseManagerPermissions = Object.values(gcaPermissions);
