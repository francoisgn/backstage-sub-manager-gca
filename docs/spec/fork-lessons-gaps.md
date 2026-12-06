# Gemini Code Assist license manager: open source upstream vs enterprise fork

## Purpose and audience

This note lists the functional and technical gaps between:

- **Upstream (open source):** the organization-agnostic Gemini Code Assist (GCA) license manager, published under the Apache-2.0 license.
- **Enterprise fork:** a version adapted for a large company. It is deployed on Google Cloud, runs side by side with a previous Apps Script tool (called *v1* below) and is evolving into a self-service internal developer platform (IDP).

It is meant for maintainers of either version, for teams that plan to adopt the upstream project in a corporate setting, and for anyone deciding which fork features are worth contributing back upstream. Company-specific identifiers are left out on purpose.

**Comparison base:** the fork branched from the upstream merge commit `30090b9`. Since then, the fork has 83 commits (189 files changed, about 35,500 lines added). Upstream has 1 commit the fork does not have: a README badge.

---

## Summary

| Area | Upstream (open source) | Enterprise fork | Why the fork differs |
|---|---|---|---|
| Identity / eligibility source | Generic HTTP directory client and simulator, with an allow-list of job / role codes | Same contract, plus an OAuth2 *client-credentials* adapter with token caching and a 2-step lookup (person, then role code). A seeded role-code list. A roster of admins checked against the directory. | Plug into the company's identity / HR source |
| Subscriptions (orders) | Orders detected by regex or by explicit IDs; force refresh; migration to the newest order | Same, plus a **subscription history** in Observability (active and past orders, seat counts, successor order) and a **read-only shadow mode** | Run next to v1 safely; audit order changes |
| Dates used by the purge | Back-port copies Google's `assignTime`; expiry = default duration from the back-port | Database is the source of truth; **v1 start / end dates** used when known; *re-date from v1* action with a dry run | Google's `assignTime` is reset on each order switch |
| Unused-license purge | 7 days; activity = latest of assignment, **order migration**, last usage | Same rule; **admin reservations** are never removed for inactivity | Admins need guaranteed seats |
| Request lifecycle | Auto-approval, escalation, waiting list, buffer, transfer, removal | Plus: **mandatory escalation reason**, **Assign / reserve** (admin reservation, end date extension, *assigned by* shown), reinstatement of users with a prior admin approval | Admin workflow and traceability |
| Legacy migration | n/a | **v1 importer** (one shot and incremental), **Double Run** daily delta sync, `v1_grants` table, back-fill of history | Replace a running tool without a big bang |
| Notifications | Mock-up templates, links in `policy.yaml` | **User guide link in every e-mail**, admin guide link, **links validated at start-up** (placeholders rejected), new *reserved* e-mail | Avoid broken links reaching users |
| UI | Single-module portal | **IDP shell** with modules under `/<module>` (GCA under `/gca`), legacy host redirect, admin roster tab, layout fixes | Portal becomes an IDP |
| Edge / access | Cloud Run with built-in IAP | **External HTTPS load balancer** + managed certificates, **single IAP on the load balancer**, `run.app` closed, request logs, **per-domain maintenance pages** | Custom domains, maintenance, auditability |
| Infrastructure | Terraform, one project | Private IP Cloud SQL and direct VPC egress, regional secret replication, **per-environment variable files**, GCS state backend | Company organization policies and network |
| CI/CD | GitHub Actions (CI, release, wiki sync, Dependabot); a GitLab CI file | **GitLab CI** on company runners, daemonless image build (`crane`), keyless deploy through a **shared company WIF pool** with a **branch-bound subject** | Company toolchain and cloud foundation |

---

## 1. Identity and eligibility

**Upstream** defines a directory contract: given an e-mail, return the account status, the site, the business unit and a job / role code. An HTTP client and a simulator implement it. Auto-approval relies on the account status and a role-code allow-list stored in the database (*Admin → codes*), plus an optional business-unit filter.

**Enterprise fork:**

- Keeps the same contract. It plugs into the company's identity / HR directory through an HTTP adapter that:
  - gets an **OAuth2 client-credentials token**, caches it until shortly before expiry, and falls back to a static token;
  - looks up the person, then resolves the role code with a second call;
  - caches the answers to limit calls.
