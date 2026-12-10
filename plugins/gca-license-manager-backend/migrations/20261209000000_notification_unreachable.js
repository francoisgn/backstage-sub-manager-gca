// @ts-check
/*
 * Additive change (issue #51, docs/DECISIONS.md › notifications.unreachable-recipient): notifications.status accepts
 * UNREACHABLE, a live-mode notice that no recipient could receive (gcp-core `skipped` with reason `no-recipient`),
 * kept apart from the shadow-mode skip.
 */

/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw(`
ALTER TABLE notifications DROP CONSTRAINT notifications_status_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_status_check
  CHECK (status IN ('SENT', 'FAILED', 'DISABLED', 'SHADOW_SKIPPED', 'UNREACHABLE'));
`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  // An older version knows no UNREACHABLE: it becomes FAILED, which that version tries again (never counted as told).
  await knex.raw(`
UPDATE notifications SET status = 'FAILED' WHERE status = 'UNREACHABLE';
ALTER TABLE notifications DROP CONSTRAINT notifications_status_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_status_check
  CHECK (status IN ('SENT', 'FAILED', 'DISABLED', 'SHADOW_SKIPPED'));
`);
};
