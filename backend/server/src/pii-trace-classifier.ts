/** Auto-PII trace — the server-side source classifier (design § 7).
 *
 *  `tracePiiFlow` (@recued/contracts) owns the flow algebra; THIS module owns
 *  what the trace knows about semantic step outputs: which output paths of
 *  ingredient / catalog-op reads and curated model-output shapes carry which
 *  `EntityFieldPrivacy` kind.
 *
 *  Three layers:
 *
 *  1. **Entity-schema derived** — the shipped `CANONICAL_PII_ENTITY_SCHEMAS`
 *     (mail / contact / calendar / CRM contacts, `MetaField.privacy` tags)
 *     keyed by canonical-op capability (`contact.search` → the contact
 *     schema's tagged fields). Both the canonical `key` and the vendor
 *     `source_path` are emitted, mirroring the dual-shape posture of the
 *     chat-egress resolvers. Callers can union additional schemas (the
 *     `local_manifest` growth path for D-170-authored content).
 *
 *  2. **Curated kernel table** — the built-in steps that answer with a record
 *     about a person, keyed by kernel slug (an op step reaches it through
 *     `kernelOpBackingSlug`): which field is a name, an address, a number, by
 *     the name it REALLY has in the answer. Model output is here too: it cannot
 *     be inferred from an opaque input handle.
 *
 *  3. **Whatever else a built-in step answers with from what Recued keeps** — a
 *     task, a note, a saved row, a file's name, a field added to a step of the
 *     table since — looked through as `content` (`wordsOf`), as Chat looks
 *     through whatever a tool answers: for the contacts the server knows and
 *     every email address.
 *
 *  A web page, and what a pack or a connected program answers with, is none of
 *  these. It returns undefined, and the trace reads it clean (the untagged
 *  posture; see the contracts module header). The people the server knows are
 *  hidden in it all the same, when an AI step is given it (`hideInCall`).
 *
 *  ⛔ A key that names no step, or a path that names no field, hides nothing and
 *  says nothing. The step that lists emails was renamed in June 2026 and its key
 *  here was not; the calendar and contact steps had no key at all, and the entry
 *  for a conversation named fields it never answered with. Until 2026-12-25 an
 *  AI step was sent those names and addresses as they stand, with the setting
 *  on. Hence layer 3; and `pii-trace-classifier.test.ts` holds each key and first
 *  path segment against the manifests, and `workflow-hides-people.test.ts` runs
 *  the steps over real records.
 */

import {
  isWorkEntityKind,
  MAIL_FACT_PERSON_VARIABLES,
  type EntitySchemaIngredientInput,
  type IngredientManifest,
  type PiiPathProfile,
  type PiiSourceClassifier,
  type PiiTaintKind,
} from '@recued/contracts';
import {
  CANONICAL_PII_ENTITY_SCHEMAS,
  withDerivedVendorEntityPrivacy,
} from './canonical-pii-schemas.js';
import { KERNEL_MANIFESTS } from './kernel-manifests.js';

/** Each field of a record, at the place where a step answers with that record. */
const at = (place: string, record: PiiPathProfile): PiiPathProfile =>
  Object.fromEntries(Object.entries(record).map(([path, kinds]) => [`${place}.${path}`, kinds]));
/** The same, and whatever else stands in the record is looked through as text. */
const all = (place: string, record: PiiPathProfile, list = false): PiiPathProfile =>
  ({ [place]: ['content'], ...at(list ? `${place}.[]` : place, record) });

// One description a kind of record, for every step that answers with one. The
// names are the stored row's own; Chat's list for the same record is
// `CANONICAL_PII_ENTITY_PRIVACY_TAGS`.

/** An email as the mailbox stores it (`buildRecord`). A search answers with its text as `body`. */
const MAIL: PiiPathProfile = {
  'hot_fields.from': ['email'],
  'hot_fields.sender_name': ['name'],
  'hot_fields.to': ['email'],
  'hot_fields.cc': ['email'],
  'hot_fields.subject': ['content'],
  'hot_fields.delivery_report.original_from': ['email'],
  'hot_fields.delivery_report.original_recipients': ['email'],
  'hot_fields.delivery_report.recipients.[].address': ['email'],
  'hot_fields.delivery_report.recipients.[].reason': ['content'],
  body_inline: ['content'],
};
/** An event as a list or a search answers with it: a few fields, the organizer by address alone. */
const EVENT_ROW: PiiPathProfile = {
  summary: ['content'],
  location: ['address'],
  organizer: ['email'],
};
/** A whole event (`CanonicalEvent`). */
const EVENT: PiiPathProfile = {
  summary: ['content'],
  description: ['content'],
  location: ['address'],
  'organizer.email': ['email'],
  'organizer.display_name': ['name'],
  'attendees.[].email': ['email'],
  'attendees.[].display_name': ['name'],
};
/** A contact (`ContactRecord`). Its `_id` is its email address, and so are the two that point at another contact (its
 *  `contact_id` is a random one); the `_key` and `_norm` fields are its name, company and postcode once more, made alike for matching. */
