# 0003 — Pure engines in `-common`, ported from the behavioural oracle with file:line citations

**Status:** Accepted — 2026-12-06 (operator, decision D1 of the suite, session of 2026-12-06)

## Context

The standalone Go portal `gcp-gca-lic-mgmt` (Apache-2.0, kept in maintenance) implements the same domain and runs
in production-like conditions. The suite makes it the **behavioural oracle** of this plugin: its functional
specification (`docs/wiki/Functional-Specification.md`, `Request-Lifecycle.md`, `Scheduled-Jobs.md`,
`Data-Model.md`) and its tests (`internal/service`, `internal/store`) are ported as test scenarios (SUITE.md §1, D1).
The rules that cost the most when wrong — who loses a seat, when a license is removed, who is served first — are
pure functions of a few dates and flags.

## Options

1. **Re-derive the rules from the spec alone.** The spec is shorter than the oracle on edge cases (order switch,
   reservations exceeding a smaller pool, buffered priority, the 14-day projection windows). Rejected.
2. **Port the oracle's rules as pure TypeScript functions in `-common`, test first, each test citing the oracle**
   (chosen).
3. **Call the Go portal.** Not a dependency the suite wants (it is in maintenance). Rejected.

## Decision

- Each rule is a pure, deterministic function in `plugins/gca-license-manager-common/src/engine/`, with `now`
  passed in (no clock reads), no I/O and no Backstage import: eligibility, seat accounting, queue ordering, purge
  rule and last activity, rollover keep-order, back-port dates (`dates_source`), re-date plan and 14-day purge
  projection, order detection and subscription state, directory re-check due date and outcome.
- Every ported test names its oracle source as `oracle: <path>:<line>` in the test name or a comment (path relative
  to the oracle repository, read at its head `1cb8855` of 2026-12-06). A rule where the spec and the oracle differ follows the
  spec unless ADR 0004 or 0005 says otherwise, and the test says which.
- Coverage of `-common/src/engine` stays ≥ 80 % (SUITE.md §3); tests are written first and seen red.

## Consequences

- The backend services become thin: read rows, call an engine, write rows in one transaction.
- When the oracle changes a rule, the cited line tells which TypeScript test to revisit.
