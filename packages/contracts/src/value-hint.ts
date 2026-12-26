/** Unified hint for any user-input value — used by recipe variables AND ingredient vault keys.
 *
 *  Storage scoping (handled by installer/persister, not the engine):
 *    - Vault keys persist as: vault.{publisher_id}.{key}
 *    - Recipe variables persist as: config.{recipe_id}.{variable_key}
 *
 *  At runtime, the engine loads only the current scope into a flat namespace,
 *  so references stay {{vault.x}} and {{config.x}} regardless of persistence layout.
 *
 *  Override precedence at install time:
 *    Recipe.vault_hints[path] > IngredientManifest.vault_hints[path]
 *  This lets recipe authors customize credential prompts for their use case.
 */
/** D-179 P5b — `'file_slug'` formalizes a variable naming a REGISTERED
 *  file collection slug (the queue-sweeper drop dir). Install surfaces
 *  derive a "file access needed" disclosure from it and point the user
 *  at registration (`collection.file.enroll`).
 *
 *  ⚠ THE AUTHORED SET RUNS AHEAD OF THIS UNION, and always has. Measured
 *  over `community/recipes/` on 2026-12-23 — 5,100 variable hints name a
 *  type that is not a member below:
 *
 *      'string'      4,341 in 1,747 recipes
 *      'array'         669 in   413 recipes
 *      'object'         48 in    39 recipes
 *      'connection'     15 in    15 recipes
 *      'json'           15 in    14 recipes
 *      'long_text'      12 in     6 recipes
 *
 *  `'connection'` was 1,836 on 2026-08-06, second only to `'string'`: D-320
 *  took the API connection settings out of the shipped recipes (a recipe
 *  names no connection; a run gives each step its slot's setting). The 15
 *  left are mail sender (`notification`) settings and kindless peer ones.
 *
 *  ⚠ Some of that set have a renderer branch already (`variable-widgets.ts`):
 *  `'long_text'` a `textarea`, because every other string-ish type is a one-line
 *  input and a browser strips the newlines out of a multi-line paste on its way
 *  into one; `'array'` its checkboxes (D-314); `'object'`, and a `'json'` or
 *  `'array'` that holds one, a table (`table-setting.ts`, 2026-12-24). They stay
 *  UNDECLARED here for the same reason as the others — the ruling below is that
 *  a partial union is worse than the cast.
 *
 *  🔑 THAT IS A RULING, NOT A BACKLOG. `validate/structural.ts` admits an
 *  unknown TYPE — renderers fall back to `text`, a D-222 § 7 ruling —
 *  while refusing an unknown KEY, which has no fallback. Consumers read
 *  the field as a plain string on purpose: `chat-catalog.ts` casts and
 *  branches on `'array'`, a type undeclared here (its CONTRACT_GAP note).
 *
 *  ⛔ SO DO NOT ADD ONE MEMBER TO CLOSE A TYPECHECK LANE. `'connection'`
 *  is the obvious candidate — this note used to name it first — and
 *  declaring it alone closes 0.3% of the gap (29% before D-320) while
 *  leaving `'string'` undeclared in 1,747 recipes, so a lane blocked by
 *  this stays blocked on the identical error. A member added without a
 *  renderer branch also asserts support that D-222 § 7 says is a text
 *  fallback. Declare all five WITH their renderers, or leave the cast; a
 *  partial union is the worst of the two.
 *
 *  (Superseded text named `'service_ref'`, which no recipe authors, and
 *  omitted `'string'` — the largest gap, by 2×.) */
import type { MailTemplateDefinition } from './mail-facts.js';

/** An editable Run argument seeded from the object selected on the page.
 * `id` names the selection's identity; other fields are own-property paths.
 * This is a UI convenience, never execution authority or a saved setting. */
export interface RecipePageBinding {
  kind: string;
  field: string;
  /** Omit for local objects. API objects must name their vendor domain. */
  platform?: string;
}

/** Shared by validation and authoring; the binding vocabulary stays closed. */
export const RECIPE_PAGE_BINDING_KEYS = ['kind', 'field', 'platform'] as const satisfies ReadonlyArray<keyof RecipePageBinding>;
const _pageBindingKeysComplete: Exclude<keyof RecipePageBinding, (typeof RECIPE_PAGE_BINDING_KEYS)[number]> extends never ? true : never = true;
void _pageBindingKeysComplete;

export const isRecipePageBinding = (value: unknown): value is RecipePageBinding => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const binding = value as Record<string, unknown>;
  const safePart = (part: string): boolean => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(part)
    && part !== 'constructor' && part !== 'prototype';
  return Object.keys(binding).every(key => RECIPE_PAGE_BINDING_KEYS.some(allowed => allowed === key))
    && Object.prototype.hasOwnProperty.call(binding, 'kind')
    && Object.prototype.hasOwnProperty.call(binding, 'field')
    && typeof binding.kind === 'string' && safePart(binding.kind)
    && typeof binding.field === 'string' && binding.field.split('.').every(safePart)
    && (binding.platform === undefined || (typeof binding.platform === 'string' && safePart(binding.platform)));
};

