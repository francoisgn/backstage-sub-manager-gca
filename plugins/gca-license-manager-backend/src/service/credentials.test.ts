import {
  CloudIdentityGroupsClient,
  createSimulatedCloudIdentityGroupsClient,
} from '@gcp-backstage/backstage-plugin-gcp-core-node';
import { createGroupsCredentials } from './credentials';

// Review LOT-001 finding 6, spec §7.3: the reconciliation must see OWNER and MANAGER to never remove them.
describe('cloud-identity-groups credentials', () => {
  it('reports the strongest Cloud Identity role of each principal across the target groups', async () => {
    const base = createSimulatedCloudIdentityGroupsClient({});
    const members: Record<
      string,
      Awaited<ReturnType<CloudIdentityGroupsClient['listMembers']>>
    > = {
      'a@example.com': [
        {
          email: 'owner@example.com',
          roles: ['MEMBER', 'OWNER'],
          type: 'USER',
        },
        { email: 'user@example.com', roles: ['MEMBER'], type: 'USER' },
      ],
      'b@example.com': [
        {
          email: 'user@example.com',
          roles: ['MEMBER', 'MANAGER'],
          type: 'USER',
        },
        { email: 'owner@example.com', roles: ['MEMBER'], type: 'USER' },
      ],
    };
    const client = { ...base, listMembers: async (g: string) => members[g] };
    const provider = createGroupsCredentials(client, [
      'a@example.com',
      'b@example.com',
    ]);
    expect(
      (await provider.listPrincipals()).sort((x, y) =>
        x.email.localeCompare(y.email),
      ),
    ).toEqual([
      { email: 'owner@example.com', role: 'OWNER' },
      { email: 'user@example.com', role: 'MANAGER' },
    ]);
  });

  it('adds to and removes from every target group', async () => {
    const client = createSimulatedCloudIdentityGroupsClient({
      'a@example.com': [],
      'b@example.com': [],
    });
    const provider = createGroupsCredentials(client, [
      'a@example.com',
      'b@example.com',
    ]);
    await provider.grantAccess('jane@example.com');
    expect(await client.isMember('b@example.com', 'jane@example.com')).toBe(
      true,
    );
    await provider.revokeAccess('jane@example.com');
    expect(await client.isMember('a@example.com', 'jane@example.com')).toBe(
      false,
    );
  });
});
