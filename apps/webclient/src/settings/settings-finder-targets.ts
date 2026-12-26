import { sellerCreateAddress, sellerListAddress, sellerSetupAddress } from './seller-navigation.js';
import { parseShellRoute, serializeShellRoute } from '../shell/route.js';

export interface SettingsFinderTarget {
  readonly id: string;
  readonly section: string;
  readonly title: string;
  readonly location: string;
  readonly description: string;
  readonly keywords: string;
  readonly selector: string;
}

const target = (id: string, section: string, title: string, location: string,
  selector: string, keywords: string, description: string): SettingsFinderTarget =>
  ({ id, section, title, location, selector, keywords, description });

/** Search names and explanations, never the contents of editable fields.
 * A descriptor is offered only while its section and target actually exist.
 * Hidden tabs are still destinations; lazy sections are indexed by their host
 * and are opened through the route's normal activation callback. */
export const SETTINGS_FINDER_TARGETS: readonly SettingsFinderTarget[] = [
  target('account', 'account', 'Account', 'Account', '[data-recued-account-binding-panel]',
    'sign in sign out server owner disconnect reconnect public address HTTPS marketplace billing subscription pro',
    'Manage your account, public address and subscription.'),
  target('server-addresses', 'servers', 'Server addresses', 'Servers', '[data-server-address-panel]',
    'paired server url address connection', 'Change the addresses this browser uses to reach your servers.'),
  target('backup-restore', 'backup', 'Back up or restore', 'Backup & Recovery', '[data-backup-card="manual"]',
    'backup export import recovery archive restore passport manual storage destination s3 retention', 'Choose backup storage, save a backup or restore an archive.'),
  target('remote-backups', 'backup', 'Saved copies', 'Backup & Recovery', '[data-backup-history-card]',
    'remote backups history cloud s3 recover restore', 'Review saved backups and prepare a restore.'),
  target('backup-health', 'backup', 'Health & checks', 'Backup & Recovery', '[data-backup-checks]',
    'backup health alerts overdue checks s3 integrity watchdog offline monitor recovery test drill', 'Review backup health, monitoring and recovery tests.'),
  target('automatic-backups', 'backup', 'Automatic backups', 'Backup & Recovery → Schedule settings', '[data-unattended-backups] [data-backup-disclosure="schedule"]',
    'automatic unattended scheduled backup cadence retention', 'Choose when encrypted backups are saved automatically.'),
  target('default-model', 'ai-models', 'Default chat model', 'AI / Models → Preference', '[data-recued-ai-models-control="model_pref"]',
    'model preference default ai chat', 'Choose the model new chats use by default.'),
  target('chat-behaviour', 'ai-models', 'Chat behaviour', 'AI / Models → Preference', '[data-recued-ai-models-control="chat_behaviour"]',
    'behavior running note brief memory context install offers', 'Choose what Chat carries between turns.'),
  target('paid-models', 'ai-models', 'Your own paid keys', 'AI / Models → Providers', '[data-recued-ai-models-control="byok"]',
    'provider api key byok slot model openai anthropic endpoint chat tool catalog', 'Set up your paid model providers.'),
  target('free-models', 'ai-models', 'Free pool', 'AI / Models → Providers', '[data-recued-ai-models-control="free_pool"]',
    'free models providers api keys chat tool catalog', 'Manage the free models Recued tries first.'),
  target('embeddings', 'ai-models', 'Embeddings model', 'AI / Models → Providers', '[data-recued-ai-models-control="embeddings_slot"]',
    'embedding similarity vector model', 'Set the model used to find similar things.'),
  target('transcription', 'ai-models', 'Voice transcription', 'AI / Models → Providers', '[data-recued-ai-models-control="transcription_slot"]',
    'voice audio speech transcription language whisper microphone', 'Set the model and language used to turn speech into text.'),
  target('system-prompts', 'ai-models', 'System prompts', 'AI / Models → System prompts', '[data-recued-ai-models-tab-panel="prompts"]',
    'instructions prompt role', 'Review and edit the instructions your server uses.'),
  target('ai-policy', 'ai-models', 'How Recued may use AI', 'AI / Models → Usage & budget', '[data-recued-ai-models-control="ai_policy"]',
    'background paid keys pause stop ai', 'Control background AI and pause its use.'),
  target('ai-budget', 'ai-models', 'Daily spending limit', 'AI / Models → Usage & budget', '[data-recued-ai-models-control="budget"]',
    'budget spending tokens daily limit cost usage', 'Set the most AI may use in a day.'),
  target('ai-cache', 'ai-models', 'LLM result cache', 'AI / Models → Usage & budget', '[data-recued-ai-models-control="cache"]',
    'cache cached answers ai reuse result storage', 'Manage saved AI answers that can be reused.'),
  target('updates', 'updates', 'Updates', 'Updates', '[data-recued-updates-page]',
    'version upgrade rollback release automatic', 'Check for server updates and manage how they are installed.'),
  target('housekeeping', 'housekeeping', 'Housekeeping', 'Housekeeping', ':scope',
    'maintenance cleanup', 'Manage background tasks and when they run.'),
  target('ai-producers', 'housekeeping', 'AI producers', 'Housekeeping', '[data-recued-settings-subtab-panel="ai-producers"]',
    'enrichment confidence drift alerts trust model pool manual automatic', 'Review confidence changes and choose which producers can run automatically.'),
  target('idle-schedule', 'housekeeping', 'Idle schedule', 'Housekeeping', '[data-recued-settings-subtab-panel="idle-schedule"]',
    'background cycles interval budget light balanced aggressive custom', 'Set how often maintenance runs while the server is idle.'),
  target('transparency', 'privacy', 'Transparency', 'Privacy', '[data-recued-transparency-panel]',
    'thought stream thinking reasoning disclosure engine activity ai observations', 'Choose which parts of the AI thought stream are shown.'),
  target('learning', 'privacy', 'Learning', 'Privacy', '[data-recued-learning-panel]',
    'feedback outcomes experience', 'Choose when Recued asks how completed work went.'),
  target('learned-requests', 'privacy', 'Learned requests', 'Privacy → Learning', '[data-recued-learning-requests]',
    'what recued has learned cases history forget recipe', 'Review previous requests and what happened.'),
  target('browser-steps', 'privacy', 'Browser steps', 'Privacy → Learning', '[data-recued-learning-steps]',
    'saved kept forget history recordings flows recipe', 'Review the browser steps you kept on this server.'),
  target('last-time', 'privacy', 'Last time', 'Privacy', '[data-last-time]',
    'last time reminders learning past exclusions people places dates', 'Manage suggestions based on past activity and review exclusions.'),
  target('this-browser', 'privacy', 'This browser', 'Privacy', '[data-recued-clear-this-browser-panel]',
    'clear browser local data device reset sign out', 'Clear this browser’s saved pairing and local data.'),
  target('devices', 'devices', 'Devices', 'Devices', ':scope',
    'paired device revoke access pairing rename remove lost last used', 'Rename a device, check when it was last used or revoke access.'),
  target('notification-channels', 'notifications', 'Notification channels', 'Approval & notifications', '[data-recued-notifications-panel]',
    'approval delivery notification slack telegram browser bridge', 'Choose where approvals and notifications reach you.'),
  target('reminder-policy', 'notifications', 'Reminder timing', 'Approval & notifications', '[data-recued-kind-policy-panel]',
    'reminder timing kinds offsets alert', 'Choose which reminders arrive and how far ahead.'),
  target('agenda', 'notifications', 'Agenda', 'Approval & notifications', '[data-situation-agenda]',
    'morning daily agenda email day', 'Choose when and where your day’s agenda arrives.'),
  target('close-day', 'notifications', 'Close the day', 'Approval & notifications', '[data-situation-close-day]',
    'evening closing day email review', 'Set up your evening review.'),
  target('coming-up', 'notifications', 'Coming up', 'Approval & notifications', '[data-situation-delivery]',
    'due today situation upcoming reminder', 'Choose how Recued tells you about what is coming up.'),
  target('quiet-hours', 'notifications', 'Quiet hours', 'Approval & notifications', '[data-recued-quiet-hours-panel]',
    'do not disturb dnd sleep silence mute notifications hours', 'Choose when reminders and approval requests stay quiet.'),
  target('household-delivery', 'notifications', 'Household delivery', 'Approval & notifications', '[data-household-delivery]',
    'family household telegram shared notification', 'Choose which messages also reach your household.'),
  target('email-chat', 'email-chat', 'Email chat', 'Email chat', ':scope',
    'email mail chat mailbox reply', 'Choose the mailbox you use to talk to Recued by email.'),
  target('connect-device', 'server', 'Connect a device', 'Server → Connect a device', '[data-recued-connect-device-view="other_devices"]',
    'add pair pairing code phone laptop remote reachability router port recued pair', 'Sign in on a new device and check the connection.'),
  target('exposure', 'server', 'Exposure', 'Server → Exposure', '[data-recued-exposure-panel]',
    'public access mcp reception api internet lan presets', 'Review access to individual paths and server presets.'),
  target('webclient', 'server', 'Web app (webclient)', 'Server → Exposure', '[data-recued-exposure-path="webclient"] .exposure-grid-path',
    'remote access public internet lan', 'Review local and remote access to the web app hosted on this server.'),
  target('root-url', 'server', 'Root URL', 'Server → Exposure', '[data-recued-exposure-panel] .exposure-apex',
    'home page redirect reception landing page', 'Choose what visitors see at your server address.'),
  target('hostnames', 'server', 'Hostnames', 'Server → Hostnames', '[data-recued-hostnames-panel]',
    'hostname dns domain address another program website port', 'Manage the names used to reach your server.'),
  target('shared-addresses', 'server', 'Addresses you hand out', 'Server → Hostnames', '[data-recued-hostnames-addresses]',
    'shared addresses public links', 'Check which server addresses people and services use.'),
  target('program-paths', 'server', 'Programs at a path', 'Server → Hostnames', '[data-recued-hostnames-paths]',
    'path program port subfolder proxy reception', 'Open a program under your Reception address.'),
  target('webhook-address', 'server', 'Webhook address', 'Server → Hostnames', '[data-recued-hostnames-address-use="webhooks"]',
    'webhooks url vendor', 'Review the address registered with external services.'),
  target('reception-links', 'server', 'Reception links', 'Server → Hostnames', '[data-recued-hostnames-address-use="reception"]',
    'reception address url', 'Check the address used for Reception links.'),
  target('seller-defaults', 'seller', 'Seller defaults', 'Seller → Setup', '[data-recued-seller-page]',
    'seller defaults seller setup grace period hours sender mailbox customer email claim status policies',
    'Set the grace period and choose a sender for customer emails.'),
  target('seller-offers', 'seller', 'Offers', 'Seller', '[data-recued-seller-page]',
    'seller offers one-off checkout link payment links pause archive price', 'Manage offers and where buyers pay on public forms.'),
  target('seller-usage', 'seller', 'Usage', 'Seller', '[data-recued-seller-page]',
    'seller usage customer activity allowance remaining chat turns tool calls tokens', 'Check customer usage by package and period.'),
  target('seller-tiers', 'seller', 'Tiers', 'Seller', '[data-recued-seller-page]',
    'seller tiers packages package key timed pass usage limits tool calls chat turns', 'Manage packages, access time and usage limits.'),
  target('seller-providers', 'seller', 'Payment providers', 'Seller → Setup', '[data-recued-seller-page]',
    'seller providers payment provider bring packages in import packages stripe paddle lemon squeezy lemonsqueezy store',
    'Review packages from a payment provider before importing.'),
  target('seller-orders', 'seller', 'Orders', 'Seller', '[data-recued-seller-can-list-orders]',
    'seller sales orders needs you payment fulfillment delivery', 'Review orders, check delivery and resolve issues.'),
  target('seller-customers', 'seller', 'Customers', 'Seller', '[data-recued-seller-page]',
    'seller customers manage access contracts', 'Review packages, access and customer details.'),
  target('seller-grant', 'seller', 'Give someone access', 'Seller → Customers', '[data-recued-seller-can-issue]',
    'add customer grant access issue manual package claim link', 'Choose a package and deliver a one-off link.'),
  target('customer-access', 'server', 'Customer access', 'Server → Hostnames', '[data-recued-hostnames-address-use="customer_access"]',
    'customer address links url', 'Review the address given to customers.'),
  target('custom-domains', 'server', 'Custom domains', 'Server → Hostnames', '[data-recued-custom-domains]',
    'custom domain dns hostname', 'Connect a domain you own to this server.'),
  target('certificates', 'server', 'Domain certificates', 'Server → Certificates', '[data-recued-tls-certs-panel]',
    'tls https ssl hostname expiry expired expiring issuer pem', 'Review expiry dates, upload a certificate or replace one for a domain.'),
  target('certificate-renewal', 'server', 'Server certificate renewal', 'Server → Certificates', '[data-recued-tls-renew-panel]',
    'tls https ssl renew now', 'Review renewal of the certificate your devices use to connect to this server.'),
  target('timezone', 'server', 'Server timezone', 'Server → Timezone', '[data-recued-server-timezone-panel]',
    'timezone time zone clock daylight saving', 'Choose the clock schedules and quiet hours follow.'),
  target('key-health', 'server', 'Key Health', 'Server → Key Health', '[data-recued-key-health-panel]',
    'encryption rotate rotation keys keyfile vault unsealed leaked compromised server identity publisher client tokens tls key webhook secrets',
    'Check keyfile protection, review leak reports and replace keys.'),
  target('storage', 'server', 'Storage', 'Server → Storage', '[data-recued-storage-space]',
    'disk space full free reserve database mail calendar copies growth cleanup purge what takes space', 'See what takes space on this server and preview cleanup by date.'),
  target('maintenance', 'server', 'Maintenance', 'Server → Maintenance', '[data-recued-maintenance-panel-host]',
    'status housekeeping storage limits', 'Check automatic upkeep and storage usage.'),
  target('maintenance-tasks', 'server', 'Maintenance tasks', 'Server → Maintenance', '[data-recued-maintenance-tasks]',
    'run now failed tasks error retry certificate renewal TLS audit compaction cache cleanup', 'Review failed tasks and see when each task last ran.'),
  target('reclaim-space', 'server', 'Reclaim space', 'Server → Maintenance', '[data-recued-maintenance-usage]',
    'storage pressure writes blocked cache audit limit', 'Check storage limits and recent cleanup results.'),
];

