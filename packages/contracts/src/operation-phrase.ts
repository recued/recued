import { getVendorProvider } from './connection-vendor-providers.js';
import { parseOpId } from './op-model.js';

/** D-261 follow-on: an action of an app's pack in the owner's words, made from the identifier it already has.
 *
 *  🔑 THE WORDS ARE ALREADY THERE. `recued-core/salesforce-catalog.opportunity.delete` holds the vendor, the thing and the
 *  verb. Nothing is taken from `OperationSpec.description`: that is the publisher's own text, about routing and path
 *  templates, and it must not be able to rename what an approval asks for.
 *
 *  2026-12-29: ALWAYS WORDS. Four in ten of the actions that change something (5,242 of 12,585) were shown by their id,
 *  "recued-core/stripe-billing-invoices.stripe_api.post_credit_notes_id_void". Owner: "turn them into plain words". Until then
 *  the list of verbs was closed, and any other name stayed an id, so that nothing was guessed ("Version a Salesforce
 *  opportunity"). That still holds, by the order of the words: only a word that is sure to be a verb is brought to the front.
 *  A name without one keeps its words as they stand ("Ledger balance report"), which is stiff but never wrong.
 *
 *  ⚠ MEASURED, NOT ASSUMED. Each word below is used in that way by the names of the 26,865 shipped actions, and the results
 *  were held against the verb that 9,604 of their descriptions begin with. "list" and "update" at the end of a name turned
 *  "copy_from_standard_cost_code_list" into "List copy from …" and "send_status_update" into "Update send status", so they
 *  are not among the certain ones. Before a word is added: `operation-phrase-shipped.test.ts`.
 *
 *  ⚠ KNOWN LIMIT. Each of the 3,500 changing names whose words this rule moves was held once against its maker's description,
 *  by one of seven readers who found 51 of 54 mistakes planted among them. The groups behind the wrong ones are handled below.
 *  Where the maker's own name misleads, so do the words: "update_stream" stops one. The readers said so of 105 names in the
 *  4,430 they read. That is why a question also says what cannot be undone, and shows the values. */

/** What an action does, wherever the word stands: "account_token_delete" is "Delete account token". */
const VERBS = new Set((
  'abort accept accumulate acknowledge activate add adjudicate adjust advance allocate analyze anonymize append apply '
  + 'approve assign associate attach authenticate authorize begin calculate cancel choose clean clear compare complete '
  + 'compress configure confirm consolidate convert crawl create deactivate deauthorize decide decline decompress decrypt '
  + 'defer delete deliver demote deregister describe destroy detach disable disarm disassociate discard disconnect dismiss '
  + 'distribute edit enable encrypt enroll erase escalate evaluate execute explain extend extract fetch finalize find finish '
  + 'forget freeze fulfil fulfill generate get grant initialise initialize initiate insert inspect install instantiate '
  + 'interrupt invalidate invoke isolate merge migrate mitigate moderate modify mutate open optimize overwrite pause provision '
  + 'prune publish purge put reactivate reassign reauthorize rebuild receive recover recreate recycle redact redeem redeliver '
  + 'redeploy refresh regenerate register reindex reinstate reject reload remind remove rename renew reopen reorder replace '
  + 'replicate reposition reprioritize rerequest rerun reschedule resend reset resolve respond restart restore restructure '
  + 'resubmit resume resync retract retrieve retry reverify revert revise revoke rollback rotate save scrape snooze start stop '
  + 'submit subscribe suspend terminate transcode transcribe translate unapprove unarchive unassign unban unblock uncomplete '
  + 'uncordon undelete unfavorite unfollow unfreeze uninstall uninvite unisolate unlink unlock unmonitor unmute unpause unpin '
  + 'unpublish unregister unset unstar unsubscribe unsuspend update upsert validate verify void withdraw'
).split(' '));

/** Never a thing: "user_create_interviewer_pause" creates, and a "degradation_update" can be deleted. */
const CERTAIN_VERBS = new Set('abort add cancel create delete generate remove submit'.split(' '));

