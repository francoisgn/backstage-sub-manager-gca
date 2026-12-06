// Frontend wiring of the GCA license manager. Template file: not compiled by this repository.
//
// 1) New frontend system (packages/app/src/App.tsx): the plugin is discovered from the package once it is a
//    dependency of packages/app, or added explicitly:
import { createApp } from '@backstage/frontend-defaults';
import gcaLicenseManagerPlugin from '@belayline/backstage-plugin-gca-license-manager';

export const app = createApp({
  features: [gcaLicenseManagerPlugin],
});

// 2) Legacy frontend system (packages/app/src/App.tsx): use the legacy export and its page under the route
//    /gca-licenses (spec §4.1). The routable page is exported from LOT-002 on:
//
//    import { GcaLicenseManagerPage } from '@belayline/backstage-plugin-gca-license-manager';
//    <Route path="/gca-licenses" element={<GcaLicenseManagerPage />} />
