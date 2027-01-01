/** D-443 — an owner who pasted a Zendesk or Shopify key earlier goes over to a client ID and a secret by editing. */
import { expect, it, vi } from 'vitest';
import type { ConnectionRequirement } from '@recued/contracts';
import { connectCandidates } from '../settings/install-connect-picker.js';
import { clickAction, connection, field, flush, mountPanel } from './helpers/vendor-prefilled-enroll-rig.js';

const edit = async (vendor: string, base_url: string) => {
  const replace = vi.fn(async () => { throw new Error('only what was asked for matters here'); });
  const { host, panel } = mountPanel({ connections: [connection('desk', { vendor, base_url, auth_type: 'bearer' })], runRotateCredentials: replace });
  await panel.whenLoaded(); await flush();
  clickAction(host, { action: 'connections-edit', kind: 'api', name: 'desk' });
  field(host, 'auth.type', 'oauth2_client_credentials', 'SELECT');
  await flush();
  return { host, panel, replace };
};

it.each([['zendesk', 'https://coral.zendesk.com'], ['shopify', 'https://coral.myshopify.com']])(
  '%s: asks for the ID and the secret, not for an address Recued knows', async (vendor, base_url) => {
    const { host, panel, replace } = await edit(vendor, base_url);
    try {
      expect(host.innerHTML).toContain('data-conn-field="auth.client_secret"');
      expect(host.innerHTML).not.toContain('data-conn-field="auth.token_endpoint"');
      field(host, 'auth.client_id', 'desk');
      field(host, 'auth.client_secret', 'hush');
      clickAction(host, { action: 'connections-submit-form' });
      await flush(25);
      expect(replace).toHaveBeenCalledOnce();
      expect((replace.mock.calls as unknown[][])[0]![0]).toMatchObject({ name: 'desk', kind: 'api', patch: {
        config: { vendor, base_url }, auth: { type: 'oauth2_client_credentials', client_id: 'desk', client_secret: 'hush' },
      } });
    } finally { panel.dispose(); }
  });

it('a pack being installed starts at the account that renews itself, not at the pasted key', () => {
  const requirement = { vendor: 'zendesk', per_org: true, api_base: 'https://example.zendesk.com', auth: { type: 'bearer' } } as ConnectionRequirement;
  const at = { vendor: 'zendesk', base_url: 'https://coral.zendesk.com' };
  expect(connectCandidates(requirement, [connection('a-pasted', { ...at, auth_type: 'bearer' }), connection('z-renewing', { ...at, auth_type: 'oauth2_client_credentials' })])
    .map(({ name }) => name)).toEqual(['z-renewing', 'a-pasted']);
});

it('any other service still asks where its tokens come from', async () => {
  const { host, panel } = await edit('airbyte', 'https://api.airbyte.example');
  try { expect(host.innerHTML).toContain('data-conn-field="auth.token_endpoint"'); } finally { panel.dispose(); }
});
