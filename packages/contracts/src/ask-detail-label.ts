/** How an approval's "what will happen" rows name a field (D-270).
 *
 *  Moved here from the shared approval card (2026-10-10) because the server now
 *  names fields inside a row's VALUE too: the card's `Not set` and `Empty` rows
 *  list the fields that carry nothing, and a row's value is final display text
 *  that no client rewrites. One rule, so a field reads the same as a row's label
 *  and inside one of those lists. */

/** Words a field name writes in lower case that people write as letters:
 *  `reconciliation_id` → "Reconciliation ID", `bcc` → "BCC". A closed list,
 *  drawn from the words in the shipped actions' field names (2026-10-19); a
 *  word that also reads as a plain word (`tax`, `zip`, `pin`) is left out, and
 *  any word not listed reads as written. */
const FIELD_ABBREVIATIONS: Readonly<Record<string, string>> = {
  ai: 'AI', api: 'API', bcc: 'BCC', bic: 'BIC', cc: 'CC', cid: 'CID', crm: 'CRM', csv: 'CSV',
  dns: 'DNS', ein: 'EIN', eta: 'ETA', eur: 'EUR', gbp: 'GBP', html: 'HTML', http: 'HTTP',
  https: 'HTTPS', iban: 'IBAN', id: 'ID', ids: 'IDs', ip: 'IP', iso: 'ISO', json: 'JSON',
  mime: 'MIME', oauth: 'OAuth', os: 'OS', pdf: 'PDF', qr: 'QR', sku: 'SKU', sms: 'SMS',
  ssl: 'SSL', ssn: 'SSN', sso: 'SSO', tls: 'TLS', ttl: 'TTL', tz: 'TZ', ui: 'UI', uri: 'URI',
  url: 'URL', urls: 'URLs', usd: 'USD', utc: 'UTC', uuid: 'UUID', vat: 'VAT', vin: 'VIN',
};

/** An arg key as words: `in_reply_to` → "In reply to", `reconciliation_id` →
 *  "Reconciliation ID". The `metadata.` prefix is producer bookkeeping and is
 *  dropped. */
export const humanizeAskField = (key: string): string => {
  const withoutMetadata = key.replace(/^metadata\./, '');
  const words = withoutMetadata.replace(/[._-]+/g, ' ')
    .replace(/[A-Za-z0-9]+/g, (word) => {
      const lower = word.toLowerCase();
      return Object.hasOwn(FIELD_ABBREVIATIONS, lower) ? FIELD_ABBREVIATIONS[lower]! : word;
    });
  return words.charAt(0).toLocaleUpperCase() + words.slice(1);
};

/** What a store's key says of the workflow that keeps the record: `recipe.<publisher>_<its name>.` in front. */
const SHARED_KEY_RE = /^(?:data\.)?shared\.(?:recipe\.[^._]+_)?(.+)$/u;
/** A part of a key nobody can read: a uuid, a hash, a vendor's long id. */
const UNREADABLE_PART_RE = /^(?=[^0-9]*[0-9])[A-Za-z0-9_-]{16,}$/u;

/** 2026-12-25 — a record a workflow keeps in the shared store, by a name a person can read. Its key is an address for
 *  workflows: a question said "Key: data.shared.recipe.recued-core_rental-book.state.currency", where this says "Rental
 *  book, currency". A part nobody can read is cut to its start, so two records still read apart. Undefined for a key of
 *  another shape. */
export const sharedRecordName = (key: string): string | undefined => {
  const parts = (SHARED_KEY_RE.exec(key)?.[1] ?? '').split('.').filter((part) => part.trim() !== '');
  const said = parts.filter((part, i) => part !== 'state' || i === 0 || i === parts.length - 1)
    .map((part) => (UNREADABLE_PART_RE.test(part) ? `${part.slice(0, 8)}…` : part.replace(/_+|(?<=\p{L})-(?=\p{L})/gu, ' ').trim()))
    .filter((part) => part !== '');
  return said.length === 0 ? undefined : `${said[0]!.charAt(0).toLocaleUpperCase()}${said.join(', ').slice(1)}`;
};

/** The label a D-270 detail row is shown under, on every surface that shows one.
 *  A pack-declared label stands as written; the raw arg key a server falls back
 *  to is humanized. ⚠ ONLY an identifier-shaped label: humanizing splits on
 *  `[._-]`, which would mangle a real label like "e-mail" into "E mail". Shared
 *  so the Approvals card and the top-bar tray cannot name one value two ways. */