const CONTACT: PiiPathProfile = {
  _id: ['email'],
  email: ['email'],
  name: ['name'],
  name_key: ['name'],
  phone: ['phone'],
  company: ['org'],
  company_norm: ['org'],
  'mailing_address.address1': ['address'],
  'mailing_address.address2': ['address'],
  'mailing_address.zip': ['address'],
  address_zip_country_key: ['address'],
  merged_into: ['email'],
  rejected_pairs: ['email'],
};
/** A thing the owner has (`Asset`), with where it is. */
const ASSET: PiiPathProfile = {
  document_number: ['external_id'],
  serial_number: ['external_id'],
  exact_address: ['address'],
  'anchors.[].name': ['address'],
  'anchors.[].address': ['address'],
  'anchors.[].latitude': ['address'],
  'anchors.[].longitude': ['address'],
  'anchors.[].value': ['external_id'],
  'anchors.[].identifier': ['external_id'],
};
const BOOKING: PiiPathProfile = { 'assigned_host.name': ['name'] };
/** `work-entity-list` and `-get` answer with the kind they were asked for; one that only a run decides can be any. A task, a
 *  note, a project or a commitment names nobody in a field of its own: its people stand there by id and in the owner's
 *  words. An id is not hidden, as an AI step picks by it, but one can be an email address (the Tasks screen saves one for an
 *  assignee), and that is found in it as in any text. */
const workEntity = (kind: unknown): PiiPathProfile => {
  if (kind === 'asset') return ASSET;
  if (kind === 'booking') return BOOKING;
  return typeof kind === 'string' && isWorkEntityKind(kind) ? {} : { ...ASSET, ...BOOKING };
};
/** What was read from an email is email text, as a whole subtree; the people a template read (`MAIL_FACT_PERSON_VARIABLES`)
 *  are named exactly. The thing its emails are about (`MailFactThing`) holds the same values. */
const MAIL_FACT_VALUES: PiiPathProfile =
  all('variables', Object.fromEntries(Object.entries(MAIL_FACT_PERSON_VARIABLES).map(([name, kind]) => [name, [kind]])));
const MAIL_FACT: PiiPathProfile = { data: ['content'], ...MAIL_FACT_VALUES };
/** An event of a stored calendar file (`IcsEvent`). An invite is email text, so the whole of it is content. */
const ICS_EVENT: PiiPathProfile = {
  'organizer.email': ['email'],
  'organizer.name': ['name'],
  'attendees.[].email': ['email'],
  'attendees.[].name': ['name'],
  'you.email': ['email'],
};
/** An accepted form answer (`FormResponse`). The form is free-form, so what was submitted and its promotion metadata are
 *  content as whole subtrees; the visitor's address is the one field that is known to be one. */
const FORM_RESPONSE: PiiPathProfile = {
  values: ['content'],
  'visitor.email': ['email'],
  visitor_details: ['content'],
  metadata: ['content'],
};

/** Curated kernel table: kernel slug → output taint profile. Paths use the
 *  trace's `[]` list-boundary segment (`PII_LIST_SEGMENT`) wherever the REAL
 *  output shape is a list — the boundary is what keeps tag-coverage and
 *  ref-resolution runtime-honest (a dot-path cannot cross an array except by
 *  numeric index). In a record it names, what it does not name (an id, a time)
 *  is read clean; a field beside the record is looked through (`kernelProfile`). */
