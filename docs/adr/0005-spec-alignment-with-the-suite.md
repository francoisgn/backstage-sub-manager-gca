# 0005 — Alignment of the specification with the suite contract

**Status:** Accepted — 2026-12-06 (operator, session of 2026-12-06; `docs/DECISIONS.md` › `spec.suite-alignment`, #38)

## Context

The specification ([spec](../spec/gca-license-manager-spec.md), 2026-12-02) predates the suite contract
(SUITE.md, 2026-12-06). Where they differ, SUITE.md wins (common brief) but a deviation from the spec must be visible.
The Consumer Procurement reference also contradicts two statements of the spec (ADR 0002).

## Options

1. Follow the spec literally. Breaks the suite conventions every adopter relies on.
2. **Follow SUITE.md and the official reference, keep the spec's intent, list every difference** (proposed).

## Decision (proposed)

| Topic | Spec | Implemented | Reason |
|---|---|---|---|
| REST prefix | `/api/gca-license-manager/...` | `/api/gca-license-manager/v1/...`, `GET /v1/health` public | SUITE.md §5 |
| Shadow mode key and default | `gcaLicenseManager.gcp.readOnlyShadow: false` | `gcaLicenseManager.shadowMode`, `true` in the example configuration, absent = `true` (fail safe); only `true`/`false` (also as strings), anything else is fatal | SUITE.md §5 |
| Packages | three + optional BigQuery module | four (`-node` added for extension points) + BigQuery module in LOT-004 | SUITE.md §2, ADR 0001 |
| Directory, groups, notifications providers | plugin extension points with built-in `catalog` / `http` / `simulated`, `cloud-identity-groups`, `smtp` / `log` | the built-ins come from `gcp-core-node`; the plugin's extension points accept an override | SUITE.md §4 |
| Audit table | `audit_log (id, actor, action, target_user, reason, ticket_ref, details_json, created_at)` | `gca_audit_log (id, occurred_at, actor, action, target, reason, ticket_ref, dry_run, details_json)` | SUITE.md §5 |
| Telemetry table | `api_calls` | `api_calls` with SUITE.md columns (target, operation, origin, duration_ms, outcome) | SUITE.md §5 (same intent) |
| Pool protocol | `licenseAssignmentProtocol == MANUAL` | `licenseAssignmentProtocol.manualAssignmentType` present | official reference (ADR 0002) |
| Order state | `subscriptions.state` read from the order | derived from line items and the pool | an `Order` has no state field (ADR 0002) |
| Queue priorities | 10 rollover, 5 buffer, 0 normal | + 15 for admin reservations displaced by a smaller pool | oracle (ADR 0004 §6) |

## Consequences

Until the operator accepts this ADR, code follows the "Implemented" column (it is the suite contract) and the issue
labelled `status: needs-decision` stays open.
