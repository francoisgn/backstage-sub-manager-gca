import { Knex } from 'knex';

/** Makes every insert of an audit row with this action fail (defect class 2 tests): a trigger, no timing. */
export async function failAuditOf(knex: Knex, action: string): Promise<void> {
  await knex.raw(`
    create or replace function gca_test_fail_audit() returns trigger as $$
    begin
      if new.action = '${action.replace(/'/g, "''")}' then
        raise exception 'audit unavailable (test)';
      end if;
      return new;
    end $$ language plpgsql;
    create trigger gca_test_fail_audit before insert on gca_audit_log
      for each row execute function gca_test_fail_audit();
  `);
}
