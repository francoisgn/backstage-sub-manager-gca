// @ts-check
/*
 * Initial schema of the GCA license manager (spec §9.1, SUITE.md §5, ADR 0004, ADR 0005).
 * Behavioural oracle: internal/store/migrations/0001_init.sql .. 0009_admin_reservation.sql at 1cb8855.
 * Timestamps are TIMESTAMPTZ, e-mails lower case (checked). Additive changes only once released.
 */

/** @param {string} col */
const EMAIL = col => `CHECK (${col} = lower(${col}))`;

/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw(`
CREATE TABLE subscriptions (
  id               TEXT PRIMARY KEY,               -- billingAccounts/{ba}/orders/{order}
  display_name     TEXT NOT NULL DEFAULT '',
  offer            TEXT NOT NULL DEFAULT '',
  state            TEXT NOT NULL CHECK (state IN ('ACTIVE', 'INACTIVE', 'CANCELLED')),
  is_current       BOOLEAN NOT NULL DEFAULT FALSE,
  seats_total      INT NOT NULL DEFAULT 0,
  seats_available  INT NOT NULL DEFAULT 0,
  seats_last_known INT,
  seats_known_at   TIMESTAMPTZ,
  start_time       TIMESTAMPTZ,
  end_time         TIMESTAMPTZ,
  auto_renew       BOOLEAN NOT NULL DEFAULT FALSE,
  cancelled        BOOLEAN NOT NULL DEFAULT FALSE,
  first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  inactive_since   TIMESTAMPTZ,
  replaced_by      TEXT REFERENCES subscriptions (id)
);
CREATE UNIQUE INDEX subscriptions_one_current ON subscriptions (is_current) WHERE is_current;

CREATE TABLE license_requests (
  id                BIGSERIAL PRIMARY KEY,
  user_email        TEXT NOT NULL ${EMAIL('user_email')},
  status            TEXT NOT NULL CHECK (status IN ('DRAFT', 'DIRECTORY_KO', 'PENDING_ADMIN', 'REJECTED',
                                                    'QUEUED', 'BUFFERED', 'ASSIGNED', 'FAILED', 'ABANDONED')),
  origin            TEXT NOT NULL DEFAULT 'FORM' CHECK (origin IN ('FORM', 'ADMIN', 'MIGRATION', 'IMPORT')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  training_ack      BOOLEAN NOT NULL DEFAULT FALSE,
  duration_code     TEXT NOT NULL,
  form_answers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  dir_outcome       TEXT CHECK (dir_outcome IN ('OK', 'FUNCTIONAL_KO', 'TECHNICAL_KO')),
  dir_checked_at    TIMESTAMPTZ,
  dir_snapshot_json JSONB,
  dir_reason_code   TEXT,
  dir_reason        TEXT,
  escalated_at      TIMESTAMPTZ,
  escalation_reason TEXT,
  ticket_ref        TEXT,
  admin_reservation BOOLEAN NOT NULL DEFAULT FALSE,
  decision          TEXT CHECK (decision IN ('APPROVED', 'REJECTED')),
  decided_at        TIMESTAMPTZ,
  decision_by       TEXT,
  decision_reason   TEXT,
  reserved_at       TIMESTAMPTZ,
  credentials_at    TIMESTAMPTZ,
  license_at        TIMESTAMPTZ,
  email_at          TIMESTAMPTZ,
  queued_at         TIMESTAMPTZ,
  buffered_at       TIMESTAMPTZ,
  completed_at      TIMESTAMPTZ,
  failure_reason    TEXT,
  assignment_id     BIGINT
);
CREATE INDEX license_requests_user ON license_requests (user_email, created_at DESC);
CREATE INDEX license_requests_status ON license_requests (status);
CREATE UNIQUE INDEX license_requests_one_open ON license_requests (user_email)
  WHERE status IN ('DRAFT', 'DIRECTORY_KO', 'PENDING_ADMIN', 'QUEUED', 'BUFFERED');
CREATE INDEX license_requests_reserved ON license_requests (reserved_at)
  WHERE reserved_at IS NOT NULL AND license_at IS NULL;

CREATE TABLE license_assignments (
  id                  BIGSERIAL PRIMARY KEY,
  user_email          TEXT NOT NULL ${EMAIL('user_email')},
  subscription_id     TEXT NOT NULL,
  request_id          BIGINT REFERENCES license_requests (id),
  source              TEXT NOT NULL CHECK (source IN ('AUTO', 'ADMIN', 'RECONCILED')),
  assigned_by         TEXT,
  duration_code       TEXT NOT NULL,
  assigned_at         TIMESTAMPTZ NOT NULL,
  expires_at          TIMESTAMPTZ NOT NULL,
  migrated_at         TIMESTAMPTZ,
  last_usage_at       TIMESTAMPTZ,
  backported_at       TIMESTAMPTZ,
  admin_reserved      BOOLEAN NOT NULL DEFAULT FALSE,
  admin_reserved_by   TEXT,
  admin_reserved_at   TIMESTAMPTZ,
  site                TEXT,
  business_unit       TEXT,
  eligibility_code    TEXT,
  org_attributes_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  dir_checked_at      TIMESTAMPTZ,
  dir_check_result    TEXT CHECK (dir_check_result IN ('OK', 'CHANGED', 'INELIGIBLE', 'ERROR')),
  dir_check_error     TEXT,
  dir_current_json    JSONB,
  drift_fields        TEXT[] NOT NULL DEFAULT '{}',
  drift_detected_at   TIMESTAMPTZ,
  ineligible_reason   TEXT,
  ended_at            TIMESTAMPTZ,
  end_reason          TEXT CHECK (end_reason IN ('UNUSED', 'EXPIRED', 'ADMIN_REMOVAL', 'EXTERNAL_REMOVAL',
                                                 'SUBSCRIPTION_ENDED', 'USER_RELEASE')),
  ended_by            TEXT,
  CHECK ((ended_at IS NULL) = (end_reason IS NULL))
);
CREATE UNIQUE INDEX license_assignments_one_active ON license_assignments (user_email) WHERE ended_at IS NULL;
CREATE INDEX license_assignments_subscription ON license_assignments (subscription_id) WHERE ended_at IS NULL;
CREATE INDEX license_assignments_assigned_at ON license_assignments (assigned_at);
CREATE INDEX license_assignments_ended_at ON license_assignments (ended_at);
CREATE INDEX license_assignments_dir_check ON license_assignments (dir_check_result) WHERE ended_at IS NULL;
ALTER TABLE license_requests
  ADD CONSTRAINT license_requests_assignment_fk FOREIGN KEY (assignment_id) REFERENCES license_assignments (id);

CREATE TABLE queue_entries (
  id          BIGSERIAL PRIMARY KEY,
  request_id  BIGINT NOT NULL REFERENCES license_requests (id),
  user_email  TEXT NOT NULL ${EMAIL('user_email')},
  priority    INT NOT NULL DEFAULT 0,
  enqueued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status      TEXT NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'SERVED', 'BUFFERED', 'LEFT', 'CANCELLED')),
  left_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX queue_entries_one_waiting ON queue_entries (user_email) WHERE status = 'WAITING';
CREATE INDEX queue_entries_order ON queue_entries (priority DESC, enqueued_at, id) WHERE status = 'WAITING';

CREATE TABLE buffer_entries (
  id              BIGSERIAL PRIMARY KEY,
  request_id      BIGINT NOT NULL REFERENCES license_requests (id),
  user_email      TEXT NOT NULL ${EMAIL('user_email')},
  stage           TEXT NOT NULL CHECK (stage IN ('DIRECTORY', 'CREDENTIALS', 'LICENSE', 'NOTIFICATION')),
  status          TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DONE', 'ABANDONED')),
  attempts        INT NOT NULL DEFAULT 0,
  last_attempt_at TIMESTAMPTZ,
  last_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX buffer_entries_one_pending ON buffer_entries (user_email) WHERE status = 'PENDING';

CREATE TABLE deviations (
  id              BIGSERIAL PRIMARY KEY,
  user_email      TEXT NOT NULL ${EMAIL('user_email')},
  subscription_id TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('GOOGLE_ONLY', 'DB_ONLY')),
  detected_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ,
  resolution      TEXT CHECK (resolution IN ('REMOVED_FROM_GOOGLE', 'BACKPORTED', 'DB_CLOSED', 'REASSIGNED', 'SELF_HEALED')),
  resolved_by     TEXT
);
CREATE UNIQUE INDEX deviations_one_open ON deviations (user_email, subscription_id, kind) WHERE resolved_at IS NULL;

CREATE TABLE allowed_eligibility_codes (
  code        TEXT PRIMARY KEY CHECK (code = lower(code)),
  description TEXT NOT NULL DEFAULT '',
  added_by    TEXT NOT NULL,
  added_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE external_grants (
  user_email    TEXT PRIMARY KEY ${EMAIL('user_email')},
  assigned_at   TIMESTAMPTZ NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  duration_code TEXT NOT NULL,
  imported_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at > assigned_at)
);

CREATE TABLE notifications (
  id         BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  event_type TEXT NOT NULL,
  recipient  TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body_text  TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL CHECK (status IN ('SENT', 'FAILED', 'DISABLED', 'SHADOW_SKIPPED')),
  error      TEXT,
  request_id BIGINT
);
CREATE INDEX notifications_created ON notifications (created_at DESC);
CREATE INDEX notifications_recipient ON notifications (recipient, created_at DESC);

CREATE TABLE links (
  key        TEXT PRIMARY KEY,
  label      TEXT NOT NULL DEFAULT '',
  url        TEXT NOT NULL DEFAULT '',
  audience   TEXT NOT NULL DEFAULT 'ALL' CHECK (audience IN ('ALL', 'ADMIN')),
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE gca_audit_log (
  id           BIGSERIAL PRIMARY KEY,
  occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor        TEXT NOT NULL,
  action       TEXT NOT NULL,
  target       TEXT NOT NULL DEFAULT '',
  reason       TEXT,
  ticket_ref   TEXT,
  dry_run      BOOLEAN NOT NULL DEFAULT FALSE,
  details_json JSONB -- written by gcp-core createDatabaseAuditLog (null when no details)
);
CREATE INDEX gca_audit_log_occurred ON gca_audit_log (occurred_at DESC);
CREATE FUNCTION gca_audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'gca_audit_log is append-only';
END $$;
CREATE TRIGGER gca_audit_log_no_change BEFORE UPDATE OR DELETE ON gca_audit_log
  FOR EACH ROW EXECUTE FUNCTION gca_audit_log_append_only();

CREATE TABLE daily_stats (
  day            DATE PRIMARY KEY,
  seats_total    INT,
  seats_assigned INT,
  page_views     INT NOT NULL DEFAULT 0
);

CREATE TABLE api_calls (
  id          BIGSERIAL PRIMARY KEY,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  target      TEXT NOT NULL,
  operation   TEXT NOT NULL,
  origin      TEXT NOT NULL CHECK (origin IN ('UX', 'JOB', 'ADMIN')),
  duration_ms INT NOT NULL,
  outcome     TEXT NOT NULL,
  detail      TEXT
);
CREATE INDEX api_calls_created ON api_calls (created_at);

CREATE TABLE job_runs (
  id           BIGSERIAL PRIMARY KEY,
  job_name     TEXT NOT NULL,
  trigger      TEXT NOT NULL CHECK (trigger IN ('SCHEDULER', 'MANUAL')),
  actor        TEXT,
  status       TEXT NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'OK', 'FAILED', 'SKIPPED_LOCKED')),
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ,
  summary_json JSONB,
  error        TEXT
);
CREATE INDEX job_runs_job ON job_runs (job_name, started_at DESC);
`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw(`
DROP TABLE IF EXISTS job_runs, api_calls, daily_stats, gca_audit_log, links, notifications, external_grants,
  allowed_eligibility_codes, deviations, buffer_entries, queue_entries CASCADE;
ALTER TABLE IF EXISTS license_requests DROP CONSTRAINT IF EXISTS license_requests_assignment_fk;
DROP TABLE IF EXISTS license_assignments, license_requests, subscriptions CASCADE;
DROP FUNCTION IF EXISTS gca_audit_log_append_only();
`);
};
