/** D-443 — Shopify enrollment.
 *
 *  A new store can no longer make a token that never ends: an app made in the Dev Dashboard gives a client ID and a
 *  secret, and a token from them lasts a day. Recued asks the store for a new one. The form has no token address,
 *  because that follows from the store's own (`accountKeySource` in `@recued/contracts`). */

import type { ConnectionField, ConnectionFormValues, ConnectionOnboarding } from '../types.js';
import type { VendorConnectionSchema } from './hubspot.js';

const ifAuth = (type: string) => (values: ConnectionFormValues): boolean =>
  (values['auth.type'] ?? 'oauth2_client_credentials') === type;

/** What the Shopify Pack's operations ask of the app: to read, then to change. */
export const SHOPIFY_READ_SCOPES = ['read_orders', 'read_products', 'read_inventory', 'read_customers', 'read_shopify_payments_disputes'] as const;
export const SHOPIFY_CHANGE_SCOPES = ['write_orders', 'write_products'] as const;

const SHOPIFY_FIELDS: readonly ConnectionField[] = [
  {
    key: 'name',
    label: 'Name',
    type: 'identifier',
    help: 'A short lower-case name for this connection, such as shopify. Screens, run records and AI clients refer to the connection by it.',
    placeholder: 'shopify',
  },
  { key: 'display_name', label: 'Display Name', type: 'text', placeholder: 'Shopify' },
  { key: 'config.vendor', label: 'Vendor', type: 'text', hidden: true },
  {
    key: 'config.base_url',
    label: 'Store address',
    type: 'url',
    placeholder: 'https://your-store.myshopify.com',
    help: 'The one ending in .myshopify.com, not the address your customers see.',
  },
  {
    key: 'auth.type',
    label: 'How to connect',
    type: 'select',
    options: ['oauth2_client_credentials', 'header'],
    optionLabels: {
      oauth2_client_credentials: 'Your own Shopify app (recommended)',
      header: 'An access token you already have',
    },
    help: 'With your own app, Recued gets a new token every day by itself. A token from an app made in the Shopify admin also keeps working.',
  },
  {
    key: 'auth.client_id',
    label: 'Client ID',
    type: 'text',
    showWhen: ifAuth('oauth2_client_credentials'),
    help: 'From your app’s Settings in the Dev Dashboard.',
  },
  {
    key: 'auth.client_secret',
    label: 'Client secret',
    type: 'secret',
    showWhen: ifAuth('oauth2_client_credentials'),
    help: 'From the same page. Only Recued uses it, and sends it to your store’s address alone. Recipes never see it.',
  },
  {
    key: 'auth.headers',
    label: 'Access token',
    type: 'header-list',
    showWhen: ifAuth('header'),
    help: 'Paste the token beside X-Shopify-Access-Token.',
  },
];

const SHOPIFY_ONBOARDING: ConnectionOnboarding = {
  selectorKey: 'auth.type',
  guides: [
    {
      key: 'shopify-app',
      tone: 'recommended',
      badge: 'Recommended · keeps working',
      title: 'Connect Shopify with your own app',
      description: 'You make a small app for your store once and paste two values here. There is nothing to program.',
      portal: {
        label: 'Shopify’s guide',
        url: 'https://shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard',
      },
      steps: [
        {
          title: 'Create the app',
          detail: 'In Shopify’s Dev Dashboard (dev.shopify.com/dashboard): Apps → Create app → Start from Dev Dashboard. Name it, such as Recued.',
        },
        {
          title: 'Say what it may do',
          detail: `On its Versions page, enter these scopes: ${SHOPIFY_READ_SCOPES.join(', ')}. For changes, add ${SHOPIFY_CHANGE_SCOPES.join(' and ')}: `
            + 'they still go through Recued’s approvals. Then Release.',
        },
        {
          title: 'Install it on your store',
          detail: 'Open the app and choose Install app.',
        },
        {
          title: 'Copy the client ID and secret',
          detail: 'They are under the app’s Settings. Paste both below.',
        },
      ],
      verification: 'Asks your store for a token, so a wrong address, ID or secret shows at once, and so does an app that isn’t installed.',
      note: 'The app and the store have to belong to the same Shopify organization. '
        + 'For customers and orders, also ask for access to protected customer data in the app’s Settings, under Access requests.',
      showWhen: ifAuth('oauth2_client_credentials'),
    },
    {
      key: 'shopify-token',
      tone: 'advanced',
      badge: 'For an app made in the Shopify admin',
      title: 'Connect Shopify with a token you have',
      description: 'Apps made in the Shopify admin gave a token that keeps working. Shopify no longer lets you make new ones.',
      steps: [
        { title: 'Paste the Admin API access token below', detail: 'Then Save. Without one, use your own app instead.' },
      ],
      verification: 'Only that the store answers. A wrong token shows at the first run.',
      showWhen: ifAuth('header'),
    },
  ],
};

export const shopifySchema: VendorConnectionSchema = {
  vendor: 'shopify',
  kind: 'api',
  label: 'Shopify',
  description: 'Online store — orders, products, stock and customers.',
  fields: SHOPIFY_FIELDS,
  initialValues: {
    name: 'shopify',
    display_name: 'Shopify',
    'config.vendor': 'shopify',
    'auth.type': 'oauth2_client_credentials',
    'auth.headers.0.header_name': 'X-Shopify-Access-Token',
  },
  onboarding: SHOPIFY_ONBOARDING,
};
