/** D-443 — Zendesk enrollment.
 *
 *  Zendesk switches its API tokens off on 30 April 2027 and gives every access token an end, so the way that lasts is
 *  an OAuth client: Recued asks the account for a short-lived token whenever it needs one. The form has no token
 *  address, because that follows from the account's own (`accountKeySource` in `@recued/contracts`). */

import type { ConnectionField, ConnectionFormValues, ConnectionOnboarding } from '../types.js';
import type { VendorConnectionSchema } from './hubspot.js';

const ifAuth = (type: string) => (values: ConnectionFormValues): boolean =>
  (values['auth.type'] ?? 'oauth2_client_credentials') === type;

const ZENDESK_FIELDS: readonly ConnectionField[] = [
  {
    key: 'name',
    label: 'Name',
    type: 'identifier',
    help: 'A short lower-case name for this connection, such as zendesk. Screens, run records and AI clients refer to the connection by it.',
    placeholder: 'zendesk',
  },
  { key: 'display_name', label: 'Display Name', type: 'text', placeholder: 'Zendesk' },
  { key: 'config.vendor', label: 'Vendor', type: 'text', hidden: true },
  {
    key: 'config.base_url',
    label: 'Zendesk address',
    type: 'url',
    placeholder: 'https://your-company.zendesk.com',
    help: 'Your own, ending in .zendesk.com, even if your help center has another address.',
  },
  {
    key: 'auth.type',
    label: 'How to connect',
    type: 'select',
    options: ['oauth2_client_credentials', 'bearer'],
    optionLabels: {
      oauth2_client_credentials: 'OAuth client (recommended)',
      bearer: 'An access token you already have',
    },
    help: 'With an OAuth client, Recued gets a new token by itself. A token you paste stops at some point.',
  },
  {
    key: 'auth.client_id',
    label: 'Identifier',
    type: 'text',
    showWhen: ifAuth('oauth2_client_credentials'),
    help: 'The OAuth client’s identifier, as Zendesk shows it.',
  },
  {
    key: 'auth.client_secret',
    label: 'Secret',
    type: 'secret',
    showWhen: ifAuth('oauth2_client_credentials'),
    help: 'Only Recued uses it, and sends it to your Zendesk address alone. Recipes never see it.',
  },
  {
    key: 'auth.scope',
    label: 'Scope',
    type: 'text',
    showWhen: ifAuth('oauth2_client_credentials'),
    placeholder: 'read write',
    help: 'What this connection may do in Zendesk. Changes still go through Recued’s approvals. For reading only, leave just the word read. '
      + 'If you set allowed scopes for the client, put the same ones here.',
  },
  {
    key: 'auth.token',
    label: 'Access token',
    type: 'secret',
    showWhen: ifAuth('bearer'),
    help: 'An OAuth access token. An API token, the kind used with an email address, does not work here.',
  },
];

const ZENDESK_ONBOARDING: ConnectionOnboarding = {
  selectorKey: 'auth.type',
  guides: [
    {
      key: 'zendesk-oauth-client',
      tone: 'recommended',
      badge: 'Recommended · keeps working',
      title: 'Connect Zendesk with an OAuth client',
      description: 'You make a client in Zendesk once and paste two values here. There is no sign-in step.',
      portal: {
        label: 'Zendesk’s guide',
        url: 'https://developer.zendesk.com/documentation/authentication/oauth-migration/',
      },
      steps: [
        {
          title: 'Open OAuth clients in Zendesk',
          detail: 'In Admin Center: Apps and integrations → APIs → OAuth clients.',
        },
        {
          title: 'Add a client',
          detail: 'Give it a name, such as Recued, and make it Confidential. A Public one can’t be used this way.',
        },
        {
          title: 'Copy the identifier and the secret',
          detail: 'Paste both below. Zendesk shows the secret only once.',
        },
      ],
      verification: 'Asks your Zendesk for a token, so a wrong address, identifier or secret shows at once.',
      note: 'What Recued changes in Zendesk carries the name of the person who makes the client. '
        + 'To tell the two apart, make it as a separate Zendesk user.',
      showWhen: ifAuth('oauth2_client_credentials'),
    },
    {
      key: 'zendesk-token',
      tone: 'advanced',
      badge: 'Stops when the token ends',
      title: 'Connect Zendesk with a token you have',
      description: 'For an OAuth access token you already made. When it ends, this connection stops until you paste a new one.',
      steps: [
        { title: 'Paste the token below', detail: 'Then Save.' },
      ],
      verification: 'Only that the address answers. A wrong token shows at the first run.',
      showWhen: ifAuth('bearer'),
    },
  ],
};

export const zendeskSchema: VendorConnectionSchema = {
  vendor: 'zendesk',
  kind: 'api',
  label: 'Zendesk',
  description: 'Help desk — tickets, users, organizations and help center.',
  fields: ZENDESK_FIELDS,
  initialValues: {
    name: 'zendesk',
    display_name: 'Zendesk',
    'config.vendor': 'zendesk',
    'auth.type': 'oauth2_client_credentials',
    // Zendesk reads a missing scope as everything, so the form always says one.
    'auth.scope': 'read write',
  },
  onboarding: ZENDESK_ONBOARDING,
};