export const KERNEL_INGREDIENT_PROFILES: Readonly<Record<string,
  PiiPathProfile | ((input: Readonly<Record<string, unknown>>) => PiiPathProfile)>> = {
  // ── emails ──
  'mail-get': at('record', MAIL),
  'email-get': at('record', MAIL),
  'email-list': at('records.[]', MAIL),
  'email-search': { ...at('matches.[]', MAIL), 'matches.[].body': ['content'] },
  'mail-thread-reader': at('messages.[]', MAIL),
  // D-348 slice 1 — a forward quotes the original whole: its addresses ride in
  // the body's header lines, so the body is content and email both.
  'mail-forward-compose': { subject: ['content'], body: ['content', 'email'], 'files.[].filename': ['content'] },
  // ── events, contacts ──
  'calendar-list': at('records.[]', EVENT_ROW),
  'calendar-search': { ...at('matches.[]', EVENT_ROW), 'matches.[].body': ['content'] },
  'calendar-get': at('record', EVENT),
  'contact-resolve': at('contact', CONTACT),
  'contact-upsert': at('contact', CONTACT),
  // ── tasks, notes, commitments, projects, bookings, things ──
  'work-entity-list': ({ kind }) => all('entities', workEntity(kind), true),
  'work-entity-get': ({ kind }) => all('entity', workEntity(kind)),
  'booking-create': all('booking', BOOKING),
  'booking-update': all('booking', BOOKING),
  // What is on, and who with.
  'situation-query': all('clusters', at('items.[]', { 'who.value': ['name'], 'where.value.name': ['address'] }), true),
  // The record whose hour has come: an email, an event or a task.
  'time-relative-watcher': all('trigger_record', { ...MAIL, ...at('hot_fields', EVENT_ROW) }),
  // ── D-315 mail facts ──
  'mail-fact-get': { ...at('thing', MAIL_FACT_VALUES), ...at('facts.[]', MAIL_FACT) },
  'mail-fact-list': at('records.[]', MAIL_FACT),
  // ── D-315 slice 7 — a stored calendar file ──
  'ics-read': { ...all('event', ICS_EVENT), ...all('events', ICS_EVENT, true) },
  // ── accepted Reception responses ──
  'form-response-list': at('records.[]', FORM_RESPONSE),
  'form-response-get': at('record', FORM_RESPONSE),
  // The lifecycle write RETURNS the record: a write that answers with one is a
  // read of it.
  'form-response-set-state': at('record', FORM_RESPONSE),
  // A trusted profile bounds the envelope shape, not the vendor-authored
  // decoded values. Treat the complete payload subtree as content and the
  // provider's event/resource locators as external identifiers so a recipe
  // cannot accidentally pass either to a model as an unclassified clean value.
  'webhook-event-get': {
    'event.provider_event_id': ['external_id'],
    'event.provider_resource_id': ['external_id'],
    payload: ['content'],
  },
  // D-200 Slice 3 — a rendered Markdown temp ref is an opaque handle at the
  // recipe layer, but an AI file-ref consumer realizes its bytes. Those bytes
  // can contain arbitrary accepted-response content plus visitor.email, so the
  // handle must remain conservatively tainted across that semantic hop.
  'file-render-markdown-template': {
    file_ref: ['content', 'email'],
  },
  // Generated summaries are content even when their input is an opaque file
  // reference whose bytes the static trace cannot inspect. `tracePiiFlow`
  // applies this profile only after judging the summarize call itself, so the
  // profile constrains downstream model consumers without pretending that the
  // originating file-ref egress was locally redacted or statically visible.
  'ai-summarize': {
    summary: ['content'],
    key_points: ['content'],
  },
  // Closed-kind `core.ai.summarize` resolves to this backing slug before the
  // classifier runs. Keep it explicit rather than normalizing every `core-*`
  // slug, because only registered aliases are equivalent to bare ingredients.
  'core-ai-summarize': {
    summary: ['content'],
    key_points: ['content'],
  },
};

/** What a step over Recued's own records answers with, where the table does not name it: each field it declares, looked
 *  through as text. Not an id, nor a file by its handle, where hiding a name would say of the file's text that it is
 *  hidden; nor bytes written as text, where a name is found by chance and hiding it breaks the file. */
const wordsOf = ({ output }: IngredientManifest): PiiPathProfile =>
  Object.fromEntries(Object.keys(output).filter((field) => !/(?:^|_)(?:id|ref|b64)$/u.test(field)).map((field) => [field, ['content']]));
/** `storage` is also the kind of the steps that fetch a web page (`http-get`). */
const KERNEL_WORDS: ReadonlyMap<string, PiiPathProfile> = new Map(
  KERNEL_MANIFESTS.filter(({ kind, slug }) => kind === 'storage' && !slug.startsWith('http-')).map((manifest) => [manifest.slug, wordsOf(manifest)]));