- Any classic identity source fits behind this adapter: Microsoft Entra ID, LDAP / Active Directory, Okta, Workday, an HR API, and so on. The rest of the portal only sees the generic contract.
- Seeds the company's role-code allow-list through a database migration (company-specific data).
- Adds an **Administrators** tab, the *admin roster*. It lists the admins declared in `roles.yaml` and checks each one against the directory, in read-only mode. Role changes still go through a merge request.
- The monthly directory re-check skips **admin reservations**: the admin vouched for the user.

---

## 2. Subscriptions and purge rules

### 2.1 Subscriptions can be queried

Both versions use the **Cloud Commerce Consumer Procurement API** on the billing account:

- list the orders (offer, display name, state, start / end, line items);
- get the license pool of an order (total, assigned, available);
- list the licensed users, with **`assignTime`** and **`recentUsageTime`**;
- assign / unassign users.

| Use | Upstream | Enterprise fork |
|---|---|---|
| Detect GCA orders | Regex on offer / display name (`GCA_ORDER_MATCH`) or explicit IDs (`GCA_ORDER_IDS`) | Same, plus an exclusion list of non-GCA orders on the same billing account and enrichment of known historical orders. These lists are **hard-coded company metadata**: see section 9. |
| Current subscription | Newest active order; licenses migrated when it changes; *Force subscription refresh* (super admin) | Same |
| History | — | **Subscriptions history** in Observability: every order, state, seats (with a fallback for cancelled orders whose pool reads 0), successor order |
| Safety | — | **Read-only shadow mode** (`GCP_READ_ONLY_SHADOW`): reads go to Google, writes (assign / unassign, group grant / revoke) are logged and skipped. This lets the portal run next to v1, which stays the only writer. |

### 2.2 The order assignment date is not carried over

When an order is replaced (renewal, resize, new contract), Google **re-assigns every license in the new order**. In the new order, `assignTime` is the date of the switch, not the date the user first got a license.

- **Upstream:** a license adopted from Google (*back-port* of a Google-only license) takes Google's `assignTime` and an expiry of *back-port date + default duration*. After an order switch, every back-ported license therefore looks freshly assigned, and its expiry moves months into the future.
- **Enterprise fork:** the **database is the source of truth for dates** (`assigned_at`, `expires_at`). Google is only used for the **last usage**.
  - **Back-port:** it uses the **v1 start / end dates** when the user is active in the imported v1 data (table `v1_grants`). Otherwise it falls back to Google's `assignTime`, and finally to the back-port date. The source used is written to the audit trail (`dates_source`: `v1`, `google` or `default`).
  - **Re-date from v1:** this super-admin action fixes licenses back-ported before their v1 dates were known. It always shows a **dry run** first: how many licenses change, and a **14-day projection** of removals for *expired* and *unused*, with the current dates and with the v1 dates. Apply only writes to the database, is idempotent and is audited.

### 2.3 A subscription change resets the unused-license counters

Both versions use the same unused rule. A license is removed when the latest of these dates is older than `unused_days` (7 by default):

- assignment;
- **order migration (`migrated_at`)**;
- last usage stored in the database;
- Google's `recentUsageTime`.

The last usage **does not survive an order switch**: Google reports no usage in the new order until the user works again. Counting the migration as activity prevents a mass removal of active users right after a switch. The trade-off is that **every license gets a fresh 7-day unused window after an order switch**. The enterprise fork documents this as an **accepted edge case**.

The fork adds one rule: **admin reservations are never removed for inactivity**, only at their end date or by an admin.

```mermaid
flowchart LR
  A["Order A<br/>user active, last usage D-3"] -->|order switch on day S| B["Order B<br/>assignTime = S<br/>recentUsageTime = none"]
  B --> C{"Unused rule<br/>latest of assignment,<br/>migrated_at = S,<br/>last usage"}
  C -->|"no usage until S+7"| D["Removed as unused on S+7"]
  C -->|"used before S+7"| E["Kept"]
  B -.->|"enterprise fork: dates kept in DB<br/>(v1 / original assignment)"| F["Expiry unchanged"]
```