const normalize = (value: string): string => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

export const searchSettingsTargets = (entries: readonly SettingsFinderTarget[], query: string): SettingsFinderTarget[] => {
  const phrase = normalize(query.trim()), terms = phrase.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!terms.length) return [];
  return entries.map(entry => {
    const title = normalize(entry.title);
    const text = normalize(`${entry.title} ${entry.location} ${entry.keywords} ${entry.description}`);
    const score = terms.every(term => text.includes(term))
      ? (title === phrase ? 100 : title.startsWith(phrase) ? 50 : title.includes(phrase) ? 25 : 0)
        + terms.filter(term => title.includes(term)).length
      : -1;
    return { entry, score };
  }).filter(hit => hit.score >= 0).sort((a, b) => b.score - a.score).map(hit => hit.entry);
};

export const settingsFinderHash = (entry: Pick<SettingsFinderTarget, 'section' | 'id'>): string => {
  if (entry.section === 'seller') {
    if (entry.id === 'seller-providers') return sellerSetupAddress('providers').hash;
    if (entry.id === 'seller-defaults') return sellerSetupAddress('defaults').hash;
    if (entry.id === 'seller-offers') return sellerListAddress('offers').hash;
    if (entry.id === 'seller-usage') return sellerListAddress('usage').hash;
    if (entry.id === 'seller-tiers') return sellerListAddress('tiers').hash;
    if (entry.id === 'seller-orders') return sellerListAddress('orders').hash;
    if (entry.id === 'seller-customers') return sellerListAddress('customers').hash;
    if (entry.id === 'seller-grant') return sellerCreateAddress('customers').hash;
  }
  return serializeShellRoute('settings', entry.section, 'find', entry.id);
};

export const parseSettingsFinderHash = (hash: string): { section: string; id: string } | null => {
  const route = parseShellRoute(hash);
  return route.surface === 'settings' && route.segments.length === 3 && route.segments[1] === 'find'
    ? { section: route.segments[0]!, id: route.segments[2]! } : null;
};

export const locateSetting = (content: HTMLElement, entry: SettingsFinderTarget): HTMLElement | null => {
  const section = content.querySelector?.<HTMLElement>(`[data-recued-settings-section="${entry.section}"]`);
  const element = section === undefined || section === null ? null
    : entry.selector === ':scope' ? section : section.querySelector?.<HTMLElement>(entry.selector) ?? null;
  // Some server features keep a placeholder mounted but hidden until the
  // server advertises them. Inactive ARIA tabs are legitimate destinations.
  for (let ancestor = element; ancestor && ancestor !== content; ancestor = ancestor.parentElement) {
    if (ancestor.hidden && ancestor.getAttribute('role') !== 'tabpanel') return null;
  }
  return element;
};
