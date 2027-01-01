/** D-432 §3 — what each step of an automation does to something outside its own run: which thing, which fields of it,
 *  and which one, traced from the recipe alone. Two automations' steps are compared on this (`compare.ts`).
 *
 *  🔑 WHICH ONE IS A DERIVATION, NEVER A GUESS. A step says `{{step.deal.result.id}}`; what that is gets followed back
 *  through the recipe, to the event that started the run, a setting, a fixed value, or a read made with those. Two steps
 *  with the same derivation work on the same record. What cannot be followed (an AI's answer, what the run itself made)
 *  has none, and a finding never says more than the derivation shows: a wrong warning is worse than a missed one.
 *
 *  Spec: D-432 §3. */
import { createHash } from 'node:crypto';

import {
  getKernelOp,
  isCatalogForm,
  isOutboundSendSlug,
  isRiskTier,
  isRetryKey,
  kernelOpForBackingSlug,
  kernelOpTerms,
  operationTermsOf,
  refsIn,
  type RecipeDefinition,
} from '@recued/contracts';

import { concreteSteps, type TriggerPreapprovalOpDeps } from '../trigger-preapproval-ops.js';

type Values = Readonly<Record<string, unknown>>;
type Step = Readonly<Record<string, unknown>> & { readonly id: string };

const isObject = (value: unknown): value is Values => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** Where a value comes from, written so that the same origin always reads the same. */
export interface Origin {
  readonly as: string;
  /** What started the run is part of it, so it is another value in each run. */
  readonly event: boolean;
  /** A read found it, so it can be any one the read finds. */
  readonly found?: true;
  /** It comes from emails a step looked up: the mailbox's name, or `*` where the recipe does not show which. */
  readonly mail_in?: string;
  /** …and it is who wrote one of them. */
  readonly wrote?: true;
}

export type TouchDoes = 'reads' | 'sets' | 'makes' | 'removes' | 'sends';

export interface StepTouch {
  readonly step_id: string;
  readonly does: TouchDoes;
  /** What kind of thing, the same for every action on it: `core.work-entity.task`, `recued-core/hubspot-catalog.deal`. */
  readonly thing: string;
  /** Which one. Absent: the recipe does not show it. */
  readonly which?: Origin;
  /** The fields it writes, each with the value's origin where the recipe shows it. */
  readonly fields: ReadonlyMap<string, Origin | undefined>;
  /** What their app calls them, as an approval shows it ("Deal stage"). */
  readonly labels?: Readonly<Record<string, string>>;
  /** Whom a send reaches, as far as the recipe shows. */
  readonly to: readonly Origin[];
  /** The key that makes two calls count once. */
  readonly once?: Origin;
}

/** A field that says how far along a thing is, whatever its app calls it, and the verbs that change it without naming it,
 *  each with what it leaves: closing a ticket sets what an update of its status to "closed" sets. */
const STATE = 'status';
const STATE_FIELD = /^(?:state|status|lifecycle_state|done|completed)$/u;
const STATE_VERBS: Readonly<Record<string, string>> = {
  accept: 'accepted', activate: 'active', approve: 'approved', archive: 'archived', cancel: 'cancelled', close: 'closed',
  complete: 'done', deactivate: 'inactive', decline: 'declined', disable: 'disabled', enable: 'enabled', fulfill: 'fulfilled',
  'mark-done': 'done', pause: 'paused', publish: 'published', reject: 'rejected', reopen: 'open', resolve: 'resolved',
  restore: 'restored', resume: 'active', unarchive: 'active', unpublish: 'unpublished', void: 'void',
};
/** One state said two ways. */
const SAID_AS: Readonly<Record<string, string>> = { complete: 'done', completed: 'done', true: 'done', canceled: 'cancelled' };
/** When a state was reached, which goes with it. */
const STATE_REACHED = /^(?:completed|cancelled|canceled|fulfilled|closed|resolved|archived)_at$/u;
const MAKE_VERBS: ReadonlySet<string> = new Set(['book', 'create', 'import', 'insert', 'propose', 'register', 'submit']);
const REMOVE_VERBS: ReadonlySet<string> = new Set(['delete', 'destroy', 'purge', 'remove', 'trash']);
const SEND_VERBS: ReadonlySet<string> = new Set(['reply', 'send']);
/** Adding to a thing takes nothing away: two comments, two labels and two files on one ticket stand beside each other. */
const ADD_VERBS: ReadonlySet<string> = new Set(['add', 'append', 'attach', 'comment', 'link', 'log', 'upload']);

