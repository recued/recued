/** D-443 — the forms of Zendesk and Shopify, whose accounts hand out their own keys. */
import { describe, expect, it } from 'vitest';

import {
  apiSchema, initialConnectionsPageState, projectConnectionPayload, renderConnectionsPage, resolveVendorSchema, shopifySchema, zendeskSchema,
} from '../index.js';

const text = (html: string): string => html.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ');
const formOf = (schema: typeof zendeskSchema, typed: Record<string, string> = {}) => {
  const state = initialConnectionsPageState();
  state.dialog = { ...state.dialog, stage: 'form', kind: 'api', vendor: schema.vendor, values: { ...schema.initialValues, ...typed } };
  return renderConnectionsPage(state);
};

describe.each([
  { schema: zendeskSchema, address: 'https://coral.zendesk.com', old: 'bearer', said: { scope: 'read write' } },
  { schema: shopifySchema, address: 'https://coral.myshopify.com', old: 'header', said: {} },
])('$schema.label', ({ schema, address, old, said }) => {
  it('starts with the way that keeps working, and sends an ID, a secret and no token address', () => {
    expect(resolveVendorSchema(schema.vendor)).toBe(schema);
    const values = { ...schema.initialValues, 'config.base_url': address, 'auth.client_id': 'desk', 'auth.client_secret': 'hush' };
    expect(projectConnectionPayload(schema, values, 'api', null)).toEqual({
      name: schema.vendor, kind: 'api', display_name: schema.label,
      config: { vendor: schema.vendor, base_url: address },
      auth: { type: 'oauth2_client_credentials', client_id: 'desk', client_secret: 'hush', ...said },
    });
  });

  it('shows the steps, asks for nobody’s consent and names no token address', () => {
    const html = text(formOf(schema));
    expect(html).toContain('keeps working');
    expect(html).not.toMatch(/consent|unavailable|token endpoint|authorize/iu);
  });

  it('still takes a key the owner already has', () => {
    const html = formOf(schema, { 'auth.type': old });
    expect(text(html)).toContain('Access token');
    expect(html).not.toContain('data-conn-field="auth.client_secret"');
  });
});

it('Shopify’s own key goes out in Shopify’s header without the owner typing its name', () => {
  const values = { ...shopifySchema.initialValues, 'auth.type': 'header', 'config.base_url': 'https://coral.myshopify.com', 'auth.headers.0.value': 'shpat_1' };
  expect(projectConnectionPayload(shopifySchema, values, 'api', null).auth)
    .toEqual({ type: 'header', headers: [{ header_name: 'X-Shopify-Access-Token', value: 'shpat_1' }] });
});

it('the plain form, which edits a saved connection, asks for a token address only where Recued can’t know it', () => {
  const asks = (vendor: string) => apiSchema.fields.find((field) => field.key === 'auth.token_endpoint')!
    .showWhen!({ 'auth.type': 'oauth2_client_credentials', 'config.vendor': vendor });
  expect([asks('zendesk'), asks('shopify'), asks('airbyte'), asks('')]).toEqual([false, false, true, true]);
});