/** Verbs only where a name begins with them: "record_payment", but "payment_record" and "balance_report" are things. */
const VERBS_IN_FRONT = new Set((
  'appeal archive arm ban block buy call capture change check checkin claim clone close collect comment commit connect copy cordon '
  + 'count delay deploy downgrade download downvote drag duplicate email end estimate exchange expire export favorite follow '
  + 'force fork format forward import index init invite issue join kill leave link lint list lock log logout make manage mark '
  + 'monitor move mute notify order override pair patch pay perform pin place play post poweroff poweron press preview print '
  + 'process produce promote pull purchase push query queue read reboot record refund release render replay reply report '
  + 'request resize review run scale scan schedule scroll search select send set share show shutdown sign simulate skip sort '
  + 'specify stage star strip swap sync take test toggle track transfer trash trigger turn upgrade upload upvote view watch '
  + 'write'
).split(' '));

/** And these where it ends with them: "invoice_pay", "contacts_archive". */
const VERBS_AT_THE_END = new Set('archive capture clone close expire kill pay patch post refund send'.split(' '));

/** How a request is sent, not what it does: "post_approval_request_apply". */
const METHODS = new Set(['post', 'put', 'patch']);
/** Verbs right behind one, and how it is done: "put_archive_gate", "post_fully_update_gates", but "patch_trigger_workflow"
 *  updates a workflow. */
const VERBS_AFTER_A_METHOD = new Set((
  'abandon archive backfill commit conclude defend fully invite launch mute partially patch post schedule skip supply sync'
).split(' '));

/** ⛔ Things, though they begin with a verb. "Send as" is what mail services call an address of one's own. */
const THINGS = new Set(['mute timing', 'send as', 'sync job']);

/** The same in a word everybody knows. ⛔ Not "void", the apps' own word for an invoice that stays in the books, at zero (owner,
 *  2026-12-29: "that is meaningful in payment processing"). ⚠ Not "retrieve": in Procore it brings a record back from the bin. */
const PLAIN_VERBS: Readonly<Record<string, string>> = {
  destroy: 'delete', kill: 'terminate', purge: 'clear', undelete: 'restore', rollback: 'roll back',
  put: 'save', patch: 'update', upsert: 'add or update', mutate: 'change', instantiate: 'create', provision: 'set up',
  execute: 'run', invoke: 'run', init: 'set up', logout: 'log out',
  checkin: 'check in', poweroff: 'turn off', poweron: 'turn on', shutdown: 'shut down', reboot: 'restart',
};

/** Written in capitals in the packs' own descriptions. */
const ABBREVIATIONS = new Set((
  'acl ai api apm ats aws bim ci cms crm csm csv dns eor gcp gif gpg hris html http iam id idp ilm ip json jwt kms ldap llm '
  + 'lms mcp ml mfa ocr oidc otel pdf png pty qr rfi rfq rpc saml sbom scim sdk sip sla slo sms sql ssh sso ttl udf ui uid '
  + 'url uuid vcs vpc waf wav wbs xml'
).split(' '));

/** These say how many or which kind, not what: "Delete many tickets", but "Add tag (contact)". */
const NO_OBJECT = new Set('all basic custom draft many multiple new off on raw'.split(' '));
const MANY = new Set(['bulk', 'batch']);
const IN_A_SENTENCE = new Set('a an the to from for of on in or and with did'.split(' '));
/** "Delete for issue comment (reactions)" sounds like the comment: with these, what it is about comes first. */
const AHEAD_OF = new Set('by for from in on to with'.split(' '));
const DONE_TO_IT = new Set((
  'add apply cancel copy create delete edit export post publish remove send start stop submit update'
).split(' '));

/** A pack's own records and a connected program's tools are kept under a code: no name to show. */
const NAMED_BY_A_CODE = /^(?:records|mcp)-[0-9a-f]{32}/u;

/** How a catalog slug's word is written where capitalising its first letter
 *  gets it wrong: `hubspot` is "HubSpot", not "Hubspot"; `api` is "API".
 *
 *  ⚠ MEASURED, NOT RECALLED: each entry is how a shipped pack's own name writes
 *  that word of its catalog's slug (119 words over 896 catalogs, 2026-10-19, no
 *  two packs disagreeing). `operation-phrase-pack-names.test.ts` measures it
 *  again from the packs, so a new pack whose name spells a word this list lacks
 *  fails there rather than reaching an approval as "Hubspot". */
