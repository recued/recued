/** D-446 — what people have to do or check after an update, each shown only to those whom it concerns.
 *
 *  A change that asks something of somebody AFTER they updated adds its point here, in the same commit. What they must know
 *  BEFORE, or lose something, is a line in the commit instead: `Before-you-update: …` (`AGENTS.md`).
 *
 *  - `title` says what to do, `text` why and how, in the words of the app. Both stand for a year, so name a date, never "soon".
 *  - `concerns` answers with the names of their own things, or `true` where the text says enough. ⛔ In doubt it answers yes, and
 *    the text says "if": nobody notices a point that is missing.
 *  - ⛔ An `id` that went out stays as it is: a server keeps by it what it has shown.
 *  - ⛔ They read it after the first start. Ask only for what can still be done then, and where Recued has to catch up by itself
 *    first, say how long that takes: who looks at once would find the old gaps again. Too late by then is a line for before.
 *  - ⛔ Write it from the code, not from the line of a commit. Does the repair lie in a pack or a recipe? Then they update that first.
 *    Is the step on the page that `open` opens? Of the first 39 texts, 20 sent somebody the wrong way (D-446 § 3).
 *  - New points go on top. Two changes that ask the same are one point. Take out what is older than a year. */

import { isLocalSlotBaseUrl, type AfterUpdatePointView } from '@recued/contracts';

import type { OwnedConnection, OwnedRecipe, OwnerSetup } from './owner-setup.js';

export interface AfterUpdatePoint extends Omit<AfterUpdatePointView, 'names' | 'done'> {
  readonly concerns: (owner: OwnerSetup) => readonly string[] | boolean;
}

type Concerns = AfterUpdatePoint['concerns'];

// ── Whom a point concerns ─────────────────────────────────────────

const names = (things: readonly { readonly name: string }[]): readonly string[] => things.map(({ name }) => name);
const recipesThat = (test: (recipe: OwnedRecipe) => boolean): Concerns => (owner) => names(owner.recipes().filter(test));
const recipes = (...ids: readonly string[]): Concerns => recipesThat(({ id }) => ids.includes(id));
const accounts = (test: (connection: OwnedConnection) => boolean): Concerns => (owner) => names(owner.connections().filter(test));
const connected = (...services: readonly string[]): Concerns => accounts(({ service }) => services.includes(service));
const uses = (owner: OwnerSetup, service: string): boolean => owner.connections().some((connection) => connection.service === service);
const hasPack = (owner: OwnerSetup, slug: RegExp): boolean => [...owner.packs()].some((installed) => slug.test(installed));
const pack = (slug: RegExp): Concerns => (owner) => hasPack(owner, slug);

/** Starts on something new that an import may bring: a contact, a record of a CRM, a row of a pack. What starts on rows is written in
 *  the recipe alone, and none of ours does so in a pack with an import. */
const startsOnNew = ({ own, json, starts_on }: OwnedRecipe): boolean =>
  starts_on.some((event) => /^data\.(contact|connection\.api)\..*created$/.test(event))
  || (own && /"event":\s*"record\.(created|\*)"/.test(json));
/** Starts on a new record of a CRM and not on a change to one. */
const startsOnlyOnNewCrmRecords = ({ starts_on }: OwnedRecipe): boolean => starts_on.some((event) =>
  /^data\.connection\.api\..*\.created$/.test(event) && !starts_on.includes(event.replace(/created$/, 'updated')));
const startsOnHubSpotContacts = ({ starts_on }: OwnedRecipe): boolean =>
  starts_on.some((event) => /^data\.connection\.api\.(hubspot|\*)\.(contact|\*)/.test(event));
/** Opens a single record of whichever CRM is connected. */
const opensACrmRecord = ({ json }: OwnedRecipe): boolean => /"core\.crm\.[a-z]+\.read"/.test(json);
/** A text of theirs that lost its line breaks. */
const savedOnOneLine = (...settings: readonly string[]) => ({ saved }: OwnedRecipe): boolean => saved.some((values) =>
  settings.some((name) => typeof values[name] === 'string' && values[name].trim() !== '' && !values[name].includes('\n')));

