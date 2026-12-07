# 0001 — Architecture and package layout: four packages, New Backend System, gcp-core as a service

**Status:** Accepted — 2026-12-06 (operator, decisions D2 and D4 of the suite, session of 2026-12-06)

## Context

The product manages Gemini Code Assist (GCA) named-user licenses in Backstage: a self-service request flow, an admin
control plane and observability ([spec §1–§6](../spec/gca-license-manager-spec.md)). It belongs to a suite of five
plugins that share one foundation, `gcp-core` (SUITE.md §1, §4). Facts that constrain the layout (read 2026-12-06):

- Backend plugins and modules are built with `createBackendPlugin`, `createBackendModule` and
  `createExtensionPoint` of `@backstage/backend-plugin-api`
  ([Building backend plugins and modules](https://backstage.io/docs/backend-system/building-plugins-and-modules/index)).
- "Extension points for a given plugin are also only accessible to modules that extend that same plugin"
  ([Extension points](https://backstage.io/docs/backend-system/architecture/extension-points)): a plugin cannot call
  another plugin's extension points, so the shared foundation is a **service** (`createServiceRef`), not a plugin
  (SUITE.md §4, D2).
- Package roles of the Backstage CLI: `frontend-plugin`, `backend-plugin`, `common-library`, `node-library`,
  `web-library`, `backend-plugin-module` ([Build system](https://backstage.io/docs/tooling/cli/build-system)).
- The new frontend system is stable from `@backstage/frontend-plugin-api` 1.0
  ([Frontend system](https://backstage.io/docs/frontend-system/)); apps not yet migrated still use the legacy
  `createPlugin` of `@backstage/core-plugin-api`.
- Backend routes require authentication by default; a route opts out with `httpRouter.addAuthPolicy`
  ([HTTP router service](https://backstage.io/docs/backend-system/core-services/http-router)).

## Options

1. **Three packages as the spec lists them** (frontend, backend, `-common`) plus an optional BigQuery module. The
   extension points would live in the backend package: an adopter's module (directory adapter, ITSM hook) would then
   depend on the whole backend plugin, its migrations and its router.
2. **Four packages: frontend, backend, `-common`, `-node`** (chosen). `-node` holds the extension points and the
   provider contracts (SUITE.md §2 names it); adopter modules depend on it only. The BigQuery usage module is a fifth
   package added in LOT-004 when it is built (spec §3.1), not before.
3. **Legacy backend support** (`createRouter`). Doubles wiring and tests for a system Backstage deprecated; the suite
   targets the New Backend System only (SUITE.md §3). Rejected.

## Decision

- Packages (SUITE.md §2, scope `@gcp-backstage`, G4; D4 first named it `@belayline`):
  `@gcp-backstage/backstage-plugin-gca-license-manager` (role `frontend-plugin`), `-backend` (`backend-plugin`),
  `-common` (`common-library`), `-node` (`node-library`). Plugin id `gca-license-manager`, configuration root
  `gcaLicenseManager`.
- **`-common` is isomorphic**: contracts (Zod), permissions, constants and **every pure engine** (eligibility, seat
  accounting, queue order, purge rule, rollover selection, back-port dates, re-date projection, order detection)
  — ADR 0003.
- **`-node`** exports the extension points of spec §8 (directory, eligibility rules, credentials, usage,
  notifications, approval hooks, external grants source) and the contracts they implement.
- **`-backend`** holds the Consumer Procurement client and its simulator, the Knex migrations, the stores, the REST
  router under `/api/gca-license-manager/v1`, and the jobs. It consumes `gcp-core-node` (`gcpCoreServiceRef`) for the
  directory provider, the Cloud Identity groups client, `shadowWrite()`, `withAdvisoryLock()`, CSV and notifications
  once `gcp-core` M1 is published (Yarn git dependency pinned to a commit, SUITE.md §2, D5).
- **Frontend**: new frontend system plugin (`createFrontendPlugin`) and a legacy `createPlugin` export built from
  the same components (SUITE.md §3).
- Import boundaries are enforced per package by `scripts/eslint-import-boundary.cjs` (the frontend never imports a
  Node-side package; `-common` imports no Backstage runtime package).

## Consequences

- The engines are unit-tested without a database or a backend; the backend tests cover wiring and SQL against a real
  PostgreSQL 16 (ADR 0002).
- Until `gcp-core-node` is published, backend code that needs it is written against its documented API
  (`gcp-core-api.md` of the suite) and lands after the engines; Phase A depends on nothing from it.
- The BigQuery usage module is deferred to LOT-004; its absence changes nothing for adopters who do not opt in.