export type ValueHintType =
  | 'secret' | 'url' | 'text' | 'number' | 'boolean' | 'enum' | 'oauth'
  | 'file_slug'
  /** D-200 Slice 0 — a durable `data.file` record reference selected from
   *  the owner's file inventory. This is distinct from `file_slug`, which
   *  names an enrolled collection/drop directory rather than one file. */
  | 'file_ref'
  /** D-215 slice 2 — an ORDERED list of `file_ref`s (a post's images, a
   *  packet's documents). Selection order is part of the value, so the
   *  picker preserves it rather than inventory order. Singular
   *  `'file_ref'` stays the one-file case; this is not a superset the
   *  renderer can collapse. */
  | 'file_ref[]'
  /** D-215 slice 2 — an instant, NOT a wall clock. The control must emit
   *  an explicit offset/zone: a zone-less string parsed server-side
   *  resolves in the SERVER's zone, not the owner's, which is why this
   *  is a typed hint rather than a `'string'` with a nicer label. Every
   *  time-valued argument in the recipe corpus is `'string'` today —
   *  e.g. `create-post-draft-wordpress`'s `date`, which feeds
   *  WordPress's own `status: 'future'` slot.
   *
   *  ⚠ Distinct from a SCHEDULE's `run_at` (when the dish fires, i.e.
   *  when Recued acts). This is a time the RECIPE reasons about — an
   *  embargo, an event date, or a target's own scheduled-publish field.
   *  A recipe can need both at once; do not merge them.
   *
   *  The webclient's widget sends it as ISO 8601 WITH the browser's offset
   *  (`variable-widgets.ts`) — the owner's zone is known only there. */
  | 'datetime'
  /** A calendar DAY, emitted as `YYYY-MM-DD`: no time of day and no zone, so it
   *  means the same wherever it is read. Stored as UTC midnight — the "whole
   *  day" convention a task's due date, a commitment's promise date and a
   *  project's target date already use (`due-day.ts`): a work-entity write
   *  takes the day as it is, and `date_parse` reads it the same way. Use it for
   *  a date that names a day; `datetime` is for an instant. */
  | 'date'
  /** A reference to one of the owner's stored Records rows, chosen from a
   *  search rather than typed. `entity` names which kind the picker searches.
   *
   *  ⛔ Before this there was NO way to say "one of your stored records": a
   *  variable's `options` is a static list authored into the recipe, and the
   *  typed pickers that existed were for FILES and CONNECTIONS. So a create
   *  form could not offer a chooser, and packs inverted the flow instead —
   *  find the row in a list, press an action, and let a `recipe.run` button
   *  carry the id into the form. That works and stays valid; this removes the
   *  need for it. */
  | 'record_ref'
  /** D-315 §5.2 — one of the owner's mail-fact templates: the value is its id,
   *  chosen from the owner's templates. With a `starter`, install creates the
   *  template the recipe was built and tested with, and the variable holds its
   *  id; `{{config.<name>}}` resolves to it, and a fact trigger narrows to it by
   *  `template_variable`. */
  | 'mail_template';