---

## 3. Request lifecycle and admin features

Common to both versions:

- directory check;
- auto-approval;
- escalation to admins;
- waiting list with priorities;
- recovery buffer with automatic retry;
- transfer;
- single and mass removal;
- deviations (Google-only / database-only) and back-port;
- notifications journal and audit log.

Added in the enterprise fork:

- **Escalation reason:** the user must give a reason (10 to 1000 characters) to escalate. It is shown on the approval card and in the admin e-mail; older requests show *Not provided*. Approval cards no longer show an empty red block when the request has no directory answer (for example imported requests).
- **Assign / reserve (admin reservation):**
  - an admin assignment flags the license *Reserved by admin*;
  - the license is protected from the unused purge and from the directory re-check;
  - it keeps its seat first at a subscription rollover (oldest first; if reservations alone exceed the new pool, the newest are requeued and audited);
  - assigning a user who already holds a license extends its end date (never shortens it) and sends a *reserved* e-mail;
  - the inventory shows **who assigned** each license, with a *Reserved by admin* filter, and the unused filters exclude reservations.
- **Reinstatement:** a returning user with an unexpired prior admin approval is approved again without a new review, with a bounded duration.
- Performance: a stale-while-revalidate cache of the pool counter, single-pass KPI queries and parallel page reads.

---

## 4. Migration from a legacy tool

Specific to the enterprise fork, which replaces a running Apps Script tool:

- **v1 importer** (`gcalm import-v1-sheet`): imports v1 requests, licenses, removals and logs from the legacy spreadsheet or from a JSON snapshot. It works one shot and incrementally, with batching, and back-fills observability history.
- **Double Run:** a super-admin switch that enables a daily delta sync from v1 (`v1-sheet-sync` job), then reconciles with the Google pool. v2 then shows the same deviations as v1.
- **`v1_grants`:** a snapshot of the licenses active in v1, with their v1 start / end dates. It feeds the back-port and *re-date from v1*.
- **Read-only shadow mode** (see 2.1) and paused schedulers during the coexistence phase.
- A gap register and parity checklist against v1 live in the fork's documentation (not code).

---

## 5. Notifications and links

- **Upstream:** mock-up e-mail templates. Links (training, usage policy, IDE guide, support) come from `policy.yaml`, and the upstream values are placeholders.
- **Enterprise fork:**
  - new `user_guide` and `admin_guide` links;
  - **every user e-mail ends with the user guide link**, the admin escalation e-mail links the admin guide, and the top bar shows *Help* and *Admin guide* (admins only);
  - **links are validated when the policy loads**: only absolute `https` URLs are accepted, and placeholder domains (`example.com` / `.org` / `.net`) stop the start-up and fail CI;
  - empty links are hidden in e-mails and pages;
  - a new `license_reserved` event and template.

---

## 6. UI and IDP shell

- **Upstream:** a single portal (*My license*, *Admin*, *Observability*, *Feedback*).
- **Enterprise fork:**
  - an **IDP shell** with an IDP home and a module switcher;
  - each module is mounted under `/<module>` (`APP_MODULES`, GCA under `/gca`);
  - links are module-relative;
  - the former single-module host redirects to `<IDP root>/gca` (`LEGACY_HOSTS`);
  - `BASE_URL` is now the IDP root;
  - layout fixes (one-line navigation and user name), no hero illustration;
  - *Recovery buffer* naming.

---

## 7. Infrastructure (Terraform)

