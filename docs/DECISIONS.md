# Operator decisions

The operator's **standing** decisions, read by every agent before it acts. Only rows `in force` bind. A decision
given in a comment or in chat is not one until it is recorded here: the agent that receives it adds the row in its
next commit, quotes the source (link, date), and until then says "recorded: not yet". A new decision that contradicts
one in force names it: the old row becomes `replaced by <date>` (a freeze that ends: `lifted <date>`), so a scope key
has at most one row `in force` (`.harness/scripts/decisions-check.py`, run by the docs job; delete this file to
switch the rule off).

Newest first. Scope key: short and stable (`children.max`, `merge.policy`). One sentence per decision. Status:
`in force`, `replaced by <date>` or `lifted <date>`. Not here: architecture decisions (`docs/adr/`) and one-off
answers that are not standing rules.

| Date | Scope key | Decision | Source | Status |
|---|---|---|---|---|
| 2026-12-06 | `deps.audit-resolutions` | G5: the dependency audit is handled once for the suite: targeted root `resolutions` to the fixed versions (`tar` >= 8.0.2, `ws` >= 8.23.0, `websocket-driver` >= 0.8.3), identical in every repository, removed at the next Backstage bump. | Operator, session of 2026-12-06 (#40; suite issue backstage-gcp-core-specs#26) | in force |
| 2026-12-06 | `spec.suite-alignment` | ADR 0005 accepted as a whole: the code follows SUITE.md and the official Consumer Procurement reference where the specification differs (REST `/v1`, `shadowMode` key and default, `-node` package, providers from gcp-core, `gca_audit_log` columns, `api_calls`, `manualAssignmentType`, derived order state, priority 15). | Operator, session of 2026-12-06 (#38); [ADR 0005](adr/0005-spec-alignment-with-the-suite.md) | in force |
| 2026-12-06 | `spec.fork-lessons` | D1: the standalone Go portal `gcp-gca-lic-mgmt` is the behavioural oracle of this plugin (its wiki functional specification and its tests are ported as TypeScript test scenarios, citing file:line), and the generic fork lessons (`docs/spec/fork-lessons-*.md`: database-first dates with `dates_source`, external grants hook, re-date with dry run and 14-day projection, subscriptions history with successor, runtime order detection, admin reservation, admin roster, shadow badge) are part of the specification; their Go, Terraform and CI items are out of scope. | Operator, session of 2026-12-06 (SUITE.md §1); ADR 0003, ADR 0004 | in force |
| 2026-12-06 | `suite.core-shape` | D2: the shared foundation `gcp-core` is a service (`gcpCoreServiceRef`) plus libraries, not a plugin; directory, Cloud Identity groups, notifications, shadow write boundary, advisory lock, CSV and the React kit come from it; plugin-specific clients (Consumer Procurement) stay in this repository. | Operator, session of 2026-12-06 (SUITE.md §4); ADR 0001, ADR 0002 | in force |
| 2026-12-06 | `packages.scope` | G4: the suite is not named Belayline (Belayline is only the harness): organization `gcp-backstage-plugins`, npm scope `@gcp-backstage` (`@gcp-backstage/backstage-plugin-gca-license-manager` and its `-backend`, `-common`, `-node` packages); gcp-core renames first and ships it in a pin, this repository switches at that pin bump, outside `.harness/`. | Operator, session of 2026-12-06 (suite issue backstage-gcp-core#34) | in force |
| 2026-12-06 | `packages.scope` | D4: npm scope `@belayline` (proposal accepted as working name; a rename before the first publication is a search and replace), names `@belayline/backstage-plugin-gca-license-manager` and its `-backend`, `-common`, `-node` packages. | Operator, session of 2026-12-06 (SUITE.md §2) | replaced by 2026-12-06 |
| 2026-12-06 | `packages.publication` | D5: until npm publication, `gcp-core` packages are consumed through a Yarn 4 git dependency pinned to a commit of `backstage-gcp-core` (formerly `backstage-gcp-core-specs`); a bump of that commit is a normal change. | Operator, session of 2026-12-06 (SUITE.md §2) | in force |
| 2026-12-06 | `adopter.integration` | D12: the repository ships a public adopter contract changed backward compatibly: `HOW_TO_INTEGRATE.md` (ending with "report upstream"), `templates/app-config.example.yaml`, backend and frontend wiring templates (new and legacy systems), Terraform IAM, GitLab and GitHub CI templates, `docs/iam-permissions.md`. | Operator, session of 2026-12-06 (SUITE.md §6) | in force |
| 2026-12-06 | `fork.upstream-issues` | Q8: forks record `Upstream issues: ask`; a problem, missing hook or hard-coded value found while integrating is reported upstream before any local patch (upstream first). | Operator, session of 2026-12-06 (SUITE.md §7) | in force |
| 2026-12-06 | `writes.shadow-default` | Every external write (license assign / unassign, group add / remove, e-mail) goes through the shadow boundary; shadow mode is the default of the example configuration (`gcaLicenseManager.shadowMode: true`) and a skipped write is logged and audited as `shadow_skip`. | Operator, session of 2026-12-06 (SUITE.md §5) | in force |
| 2026-12-06 | `repo.genericity` | No company-specific value in the repository: no company, person, domain (except `example.com` / `.test` placeholders in tests and docs), project id, billing account, order id or group address; every such value is configuration overridden by the adopter's YAML. | Operator, session of 2026-12-06 (common brief, hard rules) | in force |

## Proposed (not binding until the operator records them above)

None.
