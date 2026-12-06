# 0004 — Fork lessons (D1): database-first dates, external grants, re-date with projection, subscriptions history, runtime order detection, admin reservation, admin roster, shadow badge

**Status:** Accepted — 2026-12-06 (operator, decision D1 of the suite, session of 2026-12-06)

## Context

An enterprise fork of the oracle ran in production-like conditions and found generic gaps
([`docs/spec/fork-lessons-brief.md`](../spec/fork-lessons-brief.md),
[`docs/spec/fork-lessons-gaps.md`](../spec/fork-lessons-gaps.md)). The operator decided (D1) that the **generic**
lessons are implemented in this plugin as part of the specification. Items about Go, Terraform, Cloud Run, IAP,
maintenance pages, runners and the WIF binding (brief items 7, 8, 11) are out of scope: hosting Backstage is the
adopter's concern (spec §2.1). Most items already exist in the oracle (`internal/service/backport.go`, `redate.go`,
`shadow.go`, `subscription.go`), which gives tested behaviour to port (ADR 0003).

## Decision

Each item below is part of the specification from now on, with the lot that delivers it ([LOTS.md](../LOTS.md)).

1. **Database-first dates** (brief §1). The purge decides with `license_assignments.assigned_at` / `expires_at` only;
   Google contributes the last usage (`last_usage_at`, moved forward only, plus the live `recentUsageTime`).
   `migrated_at` counts as activity: **accepted edge case — an order switch restarts the unused counter of every
   license**, because the last usage does not survive the switch. Engine in LOT-001, purge job in LOT-002.
2. **External grants hook and `dates_source`** (brief §1). Table `external_grants (user_email, assigned_at,
   expires_at, duration, imported_at)`, empty by default, never written by the plugin; filled by an adopter importer
   through the `gcaExternalGrantsSourceExtensionPoint` (or plain SQL / the bulk importer of LOT-004). A back-port takes
   its dates from the grant (`external`), else Google `assignTime` with default duration from the back-port
   (`google`), else the back-port time (`default`); `dates_source` is written to the audit detail. Engine and table in
   LOT-001, back-port action in LOT-003.
3. **Re-date action with dry run and 14-day purge projection** (brief §10). Super admin; dry run by default (counts
   changed / unchanged / without grant / reserved, first 50 changes, projection day 0 to 14 with current and new
   dates, worst case: no usage); apply re-computes under a lock and refuses when the number of changes differs from
   the confirmed one; database only, idempotent, audited `license.redate`. Engine in LOT-001, endpoint and UI in
   LOT-003.
4. **Subscriptions history with successor order** (brief §2). Every GCA order seen is stored and never deleted:
   name, offer, state (Active / Inactive / Cancelled), start / end, seats, **last known seat count** while active,
   `replaced_by`. Table and engine in LOT-001, refresh job in LOT-002, Observability view in LOT-004.
5. **Runtime GCA order detection from offer / product** (brief §2). An order is GCA when one of its line item offers
   (cancelled ones included) matches the configured `gcp.offerServices` list (service part of
   `services/{service}/standardOffers/{offer}`), or — while that list is empty — when its offers and display name
   match `gcp.orderMatchPattern`; explicit `gcp.orderIds` restrict the set. No hard-coded order id and no exclusion
   list in code or YAML. The exact GCA service identifier is not documented (ADR 0002, open question): the default
   list is empty and an issue `status: needs-decision` asks for it. Engine in LOT-001.
6. **Admin reservation "Assign / reserve"** (brief §3; already in spec §5.4). Kept as the spec says, plus the oracle's
   rollover rule: reservations that exceed a smaller pool are requeued with priority **15**, ahead of the rollover
   priority 10 (oracle `internal/domain/domain.go:142`, `PriorityAdminReservation`, oracle head `1cb8855`). Engine in LOT-001, action in LOT-003.
7. **Mandatory escalation reason and readable approval cards** (brief §4; already in spec §4.3): reason 10–1000
   characters once trimmed, server-side check, older requests show *Not provided*. LOT-002 / LOT-003.
8. **Assigned-by on every path** (brief §5): manual assignment, transfer target, approval, back-port, and the job
   that finishes them later. LOT-002 / LOT-003.
9. **Links validation** (brief §6): every non-empty link is absolute `https`, placeholder domains refused at start in
   production (SUITE.md §5); empty link = hidden; `userGuide` link in every user e-mail footer, `adminGuide` for
   admins. Config reader in LOT-001, rendering in LOT-002.
10. **Admin roster** (gaps §1): the Administrators view lists the configured admin and super-admin groups' members
    with their live directory health (*Active*, *Inactive*, *Not Found*, *Directory Unavailable*), read only. LOT-003.
11. **Shadow mode badge** (brief §2): admins see a *Shadow mode* badge on every page while
    `gcaLicenseManager.shadowMode` is true (`ShadowModeBadge` of `gcp-core-react`). The shadow semantics are the
    oracle's (`docs/wiki/Functional-Specification.md` › Read-only shadow mode): a skipped write never records the action
    it stands for. LOT-002.
12. **Generic OAuth2 directory adapter** (brief §9): provided by `gcp-core-node` (directory `http` with
    `oauth2-client-credentials`, token cache, optional second call). Nothing to build here beyond configuration.

## Consequences

- New tables or columns: `external_grants`; `subscriptions.offer`, `seats_last_known`, `seats_known_at`,
  `cancelled`; `license_assignments.admin_reserved_by`, `admin_reserved_at`; `license_requests.escalation_reason`
  (spec name). All additive.
- The rules above are tested from the oracle's scenarios (ADR 0003).
