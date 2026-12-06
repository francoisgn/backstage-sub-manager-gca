# Brief for a coding agent: contribute enterprise lessons learned to the open-source GCA license manager

You have access to the **open-source repository** of the Gemini Code Assist license manager (Go 1.26 portal + Cloud Run jobs + PostgreSQL + Terraform, Apache-2.0). An enterprise team runs a private fork in production-like conditions. This brief lists the **generic** improvements found in that fork, described by behaviour only: you do not have, and do not need, the fork's code. Re-implement each item in the upstream codebase, in its own style.

Companion document (context, comparison table): `gca-license-manager-oss-vs-fork-gaps.md`.

## Ground rules

1. **Anonymous and generic.** Never introduce a company name, people, e-mail addresses, domains, cloud project IDs, billing accounts, order IDs, group addresses, directory product names or HR API paths. Examples use `example.com`-style placeholders **only in tests and docs**, never in shipped configuration (see item 6).
2. **Put each thing where it belongs.** The repository holds only code and the per-environment infrastructure description (Terraform variables). Settings an operator tunes (links, durations, branch names, feature flags) go to `config/*.yaml`, environment variables or Terraform variables, with defaults that keep today's upstream behaviour (empty = feature off). **Business data is not configuration**: facts that have a source of truth elsewhere are read at runtime (orders and seats from the Procurement API, people attributes from the directory), and reference data owned by admins (role-code allow-list, exemptions) lives in the database, managed from the admin UI (with an optional CSV import). Never seed an organization's business data through migrations or YAML.
3. **One pull request per item** (or per small group noted below), each with: tests, wiki / docs update, changelog entry if the repo keeps one, `gofmt`, `go vet`, `staticcheck` and `go test ./...` green (integration tests with `TEST_DATABASE_URL` when the item touches the store), `terraform fmt` / `validate` for Terraform.
4. **Additive database migrations** only (new columns with defaults, new tables). Next free migration number in upstream at the time you start.
5. **Diagrams in Mermaid**, English everywhere, keep Apache-2.0 headers.
6. Do not change the default behaviour silently: when a rule changes (e.g. which dates the purge uses), document it in the functional specification and the scheduled-jobs page.

## Suggested order

| PR | Item | Size |
|---|---|---|
| 1 | Links validation + user / admin guide links (6) | S |
| 2 | Purge dates: database as source of truth, order-switch edge case documented, `dates_source` audit (1) | M |
| 3 | Read-only shadow mode + subscriptions history (2) | M |
| 4 | Mandatory escalation reason + readable approval cards (4) | S |
| 5 | Assigned-by visible (5) | S |
| 6 | Admin reservation "Assign / reserve" (3) | L |
| 7 | Maintenance pages + single IAP on the load balancer + request logs (7) | M |
| 8 | Deployer WIF binding restricted to one branch subject (8) | S |
| 9 | Generic OAuth2 HTTP directory adapter (9) | M |
| 10 | Re-date action with dry run and purge projection (generic part of 1) | M |
| 11 | CI hardening notes (10) | S |

---

## 1. Purge dates: the database is the source of truth

**Problem.** When an order (subscription) is replaced, Google re-assigns every license in the new order: `assignTime` becomes the switch date, and `recentUsageTime` is empty until the user works again. Upstream back-port (adoption of a Google-only license) copies Google's `assignTime` and sets `expires_at = back-port date + default duration`, so after a switch every adopted license looks new and its expiry moves months away.

**Behaviour to implement.**
- The purge uses only database `assigned_at` / `expires_at`; Google provides only the last usage (already copied into `last_usage_at` by the subscription refresh, which only moves it forward).
- Back-port chooses dates from the best known source, in order: an **external grant record** if the deployment provides one (generic hook: a table of `user_email, assigned_at, expires_at, duration` filled by an importer; empty table = skip), then Google `assignTime`, then the back-port time. Record the source in the audit detail as `dates_source` = `external` | `google` | `default`.
- **Keep** the existing rule that `migrated_at` counts as activity. Document it explicitly as an accepted edge case: *an order switch restarts the 7-day unused counter of every license, because the last usage does not survive the switch; without it, active users would be removed in bulk right after a switch.*

