// Backend wiring of the GCA license manager (New Backend System only, ADR 0001). Copy the lines marked ADD into
// packages/backend/src/index.ts of your Backstage app. Template file: not compiled by this repository.
import { createBackend } from '@backstage/backend-defaults';

const backend = createBackend();

// ... your existing features (app, auth, catalog, permission, scaffolder, ...)

// ADD: the shared GCP foundation is a service (SUITE.md §4); its default factory is registered by the plugin, so
// nothing else is needed unless you override a part of it (directory, notifications) in your backend.
// ADD: the plugin itself.
backend.add(import('@gcp-backstage/backstage-plugin-gca-license-manager-backend'));

// OPTIONAL: your own directory adapter, eligibility rule or ITSM hook, as a module of the plugin that uses the
// extension points exported by @gcp-backstage/backstage-plugin-gca-license-manager-node (spec §8):
// backend.add(import('./modules/gcaDirectoryModule'));

backend.start();