const CATALOG_WORD_CASING: Readonly<Record<string, string>> = {
  ai: 'AI', api: 'API', aps: 'APS', assemblyai: 'AssemblyAI', bamboohr: 'BambooHR',
  bigcommerce: 'BigCommerce', bigquery: 'BigQuery', bim: 'BIM', circleci: 'CircleCI',
  clamav: 'ClamAV', cli: 'CLI', clickhouse: 'ClickHouse', clickpipes: 'ClickPipes',
  clickstack: 'ClickStack', clickup: 'ClickUp', cockroachdb: 'CockroachDB', crm: 'CRM',
  csvcut: 'CSVCut', csvgrep: 'CSVGrep', csvkit: 'CSVKit', csvstat: 'CSVStat',
  deeptutor: 'DeepTutor', devops: 'DevOps', dig: 'DiG', digitalocean: 'DigitalOcean',
  dns: 'DNS', docusign: 'DocuSign', e2b: 'E2B', edgar: 'EDGAR', elevenlabs: 'ElevenLabs',
  emsc: 'EMSC', eslint: 'ESLint', exiftool: 'ExifTool', ffmpeg: 'FFmpeg',
  ffprobe: 'FFprobe', finops: 'FinOps', freshbooks: 'FreshBooks', gdrive: 'Google Drive', gitbook: 'GitBook',
  github: 'GitHub', gitlab: 'GitLab', gocardless: 'GoCardless', gpg: 'GPG', hibob: 'HiBob',
  hris: 'HRIS', hubspot: 'HubSpot', imagemagick: 'ImageMagick', it: 'IT', itam: 'ITAM',
  jpegoptim: 'JPEGOptim', launchdarkly: 'LaunchDarkly', libreoffice: 'LibreOffice',
  lp: 'LP', markitdown: 'MarkItDown', mcp: 'MCP', mediainfo: 'MediaInfo',
  mongodb: 'MongoDB', musicbrainz: 'MusicBrainz', mutool: 'MuTool', ocrmypdf: 'OCRmyPDF',
  officecli: 'OfficeCLI', officeroutines: 'OfficeRoutines', onedrive: 'OneDrive',
  onesignal: 'OneSignal', openai: 'OpenAI',
  opencode: 'OpenCode', openrouter: 'OpenRouter', opensky: 'OpenSky', openssl: 'OpenSSL',
  openstreetmap: 'OpenStreetMap', osv: 'OSV', oxipng: 'OxiPNG', pagerduty: 'PagerDuty',
  pandadoc: 'PandaDoc', paypal: 'PayPal', pdfgrep: 'PDFGrep', pdfimages: 'PDFImages',
  pdfinfo: 'PDFInfo', pdfseparate: 'PDFSeparate', pdftotext: 'PDFToText',
  pdfunite: 'PDFUnite', planetscale: 'PlanetScale', pmc: 'PMC', posthog: 'PostHog',
  qpdf: 'QPDF', qrencode: 'QRencode', quickbooks: 'QuickBooks', rest: 'REST', rpc: 'RPC',
  rspec: 'RSpec', rubocop: 'RuboCop', rum: 'RUM', runpod: 'RunPod', scim: 'SCIM',
  scp: 'SCP', sec: 'SEC', sendgrid: 'SendGrid', servicenow: 'ServiceNow',
  sharepoint: 'SharePoint', shellcheck: 'ShellCheck', shipstation: 'ShipStation',
  sip: 'SIP', sox: 'SoX', sql: 'SQL', sqlite3: 'SQLite3', surveymonkey: 'SurveyMonkey',
  tar: 'TAR', themealdb: 'TheMealDB', tradingview: 'TradingView', trufflehog: 'TruffleHog',
  typescript: 'TypeScript', vcs: 'VCS', virustotal: 'VirusTotal', weasyprint: 'WeasyPrint',
  woocommerce: 'WooCommerce', wordpress: 'WordPress', workos: 'WorkOS',
  xlsx2csv: 'XLSX2CSV', xmllint: 'XMLLint', youtube: 'YouTube', zip: 'ZIP',
};

/** `salesforce-catalog` → `Salesforce`; `adobe-sign-agreement-workflows` →
 *  `Adobe Sign Agreement Workflows`; `hubspot-catalog` and `hubspot-pack` →
 *  `HubSpot`. Those suffixes are packaging details and never part of what the
 *  owner recognises. */
