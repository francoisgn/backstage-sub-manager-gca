# gca-license-manager-node

Extension points of the GCA license manager backend (spec §8, ADR 0001). A company-specific integration is a small
backend module for the plugin id `gca-license-manager` that uses one of them; never a fork.

| Extension point | Method | Contract |
|---|---|---|
| `gcaDirectoryProviderExtensionPoint` | `setProvider` (one) | `lookupUser(email)` returns the account or `null`; throws on a technical error |
| `gcaEligibilityRuleExtensionPoint` | `addRule` (many) | evaluated after the built-in rules, by ascending `order` |
| `gcaCredentialsProviderExtensionPoint` | `setProvider` (one) | grant / revoke the access that goes with a license |
| `gcaUsageProviderExtensionPoint` | `setProvider` (one) | last usage by user, merged into the purge rule's last activity |
| `gcaNotificationProviderExtensionPoint` | `setProvider` (one) | sends the lifecycle e-mails or messages |
| `gcaApprovalHookExtensionPoint` | `addHook` (many) | `onEscalated`, `onApproved`, `onRejected`, `onAssigned`, `onRevoked` |
| `gcaExternalGrantsSourceExtensionPoint` | `setSource` (one) | rows of `external_grants` (dates of licenses granted outside the plugin) |

Setting a single-valued slot twice stops the backend with the ids of both modules.

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import { gcaEligibilityRuleExtensionPoint } from '@gcp-backstage/backstage-plugin-gca-license-manager-node';

export default createBackendModule({
  pluginId: 'gca-license-manager',
  moduleId: 'my-training-rule',
  register(reg) {
    reg.registerInit({
      deps: { rules: gcaEligibilityRuleExtensionPoint },
      async init({ rules }) {
        rules.addRule({
          id: 'training',
          order: 10,
          evaluate: async ({ trainingCompleted }) =>
            trainingCompleted ? { eligible: true } : { eligible: false, reasonCode: 'TRAINING_MISSING' },
        });
      },
    });
  },
});
```