| Topic | Upstream | Enterprise fork |
|---|---|---|
| Exposure | Cloud Run with built-in IAP | Global external HTTPS load balancer, static IPs, Google-managed certificates for the module and IDP domains; URL map ready for path-based routing |
| IAP | On Cloud Run | **Single IAP on the load balancer backend**. Cloud Run ingress is limited to *internal and load balancer*, so the `run.app` URL is closed. Enabling IAP on both Cloud Run and the load balancer caused HTTP 500 on the custom domains. |
| Logs | Default | Load balancer request logs (sample rate 1.0) |
| Maintenance | — | `gcalm-maintenance` Cloud Run service (same image, `APP_MODE=maintenance`, no database or secrets, service account without roles), behind IAP. `maintenance_<module>` variables switch one domain to a 503 page with `Retry-After`. Break-glass procedure documented. |
| Database / network | Cloud SQL | Private IP Cloud SQL, direct VPC egress |
| Secrets | Default replication | Regional user-managed replication (organization location policy); cross-project read of the directory credentials during the transition |
| Variables | `example.tfvars` | **Per-environment variable files** (no secrets), GCS state backend |
| Keyless CI/CD | Dedicated WIF pool and provider in the project, condition *project + protected ref* | Option to use an **existing shared company WIF pool** (default). Because that shared provider accepts any branch, the deployer binding targets **one subject**: `project_path:<project>:ref_type:branch:ref:<deploy_branch>` (default `main`, protected). Tag pipelines no longer deploy. The shared pool itself is not modified. |

---

## 8. CI/CD and known limits

- **Upstream:** GitHub Actions for CI, release and wiki sync, plus Dependabot. A GitLab CI file is also present.
- **Enterprise fork:** GitLab CI only.
  - Stages: lint (gofmt, vet, staticcheck, govulncheck, Terraform fmt / validate, secret scan), integration tests with PostgreSQL, daemonless image build (`crane`), and image rollout to Cloud Run (manual on the default branch).
  - **No Terraform plan / apply in CI** yet: infrastructure changes are applied by an operator, with the plan reviewed.
  - Only a development environment is wired.
- **Known limits observed:**
  - a single company runner that can reach the public image registry;
  - images pulled on every job;
  - no Go build cache between jobs.

  When about ten pipelines ran at the same time, jobs took 5 to 10 times longer and image pulls timed out. Mitigations in use: cancel non-urgent pipelines, validate locally (gofmt, build, vet, staticcheck, unit tests), merge in order. Planned: an internal image mirror, a second runner, a Go build cache, and Terraform jobs in CI. A comparative CI/CD audit is in the backlog.

---

## 9. Upstream features missing in the fork, and candidates to contribute back

**Upstream has, the fork does not use:** the GitHub Actions release and wiki workflows (the fork keeps the files but runs GitLab CI), and the README badge commit. No upstream functional feature is missing in the fork.

**Generic, worth upstreaming:**

1. Read-only **shadow mode** for side-by-side runs.
2. **Subscriptions history** and successor detection.
3. **Database-first dates** for back-port, with a pluggable *external grant* source (generalizing `v1_grants`) and the **re-date dry run with purge projection**.
4. **Admin reservation** (Assign / reserve).
5. **Mandatory escalation reason** and readable approval cards.
6. **Links validation** and the *user guide in every e-mail* footer.
7. **Single IAP on a load balancer** with **maintenance pages**, as an optional Terraform module.
8. **Shared WIF pool option with a branch-bound subject binding.**
9. OAuth2 client-credentials support and token caching in the generic HTTP directory client.
10. Admin roster checked against the directory.
11. Optional IDP shell / module prefix.

**Company-specific, keep in the fork:**

- the role-code seed list;
- the billing-account and order metadata hard-coded in the procurement adapter: to remove, not to move to configuration. GCA orders should be discovered at runtime from the order offer / product returned by the Procurement API, the history kept in the database; the billing account is per-environment infrastructure (Terraform variable). Business reference data (role-code allow-list) belongs in the database, managed from the admin UI, not in migrations or YAML;
- the v1 spreadsheet importer and its column mapping;
- per-environment values, domains and runner settings.

---

## Appendix: method

- Upstream compared at its default branch head `61dd08a`; fork compared at its main branch head `cda2283`; common ancestor `30090b9`.
- `git diff --stat`, `--dirstat` and `--name-status` between `30090b9` and the fork head; targeted diffs of `internal/` (gcp, service, directory, importer, mail, web, store migrations), `cmd/`, `deploy/terraform/`, `config/` and the CI files; fork commit log `30090b9..cda2283`.
- Each item above was checked in the code at the fork head (for example the shadow wrapper, the purge and migration rules, the back-port date source, the module prefix, the maintenance service, the WIF binding), not only in the documentation.