export const vendorLabel = (catalogSlug: string): string =>
  catalogSlug.replace(/-(?:catalog|pack)$/, '').split(/[-_]/).filter(Boolean)
    .map(part => Object.hasOwn(CATALOG_WORD_CASING, part)
      ? CATALOG_WORD_CASING[part]!
      : part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');

/** What to call a sign-in: its vendor's display name; else the vendor as its
 *  packs' own names write it (`paypal` in "Checkout Orders - PayPal" is
 *  "PayPal", `azure-devops` in "Azure DevOps Build" is "Azure DevOps"); else the
 *  vendor's own words (`openai_admin` is "OpenAI Admin"), else the slot. Found by
 *  a visual pass: the grid read "paypal · 3 connections" beside "HubSpot · 2
 *  connections". */
export const signInLabel = (vendor: string | undefined, slot: string, packNames: readonly string[]): string => {
  if (vendor === undefined) return slot;
  const provider = getVendorProvider(vendor)?.display_name;
  if (provider !== undefined && provider.length > 0) return provider;
  const letters = [...vendor.replace(/[^a-z0-9]/gi, '')];
  if (letters.length > 0) {
    // The vendor's letters, one separator allowed between any two of them.
    const pattern = new RegExp(`\\b${letters.join('[\\s._-]?')}\\b`, 'i');
    for (const name of packNames) {
      const found = pattern.exec(name)?.[0];
      if (found !== undefined) return found;
    }
  }
  return vendorLabel(vendor) || vendor;
};

const words = (name: string): string[] => name
  .replace(/([a-z])_s(?=_|$)/gu, '$1s').replace(/(^|_)(v\d+|ip|aws|cmk)(?=create|delete|get|patch|update)/gu, '$1$2_')
  .replace(/(^|_)(create|delete|update)(?=[a-z]{9})/gu, '$1$2_') // `deleteprojectspendlimit`
  .split(/[^A-Za-z0-9]+/u).filter((word, at) => word !== '' && !/^v\d+$/u.test(word) && (at === 0 || !/^\d+$/u.test(word)));
const one = (word: string): string => word === 'people' ? 'person' : ABBREVIATIONS.has(word) ? word
  : word.replace(/ies$/u, 'y').replace(/(ss|us|x|ch|sh)es$/u, '$1').replace(/([^siu])s$/u, '$1');
const sameWords = (some: readonly string[], others: readonly string[]): boolean =>
  some.length === others.length && some.every((word, at) => one(word) === one(others[at]!));
/** Also where one of the two is written without its gaps: "materialrequirements" is in "material requirements resource". */
const saidIn = (some: readonly string[], others: readonly string[]): boolean =>
  some.every(word => others.some(other => one(word) === one(other))) || others.map(one).join('').includes(some.map(one).join(''));
const anyVerb = (word: string | undefined): boolean => word !== undefined && (VERBS.has(word) || VERBS_IN_FRONT.has(word));

/** "apps by sdk app name" is the address of one app. */
const BY_ID = '(?:[a-z]+ ){1,4}(?:id|uuid)\\b';
const ONE_BY_NAME = new RegExp(
  `\\b([a-z]+?)s? by (?!${BY_ID})(?:[a-z]+ ){0,2}?\\1(?: (?:code|key|name|number|slug|version))?\\b`, 'u');
const theOne = (some: readonly string[]): string[] => {
  let text = some.join(' ');
  while (ONE_BY_NAME.test(text)) text = text.replace(ONE_BY_NAME, '$1');
  return text.split(' ').filter(Boolean);
};

/** A web address in words names a group and then the one in it: "companies company id payrolls" is "company payrolls".
 *  `item`: it ends with that one. `address`: it is one for sure, so an id in it is never what changes. */
const withoutIds = (some: readonly string[], address: boolean): { said: string[]; item: boolean } => {
  const said: string[] = [];
  let item = false;
  for (const word of some) {
    const before = said.at(-1) ?? '';
    if (word !== 'id' && word !== 'uuid' && (before === '' || !word.endsWith(`${one(before)}id`))) {
      said.push(word);
      const twice = [3, 2, 1].find(n => said.length >= 2 * n && sameWords(said.slice(-n), said.slice(-2 * n, -n)));
      if (twice !== undefined) said.splice(-2 * twice, twice);
      item = twice !== undefined && one(word) === word; // "ai agents agents" is the group twice.
      continue;
    }
    const by = said.lastIndexOf('by');
    if (by > 0 && said.length - by <= 4) said.splice(by);
    // "user id" is what it is about.
    else if (before === '' || (!address && !item && one(before) === before)) { said.push(word); continue; }
    said.push(one(said.pop()!));
    item = true;
  }
  return { said, item };
};

/** Where the verb stands, or -1: no word is sure to be one. */
const verbAt = (action: readonly string[], about: readonly string[], sent: boolean, item: boolean): number => {
  const [first, last] = [action[0]!, action.length - 1];
  const thing = THINGS.has(`${first} ${action[1]}`);
  const ends = last > 0 && !item && !IN_A_SENTENCE.has(action[last - 1]!);
  // `backups_restore_cancel` stops a restore.
  if (last === 1 && VERBS.has(first) && CERTAIN_VERBS.has(action[1]!)) return 1;
  // `index_close`, and `connect_delete_connector`: "Kafka Connect" is a product.
  if (last > 0 && ['connect', 'index'].includes(first) && (VERBS.has(action[1]!) || VERBS_AT_THE_END.has(action[1]!))) return 1;
  if (VERBS.has(first) || (sent && last > 0 && !thing && VERBS_AFTER_A_METHOD.has(first))) return 0;
  if (!sent && !thing && VERBS_IN_FRONT.has(first)) {
    // ⛔ `request_delete` asks for the deletion of one's own account: "Delete request" would be a request that goes.
    return ends && CERTAIN_VERBS.has(action[last]!) && !(last === 1 && first === 'request') ? last : 0;
  }
  // `bulk_actions_delete_get` only looks at a deletion.
  if (ends && (CERTAIN_VERBS.has(action[last]!) || action[last] === 'get')) return last;
  const certain = action.findIndex(word => CERTAIN_VERBS.has(word) && !about.includes(word));
  if (certain >= 0) return certain;
  // ⛔ One sends a CV, and the other only notes that a refund was made.
  if (['upload resume', 'report refund'].includes(action.slice(-2).join(' '))) return last - 1;
  const inside = action.findIndex((word, at) => at < last && VERBS.has(word) && !about.includes(word)
    && !['at', 'date', 'time'].includes(action[at + 1]!)); // "start date"
  // `nodes_clear_repositories_metering_archive` clears an archive.
  if (ends && (action[last] !== 'archive' || inside < 0)
    && (VERBS.has(action[last]!) || VERBS_AT_THE_END.has(action[last]!) || (sent && action[last] === 'search'))) return last;
  return inside;
};

interface Reading {
  readonly verb: string | undefined;
  readonly object: readonly string[];
  readonly about: readonly string[];
  readonly bulk: boolean;
}

const readName = (operation_key: string, brand: readonly string[]): Reading => {
  const parts = operation_key.split('.');
  const name = parts.pop()!;
  const all = words(name).length > 0 ? theOne(words(name)) : [name.replace(/[^A-Za-z0-9]/gu, '')];
  // OpenAI's own files call what has no group "untagged".
  let about = theOne(parts.flatMap(words)).filter(word => word !== 'untagged');
  // `plaid_api.user_items_remove`: the group is the app again. ⛔ Only the group: the items stay, also in "Plaid Items".
  if (about.includes('api')) about = about.filter(word => !brand.includes(word));
  // Northflank ends nine in ten of its names with it, whatever they are about.
  if (brand.includes('northflank') && all.length > 1 && all.at(-1) === 'team') all.pop();
  // `bulk_actions_delete_create` starts a deletion in bulk.
  if (all[0] === 'bulk' && all[1] === 'actions' && all.at(-1) === 'create' && anyVerb(all[2])) {
    all.splice(0, all.length, 'bulk', all[2]!);
  }
  const many = all.findIndex((word, at) => MANY.has(word) && anyVerb(all[at + 1]));
  if (many >= 0) all.splice(many, 1);
  const group = about.length === 1 && MANY.has(about[0]!) && all.length > 1 && !all.some(word => MANY.has(one(word)));
  if (group) about = [];
  if (all[0] === 'route' && ['delete', 'post', 'put'].includes(all[1]!)) all.shift(); // Grafana's word for an address.
  const method = METHODS.has(all[0]!) && all.length > 1 ? all.shift() : undefined;
  const { said, item } = withoutIds(all, method !== undefined && !VERBS.has(all[0]!)); // Not "post_create_unit_id_type".
  let action = said;
  // `service_kafka.service_kafka_topic_delete`: the group again, then what it is about.
  if (method === undefined && about.length > 0 && !VERBS.has(action[0]!) && action.length > about.length
    && sameWords(about, action.slice(0, about.length))) action = action.slice(about.length);
  // `creates_a_new_shipment`: a sentence about the action.
  const bare = [action[0]!.replace(/s$/u, ''), action[0]!.replace(/es$/u, ''), action[0]!.replace(/ies$/u, 'y')].find(anyVerb);
  if (method === undefined && bare !== undefined && !anyVerb(action[0])
    && (VERBS.has(bare) || action.some(word => IN_A_SENTENCE.has(word)))) {
    const joined = (at: number): boolean => ['or', 'and'].includes(action[at - 1]!) && VERBS.has(one(action[at]!));
    action = action.map((word, at) => at === 0 ? bare : joined(at) ? one(word) : word);
  }
  // `pdf.to_text`, `document.office_to_html`
  const to = action.indexOf('to');
  if ((to === 0 || to === 1) && !anyVerb(action[0])) action = ['convert', ...(to === 0 ? about : []), ...action];
  // `post_campaigns_id_actions_cancel_send`: an address that ends in what to do.
  const act = method === undefined ? -1 : action.indexOf('actions');
  const at = act >= 0 && act < action.length - 1 ? act + 1 : verbAt(action, about, method !== undefined, item);
  const verb = at >= 0 ? action[at]! : method;
  let object = action.slice(at + 1);
  const before = action.slice(0, Math.max(at, 0)).filter((_, i) => i !== act);
  about = saidIn(about, before) ? before : saidIn(before, about) ? about : [...about, ...before];
  const byBrand = before.length === 0 && about.every(word => brand.includes(word));
  if (object.length > 0 && (saidIn(about, object) || (byBrand && (verb !== undefined || object.length > 1)))) about = [];
  // `exports_create_lead` makes a file of leads.
  if (verb === 'create' && ['exports', 'imports'].includes(before.at(-1)!)) [object, about] = [[one(before.at(-1)!)], object];
  if (AHEAD_OF.has(object[0]!) && DONE_TO_IT.has(verb!)) { object = [...about, ...object]; about = []; }
  // "post" sends something, and by itself it publishes. ⚠ Sent to the one in a group it changes that one at Stripe and
  // Northflank, 79 of 79 times. Elsewhere it did something else 10 of 13 times.
  const post = name === 'post' ? 'post' : item && (brand.includes('stripe') || brand.includes('northflank')) ? 'update' : 'submit';
  const plain = verb === undefined ? undefined : verb === 'post' ? post : PLAIN_VERBS[verb] ?? verb;
  return { verb: plain, object, about, bulk: many >= 0 || group };
};

/** "Void invoice · QuickBooks Accounting": what an action does, to what, and in which app. Never its id. */
export const describeCatalogOperation = (input: { operation_key: string; catalog_slug?: string }): string => {
  const slug = input.catalog_slug ?? '';
  const vendor = NAMED_BY_A_CODE.test(slug) ? '' : vendorLabel(slug);
  const key = slug.startsWith('mcp-') && vendor === '' ? input.operation_key.replace(/_[0-9a-f]{8}$/u, '') : input.operation_key;
  const brand = [...words(vendor.toLowerCase()), 'api'];
  const { verb, object, about, bulk } = readName(key, brand);
  // "it" is IT only at an app that says so in its name.
  const write = (some: readonly string[]): string => some
    .map(word => ABBREVIATIONS.has(word) || (word === 'it' && brand.includes(word)) ? word.toUpperCase() : word).join(' ');
  const sentence = [
    ...(verb === undefined ? [write(about), write(object)] : [verb, write(object),
      about.length === 0 || object.every(word => NO_OBJECT.has(word)) ? write(about) : `(${write(about)})`]),
    bulk ? 'in bulk' : '',
  ].filter(Boolean).join(' ');
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}${vendor === '' ? '' : ` · ${vendor}`}`;
};

/** The same from an action's whole id, in both its forms: its app's (`recued-core/quickbooks-accounting.invoice.void`) and its
 *  pack's (`recued-core.quickbooks-accounting.invoice.void`). Undefined for any other: a built-in action has a title of its own. */
export const packActionName = (id: string): string | undefined => {
  const app = /^[^/\s]+\/([^/.\s]+)\.([^/\s]+)$/u.exec(id);
  if (app !== null) return describeCatalogOperation({ operation_key: app[2]!, catalog_slug: app[1]! });
  const pack = parseOpId(id);
  return pack?.tier === 'pack' ? describeCatalogOperation({ operation_key: pack.operation, catalog_slug: pack.pack }) : undefined;
};

/** Whether that name says what is done, by a word that is sure to be a verb, and to what: "prune" alone leaves out the second. */
export const namesVerbAndThing = (operation_key: string): boolean => {
  const { verb, object, about } = readName(operation_key, []);
  return verb !== undefined && object.length + about.length > 0;
};