/** All a built-in step answers with: what the table names, and each other field as text. */
const kernelProfile = (slug: string, input: Readonly<Record<string, unknown>>): PiiPathProfile | undefined => {
  const entry = KERNEL_INGREDIENT_PROFILES[slug], words = KERNEL_WORDS.get(slug);
  const named = typeof entry === 'function' ? entry(input) : entry;
  if (named === undefined || words === undefined) return named ?? words;
  const places = new Set(Object.keys(named).map((path) => path.split('.')[0]));
  return { ...Object.fromEntries(Object.entries(words).filter(([field]) => !places.has(field))), ...named };
};

/** Canonical-op capability profiles derived from the entity schemas: for a
 *  capability (`contact` in `contact.search`), every privacy-tagged
 *  meta_field contributes its canonical `key` AND vendor `source_path`. */
const opProfilesFrom = (
  schemas: readonly EntitySchemaIngredientInput[],
): Map<string, Record<string, PiiTaintKind[]>> => {
  const byCapability = new Map<string, Record<string, PiiTaintKind[]>>();
  for (const schema of schemas) {
    const capabilities = new Set<string>([schema.entity_id]);
    if (schema.crm_alias) capabilities.add(schema.crm_alias);
    for (const cap of capabilities) {
      const profile = byCapability.get(cap) ?? {};
      for (const f of schema.meta_fields ?? []) {
        if (!f.privacy) continue;
        for (const path of new Set([f.key, f.source_path])) {
          if (typeof path !== 'string' || path === '') continue;
          const kinds = new Set(profile[path] ?? []);
          kinds.add(f.privacy);
          profile[path] = [...kinds];
        }
      }
      if (Object.keys(profile).length > 0) byCapability.set(cap, profile);
    }
  }
  // The canonical CRM convention projects `owner` as the vendor user id
  // (external_id; "resolved to email when granted") on deal / opportunity /
  // account rows — no shipped entity schema carries it, so add it here.
  for (const cap of ['deal', 'opportunity', 'account', 'company']) {
    const profile = byCapability.get(cap) ?? {};
    const kinds = new Set(profile['owner'] ?? []);
    kinds.add('external_id');
    profile['owner'] = [...kinds];
    byCapability.set(cap, profile);
  }
  return byCapability;
};

export interface CanonicalPiiClassifierOptions {
  /** Additional tagged schemas to union over the shipped set (the
   *  `local_manifest` / discovered-schema growth path). */
  extraSchemas?: readonly EntitySchemaIngredientInput[];
  /** Additional / overriding ingredient-slug profiles (an override REPLACES
   *  the kernel entry for that slug). */
  extraIngredientProfiles?: Readonly<Record<string, PiiPathProfile>>;
}

/** Build the server's `PiiSourceClassifier` for `tracePiiFlow` /
 *  `validateRecipePii`. Pure lookup — composed once, used per recipe. */
export const createCanonicalPiiSourceClassifier = (
  options?: CanonicalPiiClassifierOptions,
): PiiSourceClassifier => {
  // Kernel-derived CRM-contact privacy (same rule the chat + enrichment egress apply):
  // a `crm_alias: 'contact'` schema's canonical email / name / phone keys are PII even
  // when the pack that declared it tagged nothing — which every shipped pack CRM does.
  // Applying it here keeps the recipe PII TRACE honest about a pack-CRM contact read;
  // without it the trace would report a read as untainted while the egress aliases it.
  const schemas = withDerivedVendorEntityPrivacy([
    ...CANONICAL_PII_ENTITY_SCHEMAS,
    ...(options?.extraSchemas ?? []),
  ]);
  const opProfiles = opProfilesFrom(schemas);

  return (step) => {
    if (typeof step.ingredient === 'string') {
      return options?.extraIngredientProfiles?.[step.ingredient] ?? kernelProfile(step.ingredient, step.input ?? {});
    }
    if (typeof step.op === 'string') {
      const [capability, verb] = step.op.split('.');
      const profile = opProfiles.get(capability ?? '');
      if (!profile) return undefined;
      // search / list verbs return a LIST of records — mark the boundary so
      // the trace's tag-coverage and ref-walk stay runtime-honest. Other
      // verbs (read / create / update) return one record.
      if (verb === 'search' || verb === 'list') {
        return Object.fromEntries(
          Object.entries(profile).map(([p, kinds]) => [`[].${p}`, kinds]),
        );
      }
      return profile;
    }
    return undefined;
  };
};
