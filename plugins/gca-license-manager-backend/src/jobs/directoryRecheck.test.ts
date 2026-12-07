import { mockServices } from '@backstage/backend-test-utils';
import type { EligibilityDecision } from '@gcp-backstage/backstage-plugin-gca-license-manager-common';
import {
  createTestDatabase,
  describeWithDatabase,
  TestDatabase,
} from '../__testUtils__/testDatabase';
import { applyMigrations } from '../database/migrations';
import { createSimulatedDirectory } from '../service/directory';
import { createDirectoryRecheckJob } from './directoryRecheck';

const now = new Date('2030-03-10T02:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(now.getTime() - days * DAY);
const ctx = {
  trigger: 'SCHEDULER' as const,
  logger: mockServices.logger.mock(),
};

// Issue #23. Behavioural oracle at 1cb8855: internal/service/recheck.go:39-126,
// internal/store/role_code_notifications.go:48-99, features_test.go:163-227 (TestDirectoryRecheck) and
// admin_reservation_test.go:392-440 (TestAdminReservationDirectoryRecheck).
describeWithDatabase(
  'directory-recheck job (PostgreSQL 16 + simulator)',
  () => {
    let db: TestDatabase;
    beforeEach(async () => {
      db = await createTestDatabase();
      await applyMigrations(db.knex);
    });
    afterEach(async () => {
      await db.drop();
    });

    function setup(
      settings: Partial<{
        enabled: boolean;
        maxPerRun: number;
        concurrency: number;
      }> = {},
    ) {
      const decide = jest.fn(
        async (
          _email: string,
          account: { status?: string; eligibilityCode?: string } | null,
        ): Promise<EligibilityDecision> =>
          account?.status === 'ACTIVE' && account.eligibilityCode === 'SIM0001'
            ? { eligible: true }
            : {
                eligible: false,
                reasonCode: 'ACCOUNT_INACTIVE',
                message: 'Your account is not active.',
              },
      );
      const directory = createSimulatedDirectory({
        eligibilityCode: 'SIM0001',
        status: 'ACTIVE',
      });
      let inFlight = 0;
      let maxInFlight = 0;
      const counting = {
        id: 'counting',
        async lookupUser(email: string, signal?: AbortSignal) {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          try {
            await new Promise(res => setTimeout(res, 5));
            return await directory.lookupUser(email, signal);
          } finally {
            inFlight--;
          }
        },
      };
      const job = createDirectoryRecheckJob({
        knex: db.knex,
        directory: counting,
        decide,
        settings: {
          enabled: true,
          maxPerRun: 2000,
          concurrency: 4,
          ...settings,
        },
        allowedStatuses: ['ACTIVE'],
        timeoutMs: 1000,
        now: () => now,
      });
      const license = async (
        email: string,
        assignedDaysAgo: number,
        extra: Record<string, unknown> = {},
      ) => {
        const [{ id }] = await db
          .knex('license_assignments')
          .insert({
            user_email: email,
            subscription_id: 'billingAccounts/X/orders/o1',
            source: 'AUTO',
            duration_code: '3M',
            assigned_at: ago(assignedDaysAgo),
            expires_at: new Date(now.getTime() + 60 * DAY),
            site: 'Simulated site',
            business_unit: 'Simulated unit',
            eligibility_code: 'SIM0001',
            ...extra,
          })
          .returning('id');
        return Number(id);
      };
      const row = (email: string) =>
        db.knex('license_assignments').where({ user_email: email }).first();
      return {
        job: () => job(ctx),
        license,
        row,
        decide,
        maxInFlight: () => maxInFlight,
      };
    }

    it('flags CHANGED, INELIGIBLE and ERROR on the licenses due tonight, and removes nobody (TestDirectoryRecheck)', async () => {
      const s = setup();
      // Assigned on the 10th, 28 days ago (Feb 10 -> Mar 10): the anniversary is tonight.
      await s.license('same.user@example.com', 28);
      await s.license('moved.user@example.com', 28, { site: 'Old site' });
      await s.license('left.ko@example.com', 28);
      await s.license('gone.ghost@example.com', 28);
      await s.license('down.ederr@example.com', 28);
      await s.license('blank.nostatus@example.com', 28);
      // Not due: too recent, or another anniversary not yet missed for 35 days.
      await s.license('fresh.user@example.com', 10);
      await s.license('other.day@example.com', 30);

      const summary = await s.job();

      expect(summary).toEqual({
        checked: 6,
        ok: 1,
        changed: 1,
        ineligible: 2,
        errors: 2,
      });
      expect(await s.row('same.user@example.com')).toMatchObject({
        dir_check_result: 'OK',
        dir_checked_at: now,
        drift_fields: [],
        drift_detected_at: null,
        dir_current_json: {
          status: 'ACTIVE',
          site: 'Simulated site',
          businessUnit: 'Simulated unit',
          eligibilityCode: 'SIM0001',
        },
      });
      expect(await s.row('moved.user@example.com')).toMatchObject({
        dir_check_result: 'CHANGED',
        drift_fields: ['site'],
        drift_detected_at: now,
        // The baseline stays until an administrator accepts the new values.
        site: 'Old site',
      });
      expect(await s.row('left.ko@example.com')).toMatchObject({
        dir_check_result: 'INELIGIBLE',
        ineligible_reason: 'Your account is not active.',
      });
      expect(await s.row('gone.ghost@example.com')).toMatchObject({
        dir_check_result: 'INELIGIBLE',
        ineligible_reason: 'Account not found in the enterprise directory.',
      });
      // An error keeps the last successful check date: the catch-up rule retries it.
      expect(await s.row('down.ederr@example.com')).toMatchObject({
        dir_check_result: 'ERROR',
        dir_check_error: 'directory HTTP 503',
        dir_checked_at: null,
      });
      // Defect class 1: an account without a named status is never flagged ineligible.
      expect(await s.row('blank.nostatus@example.com')).toMatchObject({
        dir_check_result: 'ERROR',
        dir_check_error: 'account status unknown',
      });
      expect(await s.row('fresh.user@example.com')).toMatchObject({
        dir_check_result: null,
      });
      expect(await s.row('other.day@example.com')).toMatchObject({
        dir_check_result: null,
      });
      expect(
        await db.knex('license_assignments').whereNotNull('ended_at').count(),
      ).toEqual([{ count: '0' }]);
    });

    it('never flags an admin reservation, even unknown to the directory (TestAdminReservationDirectoryRecheck)', async () => {
      const s = setup();
      await s.license('kept.ghost@example.com', 28, {
        admin_reserved: true,
        site: 'Old site',
      });
      await s.license('kept.ko@example.com', 28, { admin_reserved: true });
      expect(await s.job()).toMatchObject({ ok: 2, ineligible: 0, changed: 0 });
      expect(await s.row('kept.ko@example.com')).toMatchObject({
        dir_check_result: 'OK',
        drift_fields: [],
      });
    });

    it('adopts the current values as the baseline when none was recorded', async () => {
      const s = setup();
      await s.license('admin.given@example.com', 28, {
        site: null,
        business_unit: null,
        eligibility_code: null,
      });
      await s.job();
      expect(await s.row('admin.given@example.com')).toMatchObject({
        dir_check_result: 'OK',
        site: 'Simulated site',
        business_unit: 'Simulated unit',
        eligibility_code: 'SIM0001',
      });
    });

    it('catches up a license without a successful check for 35 days, oldest first, at most maxPerRun a night', async () => {
      const s = setup({ maxPerRun: 2 });
      await s.license('c.user@example.com', 50);
      await s.license('a.user@example.com', 70);
      await s.license('b.user@example.com', 60, {
        dir_checked_at: ago(40),
        dir_check_result: 'OK',
      });
      expect(await s.job()).toMatchObject({ checked: 2 });
      // Oldest last check (or assignment) first: a (70 days), c (50 days); b was checked 40 days ago.
      expect((await s.row('a.user@example.com')).dir_check_result).toBe('OK');
      expect((await s.row('c.user@example.com')).dir_check_result).toBe('OK');
      expect((await s.row('b.user@example.com')).dir_checked_at).toEqual(
        ago(40),
      );
      // The rest is checked the next night.
      expect(await s.job()).toMatchObject({ checked: 1 });
    });

    it('looks the directory up with at most `concurrency` calls at once', async () => {
      const s = setup({ concurrency: 2 });
      for (let i = 0; i < 7; i++) await s.license(`u${i}.user@example.com`, 28);
      expect(await s.job()).toMatchObject({ checked: 7, ok: 7 });
      expect(s.maxInFlight()).toBe(2);
    });

    // Review LOT-002 finding 7: a throwing rule stops the run (oracle: recheck.go:55-57, errgroup), and the run ends
    // only once the checks already started are done: nothing is written after the job lock is released.
    it('stops at a throwing rule and returns only once the checks in flight have ended', async () => {
      const s = setup({ concurrency: 2 });
      for (let i = 0; i < 8; i++) await s.license(`u${i}.user@example.com`, 28);
      s.decide.mockImplementation(async email => {
        if (email === 'u0.user@example.com') throw new Error('rule exploded');
        await new Promise(res => setTimeout(res, 50));
        return { eligible: true };
      });
      await expect(s.job()).rejects.toThrow('rule exploded');
      const checked = async () =>
        (
          await db
            .knex('license_assignments')
            .whereNotNull('dir_checked_at')
            .count({ n: '*' })
        )[0].n;
      const atReturn = await checked();
      await new Promise(res => setTimeout(res, 300));
      expect(await checked()).toBe(atReturn);
      // No new license is taken once the rule failed: at most the one in flight was recorded.
      expect(Number(atReturn)).toBeLessThanOrEqual(1);
    });

    it('does nothing when the policy switches it off', async () => {
      const s = setup({ enabled: false });
      await s.license('a.user@example.com', 28);
      expect(await s.job()).toEqual({ skipped: 'disabled by policy' });
      expect(s.decide).not.toHaveBeenCalled();
    });
  },
);