/** Arguments that only group the fields inside them. */
const GROUPING = /^(?:args|input|body|properties|values|set|patch|fields|data|attributes|record|update|updates|changes|variables)$/u;
/** Arguments that say how a call is made, never what the thing says afterwards. */
const HOW_IT_IS_CALLED = /^(?:expected_.*|last_written|version|revision|etag|source_extension_blob|authored_by_recipe_id|derivation|derivation_confidence|connection|sender_mail_instance|slug|metadata)$/u;
/** …and those of Recued's own actions: how far a change of a repeated meeting goes, what the owner is asked. The first
 *  and the last day of a contact settle themselves: the earlier and the later one win. */
const HOW_RECUED_IS_CALLED = /^(?:scope|mode|mime|ttl|match|summary|endpoint_id|first_seen|last_interaction)$/u;
/** What a file holds, however it is handed over. */
const FILE_CONTENT = /^(?:body_b64|ref)$/u;
/** A change that stands beside another's: a label put on, one taken off. */
const BESIDE_OTHERS = /^(?:add|remove)_/u;
/** One thing under two names: `core.mail.email.get` reads what `core.mail.get` reads, and a table's rows are in its file. */
const ALSO_CALLED: Readonly<Record<string, string>> = { 'core.mail.email': 'core.mail', 'core.storage.csv': 'core.storage.file' };
const MAIL = 'core.mail';
/** Where an argument names the people a message goes to. A copy (Cc, Bcc) is not whom it is for. */
const ADDRESSEE = /^(?:to|recipients?|phone|phone_number)$/iu;
const SENDER = /(?:^|\.)(?:from|sender|reply_to|from_(?:address|email)|sender_(?:address|email)|visitor\.email)$/iu;
/** The person who wrote the email, or filled in the form, that started the run. */
export const WHO_WROTE: Origin = { as: 'event.sender', event: true };

/** ⛔ These settle it themselves when two set the same thing, so the last one does not decide. A file one scan flagged
 *  stays flagged whatever another says of it (`setScanStatus`). */
const SETTLED: ReadonlySet<string> = new Set(['core.storage.file.set-scan-status']);
/** What Recued keeps for its own later runs, or tells the owner, and nothing another automation could overwrite: a link, a
 *  note on a record, a copy saved under a name of its own, a notice. */
const OWN_WORKINGS = /^core\.(?:memory\.|notification\.|storage\.csv|storage\.file\.(?:persist|render|save)|mail\.hand-to-ai-automation)/u;
/** A step that works with any CRM or accounting app names none: `core.crm.deal.update`. */
const ANY_APP = /^(core\.(?:crm|acct)\.[\w-]+)\.([\w-]+)$/u;
const READ_VERBS: ReadonlySet<string> = new Set(['get', 'list', 'read', 'search']);

interface Action {
  readonly op: string;
  readonly thing: string;
  readonly does: TouchDoes | undefined;
  readonly args: Values;
  /** The arguments that name which one. */
  readonly names: readonly string[];
  /** The state it leaves, where the verb alone says it (`close`). */
  readonly state?: string;
  readonly labels?: Readonly<Record<string, string>>;
}

