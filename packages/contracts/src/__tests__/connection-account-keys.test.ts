/** D-443 — Zendesk and Shopify hand out their own short-lived keys, at the account's address. */
import { describe, expect, it } from 'vitest';
import {
  accountHandsOutKeys, accountKeySource, findEndpointCandidates,
  type ConnectionAuthType, type ConnectionRequirement, type ConnectionView,
} from '../index.js';

describe('where an account’s keys come from', () => {
  it('follows from the account’s own address, whatever path the connection has', () => {
    expect(accountKeySource('zendesk', 'https://coral.zendesk.com')).toEqual({
      token_endpoint: 'https://coral.zendesk.com/oauth/tokens', ask: { expires_in: '1800' },
    });
    expect(accountKeySource('shopify', 'https://coral.myshopify.com/admin/')).toEqual({
      token_endpoint: 'https://coral.myshopify.com/admin/oauth/access_token', token_header: 'X-Shopify-Access-Token',
    });
  });

  it('⛔ is refused at an address that is not the service’s, where the secret would go to a stranger', () => {
    for (const base of ['https://coral.zendesk.co', 'https://coral-zendesk.com', 'https://zendesk.com', 'https://coral.zendesk.com.evil.example',
      'http://coral.zendesk.com', 'https://coral.zendesk.com:8443', 'https://me:pw@coral.zendesk.com', 'coral.zendesk.com', '', undefined]) {
      expect(() => accountKeySource('zendesk', base), String(base)).toThrow('such as https://your-company.zendesk.com');
    }
    expect(() => accountKeySource('shopify', 'https://www.coral-shop.example')).toThrow('such as https://your-store.myshopify.com');
  });

  it('says nothing about any other service', () => {
    for (const vendor of ['airbyte', 'hubspot', 'constructor', '', undefined, 7]) {
      expect(accountHandsOutKeys(vendor)).toBe(false);
      expect(accountKeySource(vendor, 'https://coral.zendesk.com')).toBeUndefined();
    }
  });
});

describe('which sign-ins a pack of the service takes', () => {
  const taken = (vendor: string, type: 'bearer' | 'header'): ConnectionAuthType[] => {
    const requirement = { vendor, per_org: true, api_base: 'https://example.test',
      auth: type === 'header' ? { type, header_names: ['X-Key'] } : { type } } as ConnectionRequirement;
    return (['bearer', 'header', 'basic', 'oauth2_client_credentials', 'oauth2_refresh'] as const).filter((auth_type) =>
      findEndpointCandidates(requirement, [{ name: 'a', kind: 'api', display_name: 'A', vendor, base_url: 'https://coral.test', auth_type } as unknown as ConnectionView]).length > 0);
  };

  it('its own key, or a client ID and secret that Recued turns into one', () => {
    expect(taken('zendesk', 'bearer')).toEqual(['bearer', 'oauth2_client_credentials']);
    expect(taken('shopify', 'header')).toEqual(['header', 'oauth2_client_credentials']);
  });

  it('and nothing new for a service that is not on the list', () => {
    expect(taken('intercom', 'bearer')).toEqual(['bearer']);
  });
});