export const askDetailLabel = (label: string): string =>
  /^[a-z][a-z0-9._]*$/.test(label) ? humanizeAskField(label) : label;

/** A top-level input the owner knows by another name. "Sender mail instance" was
 *  the field's name, not what the owner calls it (owner, 2026-10-19); its value
 *  already reads as the mailbox's address (`value_labels`). So does a file's id as
 *  its name, "Statement.pdf (documents folder)", under what read "File ID". */
export const KNOWN_FIELD_NAMES: Readonly<Record<string, string>> = {
  sender_mail_instance: 'from',
  file_id: 'file',
  assigned_contact_id: 'assigned_to',
  parent_project_id: 'project',
  // 2026-12-25 — of a booking and a commitment: "Slot start", "Lifecycle state" and "Monetary value amount" were the columns.
  slot_start_at: 'starts',
  slot_end_at: 'ends',
  promised_for_at: 'due',
  lifecycle_state: 'status',
  monetary_value: 'amount',
  'monetary_value.amount': 'amount',
  'monetary_value.currency': 'currency',
  // 2026-12-25 — of a commitment, a task and a note: "Derivation", "Expiry policy" and "Linked mail thread ID" were the columns.
  derivation: 'source',
  derivation_confidence: 'confidence',
  expiry_policy: 'after_the_due_day',
  counterparty_contact_id: 'contact',
  derived_from_mail_thread_id: 'email_conversation',
  linked_mail_thread_id: 'email_conversation',
  derived_from_meeting_id: 'meeting',
  parent_calendar_event_id: 'calendar_event',
  related_mail_thread_ids: 'related_email_conversations',
  related_calendar_event_ids: 'related_calendar_events',
  related_contact_ids: 'related_contacts',
  related_project_ids: 'related_projects',
  blocks_project_ids: 'blocks_projects',
  blocks_task_ids: 'blocks_tasks',
  container_names: 'where_it_goes',
  authored_by_recipe_id: 'workflow',
};

/** 2026-12-25 — what a workflow writes on a record for its own later runs (`source_extension_blob`, a calendar call's
 *  `last_written`): the email it came from, what it knows the thing by, what it wrote. */
export const WORKFLOW_NOTES_LABEL = 'The workflow’s own notes';

/** A retry key: with it, a call that is sent twice counts once. It says nothing to approve. A mail send calls its own
 *  `reconciliation_id`. */
export const isRetryKey = (key: string): boolean => /idempotency|(?:^|\.)reconciliation_id$/iu.test(key);

/** A leaf key whose value is a handle rather than a decision input.
 *  Matched on the LAST dotted segment, so `metadata.form_definition_id`
 *  qualifies and a field merely nested under one does not. */
const ID_KEY_RE = /(?:^|[._-])(id|ids|uuid|guid|hash|etag|token|ref)$/i;
export const isIdKey = (label: string): boolean => ID_KEY_RE.test(label);

/** What Recued numbers its own records with: a uuid or a hash, after a short prefix or none. */
const OWN_REFERENCE_RE = /^(?:[a-z][a-z0-9]*[._:-])*(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{24,})$/iu;
/** A check that a record is still the one that was read: by its revision, its version or a hash of it. */
const UNCHANGED_CHECK_RE = /(?:^|\.)expected_(?:revision|version|etag|sha256|(?:[a-z0-9]+_)*hash)$/u;

/** 2026-12-24 — a value no person can read, in a write to Recued's own records: the id or the hash Recued gave one of
 *  them, or a check that it is still the one that was read. "Signoff ID: 82e274b9-…" and "Expected plan hash: fd49764a…"
 *  stood in the question that releases a quote. The app's card keeps such a value under "The technical bits", and a
 *  message names it without the value, so nothing the call sends goes unsaid (D-270, 2026-12-23).
 *  ⛔ Only for a recipe's own write that stays in Recued: a vendor's id can say where money goes, and an AI can put any
 *  words into a value it writes. The caller proves both. */