export interface ValueHint {
  label: string;
  type: ValueHintType;
  /** Recipe variables only: map a selected page object's field to this input,
   * even when their names differ. Missing/ambiguous values stay manual. A
   * record_ref still obeys its entity, equality filter and pack namespace. */
  page_binding?: RecipePageBinding;
  /** If true, user can skip this and the recipe still works (e.g., Exa anonymous queries). Default: required. */
  optional?: boolean;
  default?: unknown;
  help?: string;
  link?: string;
  /** For type: 'enum' — the available choices. None is chosen unless `default` names one. */
  options?: string[];
  /** Edit a Unix timestamp in seconds or milliseconds as local date and time. Its declared number or string type stays on the wire. */
  format?: 'epoch_ms' | 'epoch_s';
  /** For type: 'oauth' — provider name for broker routing. */
  provider?: string;
  /** For type: 'oauth' — scopes to request. */
  scopes?: string[];
  /** For type: 'file_ref' — optional MIME allow-list a picker may use to
   *  narrow results. Enforcement still belongs at the file-read operation;
   *  this field is discovery UX, never an authority boundary. */
  accept_mime_types?: string[];
  /** For type: 'connection' — which connection registry the picker filters.
   *
   *  Declared 2026-07-30, closing a long-standing CONTRACT_GAP: this field was
   *  already load-bearing in 1,751 shipped recipes and written by the Kitchen's
   *  own connection-variable builder, which had to cast through `unknown`
   *  precisely because it was undeclared here. It is declared now because
   *  `variable_hint_unknown_key` fences every other unknown key, and a fence
   *  whose allow-list lives somewhere other than this interface would be a
   *  second copy of the vocabulary — the exact drift that made `required`
   *  survive 1,968 times. The member list and the fence read the same source. */
  connection_kind?: 'api' | 'mcp' | 'notification';
  /** For `type: 'record_ref'` — the entity kind the picker searches, resolved
   *  against the pack that owns the recipe. The same vocabulary a ref FIELD
   *  uses (`references`), so a form's chooser and a stored reference name the
   *  entity the same way. Another pack's records are named as the recipe's
   *  steps name them, `recued-core.billable-hours.engagement`
   *  (`recordRefTarget`).
   *
   *  ⚠ Discovery UX, never an authority boundary: what the picker offers is
   *  not what the operation admits. The op's own binding still gates the
   *  write, exactly as `accept_mime_types` narrows a file picker without
   *  loosening the file read. */
  entity?: string;
  /** For `type: 'record_ref'` — equality filters the picker applies on top of
   *  `entity`, as `{ field: value }`.
   *
   *  ⛔ NEEDED THE MOMENT AN ENTITY IS A FOREST. `ledger-book`'s tags are one
   *  entity holding several independent trees — `person -> department ->
   *  division` is one, a project tree is another — and a line may carry at most
   *  one tag from each. A picker offering every tag therefore offers, at every
   *  keystroke, choices the write will refuse; scoping it to `root_ref` is what
   *  makes the rule visible in the control instead of in a guard afterwards.
   *
   *  ⚠ DISCOVERY UX, never an authority boundary — the same standing as
   *  `entity` above. Narrowing what is offered does not narrow what the
   *  operation admits, and a caller that ignores the picker entirely is gated
   *  by the op's binding exactly as before. */
  entity_filter?: Readonly<Record<string, string>>;
  /** D-315 §5.2 — for `type: 'mail_template'`: the template the recipe was built
   *  and tested with, as its author's server sanitized it (no ids, health or
   *  samples; nothing of the author's mail — `mailTemplateStarterProblems`).
   *  Install creates it as the recipe's template, AI off, and each update
   *  re-applies it. A template's kind here must be built in. */
  starter?: MailTemplateDefinition;
}

/** Whose records a `record_ref` setting offers: `tag` is the recipe's own pack's, `recued-core.billable-hours.engagement`
 *  another's, and `recued-core.billable-hours.engagement.get` is the step that reads what was chosen. Null when a name with
 *  dots is not of that form. 2026-12-25: a box knew the recipe's own pack alone, so three workflows that work on another
 *  pack's records ("Pull billable hours", "Link your bank account", "Book bank lines") asked for the id. */
export interface RecordRefTarget {
  readonly entity: string;
  readonly owner?: { readonly publisher: string; readonly pack_slug: string };
}
export const recordRefTarget = (entity: string): RecordRefTarget | null => {
  if (!entity.includes('.')) return entity.trim() === '' ? null : { entity };
  const named = /^([a-z0-9][a-z0-9_-]*)\.([a-z0-9][a-z0-9-]*)\.([a-z][a-z0-9_]*)$/u.exec(entity);
  return named === null ? null : { entity: named[3]!, owner: { publisher: named[1]!, pack_slug: named[2]! } };
};
/** What such a record is called in a sentence: "bank account". */
export const recordRefWords = (entity: string): string => (recordRefTarget(entity)?.entity ?? entity).replaceAll('_', ' ');

/** Every admitted key on the object form. The fence derives from this, so adding
 *  a member above is all it takes to admit one — there is no second list.
 *
 *  ⚠ Deliberately asymmetric with `ValueHintType`: an unknown `type` STAYS
 *  admitted (the authored corpus runs ahead of the union and renderers fall back
 *  to `text`), while an unknown KEY refuses. An unknown type has a fallback; an
 *  unknown key has none — it is a field the author believes does something and
 *  nothing reads. */
export const VALUE_HINT_KEYS = [
  'label', 'type', 'optional', 'default', 'help', 'link',
  'options', 'format', 'provider', 'scopes', 'accept_mime_types', 'connection_kind',
  'entity', 'entity_filter', 'starter',
  'page_binding',
] as const satisfies ReadonlyArray<keyof ValueHint>;

/** `satisfies` above proves the list contains only REAL members. It does not
 *  prove the list is COMPLETE — and that is the dangerous direction: a member
 *  declared on the interface but forgotten here would make the fence reject a
 *  legitimate field, with a typecheck that stays green. This line fails to
 *  compile if any `keyof ValueHint` is missing from the list. Both directions are
 *  now machine-checked, so the list cannot drift from the interface. */
type _ValueHintKeysAreComplete =
  Exclude<keyof ValueHint, (typeof VALUE_HINT_KEYS)[number]> extends never
    ? true
    : { missing_from_VALUE_HINT_KEYS: Exclude<keyof ValueHint, (typeof VALUE_HINT_KEYS)[number]> };
const _valueHintKeysAreComplete: _ValueHintKeysAreComplete = true;
void _valueHintKeysAreComplete;