/** The CRMs that a recipe for any CRM can read, beside Zoho. */
const OTHER_CRMS = ['hubspot', 'salesforce', 'pipedrive', 'dynamics'];
/** Lists the records of whichever CRMs are connected, with a filter. Zoho takes none, and one that refuses ends the run. */
const filtersCrmRecords = ({ json }: OwnedRecipe): boolean => /"core\.crm\.[a-z]+\.search"/.test(json) && /"filter":\s*\{/.test(json);
/** The packs whose finished tasks an older Recued took for open ones. */
const TASKS_LEFT_OPEN = new RegExp(`^(${[
  'apollo', 'asana', 'azure-devops', 'clickup', 'confluence', 'docusign', 'front', 'github-pack', 'gitlab', 'hubspot', 'intercom', 'jira',
  'linear', 'microsoft-todo', 'salesforce', 'todoist', 'zendesk', 'zoho-crm-work',
].join('|')})$`);
/** The packs that lost actions between 26.12.28 and the next release, or have some that take other values now. */
const CHANGED_ACTIONS = new RegExp(`"recued-core\\.(?:${[
  'aiven-account-users', 'aiven-billing-payments', 'aiven-flink', 'aiven-projects-networking', 'aiven-services-integrations',
  'bitbucket', 'buffer', 'close', 'coder-ai-chats-tasks', 'coder-users-organizations', 'contentful-access-governance',
  'datadog-v1-platform-integrations', 'datadog-v2-appsec-csm', 'datadog-v2-cloud-integrations', 'datadog-v2-finops-usage',
  'daytona-runtime-services', 'deel-ats', 'deel-core', 'deel-eor', 'deel-it', 'e2b-account', 'firecrawl',
  'fivetran-connections-data-pipeline', 'gitbook-intelligence', 'helpscout', 'launchdarkly-flags-targeting',
  'launchdarkly-insights-usage', 'launchdarkly-release-experiment', 'make-automation', 'make-identity-admin',
  'openai-data-retrieval', 'openai-inference-responses', 'openai-training-batches', 'plaid', 'plaid-core-link-items',
  'plaid-credit-reports', 'plaid-platform-partners', 'plaid-sandbox', 'procore-change-cost-payments', 'procore-inspections',
  'pulumi-cloud-organization-identity', 'qdrant-search', 'runpod-pods-volumes', 'runpod-registry-billing',
  'runpod-serverless-templates', 'vercel-account-security', 'vercel-integrations-observability', 'weaviate-schema',
  'xero-accounting-operations', 'xero-payroll-nz',
].join('|')})\\.`);
/** Recipes of ours for actions that have ended: they left the marketplace, and stay where they are installed. */
const WITHDRAWN = ['create-issue-intake-bitbucket', 'expense-claim-directory-xero', 'flink-application-inventory-aiven',
  'flink-job-inventory-aiven', 'task-inventory-coder', 'team-inventory-e2b'];

// ── Where they do it ──────────────────────────────────────────────

const RECIPES = { label: 'Open Recipes', route: '#recipes' } as const;
const AUTOMATION = { label: 'Open Automation', route: '#automation' } as const;
/** The goals head the page of the automations. */
const GOALS = { label: 'Open Goals', route: '#automation' } as const;
const SELLER = { label: 'Open Seller', route: '#settings/seller' } as const;
const CONNECTIONS = { label: 'Open Connections', route: '#connections/others' } as const;
const PACKS = { label: 'Open Packs', route: '#packs' } as const;
const LOGS = { label: 'Open Logs', route: '#logs' } as const;
const AI_MODELS = { label: 'Open AI / Models', route: '#settings/ai-models' } as const;
const packPage = (slug: string) => ({ label: 'Open the pack', route: `#packs/${slug}` }) as const;

// ── The points ────────────────────────────────────────────────────

export const AFTER_UPDATE_POINTS: readonly AfterUpdatePoint[] = [
  // ── Since 26.12.28: with a date ──
  {
    id: 'openai-models-end',
    title: 'Replace the OpenAI models that end in January 2027',
    text: 'OpenAI switches them off in January and February 2027. Use gpt-6-luna instead of gpt-4.1 and gpt-4o before 14 January, and '
      + 'gpt-transcribe for speech instead of whisper-1 or a gpt-4o model before 20 January.',
    open: AI_MODELS,
    concerns: (owner) => owner.models()
      .filter(({ provider, model }) => provider === 'openai' && /^(gpt-4\.1|gpt-4o|whisper-1)/.test(model)).map(({ model }) => model),
  },
  {
    id: 'lemon-squeezy-closes',
    title: 'Plan your move from Lemon Squeezy',
    text: 'It closes on 31 March 2027. The guide “Selling access” says what it means for your customers and what to do.',
    open: SELLER,
    concerns: pack(/^seller-.*lemonsqueezy$/),
  },
  {
    id: 'zendesk-tokens-end',
    title: 'Give Zendesk a new sign-in by 1 April 2027',
    text: 'If you pasted a token for it: Zendesk ends such tokens by then, and everything that uses the connection would stop. Make an OAuth '
      + 'client in Zendesk’s Admin Center, under Apps and integrations → APIs → OAuth clients, and choose “Confidential” for it. Then edit the '
      + 'connection and choose “OAuth app credentials”.',
    open: CONNECTIONS,
    concerns: connected('zendesk'),
  },
  {
    id: 'buffer-uploads',
    title: 'Install “Pictures and Files for Posts - Buffer” before 14 April 2027',
    text: 'If you attach pictures or files to Buffer posts or ideas: from that day on Buffer no longer takes them by their address. The new '
      + 'pack uploads them, with a Buffer key that may upload files. What you use today doesn’t change by itself: take its recipes instead.',
    open: packPage('buffer-uploads'),
    concerns: (owner) => !owner.packs().has('buffer-uploads') && (hasPack(owner, /^buffer$/) || uses(owner, 'buffer')),
  },
  {
    id: 'dbt-own-address',
    title: 'Enter your account’s own dbt Cloud address before 20 April 2027',
    text: 'Your connection uses an address that many accounts share. dbt ends its support for those on that day. You find your own in '
      + 'dbt’s account settings.',
    open: CONNECTIONS,
    concerns: accounts(({ host }) => ['cloud.getdbt.com', 'emea.dbt.com', 'au.dbt.com'].includes(host)),
  },

  // ── Since 26.12.28: something stopped, or went wrong ──
  {
    id: 'paddle-subscribers-no-access',
    title: 'Give your Paddle subscribers their access',
    text: 'Recued took no first payment through Paddle for paid, so they got no access. Update your Paddle seller packs and recipes first: '
      + 'until then new sales stay unpaid too. Choose “Sender for customer emails” in Settings → Seller. Install or update “Seller '
      + 'Subscription Reconcile (Paddle)”, and in Recipes run its “Reconcile missed subscription grants (Paddle)” once. It gives active plans '
      + 'their access and emails the link.',
    open: SELLER,
    concerns: pack(/^seller-subscription-.*-paddle$/),
  },
  {
    id: 'paddle-passes-no-access',
    title: 'Give buyers of a one-time pass at Paddle their access',
    text: 'Recued took none of their payments for paid, so they got nothing. Update your Paddle seller packs first: until then new sales '
      + 'stay unpaid too. Then compare the orders for passes that say “Awaiting payment” in Settings → Seller with your payments at '
      + 'Paddle, and use “Give someone access” for whoever paid.',
    open: SELLER,
    concerns: pack(/^seller-one-time-pass-paddle$/),
  },
  {
    id: 'refunds-left-access-open',
    title: 'Close the access of buyers who got their money back',
    text: 'Until now a refund ended no one-time pass, and at Stripe no plan paid in another way than by card. If you have a pack that ends '
      + 'access after a refund, update it first. To end a pass, open its buyer in Settings → Seller → Customers and choose “Close access”. One '
      + 'who bought more than once loses all of it, so check that before. To end a plan, cancel it at Stripe with immediate effect.',
    open: SELLER,
    concerns: pack(/^seller-one-time-pass(-lemonsqueezy)?$|^seller-refund-dispute-revoke$/),
  },
  {
    id: 'stopped-by-a-limit',
    title: 'Look at automations that Recued switched off',
    text: 'Some were switched off only because a service’s limit on calls, or your own daily limit on AI calls, had been reached. Reaching a '
      + 'limit once no longer does that. Switch on again what you still want: Recued doesn’t do it by itself.',
    open: AUTOMATION,
    concerns: (owner) => owner.stoppedAutomations(),
  },
  {
    id: 'incidentio-digest-stopped',
    title: 'Look whether your incident.io digest still runs',
    text: 'incident.io ended what it read on 31 December, and one failure switches it off. Update the incident.io pack, then switch the '
      + 'digest on again if it is off. The update doesn’t do that.',
    open: AUTOMATION,
    concerns: recipes('incident-operations-digest-incidentio'),
  },
  {
    id: 'stripe-subscribers-without-a-link',
    title: 'Send your Stripe subscribers their access link',
    text: 'Recued never emailed it. Update “Issue access for a paid order” and choose “Sender for customer emails” in Settings → Seller, so '
      + 'that new subscribers get one. For earlier ones, install or update “Seller Subscription Reconcile”, and in Recipes run its '
      + '“Reconcile missed subscription grants” once: it lists them. Under Customers, “Message customer” sends a link to whoever can’t get in. '
      + 'That ends the token they use now.',
    open: SELLER,
    concerns: recipes('issue-access-for-paid-order'),
  },
  {
    id: 'lemon-squeezy-subscribers-without-a-link',
    title: 'Send your Lemon Squeezy subscribers their access link',
    text: 'Recued never emailed it. Update “Issue access for paid order (Lemon Squeezy)” and choose “Sender for customer emails” in Settings → '
      + 'Seller, so that new subscribers get one. For an earlier one who can’t get in, choose “Reissue token” under Customers and send them the '
      + 'link yourself. That ends the token they use now.',
    open: SELLER,
    concerns: recipes('issue-access-for-paid-order-lemonsqueezy'),
  },
  {
    id: 'bought-again-no-access',
    title: 'Look for buyers who cancelled and paid again',
    text: 'At Lemon Squeezy they paid and got no access, and their order still says “In progress” in Settings → Seller. Update “Issue access '
      + 'for paid order (Lemon Squeezy)” first, then run it once with the handle of that order.',
    open: SELLER,
    concerns: recipes('issue-access-for-paid-order-lemonsqueezy'),
  },
  {
    id: 'lemon-squeezy-cancelled',
    title: 'Tell customers who cancelled at Lemon Squeezy that they can get in again',
    text: 'Recued cut them off on the day they cancelled, though they had paid for longer. Now they can get in until that time ends, '
      + 'unless you closed them or your own rule does. Look for them among your customers.',
    open: SELLER,
    concerns: pack(/^seller-.*lemonsqueezy$/),
  },
  {
    id: 'payment-emails-on-one-line',
    title: 'Put the line breaks back into these emails',
    text: 'When you changed their text, Recued saved it as one line. A link to pay or to get in may have run into the next word. Update each of '
      + 'these recipes, or the pack it came with. Then open its settings and break the lines again.',
    open: RECIPES,
    concerns: recipesThat(savedOnOneLine('checkout_link_email_body', 'claim_link_email_body', 'added_time_email_body', 'body_template')),
  },
  {
    id: 'camera-movement-missed',
    title: 'Update your camera check',
    text: 'Until you take its update, it can miss a movement: when the camera was not available at that moment, or when the alert reached '
      + 'nobody.',
    open: RECIPES,
    concerns: recipes('check-camera-home-assistant', 'alert-camera-home-assistant'),
  },
  {
    id: 'weather-of-the-old-place',
    title: 'Update “Morning weather brief”',
    text: 'If you ever changed its Place, it reports the weather of the old one until you take its update.',
    open: RECIPES,
    concerns: recipes('morning-weather-brief-open-meteo'),
  },
  {
    id: 'recipes-that-skipped-work',
    title: 'Look whether these recipes left something out',
    text: 'They keep something for their next run, such as how far they got. Until now a run that failed kept it too, so the next one may have '
      + 'gone past work that was never done. Look in Logs for runs of theirs that failed.',
    open: LOGS,
    concerns: recipesThat(({ own, json }) => own && json.includes('context.recipe.')),
  },

  // ── Since 26.12.28: what Recued told you may be wrong ──
  {
    id: 'law-scan-withdrawn',
    title: 'Stop using “Real Estate Law Compliance Scan”',
    text: 'An AI wrote its laws, dates and duties out of web search results, so don’t rely on what it told you. It is no longer offered. If it '
      + 'runs by itself, switch that off.',
    open: AUTOMATION,
    concerns: recipes('scan-regulation-compliance-hubspot'),
  },
  {
    id: 'news-of-another-firm',
    title: 'Check customer news before you use it',
    text: 'These recipes could take another firm’s news for your customer’s. Update them, and look again at what they gave you before.',
    open: RECIPES,
    concerns: recipes('find-company-news-hubspot', 'generate-contact-icebreaker-hubspot', 'generate-contact-icebreaker-crm'),
  },
  {
    id: 'no-read-as-yes',
    title: 'Check email templates that read an answer from words',
    text: 'Emails that said “Not approved”, and replies that quoted your question, may have been read as a yes. Paste an email that says no '
      + 'into the template, say what its words mean, save, and choose “Read past mail”.',
    open: { label: 'Open Templates', route: '#data/mail_fact/templates' },
    concerns: (owner) => owner.wordTemplates(),
  },
  {
    id: 'own-sales-as-purchases',
    title: 'Look through your purchases and bills',
    text: 'If you run an online shop, or an app sends you copies of the invoices you send: orders and invoices of your customers that came '
      + 'before this update may be listed there as your own.',
    open: { label: 'Open Mail facts', route: '#data/mail_fact' },
    concerns: (owner) => owner.hasMailFacts('purchase') || owner.hasMailFacts('bill'),
  },
  {
    id: 'finished-tasks-counted-as-open',
    title: 'Check reports that count open or overdue tasks',
    text: 'Until now, finished tasks from your apps were counted as open. Recued corrects them by itself; give it a day after the update. If '
      + 'you use Jira or Salesforce, update that pack too, or some finished tasks stay open.',
    open: RECIPES,
    concerns: pack(TASKS_LEFT_OPEN),
  },
  {
    id: 'crm-copy-incomplete',
    title: 'Ask again about your CRM data',
    text: 'Recued’s own copy of it lacked something: every contact from HubSpot, all but the oldest 1,000 deals, people and organizations from '
      + 'Pipedrive, whatever came after a large import into Salesforce, and everything from Zoho CRM. So Chat or a search may not have found '
      + 'what is there. Recued fetches the rest by itself; give it a day after the update. For Zoho CRM, update its packs first.',
    open: { label: 'Open Chat', route: '#chat' },
    concerns: connected('hubspot', 'pipedrive', 'salesforce', 'zoho_crm'),
  },
  {
    id: 'pipedrive-single-records',
    title: 'Run recipes again that opened one Pipedrive record',
    text: 'Until now they found every field of a deal, a person or an organization empty, and didn’t say so. From this version on they read it.',
    open: RECIPES,
    concerns: (owner) => (uses(owner, 'pipedrive') ? names(owner.recipes().filter(opensACrmRecord)) : false),
  },
  {
    id: 'hubspot-deals-read-in-part',
    title: 'Update your HubSpot pack and these recipes, then check deals again',
    text: 'Until now they missed the newest activities of a deal with more than 100 (some of these recipes also with fewer), and most of '
      + 'what its emails say. “Competitive Intelligence Scanner” read nothing at all. Update the HubSpot pack first, then each of these '
      + 'recipes that has an update. The emails also need the permission sales-email-read. Where you relied on what one found, run it on '
      + 'that deal again.',
    open: packPage('hubspot'),
    concerns: recipesThat(({ json }) => json.includes('"recued-core.hubspot.engagement.')),
  },
  {
    id: 'stopped-run-may-have-sent',
    title: 'Look in your sent mail before you send one again',
    text: 'A run that you stopped before this update may say “cancelled” of an email that did go out.',
    concerns: (owner) => owner.hasStoppedActions(),
  },
  {
    id: 'helpscout-digest-status',
    title: 'Look at the status in your Help Scout digest',
    text: 'Until now it showed active conversations, whatever status you had chosen. From this version on it shows the ones you chose.',
    open: RECIPES,
    concerns: recipes('inbox-triage-digest-helpscout'),
  },
  {
    id: 'vercel-logins-in-runs',
    title: 'End logins that a Vercel action made',
    text: 'If you ever ran “Create auth token”, “Exchange SSO token” or “Rotate installation credential”, Recued kept the login in the '
      + 'record of that run, and a backup may still hold it. End or replace it at Vercel.',
    concerns: (owner) => hasPack(owner, /^vercel/) || uses(owner, 'vercel'),
  },

  // ── Since 26.12.28: Recued does something differently ──
  {
    id: 'hubspot-contacts-start-recipes',
    title: 'Look at recipes that wait for HubSpot contacts',
    text: 'They never started, because no HubSpot contact reached Recued. Now a new or changed contact starts them.',
    open: AUTOMATION,
    concerns: (owner) => (uses(owner, 'hubspot') ? names(owner.recipes().filter(startsOnHubSpotContacts)) : false),
  },
  {
    id: 'imports-start-nothing',
    title: 'Look at recipes that an import used to start',
    text: 'Rows and contacts from an imported file, what a CRM holds when you connect it, and the people already in an address book no longer '
      + 'start a recipe. One that should work on them too has to look them up itself, for example once a day.',
    open: AUTOMATION,
    concerns: recipesThat(startsOnNew),
  },
  {
    id: 'changed-is-not-new',
    title: 'Let these recipes start on changes too',
    text: 'A changed deal, contact or company of a CRM is no longer announced as new. If a recipe should also run when one changes, add '
      + 'that to what starts it.',
    open: AUTOMATION,
    concerns: recipesThat(startsOnlyOnNewCrmRecords),
  },
  {
    id: 'zoho-beside-another-crm',
    title: 'Choose a CRM in the settings of these recipes',
    text: 'Recipes for any CRM now find Zoho CRM beside your other one. These open one record by its ID, or want a list with a filter that Zoho '
      + 'doesn’t take. On a schedule, such a recipe stops until you choose a connection in its settings.',
    open: AUTOMATION,
    concerns: (owner) => (uses(owner, 'zoho_crm') && OTHER_CRMS.some((service) => uses(owner, service))
      ? names(owner.recipes().filter((recipe) => opensACrmRecord(recipe) || filtersCrmRecords(recipe))) : false),
  },
  {
    id: 'two-accounts-of-a-service',
    title: 'Check which account your packs use',
    text: 'You have several accounts of one service. If a pack had two of them and no default, an update may have chosen one by itself. Open '
      + 'such a pack and look under Connections which one is the default.',
    open: PACKS,
    concerns: (owner) => names(owner.connections().filter(({ service }, at, all) =>
      service !== '' && all.some((other, index) => index !== at && other.service === service))),
  },
  {
    id: 'hubspot-email-permission',
    title: 'Let Recued read the emails on HubSpot deals, if it should',
    text: 'HubSpot gives an email without its text unless your key has the permission sales-email-read. Add it to the key. With a HubSpot app of '
      + 'your own, keep this order: add it to the app, update the HubSpot pack, then connect again. Otherwise HubSpot refuses the sign-in, or '
      + 'Recued doesn’t ask for it.',
    open: CONNECTIONS,
    concerns: connected('hubspot'),
  },
  {
    id: 'withdrawn-actions',
    title: 'Check whether these recipes use an action that has ended or changed',
    text: 'Some actions are gone from the new packs, and others take other values, mostly because the service changed them or is about to. A '
      + 'recipe that uses one fails, at the latest once you update the pack, and says at which step. Change that step, or stop using the recipe.',
    open: RECIPES,
    concerns: recipesThat(({ id, own, json }) => (own && CHANGED_ACTIONS.test(json)) || WITHDRAWN.includes(id)),
  },
  {
    id: 'two-recipes-lose-their-timer',
    title: 'Give these recipes a schedule, if they should go on by themselves',
    text: 'If one runs by itself today, it stops when you take its update, because it did the same work over and over. If you still want that, '
      + 'add a schedule of your own in Automation.',
    open: AUTOMATION,
    concerns: recipes('convert-videos-via-ffmpeg', 'summarize-with-local-ollama'),
  },
  {
    id: 'campaigns-set-up-again',
    title: 'Review your campaigns after you update “Marketing & Audience Growth”',
    text: 'The update pauses them. Afterwards open each one in Automation, review and save its Setup, and switch on the schedule again if you '
      + 'want to keep it.',
    open: packPage('marketing-audience-growth'),
    concerns: pack(/^marketing-audience-growth$/),
  },
  {
    id: 'customers-at-read-only',
    title: 'Check the access level of packs you share with customers',
    text: '“Read only” now holds for your customers too. If they use recipes that change something, choose “Read + write” when you next update '
      + 'that pack, or they lose them. Recipes that delete something or change settings need “Full access”.',
    open: PACKS,
    concerns: (owner) => owner.hasCustomers(),
  },
  {
    id: 'aiven-logs-read-freely',
    title: 'Check who may read your Aiven event logs',
    text: 'Once you update “Organizations and Access - Aiven”, an AI with read access to it reads the event logs without asking you each '
      + 'time. You see who has access on the pack’s Access tab.',
    open: packPage('aiven-organization-access'),
    concerns: pack(/^aiven-organization-access$/),
  },

  // ── Since 26.12.28: goals, Chat and AI ──
  {
    id: 'goals-look-where-you-say',
    title: 'Tell a goal again where it may look',
    text: 'If you told one of these in Chat to look somewhere new, such as in your files, Recued passed on your words and opened nothing. '
      + 'Say it again, or tick it under Edit on the goal’s page.',
    open: GOALS,
    concerns: (owner) => owner.goals().filter(({ work }) => work !== undefined).map(({ words }) => words),
  },
  {
    id: 'goals-read-their-automations',
    title: 'Check which automations your goals read',
    text: 'A goal that Recued works on now reads what its automations find, also in places it may not look in itself. Take an automation '
      + 'out of a goal if the goal’s AI should not read its results.',
    open: GOALS,
    concerns: (owner) => owner.goals().filter(({ work, automations }) => work !== undefined && automations.length > 0)
      .map(({ words }) => words),
  },
  {
    id: 'goals-ask-before-naming',
    title: 'Expect questions from goals that may use the web',
    text: 'Before a goal searches the web for somebody from your mail, files or apps, it now asks you. It knows a name by the way it is written, '
      + 'so it can miss a single word or a name in small letters. Names that you gave the goal yourself go out without a question.',
    open: GOALS,
    concerns: (owner) => owner.goals().filter(({ work }) => work?.uses.kinds.includes('web') === true).map(({ words }) => words),
  },
  {
    id: 'chat-note-written-elsewhere',
    title: 'Check what the provider of your other AI model keeps',
    text: 'If you picked a model on your own computer for Chat: until now another model that you had set up, a free one first, could write the '
      + 'running note of your chats, with names and addresses hidden.',
    open: AI_MODELS,
    concerns: (owner) => {
      const local = owner.chatModels().map(({ base_url }) => isLocalSlotBaseUrl(base_url));
      return local.includes(true) && local.includes(false);
    },
  },
];