const literal = (value: unknown): Origin => ({ as: JSON.stringify(value) ?? 'null', event: false });
const said = (origin: Origin): string => origin.as.replace(/^"(.*)"$/su, '$1');
const isEmpty = (origin: Origin): boolean => origin.as === 'null' || origin.as === '""';
/** A long one by its hash: it only has to be told from others. */
const short = (as: string): string => (as.length <= 160 ? as : `#${createHash('sha256').update(as).digest('hex').slice(0, 24)}`);
const joined = (name: string, parts: readonly Origin[]): Origin => {
  const mail_in = parts.find((part) => part.mail_in !== undefined)?.mail_in;
  return {
    as: short(`${name}(${parts.map((part) => part.as).join(',')})`), event: parts.some((part) => part.event),
    ...(parts.some((part) => part.found === true) ? { found: true as const } : {}), ...(mail_in !== undefined ? { mail_in } : {}),
  };
};

/** What a call does, by its verb, once it is known to change something. A file is named by its place, so one that moves
 *  it leaves nothing there. */
const changeOf = (verb: string, op?: string): TouchDoes | undefined => {
  const first = verb.split(/[_-]/u)[0]!;
  return REMOVE_VERBS.has(first) || op === 'core.storage.file.move' ? 'removes' : MAKE_VERBS.has(first) ? 'makes' : ADD_VERBS.has(first) ? undefined : 'sets';
};