export const isInternalReference = (key: string, value: unknown): boolean =>
  UNCHANGED_CHECK_RE.test(key)
    ? typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')
    : typeof value === 'string' && (isIdKey(key) && OWN_REFERENCE_RE.test(value.trim())
      // A mail provider's opaque thread id can be shorter than Recued's hashes.
      || /(?:^|\.)(?:linked|derived_from)_mail_thread_id$/u.test(key) && /^[0-9a-f]{16,}$/iu.test(value)
      || /(?:^|\.)ical_uid$/u.test(key) && OWN_REFERENCE_RE.test(value.replace(/@[a-z0-9.-]+$/iu, '')));

/** How an approval names one input of the held call, wherever it names one: the
 *  card's rows, and the terms of "Allow this session". `sender_mail_instance` →
 *  "From", `in_reply_to` → "In reply to", `event.calendar_id` → "Event calendar
 *  id". One rule, so the terms and the rows above them never name a field two
 *  ways. */
export const approvalFieldLabel = (key: string): string =>
  askDetailLabel(Object.hasOwn(KNOWN_FIELD_NAMES, key) ? KNOWN_FIELD_NAMES[key]! : key);

/** How the owner knows a value a held call carries by another name: by the
 *  call's top-level argument, then by the value as the call passes it. A mailbox
 *  is passed by its name and known by its address, so
 *  `{ sender_mail_instance: { recueddev: 'recued.dev@gmail.com (Gmail)' } }`
 *  shows `sender_mail_instance: recueddev` as `recued.dev@gmail.com (Gmail)`.
 *  D-336 (spec §40) — and a recipient by the contact it is:
 *  `{ to: { 'mia@example.com': 'Mia Whitfield <mia@example.com>' } }`.
 *  The server records it on the held run's checkpoint
 *  (`PreflightCheckpointContext.value_labels`). Display only: the call still
 *  carries the name. */
export type ApprovalValueLabels = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** D-336 (spec §41) — the labels under this key name a value under any argument, at any
 *  depth: a contact's address as `Mia Whitfield <mia@example.com>` in a calendar event's
 *  attendees, a contact's id as `Mia Whitfield`. A label under the argument's own key wins. */
export const ANY_ARGUMENT = '*';

const isPlainRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** The owner's name for one top-level argument value, or undefined. A list of
 *  strings (a mail's `to`) reads each member as the owner knows it, the rest as
 *  they are, joined as the ask joins a list; a list of more than one leads with
 *  its count, which a clipped line would otherwise lose. Undefined when no member
 *  has a label, so the line reads as it always did.
 *
 *  ⛔ READ DEFENSIVELY, AND OWN KEYS ONLY. The labels come back off a persisted
 *  checkpoint: a malformed one names nothing rather than failing the ask, and a
 *  value like `toString` must not find a function on the prototype. */
export const approvalValueLabel = (
  labels: unknown,
  key: string,
  value: unknown,
): string | undefined => {
  if (!isPlainRecord(labels)) return undefined;
  // The argument's own labels first, then those that name a value anywhere.
  const scopes = (key === ANY_ARGUMENT ? [key] : [key, ANY_ARGUMENT])
    .filter((scope) => Object.hasOwn(labels, scope))
    .map((scope) => labels[scope])
    .filter(isPlainRecord);
  if (scopes.length === 0) return undefined;
  const one = (member: string): string | undefined => {
    for (const byValue of scopes) {
      if (!Object.hasOwn(byValue, member)) continue;
      const label = byValue[member];
      if (typeof label === 'string' && label.trim() !== '') return label.trim();
    }
    return undefined;
  };
  if (typeof value === 'string') return one(value);
  // D-343 — a number by its digits: a due date's Unix ms reads as the day and time it is.
  if (typeof value === 'number' && Number.isFinite(value)) return one(String(value));
  // 2026-12-02 — a true or false by its words: a pursuit's Ask me in the evening and Private (`evening`, `private`), which
  //   the card showed as "true".
  if (typeof value === 'boolean') return one(String(value));
  if (!Array.isArray(value) || value.length === 0 || !value.every((member) => typeof member === 'string')) {
    return undefined;
  }
  const members = value as readonly string[];
  const known = members.map(one);
  if (known.every((label) => label === undefined)) return undefined;
  const body = members.map((member, i) => known[i] ?? member).join(', ');
  return members.length === 1 ? body : `${members.length}: ${body}`;
};

/** How deep `nameValuesIn` reads: deeper than any call a person reads. */
const NAME_DEPTH_MAX = 8;

/** D-336 (spec §41) — `value` with every string the labels name anywhere (`ANY_ARGUMENT`)
 *  read as its label, for a display that shows a structure: a calendar event's attendees
 *  `[{ email: 'Mia Whitfield <mia@example.com>' }]`. The same value when nothing in it is
 *  named. Display only. */
export const nameValuesIn = (value: unknown, labels: unknown, depth = 0): unknown => {
  if (typeof value === 'string') return approvalValueLabel(labels, ANY_ARGUMENT, value) ?? value;
  if (value === null || typeof value !== 'object' || depth >= NAME_DEPTH_MAX) return value;
  let changed = false;
  const named = (member: unknown): unknown => {
    const out = nameValuesIn(member, labels, depth + 1);
    if (out !== member) changed = true;
    return out;
  };
  // `fromEntries` defines each key as its own, a `__proto__` key included.
  const out = Array.isArray(value)
    ? value.map(named)
    : Object.fromEntries(Object.entries(value).map(([key, member]) => [key, named(member)]));
  return changed ? out : value;
};

/** Two sets of labels as one, per argument and per value, the first's label kept where both
 *  name a value. Read defensively, as either may come off a persisted checkpoint: what is
 *  malformed adds nothing. Undefined when neither names anything. */
export const mergeValueLabels = (first: unknown, second: unknown): ApprovalValueLabels | undefined => {
  const merged = new Map<string, Map<string, string>>();
  for (const labels of [first, second]) {
    if (!isPlainRecord(labels)) continue;
    for (const [key, byValue] of Object.entries(labels)) {
      if (!isPlainRecord(byValue)) continue;
      for (const [value, label] of Object.entries(byValue)) {
        if (typeof label !== 'string' || label.trim() === '') continue;
        const known = merged.get(key) ?? new Map<string, string>();
        if (!known.has(value)) merged.set(key, known.set(value, label));
      }
    }
  }
  return merged.size === 0 ? undefined
    : Object.fromEntries([...merged].map(([key, known]) => [key, Object.fromEntries(known)]));
};

/** D-429 §3.2 — a pack can itself have a field called "Empties". Only a warning moves above the list. */
export const emptiesDetail = (value: string) => ({ label: 'Empties', value, warning: 'empties' } as const);
export const isEmptiesDetail = (row: unknown): row is ReturnType<typeof emptiesDetail> =>
  row !== null && typeof row === 'object' && 'warning' in row && row.warning === 'empties'
  && 'label' in row && row.label === 'Empties' && 'value' in row && typeof row.value === 'string';

/** When only some calls empty a field, name those calls by their positions, alike on cards and in messages. */
export const gatheredEmpties = (members: readonly unknown[]): ReturnType<typeof emptiesDetail>[] => {
  const values = members.map((rows) => Array.isArray(rows) ? rows.find(isEmptiesDetail)?.value : undefined);
  const numbered = values.flatMap((value, i) => value ? [`${i + 1}. ${value}`] : []);
  if (!numbered.length) return [];
  return [emptiesDetail(values.every((one) => one === values[0]) ? values[0]! : numbered.join(' · '))];
};

/** A single send shows the gaps alone. In a list, name the recipient beside each send's gaps. */
export const messageGapDetail = (value: string, to?: string) =>
  ({ label: 'Still to fill in', value, warning: 'message_gap', ...(to ? { to } : {}) } as const);
const isMessageGapDetail = (row: unknown): row is ReturnType<typeof messageGapDetail> =>
  row !== null && typeof row === 'object' && 'warning' in row && row.warning === 'message_gap'
  && 'label' in row && row.label === 'Still to fill in' && 'value' in row && typeof row.value === 'string'
  && (!('to' in row) || typeof row.to === 'string');
export const isApprovalWarning = (row: unknown): row is ReturnType<typeof messageGapDetail | typeof emptiesDetail> =>
  isMessageGapDetail(row) || isEmptiesDetail(row);

export const gatheredWarnings = (members: readonly unknown[]): ReturnType<typeof messageGapDetail | typeof emptiesDetail>[] => {
  const gaps = members.flatMap((rows, i) => {
    const row = Array.isArray(rows) ? rows.find(isMessageGapDetail) : undefined;
    if (!row) return [];
    return [members.length === 1 ? row.value : row.to ? `${row.value} (to ${row.to})` : `${i + 1}. ${row.value}`];
  });
  return [...(gaps.length ? [messageGapDetail(gaps.join(' · '))] : []), ...gatheredEmpties(members)];
};
