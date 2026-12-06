/**
 * Built-in credentials providers (spec §8.3): `cloud-identity-groups` (through the gcp-core groups client), `none`,
 * `simulated` (marker `.iamslow` on the local part times out, spec §11.2).
 */
import type { CloudIdentityGroupsClient } from '@belayline/backstage-plugin-gcp-core-node';
import type { GcaCredentialsProvider } from '@belayline/backstage-plugin-gca-license-manager-node';

/** A credentials failure; `retryable` sends the request to the recovery buffer. */
export class CredentialsError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = 'CredentialsError';
  }
}

/** Adds the user to every target group, removes from every one. */
export function createGroupsCredentials(
  client: CloudIdentityGroupsClient,
  groups: string[],
): GcaCredentialsProvider {
  return {
    id: 'cloud-identity-groups',
    async grantAccess(email) {
      for (const g of groups) await client.addMember(g, email);
    },
    async revokeAccess(email) {
      for (const g of groups) await client.removeMember(g, email);
    },
    async listPrincipals() {
      const out = new Map<string, 'MEMBER' | 'MANAGER' | 'OWNER'>();
      for (const g of groups)
        for (const m of await client.listMembers(g)) out.set(m.email, 'MEMBER');
      return [...out].map(([email, role]) => ({ email, role }));
    },
  };
}

/** The adopter grants the roles another way. */
export function createNoCredentials(): GcaCredentialsProvider {
  return {
    id: 'none',
    async grantAccess() {},
    async revokeAccess() {},
    async listPrincipals() {
      return [];
    },
  };
}

export function createSimulatedCredentials(): GcaCredentialsProvider & {
  members: Set<string>;
} {
  const members = new Set<string>();
  return {
    id: 'simulated',
    members,
    async grantAccess(email) {
      if (email.split('@')[0].endsWith('.iamslow'))
        throw new CredentialsError('simulated credentials timeout', true);
      members.add(email);
    },
    async revokeAccess(email) {
      members.delete(email);
    },
    async listPrincipals() {
      return [...members].map(email => ({ email, role: 'MEMBER' as const }));
    },
  };
}