const actionOf = (step: Step, manifestOf: TriggerPreapprovalOpDeps['manifestOf']): Action | undefined => {
  const slug = step.ingredient;
  if (!text(slug)) {
    const [op, thing, verb] = ANY_APP.exec(text(step.op) ? step.op : '') ?? [];
    if (op === undefined) return undefined;
    const args = isObject(step.args) ? step.args : {};
    return { op, thing: thing!, does: READ_VERBS.has(verb!) ? 'reads' : changeOf(verb!), args, names: ['id'], ...(Object.hasOwn(STATE_VERBS, verb!) ? { state: STATE_VERBS[verb!]! } : {}) };
  }
  if (slug.includes('{{')) return undefined;
  const manifest = manifestOf(slug) ?? undefined;
  const input = isObject(step.input) ? step.input : {};
  let op: string;
  let thing: string;
  let verb: string;
  let args: Values;
  let names: readonly string[] = [];
  let labels: Record<string, string> | undefined;
  let risk: unknown;
  let sends: boolean;
  if (manifest !== undefined && isCatalogForm(manifest)) {
    const key = input.operation;
    if (!text(key) || key.includes('{{')) return undefined;
    const spec = (manifest.operations as Record<string, {
      operation_id?: unknown; risk_tier?: unknown; editable_args?: ReadonlyArray<{ key?: unknown; label?: unknown }>;
    } | undefined>)[key];
    if (spec === undefined) return undefined;
    labels = Object.fromEntries((spec.editable_args ?? []).flatMap((each) => (text(each.key) && text(each.label) ? [[placeOf(each.key).join('.'), each.label]] : [])));
    args = isObject(input.args) ? input.args : {};
    risk = isRiskTier(spec.risk_tier) ? spec.risk_tier : manifest.risk_tier;
    const surfaces = manifest.surfaces as {
      records?: { executes?: Record<string, { action?: string; entity?: string; owner?: { publisher?: string; pack_slug?: string } } | undefined> };
      api?: { executes?: Record<string, { kind?: string; path_template?: string } | undefined> };
    } | undefined;
    const kept = surfaces?.records?.executes?.[key];
    const parts = key.split('.');
    op = text(spec.operation_id) ? spec.operation_id : `${slug}.${key}`;
    if (kept?.entity !== undefined) {
      thing = `${kept.owner?.publisher ?? ''}/${kept.owner?.pack_slug ?? slug}.${kept.entity}`;
      verb = kept.action ?? parts.at(-1)!;
      names = ['id'];
    } else {
      verb = parts.at(-1)!;
      thing = `${slug}.${parts.slice(0, -1).join('.') || verb}`;
      const path = surfaces?.api?.executes?.[key]?.path_template;
      names = path === undefined ? [] : [...path.matchAll(/\{\{\s*([\w.-]+)/gu)].map(([, name]) => name!);
      if (names.length === 0) names = namedBy(args, parts.at(-2));
    }
    sends = (operationTermsOf(manifest, key) ?? []).some((term) => term.term === 'send' || term.term === 'reply') || SEND_VERBS.has(verb);
  } else {
    const kernel = kernelOpForBackingSlug(slug);
    const entry = kernel === undefined ? undefined : getKernelOp(kernel);
    op = kernel ?? slug;
    const parts = op.split('.');
    verb = parts.at(-1)!;
    args = input;
    thing = parts.slice(0, -1).join('.') || op;
    thing = ALSO_CALLED[thing] ?? thing;
    // Looking a task up by the general action is looking at a task.
    if (thing === 'core.work-entity' && text(args.kind) && !args.kind.includes('{{')) thing += `.${args.kind}`;
    risk = entry?.risk ?? manifest?.risk_tier;
    const declared = (kernelOpTerms(op, args) ?? []).flatMap((term) => (term as { record?: { from?: readonly { arg?: string }[] } }).record?.from ?? [])
      .flatMap((from) => (from.arg !== undefined ? [from.arg] : []));
    names = declared.length > 0 ? declared : namedBy(args, parts.at(-2));
    sends = isOutboundSendSlug(slug);
  }
  // An AI's answer is another one each time, even to the same question.
  const asksAi = manifest?.kind === 'ai' || manifest?.kind === 'chat' || thing === 'core.ai';
  const does: TouchDoes | undefined = asksAi ? undefined : risk === 'read' ? 'reads'
    : risk === undefined || SETTLED.has(op) || OWN_WORKINGS.test(op) ? undefined
      : sends ? 'sends' : changeOf(verb, op);
  return { op, thing, does, args, names, ...(Object.hasOwn(STATE_VERBS, verb) ? { state: STATE_VERBS[verb]! } : {}), ...(labels !== undefined ? { labels } : {}) };
};

/** A vendor's call names a field by its whole place in one key (`body.properties.dealstage`): the field, without what
 *  only groups it. */
const placeOf = (key: string): string[] => {
  const place = key.split('.').filter((part) => part !== '');
  return place.slice(Math.max(0, place.findIndex((part) => !GROUPING.test(part))));
};

/** The argument that names the thing, where nothing declares it: its `id`, else its kind's (`task_id`). A calendar's
 *  names the calendar, not what is in it. A file is also named by its place. */
const namedBy = (args: Values, kind: string | undefined): readonly string[] => {
  if (args.slug !== undefined && args.path !== undefined) return ['slug', 'path'];
  const own = kind === undefined || kind === 'calendar' ? [] : kind === 'form-response' ? ['submission_id'] : [`${kind.replace(/-/gu, '_')}_id`, `${kind.replace(/[-_](\w)/gu, (_, c: string) => c.toUpperCase())}Id`];
  const name = ['id', 'record_id', ...own, 'source_id', 'binding_id'].find((key) => args[key] !== undefined);
  return name === undefined ? [] : [name];
};

/** What the steps of a recipe do, with one automation's settings in place. `filled`: the settings that take the file whose
 *  arrival started the run (`EventTrigger.fills`, D-427 §3.5), over what the owner set. */
export const recipeTouches = (recipe: RecipeDefinition, settings: Values, deps: TriggerPreapprovalOpDeps, filled: ReadonlySet<string> = new Set()): StepTouch[] => {
  const concrete = concreteSteps(recipe, deps);
  const written = new Map<string, Step>();
  /** A value a `defaults` step publishes under a name of its own. */
  const published = new Map<string, unknown>();
  for (const where of ['trigger_steps', 'prefetch_steps', 'steps'] as const) {
    for (const step of (recipe[where] ?? []) as unknown[]) {
      if (!isObject(step) || !text(step.id)) continue;
      written.set(step.id, step as Step);
      if (step.transform === 'defaults' && isObject(step.fields)) {
        for (const [name, field] of Object.entries(step.fields)) {
          published.set(name, isObject(field) && 'value' in field ? { first: [field.value, field.fallback] } : { first: [field] });
        }
      }
    }
  }
  const actions = new Map<string, Action | undefined>();
  for (const [id, step] of written) {
    // A step for any app stays as it is written: lowered, it is the bare `deal.update`, of no app and no family.
    const lowered = text(step.op) && ANY_APP.test(step.op) ? step : concrete.get(id) ?? step;
    actions.set(id, actionOf({ ...lowered, id } as Step, deps.manifestOf));
  }

  const open = new Set<string>();
  const bases = new Map<string, Origin | undefined>();
  /** The list a step's `{{item}}` is an element of. */
  const listOf = (step: Step): unknown => step.foreach ?? step.array;

  const all = (values: readonly unknown[], step?: Step): Origin[] | undefined => {
    const out: Origin[] = [];
    for (const value of values) {
      const origin = originOf(value, step);
      if (origin === undefined) return undefined;
      out.push(origin);
    }
    return out;
  };
  /** The first that is something: what `default` and `coalesce` give. */
  const firstOf = (values: readonly unknown[], step?: Step): Origin | undefined => {
    for (const value of values) {
      const origin = originOf(value, step);
      if (origin === undefined) return undefined;
      if (!isEmpty(origin)) return origin;
    }
    return literal(null);
  };

  /** Which one a step's action is on. */
  const whichOf = (id: string, action: Action): Origin | undefined => {
    const names = action.names.filter((name) => action.args[name] !== undefined);
    if (names.length === 0) return undefined;
    const parts = all(names.map((name) => action.args[name]), written.get(id));
    if (parts === undefined || parts.some(isEmpty)) return undefined;
    // A new file by its folder and its path is the one the event is about, as by its id.
    if (action.thing === 'core.storage.file' && parts.at(-1)!.as === 'event.path') return { as: 'event.record', event: true };
    return parts.length === 1 ? parts[0] : joined('one', parts);
  };

  const stepOrigin = (id: string, path: readonly string[]): Origin | undefined => {
    if (published.has(id)) {
      const from = firstOf((published.get(id) as { first: unknown[] }).first);
      return from === undefined ? undefined : within(from, path);
    }
    const step = written.get(id);
    if (step === undefined || open.has(id)) return undefined;
    open.add(id);
    try {
      const action = actions.get(id);
      if (action !== undefined) {
        const which = whichOf(id, action);
        const leaf = path.at(-1);
        const listed = path.some((part) => /^\d+$/u.test(part));
        // What a read, or a change, of one record returns as its id is the id it was asked by.
        if (which !== undefined && !listed && leaf !== undefined && (leaf === 'id' || leaf === 'record_id' || action.names.includes(leaf))) return which;
        if (action.does !== 'reads') return undefined;
        if (which?.as === 'event.record' && SENDER.test(path.join('.'))) return WHO_WROTE;
        const args = originOf(action.args, step);
        if (args === undefined) return undefined;
        const read = { ...joined(action.op, [args]), found: true as const };
        if (action.thing !== MAIL) return within(read, path);
        // The mailbox by its name, as its events name it.
        const mailbox = originOf(action.args.slug ?? action.args.mailbox, step)?.as;
        const named = mailbox === undefined ? undefined : /^"([\w-]+)"$/u.exec(mailbox)?.[1];
        return within({ ...read, mail_in: named ?? '*' }, path);
      }
      if (!text(step.transform)) return undefined;
      switch (step.transform) {
        case 'default': return withinOf(firstOf([step.value, step.fallback], step), path);
        case 'coalesce': return withinOf(firstOf(Array.isArray(step.values) ? step.values : [], step), path);
        case 'trim': case 'lowercase': return originOf(step.input, step);
        default: {
          if (!bases.has(id)) {
            const { id: _id, label: _label, skip_when: _skip, stop_when: _stop, fail_on: _fail, ...rest } = step;
            const origin = originOf(rest, step);
            bases.set(id, origin === undefined ? undefined : joined(step.transform, [origin]));
          }
          return withinOf(bases.get(id), path);
        }
      }
    } finally {
      open.delete(id);
    }
  };
  const within = (origin: Origin, path: readonly string[]): Origin => path.length === 0 ? origin : {
    as: short(`${origin.as}.${path.join('.')}`), event: origin.event, ...(origin.found === true ? { found: true as const } : {}),
    ...(origin.mail_in !== undefined ? { mail_in: origin.mail_in, ...(SENDER.test(path.join('.')) ? { wrote: true as const } : {}) } : {}),
  };
  const withinOf = (origin: Origin | undefined, path: readonly string[]): Origin | undefined =>
    origin === undefined ? undefined : within(origin, path);

  const refOrigin = (ns: string, path: string, step: Step | undefined): Origin | undefined => {
    const parts = path === '' ? [] : path.split('.');
    switch (ns) {
      case 'config': {
        if (parts.length === 1 && filled.has(parts[0]!)) return { as: 'event.record', event: true };
        const value = parts.reduce<unknown>((at, part) => (isObject(at) || Array.isArray(at) ? (at as Values)[part] : undefined), settings);
        return literal(value ?? null);
      }
      case 'context': {
        if (parts[0] === 'server') return { as: `server.${parts.slice(1).join('.')}`, event: false };
        if (parts[0] !== 'event') return undefined;
        const rest = parts.slice(1).filter((part, at) => !(at === 0 && part === 'payload'));
        const inRecord = rest[0] === 'record' ? rest.slice(1) : rest;
        if (inRecord.length === 1 && (inRecord[0] === 'id' || inRecord[0] === 'record_id')) return { as: 'event.record', event: true };
        if (SENDER.test(inRecord.join('.'))) return WHO_WROTE;
        return { as: `event.${inRecord.join('.')}`, event: true };
      }
      case 'step': return parts.length === 0 ? undefined : stepOrigin(parts[0]!, parts.slice(1));
      case 'item': {
        const list = step === undefined ? undefined : listOf(step);
        const from = list === undefined ? undefined : originOf(list);
        return from === undefined ? undefined : within(joined('each', [from]), parts);
      }
      case 'data': case 'shared': return { as: `${ns}.${path}`, event: false };
      case 'meta': return literal((recipe as unknown as { metadata?: Values }).metadata?.[parts[0] ?? ''] ?? recipe.recipe_id);
      default: return undefined;
    }
  };

  const originOf = (value: unknown, step?: Step): Origin | undefined => {
    if (typeof value === 'string') {
      const refs = refsIn(value);
      if (refs.length === 0) return literal(value);
      if (refs.length === 1 && value.trim() === refs[0]!.raw) return refOrigin(refs[0]!.ns, refs[0]!.path, step);
      const parts: Origin[] = [];
      let rest = value;
      for (const ref of refs) {
        const at = rest.indexOf(ref.raw);
        const origin = refOrigin(ref.ns, ref.path, step);
        if (at < 0 || origin === undefined) return undefined;
        parts.push(literal(rest.slice(0, at)), origin);
        rest = rest.slice(at + ref.raw.length);
      }
      return joined('text', [...parts, literal(rest)]);
    }
    if (Array.isArray(value)) {
      const parts = all(value, step);
      return parts === undefined ? undefined : joined('list', parts);
    }
    if (isObject(value)) {
      const keys = Object.keys(value).sort();
      const parts = all(keys.map((key) => value[key]), step);
      return parts === undefined ? undefined : joined(`{${keys.join(',')}}`, parts);
    }
    return literal(value ?? null);
  };

  /** The fields a call writes: each argument that is no name of the thing and no word on how the call is made, one or two
   *  levels in. A change put together by a step before it (`set: "{{step.news}}"`) by that step's own keys. */
  const fieldsOf = (step: Step, action: Action): Map<string, Origin | undefined> => {
    const fields = new Map<string, Origin | undefined>();
    if (action.state !== undefined) fields.set(STATE, literal(action.state));
    const put = (path: readonly string[], value: unknown, by: Step): void => {
      const name = action.thing === 'core.storage.file' && FILE_CONTENT.test(path.join('.')) ? 'content' : path.join('.');
      const origin = originOf(value, by);
      if (path.length !== 1 || !STATE_FIELD.test(name)) fields.set(name, origin);
      // A verb that says the state has said it.
      else if (action.state === undefined) fields.set(STATE, origin !== undefined && !origin.event ? literal(SAID_AS[said(origin)] ?? said(origin)) : origin);
    };
    const visit = (values: Values, path: readonly string[], by: Step): void => {
      for (const [key, value] of Object.entries(values)) {
        if (path.length === 0 && (action.names.includes(key) || HOW_IT_IS_CALLED.test(key) || isRetryKey(key)
          || action.op.startsWith('core.') && (HOW_RECUED_IS_CALLED.test(key) || BESIDE_OTHERS.test(key)))) continue;
        if (path.length === 0 && key === 'unset') {
          for (const name of Array.isArray(value) ? value : []) if (text(name)) put([name], null, by);
          continue;
        }
        const place = key.split('.').filter((part) => part !== '');
        const at = path.length > 0 ? place : placeOf(key);
        // A note's or a task's own `body` is its text.
        const groups = path.length === 0 && place.every((part) => GROUPING.test(part)) && !(key === 'body' && action.op.startsWith('core.'));
        const inner = groups ? [] : [...path, ...at];
        const made = typeof value === 'string' ? madeOf(value) : undefined;
        if (made !== undefined && groups) { for (const each of made.values) visit(each, [], made.step); continue; }
        if (isObject(value) && inner.length < 3) { visit(value, inner, by); continue; }
        if (!groups) put(inner, value, by);
      }
    };
    visit(action.args, [], step);
    if (fields.has(STATE)) for (const name of [...fields.keys()]) if (STATE_REACHED.test(name)) fields.delete(name);
    // Beside what it writes, an address's `?notify=all` says how it is done. Alone, it is what is written.
    const written = [...fields.keys()].some((name) => !name.startsWith('query.'));
    return written ? new Map([...fields].filter(([name]) => !name.startsWith('query.'))) : fields;
  };
  /** The object a `pick` or a `merge` step puts together, by its keys. */
  const madeOf = (value: string): { readonly step: Step; readonly values: readonly Values[] } | undefined => {
    const [ref, ...more] = refsIn(value);
    if (ref === undefined || more.length > 0 || ref.ns !== 'step' || value.trim() !== ref.raw) return undefined;
    const step = written.get(ref.path);
    const from = step?.transform === 'pick' ? [step.source] : step?.transform === 'merge' && Array.isArray(step.sources) ? step.sources : [];
    const values = from.filter(isObject);
    return step === undefined || values.length === 0 ? undefined : { step, values };
  };

  const touches: StepTouch[] = [];
  for (const [id, action] of actions) {
    if (action === undefined || action.does === undefined) continue;
    const step = written.get(id)!;
    const which = whichOf(id, action);
    const to: Origin[] = [];
    if (action.does === 'sends') {
      for (const [key, value] of Object.entries(action.args)) {
        if (!ADDRESSEE.test(key.split('.').at(-1)!)) continue;
        for (const one of Array.isArray(value) ? value : [value]) {
          const origin = originOf(one, step);
          if (origin !== undefined && !isEmpty(origin)) to.push(origin);
        }
      }
    }
    const retry = Object.entries(action.args).find(([key]) => isRetryKey(key));
    const once = retry === undefined ? undefined : originOf(retry[1], step);
    // A change that names nothing it is on makes something of what it is given: a file converted, a text filtered.
    if (action.does === 'sets' && !action.names.some((name) => action.args[name] !== undefined)) continue;
    touches.push({
      step_id: id, does: action.does, thing: action.thing, ...(which !== undefined ? { which } : {}), ...(once !== undefined ? { once } : {}),
      fields: action.does === 'sets' || action.does === 'makes' ? fieldsOf(step, action) : new Map(), to,
      ...(action.labels !== undefined ? { labels: action.labels } : {}),
    });
  }
  return touches;
};
