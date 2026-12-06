# 0002 — Google and data access: Consumer Procurement client in the plugin, Cloud Identity through gcp-core, ADC only, PostgreSQL 16 with Knex

**Status:** Accepted — 2026-12-06 (operator, suite decisions D2 and D12, session of 2026-12-06)

## Context

Google is the source of truth for active seats; PostgreSQL is the source of truth for intent, dates and history
(spec §1.3). Facts read on 2026-12-06 from the official reference of the Cloud Commerce Consumer Procurement API v1
([REST reference](https://cloud.google.com/marketplace/docs/reference/consumerprocurement/rest)):

- `GET /v1/{parent=billingAccounts/*}/orders` lists orders (`pageSize` default 25, max 200, `pageToken`, `filter` on
  `displayName` only); permission `consumerprocurement.orders.list`
  ([orders.list](https://cloud.google.com/marketplace/docs/reference/consumerprocurement/rest/v1/billingAccounts.orders/list)).
- An `Order` has `name` (`billingAccounts/{billing_account}/orders/{order}`), `displayName`, `lineItems[]`,
  `cancelledLineItems[]`, `createTime`, `updateTime`, `etag`. **It has no state field.** A line item carries
  `lineItemInfo.offer` (`billingAccounts/{billing_account}/offers/{offer}` or `services/{service}/standardOffers/{offer}`)
  and `lineItemInfo.subscription` (`startTime`, `endTime`, `autoRenewalEnabled`)
  ([Order](https://cloud.google.com/marketplace/docs/reference/consumerprocurement/rest/v1/billingAccounts.orders)).
- `GET /v1/{name=billingAccounts/*/orders/*/licensePool}` (`orders.getLicensePool`) returns a `LicensePool`:
  `name`, `licenseAssignmentProtocol` (union `manualAssignmentType` | `autoAssignmentType`), `availableLicenseCount`,
  `totalLicenseCount`; permission `consumerprocurement.licensePools.get`
  ([LicensePool](https://cloud.google.com/marketplace/docs/reference/consumerprocurement/rest/v1/LicensePool),
  [getLicensePool](https://cloud.google.com/marketplace/docs/reference/consumerprocurement/rest/v1/billingAccounts.orders/getLicensePool)).
- `POST …/licensePool:assign` and `:unassign` take `{ "usernames": [string] }` (format: an e-mail address); permissions
  `consumerprocurement.licensePools.assign` / `.unassign`
  ([assign](https://cloud.google.com/marketplace/docs/reference/consumerprocurement/rest/v1/billingAccounts.orders.licensePool/assign)).
- `GET …/licensePool:enumerateLicensedUsers` pages `licensedUsers[]` of `{ username, assignTime, recentUsageTime }`;
  `recentUsageTime` "may not be the most recent usage time, and will be updated regularly (within 24 hours)"
  ([enumerateLicensedUsers](https://cloud.google.com/marketplace/docs/reference/consumerprocurement/rest/v1/billingAccounts.orders.licensePool/enumerateLicensedUsers)).
- OAuth scope `https://www.googleapis.com/auth/cloud-platform` for every method above.

## Options

1. **Consumer Procurement and Cloud Identity clients both in the plugin.** Duplicates the groups client every suite
   plugin needs (Looker mirrors groups too). Rejected by SUITE.md §4.
2. **Consumer Procurement in the plugin, Cloud Identity groups, directory, notifications, shadow boundary, advisory
   lock and CSV from `gcp-core-node`** (chosen, SUITE.md §4 last paragraph).
3. **SQLite for tests.** SUITE.md §3 forbids it: behaviour of partial unique indexes, advisory locks and `TIMESTAMPTZ`
   differs.

## Decision

- The plugin ships `ConsumerProcurementClient` (ADC through `gcp-core` auth, `X-Goog-User-Project` when `quotaProject`
  is set) and a **deterministic simulator** selected by `gcaLicenseManager.gcp.mode: simulated` that honours the
  e-mail markers of spec §11.2 (`.slow`, `.iamslow`, `.idle`…).
- **Spec corrections from the reference** (no silent change, ADR 0005 lists them): the spec's
  "`licenseAssignmentProtocol == MANUAL`" is read as "`licenseAssignmentProtocol.manualAssignmentType` is present";
  an order's state, dates and auto-renewal are **derived** from its line items (`lineItemInfo.subscription`) and from
  `cancelledLineItems` — an order whose line items are all cancelled is *Cancelled*; *Active* means a subscription
  window that contains now and a pool with `totalLicenseCount > 0` (oracle `internal/service/subscription.go:31-104`).
- Credentials: ADC / Workload Identity Federation only, never a key file (spec §1.3, SUITE.md §5).
- Persistence: the plugin database from `coreServices.database`, Knex migrations in
  `plugins/gca-license-manager-backend/migrations`, run on start. Tables of spec §9.1 plus `external_grants`
  (ADR 0004). Tests run against a real PostgreSQL 16 (`GCA_TEST_DATABASE_URL`; a throwaway local cluster in the dev
  container, a service container in CI).
- Least-privilege permissions are listed in [`docs/iam-permissions.md`](../iam-permissions.md).

## Consequences

- Which offers are GCA offers is **not documented** in the reference above: detection cannot hard-code a service
  name. ADR 0004 §5 keeps a configurable match and opens a `status: needs-decision` question for the exact service
  identifier.
- A cancelled order's pool reads 0: the subscriptions history keeps the last seat count read while active (ADR 0004).

## Open questions

- Exact `services/{service}` value of the GCA Standard and Enterprise offers (to detect orders without a regex).
