export interface Config {
  /** Configuration of the GCA license manager (docs/spec §10, templates/app-config.example.yaml). */
  gcaLicenseManager?: {
    /**
     * Shadow mode (SUITE.md §5): every external write (license assign / unassign, group add / remove, e-mail) is
     * logged and audited as `shadow_skip` instead of being sent. Default `true` in the example configuration.
     * @visibility backend
     */
    shadowMode?: boolean;
  };
}
