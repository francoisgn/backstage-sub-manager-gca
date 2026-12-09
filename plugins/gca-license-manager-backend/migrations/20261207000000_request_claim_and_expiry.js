// @ts-check
/*
 * Additive changes after the LOT-001 review (docs/spec/gca-license-manager-spec.md §4.2, §4.4):
 * - license_requests.status accepts EXPIRED (PENDING_ADMIN -> EXPIRED when the escalation SLA elapses);
 * - license_requests.processing_until: the claim a worker holds while it fulfils a request (one worker per request);
 * - license_requests escalation fields of the Directory KO justification form (org unit, project, comment);
 * - buffer_entries.stage no longer accepts DIRECTORY: a directory technical error is never buffered.
 */

/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw(`
ALTER TABLE license_requests DROP CONSTRAINT license_requests_status_check;
ALTER TABLE license_requests ADD CONSTRAINT license_requests_status_check
  CHECK (status IN ('DRAFT', 'DIRECTORY_KO', 'PENDING_ADMIN', 'REJECTED', 'EXPIRED',
                    'QUEUED', 'BUFFERED', 'ASSIGNED', 'FAILED', 'ABANDONED'));
ALTER TABLE license_requests
  ADD COLUMN processing_until    TIMESTAMPTZ,
  ADD COLUMN escalation_org_unit TEXT,
  ADD COLUMN escalation_project  TEXT,
  ADD COLUMN escalation_comment  TEXT;
ALTER TABLE buffer_entries DROP CONSTRAINT buffer_entries_stage_check;
ALTER TABLE buffer_entries ADD CONSTRAINT buffer_entries_stage_check
  CHECK (stage IN ('CREDENTIALS', 'LICENSE', 'NOTIFICATION'));
`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw(`
ALTER TABLE buffer_entries DROP CONSTRAINT buffer_entries_stage_check;
ALTER TABLE buffer_entries ADD CONSTRAINT buffer_entries_stage_check
  CHECK (stage IN ('DIRECTORY', 'CREDENTIALS', 'LICENSE', 'NOTIFICATION'));
ALTER TABLE license_requests
  DROP COLUMN processing_until,
  DROP COLUMN escalation_org_unit,
  DROP COLUMN escalation_project,
  DROP COLUMN escalation_comment;
UPDATE license_requests SET status = 'ABANDONED' WHERE status = 'EXPIRED';
ALTER TABLE license_requests DROP CONSTRAINT license_requests_status_check;
ALTER TABLE license_requests ADD CONSTRAINT license_requests_status_check
  CHECK (status IN ('DRAFT', 'DIRECTORY_KO', 'PENDING_ADMIN', 'REJECTED',
                    'QUEUED', 'BUFFERED', 'ASSIGNED', 'FAILED', 'ABANDONED'));
`);
};