**Tests.** Back-port with and without an external grant; purge after a simulated order switch keeps users for `unused_days`.

**Docs.** Functional specification (unused / expiry rows), scheduled jobs (purge), a short "Purge dates" section (table: date → source).

## 2. Read-only shadow mode and subscriptions history

**Read-only shadow mode** (`GCP_READ_ONLY_SHADOW=true`, Terraform variable, default `false` upstream): every job and page runs; **writes to Google** (license assign / unassign, IAM group grant / revoke) are **logged and skipped** (explicit log line and audit entry `shadow_skip`). Purpose: run the portal next to a previous tool that stays the only writer, compare numbers, then switch. Show a visible "shadow mode" badge in the UI for admins.

**Subscriptions history** (Observability): every order seen on the billing account — name, state, start / end, seats (when a cancelled order's pool reads 0, keep the last known seat count), successor order. Data comes from the Procurement API listing already used for order detection.

**Order detection**: detect GCA orders **at runtime from the order's offer / product** returned by the Procurement API (keep the regex / explicit IDs as overrides), so other products on the same billing account are ignored without any list. Store each order seen in the database to build the history. No hard-coded order IDs and no exclusion list in code or YAML.

## 3. Admin reservation ("Assign / reserve")

**Problem.** Admins use manual assignment to reserve a license for someone; upstream removes it after 7 unused days like any other, and refuses to assign a user who already holds a license.

**Behaviour.**
- Rename the admin action to **Assign / reserve**, with a help text describing the behaviour below.
- Manual assignment sets a flag on the assignment (column, e.g. `admin_reserved BOOLEAN NOT NULL DEFAULT false`). Avoid the word "reserved" alone if upstream already uses it for in-flight seat reservations; label it **Reserved by admin**.
- A reserved license ends **only** at its expiry or by an admin removal (single, mass, or source of a transfer). It is excluded from: the idle (unused) purge, the monthly directory re-check removal / flagging, and the rollover eviction order (on a smaller new pool, reserved seats are kept first, oldest first; if reservations alone exceed the pool, the newest are requeued with priority and the audit lists them).
- Assign / reserve on a user who **already holds** a license: no error, no Google call; set the flag and extend `expires_at = max(current, now + duration)`; audit `license.reserve`; new e-mail event `license_reserved` (template pair, can be switched off in `policy.yaml`).
- Transfer target becomes a reservation; transfer to a current holder is refused with a message pointing to Assign / reserve.
- Inventory: badge and filter chip "Reserved by admin"; the "Unused ≥ N days" filter (and mass removal) and unused counters exclude reservations; Observability tile with the count. User page shows "Reserved by <admin>" instead of the purge date.
- Expiry reminders, if implemented, still apply.

**Tests.** Idle purge skips flagged; assign on holder flags and extends without Google call; rollover keeps reservations first; admin removal and expiry still end it.

## 4. Mandatory escalation reason and readable approval cards

- The escalation form asks for a **reason** (required, trimmed, e.g. 10–1000 characters), validated client-side and server-side; stored in a new column; shown on the admin approval card ("Reason"), in the admin escalation e-mail and in the user's history. Older escalations display **Not provided**.
- Approval cards must never show an empty red error block: show the directory reason when present, otherwise a neutral notice ("No directory answer recorded", or "Imported" when the request came from an importer). Empty form answers display "Not provided".

## 5. Assigned-by visible

The admin who provided a license (manual assignment, transfer target, back-port, queue served after an admin approval) is stored in `assigned_by` on every path, and shown in the inventory ("by <admin>") and decisions / audit views.

## 6. Links validation and guide links

- New links in `policy.yaml`: `user_guide` (linked from **every** user e-mail footer — "Please refer to the user guide for requirements, expiry rules, escalation contacts and IDE configuration" — and a **Help** entry in the top bar) and `admin_guide` (admins only: top bar and admin escalation e-mail).
- At policy load, every non-empty link must be an absolute `https` URL and must not point to a placeholder domain (`example.com`, `example.org`, `example.net` and subdomains): the process refuses to start, and the repository test that loads `config/policy.yaml` fails. Shipped config uses empty values instead of placeholders.
- Templates and pages render nothing for an empty link (no empty `href`, no dangling label; in text templates use whitespace trimming so no blank line remains).
- Note for test fixtures: they must use a non-placeholder domain too (e.g. a `.test` TLD).

## 7. Maintenance pages, single IAP on the load balancer, request logs

- **Single IAP**: when the portal is exposed through the external HTTPS load balancer, enable IAP **on the backend service only**; disable IAP directly on the Cloud Run service and set its ingress to *internal and load balancer* **in the same resource update** (the `run.app` URL is never public without IAP). Having IAP on both returned HTTP 500 with an empty body for unauthenticated requests. Keep the IAP service agent `run.invoker`. The app may accept both audiences during the transition.
- **Request logs** on the backend services (`log_config { enable = true, sample_rate = 1.0 }`).
- **Maintenance mode**: same image, `APP_MODE=maintenance`, no database, no secrets, minimal service account without roles; serves HTTP 503 + `Retry-After` with a self-contained page per host (portal / umbrella portal / generic) and `/healthz`. Its own Cloud Run service (memory ≥ 512Mi — Cloud Run rejects less with always-allocated CPU — and `cpu_idle = true`), serverless NEG and backend service behind IAP; Terraform booleans per domain switch the URL-map path matchers to it. Document planned use (merge request flipping the variable, plan, apply) and break-glass use (declared incident, export the URL map first as rollback artifact, second person confirms, back-port to Terraform the same day).
- Rollout script also updates the maintenance service image when it exists.

## 8. Deployer WIF binding restricted to one branch

When CI authenticates through a **shared** workload identity pool (owned by a platform team, accepting many projects and any branch), do not bind the deployer service account to `principalSet://…/attribute.project_path/<project>` (any branch could deploy). Bind it to one subject instead:

```
principal://iam.googleapis.com/<pool>/subject/project_path:<project>:ref_type:branch:ref:<deploy_branch>
```

(GitLab id_token `sub`, mapped to `google.subject` by the provider). Variable `deploy_branch` (default `main`, which must be a protected branch). Trade-off: tag pipelines can no longer deploy. Support both a dedicated project pool and an existing shared pool (variables for the existing pool / provider names; create the dedicated pool only when they are empty).

## 9. Generic OAuth2 HTTP directory adapter

Keep upstream's directory contract (status, site, business unit, role code for an e-mail). Add an optional adapter for directories behind an OAuth2 gateway: client-credentials token cached until shortly before expiry (fallback to a static token), person lookup, optional second call to resolve the role code, answer cache with TTL, timeouts, clear "unavailable" vs "not found" errors. Fully configurable endpoints and field paths; credentials from Secret Manager by name. Works for Microsoft Entra ID (via a gateway), LDAP behind an HTTP facade, Okta, Workday or any HR API.

## 10. Re-date action (generic part)

Super-admin action to give active adopted licenses the dates of their external grant (item 1 hook): **dry run by default** returning counts (changed, unchanged, without grant) and a **14-day purge projection** (expired / unused per day, with current dates and with the new dates, using exactly the purge rule, worst case: nobody uses their license meanwhile; exclude admin reservations from unused). Apply writes only to the database, is idempotent and audited. Test fixtures: the fake licensing backend simulates recent usage unless the test user carries an "idle" marker — use it for worst-case tests.

## 11. CI hardening notes (docs, optional changes)

Lessons from a saturated single runner: pin image registry to an internal mirror via one variable; prefer `if-not-present` pull policy; cache the Go build cache per job type (not only modules); `interruptible: true` for lint / test; never let the deploy job claim a production environment name while targeting a non-production project; run `terraform plan` on merge requests and a manual `apply` on the default branch with a dedicated, least-privilege identity.

---

## Definition of done (per PR)

- Behaviour above implemented, configurable, off or backward compatible by default.
- Tests added; all checks green.
- Docs: functional specification, scheduled jobs, configuration, notifications, deployment / runbook as relevant.
- No company-specific data: before pushing, grep the diff for e-mail addresses, domains other than placeholders in tests, cloud project IDs and product names of identity / HR systems.
