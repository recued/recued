/** D-410 ruling 16, part 4 — the owner's own checks, on an op's row on its pack's page (spec §3.8, §17.1).
 *
 *  For an op that writes, a "Checks" block, closed until the owner opens it:
 *  - Recued's own checks the op makes on every call, each checked by Recued, turned off, or with one of the owner's in
 *    its place, with Turn off for one Recued still makes;
 *  - the owner's checks: what each reads and compares, and where it stands: vouching (its test stands), not tested yet
 *    (it refuses what fails it, and what it lets through runs on the owner's word), its test failed or withdrawn, or set
 *    aside by a pack update; with Test and Remove;
 *  - Add a check: its name, its evidence (one of an installed pack's reads, or an email from people the owner names),
 *    what must match the call, and which of Recued's checks it stands in for;
 *  - a write that replaces or turns off one of Recued's asks first, in the server's own words, with Write it and Cancel.
 *  The test asks for an example call (each of the call's fields the check reads) and, for each amount it compares at
 *  most, what the evidence approves; Recued reads the evidence itself and says what it found. The server checks
 *  everything again: this page only gathers what the owner says, and shows the server's words when it refuses. */
import { counted } from '@recued/ui-shared';
import type {
  OwnerCheck, OwnerCheckExample, OwnerCheckInput, OwnerCheckMatch, OwnerCheckRecipeOption, OwnerOperationIngredientView,
  OwnerOperationSpecView, RecuedRecordCheck, StoredOwnerCheckTest,
} from '@recued/contracts';
import { OWNER_CHECK_PERSON_HOURS } from '@recued/contracts';

import { quotedReply } from '../approvals/person-waits-section.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export const OWNER_CHECKS_ATTR = 'data-recued-owner-checks';
export const OWNER_CHECKS_TOGGLE_ATTR = 'data-recued-owner-checks-toggle';
export const OWNER_CHECK_RECUED_ATTR = 'data-recued-owner-check-recued';
export const OWNER_CHECK_TURN_OFF_ATTR = 'data-recued-owner-check-turn-off';
export const OWNER_CHECK_ATTR = 'data-recued-owner-check';
export const OWNER_CHECK_STANDING_ATTR = 'data-recued-owner-check-standing';
export const OWNER_CHECK_TEST_OPEN_ATTR = 'data-recued-owner-check-test-open';
export const OWNER_CHECK_REMOVE_ATTR = 'data-recued-owner-check-remove';
export const OWNER_CHECK_ADD_ATTR = 'data-recued-owner-check-add';
export const OWNER_CHECK_FIELD_ATTR = 'data-recued-owner-check-field';
export const OWNER_CHECK_ROW_ADD_ATTR = 'data-recued-owner-check-row-add';
export const OWNER_CHECK_SUBMIT_ATTR = 'data-recued-owner-check-submit';
export const OWNER_CHECK_WORDS_ATTR = 'data-recued-owner-check-words';
export const OWNER_CHECK_CONFIRM_ATTR = 'data-recued-owner-check-confirm';
export const OWNER_CHECK_CANCEL_ATTR = 'data-recued-owner-check-cancel';
export const OWNER_CHECK_TEST_SUBMIT_ATTR = 'data-recued-owner-check-test-submit';
export const OWNER_CHECK_TEST_RESULT_ATTR = 'data-recued-owner-check-test-result';
/** D-410 ruling 16, part 5c-3 — a colleague's yes is tested by a test ask to each of them, sent from here. */
export const OWNER_CHECK_TEST_ASK_ATTR = 'data-recued-owner-check-test-ask';
/** D-410 ruling 22, step 2 — on the form for a colleague's check: writing it sends their practice. */
export const OWNER_CHECK_PRACTICE_NOTE_ATTR = 'data-recued-owner-check-practice-note';
export const OWNER_CHECK_ERROR_ATTR = 'data-recued-owner-check-error';
export const OWNER_CHECK_UNREADABLE_ATTR = 'data-recued-owner-check-unreadable';
/** Ruling 18 — the note on a recipe's output whose record an AI step chose. */
export const OWNER_CHECK_AI_SELECTED_ATTR = 'data-recued-owner-check-ai-selected';
/** Ruling 18 — the note on a recipe that asks Recued's AI at every call. */
export const OWNER_CHECK_ASKS_AI_ATTR = 'data-recued-owner-check-asks-ai';
/** A form: `add` for a new check, or the check's id for its test. */
export const OWNER_CHECK_FORM_ATTR = 'data-recued-owner-check-form';

/** One of the owner's checks as the server lists it. */
export type OwnerCheckRow = OwnerCheck & {
  readonly stale?: true;
  readonly test?: StoredOwnerCheckTest;
  readonly tested?: true;
};

/** The server's methods for the owner's checks (`collection.operation.*OwnerCheck*`). */
export interface OwnerChecksRpc {
  list(args: { ingredient_id: string }): Promise<{ checks: OwnerCheckRow[]; unreadable: string[] }>;
  write(args: { ingredient_id: string; operation_id: string; check: OwnerCheckInput; confirm?: boolean }): Promise<{ check: OwnerCheckRow }>;
  remove(args: { ingredient_id: string; operation_id: string; check_id: string }): Promise<{ deleted: boolean }>;
  test(args: {
    /** None for a colleague's yes, whose test is a test ask (part 5c-3). */
    ingredient_id: string; operation_id: string; check_id: string; example?: OwnerCheckExample; connection?: string;
  }): Promise<{ test: StoredOwnerCheckTest }>;
  /** D-410 ruling 16, part 5b — the owner's own recipes a check may take its evidence from. */
  recipes(args: Record<string, never>): Promise<{ recipes: OwnerCheckRecipeOption[] }>;
}

export interface OwnerChecksPanel {
  /** Read the checks of each ingredient with an op that takes them. The step it returns shows them, so a load a newer
   *  one overtook changes nothing. One that cannot be read shows none, never an error over the whole page. */
  load(ingredients: ReadonlyArray<OwnerOperationIngredientView>): Promise<() => void>;
  /** The op's Checks block, appended to its row; nothing for an op that takes none. */
  render(row: HTMLElement, ingredient_id: string, operation: OwnerOperationSpecView): void;
}

/** What each of Recued's checks makes sure of, in the owner's words. */
export const RECUED_CHECK_WORDS: Readonly<Record<RecuedRecordCheck, string>> = {
  payee: 'The payee is the record\'s own',
  amount: 'The amount is within what is due',
  twice: 'Never twice for one record',
  conditions: 'The pack\'s own conditions hold',
  case: 'The case\'s sender owns the record',
};

type MatchKind = OwnerCheckMatch['kind'];
const MATCH_KINDS: readonly MatchKind[] = ['same', 'at_most', 'one_of', 'within_days'];
const MATCH_WORDS: Readonly<Record<MatchKind, string>> = {
  same: 'is the same as', at_most: 'is at most', one_of: 'is one of', within_days: 'is within days',
};

/** The call's fields a check reads, in the order the owner meets them: what finds its evidence, then what it compares.
 *  A test's example names each. */
export const callPathsOf = (check: OwnerCheckInput): string[] => {
  const paths: string[] = [];
  const add = (path: string): void => { if (path !== '' && !paths.includes(path)) paths.push(path); };
  if (check.source?.kind === 'op') for (const path of Object.values(check.source.args)) add(path);
  if (check.source?.kind === 'mail_fact') {
    for (const value of Object.values(check.source.identity)) if (typeof value === 'string') add(value);
  }
  // D-410 ruling 16, part 5 — a recipe's settings the call fills.
  if (check.source?.kind === 'recipe') {
    for (const value of Object.values(check.source.config)) if (typeof value === 'string') add(value);
  }
  for (const match of check.matches ?? []) {
    if (match.kind === 'same' || match.kind === 'at_most') add(match.call);
    if (match.kind === 'at_most' && 'call' in match.currency) add(match.currency.call);
  }
  return paths;
};

interface MatchDraft {
  kind: MatchKind; call: string; source: string; call_unit: 'minor' | 'major'; source_unit: 'minor' | 'major';
  currency_from: 'code' | 'call' | 'source'; currency: string; values: string; days: string;
}
interface AddDraft {
  name: string; kind: 'op' | 'mail_fact' | 'recipe' | 'person';
  /** Part 5c-3 — a colleague's yes: how long an action waits for it, in hours (blank: Recued's default). Who may
   *  approve is `from`, as a mail fact's senders are. */
  within_hours: string;
  /** Part 5b — a recipe's: which one, the output it compares, and each setting from the call or written. */
  recipe_id: string; section: string; settings: Record<string, { call: string; value: string }>;
  read: string; connection: string; record_at: string; evidence_id: string; each_read: boolean;
  args: Array<{ read: string; call: string }>;
  type: string; from: string; identity: Array<{ variable: string; call: string; value: string }>;
  matches: MatchDraft[];
  replaces: Set<RecuedRecordCheck>;
  /** D-410 ruling 18 — Recued's AI confirms each call it vouches for, watching for the owner's words (blank: anything
   *  unusual). */
  ai_confirm: boolean; watch_for: string;
  /** D-410 ruling 21 — the check to try when this one finds nothing, by its id (blank: none). */
  fallback: string;
}
interface TestDraft {
  values: Record<string, string>;
  approved: Record<string, string>;
  connection: string;
  busy?: boolean;
  error?: string;
}

const blankMatch = (): MatchDraft => ({ kind: 'same', call: '', source: '', call_unit: 'minor', source_unit: 'major',
  currency_from: 'code', currency: '', values: '', days: '' });
const blankDraft = (): AddDraft => ({ name: '', kind: 'op', within_hours: '', recipe_id: '', section: '', settings: {}, read: '', connection: '',
  record_at: '', evidence_id: '',
  each_read: false, args: [{ read: '', call: '' }], type: '', from: '', identity: [{ variable: '', call: '', value: '' }],
  matches: [blankMatch()], replaces: new Set(), ai_confirm: false, watch_for: '', fallback: '' });

const SEP = '\u0000';

/** An id for a new check from its name, apart from the op's others: what the owner reads is the name, the id keys it. */
const idFor = (name: string, taken: ReadonlySet<string>): string => {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56) || 'check';
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  return id;
};

/** What a draft says, as a check the server reads; the server checks it again. */
/** D-410 ruling 18 — the AI's second confirmation, as the check carries it: the owner's words, or none. */
const aiConfirmOf = (draft: AddDraft): Pick<OwnerCheckInput, 'ai_confirm'> => {
  if (!draft.ai_confirm) return {};
  const words = draft.watch_for.trim();
  return { ai_confirm: words !== '' ? { watch_for: words } : {} };
};

const checkOfDraft = (draft: AddDraft, check_id: string): OwnerCheckInput => ({ ...checkSourceOfDraft(draft, check_id), ...aiConfirmOf(draft),
  // D-410 ruling 21 — and the check to try when it finds nothing.
  ...(draft.fallback !== '' ? { fallback: draft.fallback } : {}) });

const checkSourceOfDraft = (draft: AddDraft, check_id: string): OwnerCheckInput => {
  const text = (value: string): string => value.trim();
  const matches = draft.matches.filter((match) => text(match.source) !== '').map((match): OwnerCheckMatch => {
    switch (match.kind) {
      case 'same': return { kind: 'same', call: text(match.call), source: text(match.source) };
      case 'at_most': return { kind: 'at_most', call: text(match.call), source: text(match.source), call_unit: match.call_unit,
        source_unit: match.source_unit, currency: match.currency_from === 'code' ? { code: text(match.currency).toUpperCase() }
          : match.currency_from === 'call' ? { call: text(match.currency) } : { source: text(match.currency) } };
      case 'one_of': return { kind: 'one_of', source: text(match.source),
        values: match.values.split(',').map((value) => value.trim()).filter((value) => value !== '') };
      case 'within_days': return { kind: 'within_days', source: text(match.source), days: Number(text(match.days)) };
    }
  });
  const replaces = [...draft.replaces];
  // Part 5c-3 — a colleague's yes compares nothing and names no id: they see the action whole.
  if (draft.kind === 'person') {
    const hours = text(draft.within_hours);
    return { check_id, name: text(draft.name), ...(replaces.length > 0 ? { replaces } : {}), source: { kind: 'person',
      from: draft.from.split(',').map((address) => address.trim()).filter((address) => address !== ''),
      ...(hours !== '' ? { within_hours: Number(hours) } : {}) } };
  }
  const base = { check_id, name: text(draft.name), ...(replaces.length > 0 ? { replaces } : {}), matches };
  const evidence = draft.each_read ? { each_read: true } : text(draft.evidence_id) !== '' ? { evidence_id: text(draft.evidence_id) } : {};
  if (draft.kind === 'recipe') {
    return { ...base, ...evidence, source: { kind: 'recipe', recipe_id: draft.recipe_id, section: draft.section,
      // A setting the owner left blank is the recipe's own default.
      config: Object.fromEntries(Object.entries(draft.settings).flatMap(([setting, from]): Array<[string, string | { value: string }]> =>
        text(from.value) !== '' ? [[setting, { value: text(from.value) }]] : text(from.call) !== '' ? [[setting, text(from.call)]] : [])),
      ...(text(draft.record_at) !== '' ? { record_at: text(draft.record_at) } : {}) } };
  }
  if (draft.kind === 'mail_fact') {
    return { ...base, source: { kind: 'mail_fact', type: text(draft.type),
      from: draft.from.split(',').map((address) => address.trim()).filter((address) => address !== ''),
      identity: Object.fromEntries(draft.identity.filter((entry) => text(entry.variable) !== '').map((entry) =>
        [text(entry.variable), text(entry.value) !== '' ? { value: text(entry.value) } : text(entry.call)])) } };
  }
  const [ingredient_id = '', operation = ''] = draft.read.split(SEP);
  return {
    ...base,
    source: { kind: 'op', ingredient_id, operation,
      args: Object.fromEntries(draft.args.filter((arg) => text(arg.read) !== '').map((arg) => [text(arg.read), text(arg.call)])),
      ...(text(draft.connection) !== '' ? { connection: text(draft.connection) } : {}),
      ...(text(draft.record_at) !== '' ? { record_at: text(draft.record_at) } : {}) },
    ...evidence,
  };
};

/** A check in a line: what it reads, and what it compares. */
const summaryOf = (check: OwnerCheck): string => {
  if (check.source === undefined) return 'Reads nothing: it turns Recued\'s check off.';
  // D-410 ruling 16, part 5c — a colleague's yes compares nothing: they see each action whole.
  if (check.source.kind === 'person') {
    return `Asks ${check.source.from.join(' or ')} to approve each action, and waits up to `
      + `${counted(check.source.within_hours ?? OWNER_CHECK_PERSON_HOURS, 'hour')} for a reply.`;
  }
  const source = check.source.kind === 'mail_fact'
    ? `an email's ${check.source.type} from ${check.source.from.join(', ')}`
    : check.source.kind === 'recipe' ? `the recipe ${check.source.recipe_id}'s "${check.source.section}"`
      : `${check.source.ingredient_id}'s ${check.source.operation}${check.source.connection ? ` on ${check.source.connection}` : ''}`;
  const compares = (check.matches ?? []).map((match) => match.kind === 'same' || match.kind === 'at_most'
    ? `the call's ${match.call} ${MATCH_WORDS[match.kind]} its ${match.source}`
    : match.kind === 'one_of' ? `its ${match.source} is ${match.values.join(' or ')}`
      : `its ${match.source} is within ${counted(match.days, 'day')}`);
  return (compares.length === 0 ? `Reads ${source}.` : `Reads ${source}: ${compares.join('; ')}.`) + aiConfirmWords(check);
};

/** D-410 ruling 18 — what the check's AI confirmation watches for, after what it reads. */
const aiConfirmWords = (check: OwnerCheck): string => check.ai_confirm === undefined ? ''
  : ` Recued's AI confirms each call it vouches for, watching for ${check.ai_confirm.watch_for !== undefined
    ? `“${check.ai_confirm.watch_for}”` : 'anything unusual'}; its no, or no answer, asks you instead.`;

const TRIAL_WORDS: Readonly<Record<string, string>> = {
  other_value: 'another value', over_approved: 'more than was approved', other_state: 'another state', too_old: 'too old',
};

/** Why a test proves nothing, in one sentence. */
const failureOf = (test: StoredOwnerCheckTest): string => {
  // D-410 ruling 16, part 5c-3 — a test ask: whose answer failed it, and how.
  if (test.result.colleagues !== undefined) {
    const why = test.result.colleagues.flatMap((colleague) => colleague.answer === 'no' ? [`${colleague.address} declined`]
      : colleague.lapsed === true ? [`${colleague.address} did not answer in time`]
        : colleague.undelivered !== undefined ? [`it could not be emailed to ${colleague.address}: ${colleague.undelivered}`]
          : colleague.unread !== undefined
            ? [`the reply from ${colleague.address} could not be read as an answer${quotedReply(colleague.unread.text)}`] : []);
    return why.length > 0 ? `${why.join('; ')}.` : '';
  }
  if (test.result.example_refused !== undefined) return `Your example was refused: ${test.result.example_refused}`;
  if (test.result.cannot.length > 0) return `It could not be tried: ${test.result.cannot.join('; ')}.`;
  const through = test.result.tried.filter((trial) => !trial.refused).map((trial) => TRIAL_WORDS[trial.kind] ?? trial.kind);
  return `A wrong call went through: ${through.join(', ')}.`;
};

/** D-410 ruling 22, step 2 — where a colleague's check stands, by its practice: set up on the first Approve, waiting
 *  for one, or ended with none; who declined, who has not answered, and who gave no answer in time. */
const practiceStandingOf = (check: OwnerCheckRow): { readonly words: string; readonly warn: boolean } => {
  const test = check.test;
  if (test === undefined) {
    return { words: 'Not set up: its practice has not gone to them yet. Send it: the first Approve sets this check up.', warn: true };
  }
  if (test.withdrawn_at !== undefined) {
    return { words: `Not set up: ${test.withdrawn_because ?? 'its practice was withdrawn'}. Send the practice again.`, warn: true };
  }
  const list = (addresses: readonly string[]): string => addresses.join(' and ');
  const colleagues = test.result.colleagues ?? [];
  const of = (pick: (colleague: (typeof colleagues)[number]) => boolean): string[] => colleagues.filter(pick)
    .map((colleague) => colleague.address);
  const approved = of((colleague) => colleague.answer === 'yes');
  const declined = of((colleague) => colleague.answer === 'no');
  const silent = of((colleague) => colleague.lapsed === true);
  const pending = of((colleague) => colleague.answer === undefined && colleague.lapsed !== true);
  const declines = declined.length > 0 ? [`${list(declined)} declined: they will not approve these.`] : [];
  if (check.tested === true) {
    return { words: [`Set up: ${list(approved)} approved its practice.`,
      ...(pending.length > 0 ? [`${list(pending)} ${pending.length === 1 ? 'has' : 'have'} not answered theirs yet.`] : []),
      ...(silent.length > 0 ? [`${list(silent)} gave no answer in time.`] : []), ...declines].join(' '), warn: false };
  }
  if (!test.proven && test.result.waits_until !== undefined) {
    // What it heard so far, in a sentence: who declined, whom it could not reach, whose reply could not be read.
    const heard = failureOf(test);
    return { words: [`Setting up: waiting for ${list(pending)} to approve its practice, until `
      + `${new Date(test.result.waits_until).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`,
    ...(heard !== '' ? [`So far, ${heard}`] : []),
    'Actions it guards already wait for their yes.'].join(' '), warn: true };
  }
  return { words: `Not set up: its practice ended with no Approve. ${failureOf(test)} Send it again, or write the check `
    + 'to ask someone else.', warn: true };
};

/** Where a check stands, in the owner's words. */
const standingOf = (check: OwnerCheckRow): { readonly words: string; readonly warn: boolean } => {
  if (check.stale === true) {
    return { words: 'Its pack changed this action: what it stands in for is Recued\'s again until you write it anew.', warn: true };
  }
  if (check.source === undefined) return { words: 'Turned off: a call it would have refused goes ahead, on your word.', warn: true };
  // D-410 ruling 22, step 2 — a colleague's check is set up by its practice.
  if (check.source.kind === 'person') return practiceStandingOf(check);
  if (check.tested === true && check.test !== undefined) {
    return { words: `Vouches: its test passed on ${new Date(check.test.at).toLocaleDateString()}.`, warn: false };
  }
  if (check.test?.withdrawn_at !== undefined) {
    return { words: `Not vouching: ${check.test.withdrawn_because ?? 'its test was withdrawn'}. Test it again.`, warn: true };
  }
  // D-410 ruling 16, part 5c-3 — a test ask still waiting for some of them.
  if (check.test !== undefined && !check.test.proven && check.test.result.waits_until !== undefined) {
    const waiting = (check.test.result.colleagues ?? []).filter((colleague) => colleague.answer === undefined)
      .map((colleague) => colleague.address);
    const failed = failureOf(check.test);
    return { words: `Not vouching yet: its test ask waits for ${waiting.join(' and ')} until `
      + `${new Date(check.test.result.waits_until).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.${failed !== '' ? ` ${failed.charAt(0).toUpperCase()}${failed.slice(1)}` : ''}`,
    warn: true };
  }
  if (check.test !== undefined && !check.test.proven) {
    return { words: `Not vouching: its last test failed. ${failureOf(check.test)}`, warn: true };
  }
  return { words: 'Not tested yet: it refuses what fails it, and what it lets through goes ahead on your word.', warn: true };
};

export const createOwnerChecksPanel = (opts: {
  readonly document: Document;
  readonly rpc: OwnerChecksRpc;
  readonly editable: boolean;
  readonly onChange: () => void;
}): OwnerChecksPanel => {
  const doc = opts.document;
  const keyOf = (ingredient_id: string, operation_id: string): string => `${ingredient_id}${SEP}${operation_id}`;
  let rows = new Map<string, OwnerCheckRow[]>();
  let unreadable = new Map<string, string[]>();
  /** Each installed ingredient's reads, which a check may take its evidence from. */
  let readable: ReadonlyArray<{ readonly ingredient_id: string; readonly name: string; readonly reads: readonly string[] }> = [];
  /** Part 5b — the owner's own recipes a check may take, read once, when the owner first chooses a recipe. */
  let recipeOptions: readonly OwnerCheckRecipeOption[] | undefined;
  let recipesError: string | undefined;
  let recipesLoading = false;
  const loadRecipes = async (): Promise<void> => {
    if (recipeOptions !== undefined || recipesLoading) return;
    recipesLoading = true;
    recipesError = undefined;
    opts.onChange();
    try {
      recipeOptions = (await opts.rpc.recipes({})).recipes;
    } catch (err) {
      recipesError = humanizeRpcError(err);
    } finally {
      recipesLoading = false;
      opts.onChange();
    }
  };
  const open = new Set<string>();
  const adding = new Map<string, AddDraft>();
  const testing = new Map<string, TestDraft>();
  const results = new Map<string, StoredOwnerCheckTest>();
  /** A write waiting for the owner's yes, shown where they acted: the add form, or the Recued check they turned off. */
  const confirming = new Map<string, { check: OwnerCheckInput; words: string; origin: 'add' | RecuedRecordCheck }>();
  const busy = new Set<string>();
  const errors = new Map<string, string>();

  const fill = (ingredient_id: string, listed: { checks: OwnerCheckRow[]; unreadable: string[] },
    into: Map<string, OwnerCheckRow[]>, broken: Map<string, string[]>): void => {
    for (const check of listed.checks) {
      const key = keyOf(ingredient_id, check.operation_id);
      into.set(key, [...(into.get(key) ?? []), check].sort((a, b) => a.check_id.localeCompare(b.check_id)));
    }
    // `<operation_id>/<check_id>`: an op's id may hold a slash, a check's never does.
    for (const entry of listed.unreadable) {
      const cut = entry.lastIndexOf('/');
      const key = keyOf(ingredient_id, entry.slice(0, cut));
      broken.set(key, [...(broken.get(key) ?? []), entry.slice(cut + 1)]);
    }
  };
  /** The server's view of one ingredient's checks again, after the owner changed or tested one. */
  const reload = async (ingredient_id: string): Promise<void> => {
    const listed = await opts.rpc.list({ ingredient_id });
    const prefix = `${ingredient_id}${SEP}`;
    for (const key of [...rows.keys()]) if (key.startsWith(prefix)) rows.delete(key);
    for (const key of [...unreadable.keys()]) if (key.startsWith(prefix)) unreadable.delete(key);
    fill(ingredient_id, listed, rows, unreadable);
  };

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  /** A button that changes something: disabled on a page that cannot write, or while its op is busy. */
  const button = (attr: string, value: string, text: string, onClick: () => void, disabled = false): HTMLButtonElement => {
    const node = el('button', { type: 'button', [attr]: value }, text);
    if (disabled || !opts.editable) node.setAttribute('disabled', '');
    else node.addEventListener('click', onClick);
    return node;
  };
  const input = (field: string, value: string, label: string, onInput: (value: string) => void): HTMLLabelElement => {
    const wrap = el('label', { class: 'owner-check-field' });
    wrap.appendChild(el('span', {}, label));
    const box = el('input', { [OWNER_CHECK_FIELD_ATTR]: field });
    box.value = value;
    box.addEventListener('input', () => onInput(box.value));
    wrap.appendChild(box);
    return wrap;
  };
  const select = <T extends string>(field: string, value: T, options: ReadonlyArray<readonly [T, string]>, label: string,
    onChange: (value: T) => void): HTMLLabelElement => {
    const wrap = el('label', { class: 'owner-check-field' });
    wrap.appendChild(el('span', {}, label));
    const box = el('select', { [OWNER_CHECK_FIELD_ATTR]: field });
    for (const [optionValue, text] of options) box.appendChild(el('option', { value: optionValue }, text));
    box.value = value;
    box.addEventListener('change', () => { onChange(box.value as T); opts.onChange(); });
    wrap.appendChild(box);
    return wrap;
  };
  const checkbox = (field: string, checked: boolean, label: string, onChange: (checked: boolean) => void): HTMLLabelElement => {
    const wrap = el('label', { class: 'owner-check-field owner-check-inline' });
    const box = el('input', { type: 'checkbox', [OWNER_CHECK_FIELD_ATTR]: field });
    box.checked = checked;
    box.addEventListener('change', () => onChange(box.checked));
    wrap.appendChild(box);
    wrap.appendChild(el('span', {}, label));
    return wrap;
  };
  const errorCode = (err: unknown): unknown => (typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined);
  const errorWords = (err: unknown): unknown =>
    typeof err === 'object' && err !== null ? (err as { details?: { words?: unknown } }).details?.words : undefined;

  const write = async (key: string, ingredient_id: string, operation_id: string, check: OwnerCheckInput, confirm: boolean,
    origin: 'add' | RecuedRecordCheck): Promise<void> => {
    busy.add(key);
    errors.delete(key);
    confirming.delete(key);
    opts.onChange();
    try {
      const { check: written } = await opts.rpc.write({ ingredient_id, operation_id, check, ...(confirm ? { confirm: true } : {}) });
      rows.set(key, [...(rows.get(key) ?? []).filter((row) => row.check_id !== written.check_id), written]
        .sort((a, b) => a.check_id.localeCompare(b.check_id)));
      results.delete(`${key}${SEP}${check.check_id}`);
      adding.delete(key);
      await reload(ingredient_id).catch(() => undefined);
    } catch (err) {
      const words = errorWords(err);
      // One in place of Recued's, or turning Recued's off, asks first, in the server's words.
      if (errorCode(err) === 'owner_check_confirm' && typeof words === 'string') confirming.set(key, { check, words, origin });
      else errors.set(key, humanizeRpcError(err));
    } finally {
      busy.delete(key);
      opts.onChange();
    }
  };

  const remove = async (key: string, ingredient_id: string, operation_id: string, check_id: string): Promise<void> => {
    busy.add(key);
    errors.delete(key);
    opts.onChange();
    try {
      await opts.rpc.remove({ ingredient_id, operation_id, check_id });
      rows.set(key, (rows.get(key) ?? []).filter((row) => row.check_id !== check_id));
      results.delete(`${key}${SEP}${check_id}`);
      testing.delete(`${key}${SEP}${check_id}`);
      await reload(ingredient_id).catch(() => undefined);
    } catch (err) {
      errors.set(key, humanizeRpcError(err));
    } finally {
      busy.delete(key);
      opts.onChange();
    }
  };

  /** D-410 ruling 16, part 5c-3 — a colleague's yes: email each of them a test ask; its test waits for their answers. */
  const sendTestAsk = async (key: string, ingredient_id: string, operation_id: string, check: OwnerCheckRow): Promise<void> => {
    busy.add(key);
    errors.delete(key);
    opts.onChange();
    try {
      const { test } = await opts.rpc.test({ ingredient_id, operation_id, check_id: check.check_id });
      results.set(`${key}${SEP}${check.check_id}`, test);
      await reload(ingredient_id).catch(() => undefined);
    } catch (err) {
      errors.set(key, humanizeRpcError(err));
    } finally {
      busy.delete(key);
      opts.onChange();
    }
  };

  const runTest = async (key: string, ingredient_id: string, operation_id: string, check: OwnerCheckRow, draft: TestDraft): Promise<void> => {
    const testKey = `${key}${SEP}${check.check_id}`;
    draft.busy = true;
    delete draft.error;
    opts.onChange();
    try {
      const filled = (entries: Record<string, string>): Array<[string, string]> =>
        Object.entries(entries).map(([name, value]): [string, string] => [name, value.trim()]).filter(([, value]) => value !== '');
      const approved = filled(draft.approved);
      // The call's fields under the keys a call sends them by (`body.amount` as one key), which the gate reads.
      const example: OwnerCheckExample = {
        args: Object.fromEntries(filled(draft.values)),
        ...(approved.length > 0 ? { approved: Object.fromEntries(approved) } : {}),
      };
      const { test } = await opts.rpc.test({ ingredient_id, operation_id, check_id: check.check_id, example,
        ...(draft.connection.trim() !== '' ? { connection: draft.connection.trim() } : {}) });
      results.set(testKey, test);
      testing.delete(testKey);
      await reload(ingredient_id).catch(() => undefined);
    } catch (err) {
      draft.error = humanizeRpcError(err);
    } finally {
      draft.busy = false;
      opts.onChange();
    }
  };

  /** The server's warning, with Write it and Cancel, in the place the owner acted. Cancel only withdraws the warning. */
  const renderConfirmation = (into: HTMLElement, key: string, ingredient_id: string, operation_id: string,
    confirmation: { check: OwnerCheckInput; words: string; origin: 'add' | RecuedRecordCheck }): void => {
    into.appendChild(el('p', { [OWNER_CHECK_WORDS_ATTR]: '', class: 'owner-operation-warning' }, confirmation.words));
    const actions = el('span', { class: 'owner-operation-confirm' });
    actions.appendChild(button(OWNER_CHECK_CONFIRM_ATTR, '', 'Write it', () => {
      void write(key, ingredient_id, operation_id, confirmation.check, true, confirmation.origin);
    }, busy.has(key)));
    actions.appendChild(button(OWNER_CHECK_CANCEL_ATTR, 'confirm', 'Cancel', () => { confirming.delete(key); opts.onChange(); }));
    into.appendChild(actions);
  };

  /** What must match the call: each comparison, and a way to add one. */
  const renderMatches = (form: HTMLElement, draft: AddDraft): void => {
    draft.matches.forEach((match, index) => {
      const line = el('div', { class: 'owner-check-match' });
      const withCall = match.kind === 'same' || match.kind === 'at_most';
      if (withCall) line.appendChild(input(`match.${index}.call`, match.call, 'The call\'s', (v) => { match.call = v; }));
      line.appendChild(select(`match.${index}.kind`, match.kind, MATCH_KINDS.map((kind) => [kind, MATCH_WORDS[kind]] as const),
        withCall ? 'It' : 'The evidence\'s field below', (value) => { match.kind = value; }));
      line.appendChild(input(`match.${index}.source`, match.source, 'The evidence\'s', (v) => { match.source = v; }));
      if (match.kind === 'at_most') {
        line.appendChild(select(`match.${index}.call_unit`, match.call_unit, [['minor', '12500'], ['major', '125.00']],
          'The call\'s amount is written like', (value) => { match.call_unit = value; }));
        line.appendChild(select(`match.${index}.source_unit`, match.source_unit, [['major', '125.00'], ['minor', '12500']],
          'The evidence\'s like', (value) => { match.source_unit = value; }));
        line.appendChild(select(`match.${index}.currency_from`, match.currency_from,
          [['code', 'Always'], ['call', 'The call\'s field'], ['source', 'The evidence\'s field']], 'Its currency',
          (value) => { match.currency_from = value; }));
        line.appendChild(input(`match.${index}.currency`, match.currency, match.currency_from === 'code' ? 'Its code, like USD' : 'The field',
          (v) => { match.currency = v; }));
      }
      if (match.kind === 'one_of') line.appendChild(input(`match.${index}.values`, match.values, 'Its values, with commas', (v) => { match.values = v; }));
      if (match.kind === 'within_days') line.appendChild(input(`match.${index}.days`, match.days, 'Days before the call', (v) => { match.days = v; }));
      form.appendChild(line);
    });
    form.appendChild(button(OWNER_CHECK_ROW_ADD_ATTR, 'match', '+ comparison', () => { draft.matches.push(blankMatch()); opts.onChange(); }));
  };

  const renderAddForm = (block: HTMLElement, key: string, ingredient_id: string, operation: OwnerOperationSpecView, draft: AddDraft): void => {
    const form = el('div', { class: 'owner-check-form', [OWNER_CHECK_FORM_ATTR]: 'add' });
    form.appendChild(el('p', { class: 'owner-operation-note' },
      'Name it, say where its evidence is and what must match the call. Recued reads the evidence itself, at every call.'));
    form.appendChild(input('name', draft.name, 'Its name, which its refusals say', (v) => { draft.name = v; }));
    form.appendChild(select('kind', draft.kind, [['op', 'One of a pack\'s reads'], ['mail_fact', 'An email from people you name'],
      ['recipe', 'A recipe of yours that only reads'], ['person', 'A colleague\'s yes, by email']],
      'Its evidence', (value) => { draft.kind = value; if (value === 'recipe') void loadRecipes(); }));
    if (draft.kind === 'person') {
      // Part 5c-3 — they see the action whole, so nothing is compared: who may approve, and how long it waits.
      form.appendChild(input('from', draft.from, 'Who may approve: their addresses, with commas', (v) => { draft.from = v; }));
      form.appendChild(input('within_hours', draft.within_hours,
        `How long an action waits for a reply, in hours (blank: ${String(OWNER_CHECK_PERSON_HOURS)})`,
        (v) => { draft.within_hours = v; }));
      form.appendChild(el('p', { class: 'owner-operation-note' }, 'Recued emails each of them from your notification mailbox '
        + 'when an action waits, and the first to answer decides. Their reply counts only from their own address, when their '
        + 'email domain proves it by DMARC; you cannot answer for them. If one writes something else, such as a question, you '
        + 'are told, and the action keeps waiting.'));
      // D-410 ruling 22, step 2 — told before writing it: it is set up by a practice, sent now.
      form.appendChild(el('p', { class: 'owner-operation-note', [OWNER_CHECK_PRACTICE_NOTE_ATTR]: '' },
        'Writing it sends each of them a practice ask now: approving it does nothing, and the first Approve sets this check '
        + 'up. Until then, actions it guards already wait for their yes.'));
    } else if (draft.kind === 'recipe') {
      renderRecipeFields(form, draft);
    } else if (draft.kind === 'op') {
      const reads = readable.flatMap((entry) => entry.reads.map((read) =>
        [`${entry.ingredient_id}${SEP}${read}`, `${entry.name}: ${read}`] as const));
      if (reads.length === 0) {
        form.appendChild(el('p', { class: 'owner-operation-warning' }, 'No installed pack has a read to take evidence from.'));
      } else {
        form.appendChild(select('read', draft.read, [['', 'Choose a read…'], ...reads], 'The read', (value) => { draft.read = value; }));
      }
      form.appendChild(input('connection', draft.connection, 'Its connection (blank: the call\'s own, for this pack\'s read)',
        (v) => { draft.connection = v; }));
      draft.args.forEach((arg, index) => {
        form.appendChild(input(`arg.${index}.read`, arg.read, `The read's argument ${index + 1}`, (v) => { arg.read = v; }));
        form.appendChild(input(`arg.${index}.call`, arg.call, '…is the call\'s', (v) => { arg.call = v; }));
      });
      form.appendChild(button(OWNER_CHECK_ROW_ADD_ATTR, 'arg', '+ argument', () => { draft.args.push({ read: '', call: '' }); opts.onChange(); }));
      form.appendChild(input('record_at', draft.record_at, 'Where the record is in what it returns (blank: all of it)', (v) => { draft.record_at = v; }));
      form.appendChild(input('evidence_id', draft.evidence_id, 'Where its own id is, so each one vouches once', (v) => { draft.evidence_id = v; }));
      form.appendChild(checkbox('each_read', draft.each_read, 'It keeps its own count, like a budget: every read may vouch',
        (checked) => { draft.each_read = checked; }));
    } else {
      form.appendChild(input('type', draft.type, 'What the email is, as its mail fact type (bill, receipt…)', (v) => { draft.type = v; }));
      form.appendChild(input('from', draft.from, 'Who may vouch: their addresses, with commas', (v) => { draft.from = v; }));
      draft.identity.forEach((entry, index) => {
        form.appendChild(input(`identity.${index}.variable`, entry.variable, `Which thing it is about: its value ${index + 1}`, (v) => { entry.variable = v; }));
        form.appendChild(input(`identity.${index}.call`, entry.call, '…is the call\'s', (v) => { entry.call = v; }));
        form.appendChild(input(`identity.${index}.value`, entry.value, '…or always', (v) => { entry.value = v; }));
      });
      form.appendChild(button(OWNER_CHECK_ROW_ADD_ATTR, 'identity', '+ value', () => {
        draft.identity.push({ variable: '', call: '', value: '' }); opts.onChange();
      }));
    }
    // Part 5c-3 — a colleague's yes compares nothing: it shows no comparisons.
    if (draft.kind !== 'person') renderMatches(form, draft);
    // D-410 ruling 18 — Recued's AI as a second confirmation: before a lift runs a call this check vouched for.
    form.appendChild(checkbox('ai_confirm', draft.ai_confirm,
      'Recued\'s AI confirms each call it vouches for, before a lift runs it: its no, or no answer, asks you instead',
      (checked) => { draft.ai_confirm = checked; opts.onChange(); }));
    if (draft.ai_confirm) {
      form.appendChild(input('watch_for', draft.watch_for, 'What it watches for (blank: anything unusual)',
        (v) => { draft.watch_for = v; }));
    }
    // D-410 ruling 21 — the check to try when this one finds nothing: a fallback chain.
    const others = (rows.get(key) ?? []).filter((row) => row.source !== undefined);
    if (others.length > 0) {
      form.appendChild(select('fallback', draft.fallback, [['', 'Nothing more: the call is refused'],
        ...others.map((row) => [row.check_id, row.name] as const)], 'If it finds nothing, try', (value) => { draft.fallback = value; }));
      form.appendChild(el('p', { class: 'owner-operation-note' }, 'Only a check that finds nothing tries the next; evidence that '
        + 'does not vouch ends it. A colleague is asked last, whatever the order, and their no ends it.'));
    }
    const families = operation.recued_checks ?? [];
    if (families.length > 0) {
      form.appendChild(el('p', { class: 'owner-operation-note' }, 'It stands in for these of Recued\'s checks (you are asked before it is written):'));
      for (const family of families) {
        form.appendChild(checkbox(`replaces.${family}`, draft.replaces.has(family), RECUED_CHECK_WORDS[family], (checked) => {
          if (checked) draft.replaces.add(family); else draft.replaces.delete(family);
        }));
      }
    }
    // Written past a warning, it asks here, where the owner pressed Write it, in place of the form's own buttons.
    const confirmation = confirming.get(key);
    if (confirmation?.origin === 'add') renderConfirmation(form, key, ingredient_id, operation.operation_id, confirmation);
    else {
      const actions = el('span', { class: 'owner-operation-confirm' });
      actions.appendChild(button(OWNER_CHECK_SUBMIT_ATTR, '', 'Write it', () => {
        const taken = new Set((rows.get(key) ?? []).map((row) => row.check_id));
        void write(key, ingredient_id, operation.operation_id, checkOfDraft(draft, idFor(draft.name, taken)), false, 'add');
      }, busy.has(key)));
      actions.appendChild(button(OWNER_CHECK_CANCEL_ATTR, 'add', 'Cancel', () => { adding.delete(key); opts.onChange(); }));
      form.appendChild(actions);
    }
    block.appendChild(form);
  };

  /** Part 5b — a recipe's evidence: one of the owner's recipes Recued proved only reads, the output to compare, and each
   *  of its settings from the call's value or written. */
  const renderRecipeFields = (form: HTMLElement, draft: AddDraft): void => {
    if (recipeOptions === undefined) {
      if (recipesError !== undefined) form.appendChild(el('p', { [OWNER_CHECK_ERROR_ATTR]: '', class: 'owner-operation-error' }, recipesError));
      else form.appendChild(el('p', { class: 'owner-operation-note' }, 'Reading your recipes…'));
      return;
    }
    if (recipeOptions.length === 0) {
      form.appendChild(el('p', { class: 'owner-operation-warning' }, 'None of your recipes can be a check\'s evidence yet: one '
        + 'that only reads through your installed packs, whose output to compare no AI decides, and gives it a label.'));
      return;
    }
    const chosen = recipeOptions.find((option) => option.recipe_id === draft.recipe_id);
    form.appendChild(select('recipe', draft.recipe_id, [['', 'Choose a recipe…'],
      ...recipeOptions.map((option) => [option.recipe_id, option.name] as const)], 'The recipe', (value) => {
      draft.recipe_id = value;
      const next = recipeOptions?.find((option) => option.recipe_id === value);
      draft.section = next?.sections.length === 1 ? next.sections[0]! : '';
      draft.settings = {};
    }));
    if (chosen === undefined) return;
    if (chosen.asks_ai === true) {
      form.appendChild(el('p', { class: 'owner-operation-note', [OWNER_CHECK_ASKS_AI_ATTR]: chosen.recipe_id },
        'This recipe asks an AI at every call it checks: one model call each time, on your free AI or your own key.'));
    }
    form.appendChild(select('section', draft.section, [['', 'Choose its output…'],
      ...chosen.sections.map((label) => [label, label] as const)], 'Its output that is the evidence', (value) => { draft.section = value; }));
    // Ruling 18 — an AI step only chose which record this output shows: the check must tie it to the call.
    if (draft.section !== '' && (chosen.selected_sections ?? []).includes(draft.section)) {
      form.appendChild(el('p', { class: 'owner-operation-note', [OWNER_CHECK_AI_SELECTED_ATTR]: draft.section },
        'An AI step in this recipe chose which record this output shows. Compare one of its values with the same value of '
        + 'the call (its payee, its order), so the record stays tied to the call.'));
    }
    for (const setting of chosen.settings) {
      const from = draft.settings[setting] ?? (draft.settings[setting] = { call: '', value: '' });
      form.appendChild(input(`setting.${setting}.call`, from.call, `Its ${setting} is the call's`, (v) => { from.call = v; }));
      form.appendChild(input(`setting.${setting}.value`, from.value, '…or always', (v) => { from.value = v; }));
    }
    form.appendChild(input('record_at', draft.record_at, 'Where the record is in that output (blank: all of it)', (v) => { draft.record_at = v; }));
    form.appendChild(input('evidence_id', draft.evidence_id, 'Where its own id is, so each one vouches once', (v) => { draft.evidence_id = v; }));
    form.appendChild(checkbox('each_read', draft.each_read, 'It keeps its own count, like a budget: every read may vouch',
      (checked) => { draft.each_read = checked; }));
  };

  const renderTestForm = (item: HTMLElement, key: string, ingredient_id: string, operation_id: string, check: OwnerCheckRow, draft: TestDraft): void => {
    const form = el('div', { class: 'owner-check-form', [OWNER_CHECK_FORM_ATTR]: check.check_id });
    form.appendChild(el('p', { class: 'owner-operation-note' },
      'Give a real call it should vouch for. Recued reads its evidence, and tries every wrong call on it.'));
    for (const path of callPathsOf(check)) {
      form.appendChild(input(`test.call.${path}`, draft.values[path] ?? '', `The call's ${path}`, (v) => { draft.values[path] = v; }));
    }
    const asked = new Set<string>();
    for (const match of check.matches ?? []) {
      if (match.kind !== 'at_most' || asked.has(match.source)) continue;
      asked.add(match.source);
      form.appendChild(input(`test.approved.${match.source}`, draft.approved[match.source] ?? '',
        `What its ${match.source} approves, as you read it (${match.source_unit === 'minor' ? 'like 12500' : 'like 125.00'})`,
        (v) => { draft.approved[match.source] = v; }));
    }
    if (check.source?.kind === 'op' && check.source.connection === undefined) {
      form.appendChild(input('test.connection', draft.connection, 'The connection to read it on', (v) => { draft.connection = v; }));
    }
    const actions = el('span', { class: 'owner-operation-confirm' });
    actions.appendChild(button(OWNER_CHECK_TEST_SUBMIT_ATTR, check.check_id, draft.busy === true ? 'Testing…' : 'Test it',
      () => { void runTest(key, ingredient_id, operation_id, check, draft); }, draft.busy === true));
    actions.appendChild(button(OWNER_CHECK_CANCEL_ATTR, 'test', 'Cancel', () => { testing.delete(`${key}${SEP}${check.check_id}`); opts.onChange(); }));
    form.appendChild(actions);
    if (draft.error !== undefined) form.appendChild(el('p', { [OWNER_CHECK_ERROR_ATTR]: '', class: 'owner-operation-error' }, draft.error));
    item.appendChild(form);
  };

  const render = (row: HTMLElement, ingredient_id: string, operation: OwnerOperationSpecView): void => {
    const families = operation.recued_checks;
    if (families === undefined) return;
    const key = keyOf(ingredient_id, operation.operation_id);
    const mine = rows.get(key) ?? [];
    const broken = unreadable.get(key) ?? [];
    const block = el('div', { [OWNER_CHECKS_ATTR]: '', class: 'owner-checks' });
    const vouching = mine.filter((check) => check.tested === true).length;
    const isOpen = open.has(key);
    // Opening and closing changes nothing, so it works on a page that cannot write.
    const toggle = el('button', { type: 'button', [OWNER_CHECKS_TOGGLE_ATTR]: '', 'aria-expanded': String(isOpen) },
      `${isOpen ? '▾' : '▸'} Checks: Recued's ${families.length}, yours ${mine.length}`
        + (mine.length === 0 ? '' : vouching === 0 ? ' (none vouches yet)' : ` (${vouching} vouch${vouching === 1 ? 'es' : ''})`)
        + (broken.length > 0 ? `, ${broken.length} unreadable` : ''));
    toggle.addEventListener('click', () => { if (open.has(key)) open.delete(key); else open.add(key); opts.onChange(); });
    block.appendChild(toggle);
    if (!isOpen) { row.appendChild(block); return; }

    const live = mine.filter((check) => check.stale !== true);
    const confirmation = confirming.get(key);
    if (families.length > 0) {
      const list = el('ul', { class: 'owner-check-list' });
      for (const family of families) {
        const inPlace = live.find((check) => check.source !== undefined && (check.replaces ?? []).includes(family));
        const off = live.find((check) => check.source === undefined && (check.replaces ?? []).includes(family));
        const item = el('li', { [OWNER_CHECK_RECUED_ATTR]: family });
        item.appendChild(el('span', {}, RECUED_CHECK_WORDS[family]));
        item.appendChild(el('span', { class: inPlace || off ? 'owner-check-state owner-operation-warning' : 'owner-check-state owner-operation-note' },
          inPlace ? `your "${inPlace.name}" in its place` : off ? 'turned off' : 'Recued checks it'));
        // Turning it off asks under it, in place of its Turn off.
        if (!inPlace && !off && confirmation?.origin === family) {
          renderConfirmation(item, key, ingredient_id, operation.operation_id, confirmation);
        } else if (!inPlace && !off) {
          item.appendChild(button(OWNER_CHECK_TURN_OFF_ATTR, family, 'Turn off', () => {
            const taken = new Set(mine.map((check) => check.check_id));
            const words = RECUED_CHECK_WORDS[family];
            void write(key, ingredient_id, operation.operation_id, { check_id: idFor(`off ${family}`, taken),
              name: `Turned off: ${words.charAt(0).toLowerCase()}${words.slice(1)}`, replaces: [family] }, false, family);
          }, busy.has(key)));
        }
        list.appendChild(item);
      }
      block.appendChild(list);
    } else {
      block.appendChild(el('p', { class: 'owner-operation-note' },
        'Recued makes no check of its own on this operation, so yours can only refuse more.'));
    }
    if (mine.length > 0) {
      const list = el('ul', { class: 'owner-check-list' });
      for (const check of mine) {
        const testKey = `${key}${SEP}${check.check_id}`;
        const item = el('li', { [OWNER_CHECK_ATTR]: check.check_id });
        item.appendChild(el('strong', {}, check.name));
        // D-410 ruling 21 — and the check it tries when it finds nothing, by its name.
        const next = check.fallback !== undefined ? mine.find((other) => other.check_id === check.fallback) : undefined;
        item.appendChild(el('p', { class: 'owner-operation-note' }, summaryOf(check)
          + (check.fallback !== undefined ? ` If it finds nothing, it tries “${next?.name ?? check.fallback}”.` : '')));
        const standing = standingOf(check);
        item.appendChild(el('p', { [OWNER_CHECK_STANDING_ATTR]: check.tested === true ? 'vouches' : 'word',
          class: standing.warn ? 'owner-operation-warning' : 'owner-operation-note' }, standing.words));
        const result = results.get(testKey);
        if (result !== undefined && result.result.colleagues !== undefined) {
          // D-410 ruling 16, part 5c-3 — a test ask: sent, passed, or failed, and whose answer decided it. Its answers come
          // later, so it gives way once the listing has newer word of it: the standing then says what they were.
          const colleagues = result.result.colleagues;
          const waits = result.result.waits_until !== undefined && !result.proven;
          if (check.test === undefined || check.test.at <= result.at) {
            item.appendChild(el('p', { [OWNER_CHECK_TEST_RESULT_ATTR]: result.proven ? 'passed' : waits ? 'waiting' : 'failed',
              class: result.proven || waits ? 'owner-operation-note' : 'owner-operation-warning' },
            result.proven ? 'Set up: one of them approved its practice from their own address.'
              : waits ? `Its practice went to ${colleagues.map((colleague) => colleague.address).join(' and ')}: the first `
                + 'Approve from their own address sets this check up.'
                : `Its practice ended with no Approve. ${failureOf(result)}`));
          }
        } else if (result !== undefined) {
          const tried = result.result.tried.length;
          item.appendChild(el('p', { [OWNER_CHECK_TEST_RESULT_ATTR]: result.proven ? 'passed' : 'failed',
            class: result.proven ? 'owner-operation-note' : 'owner-operation-warning' },
          result.proven
            ? `Its test passed: your example was vouched for, and ${tried} wrong call${tried === 1 ? ' was' : 's were'} refused.`
            : `Its test failed. ${failureOf(result)}`));
        }
        const actions = el('span', { class: 'owner-operation-confirm' });
        // A colleague's yes is tested by a test ask to them (5c-2), not by an example: nothing of the call to vary.
        if (check.source !== undefined && check.source.kind !== 'person' && check.stale !== true && !testing.has(testKey)) {
          actions.appendChild(button(OWNER_CHECK_TEST_OPEN_ATTR, check.check_id, check.tested === true ? 'Test again' : 'Test it', () => {
            testing.set(testKey, { values: {}, approved: {}, connection: '' });
            opts.onChange();
          }, busy.has(key)));
        }
        // D-410 ruling 22, step 2 — its practice went when it was written: sent again only once it ended with no Approve
        // (or never went). One that waits, or that set it up, is left as it is: writing it anew sets it up again.
        if (check.source?.kind === 'person' && check.stale !== true) {
          const waits = check.test !== undefined && !check.test.proven && check.test.result.waits_until !== undefined
            && check.test.withdrawn_at === undefined;
          if (check.tested !== true && !waits) {
            actions.appendChild(button(OWNER_CHECK_TEST_ASK_ATTR, check.check_id,
              check.test === undefined ? 'Send its practice' : 'Send the practice again', () => {
                void sendTestAsk(key, ingredient_id, operation.operation_id, check);
              }, busy.has(key)));
          }
        }
        actions.appendChild(button(OWNER_CHECK_REMOVE_ATTR, check.check_id, 'Remove', () => {
          void remove(key, ingredient_id, operation.operation_id, check.check_id);
        }, busy.has(key)));
        item.appendChild(actions);
        const draft = testing.get(testKey);
        if (draft !== undefined) renderTestForm(item, key, ingredient_id, operation.operation_id, check, draft);
        list.appendChild(item);
      }
      block.appendChild(list);
    }
    if (broken.length > 0) {
      block.appendChild(el('p', { [OWNER_CHECK_UNREADABLE_ATTR]: '', class: 'owner-operation-warning' },
        `A check you wrote cannot be read, so it refuses every call until you remove it: ${broken.join(', ')}.`));
      const actions = el('span', { class: 'owner-operation-confirm' });
      for (const check_id of broken) {
        actions.appendChild(button(OWNER_CHECK_REMOVE_ATTR, check_id, `Remove ${check_id}`, () => {
          void remove(key, ingredient_id, operation.operation_id, check_id);
        }, busy.has(key)));
      }
      block.appendChild(actions);
    }
    const draft = adding.get(key);
    if (draft !== undefined) renderAddForm(block, key, ingredient_id, operation, draft);
    else block.appendChild(button(OWNER_CHECK_ADD_ATTR, '', 'Add a check', () => { adding.set(key, blankDraft()); opts.onChange(); }));
    const error = errors.get(key);
    if (error !== undefined) block.appendChild(el('p', { [OWNER_CHECK_ERROR_ATTR]: '', class: 'owner-operation-error' }, error));
    row.appendChild(block);
  };

  return {
    load: async (ingredients) => {
      const nextRows = new Map<string, OwnerCheckRow[]>();
      const nextUnreadable = new Map<string, string[]>();
      const nextReadable = ingredients
        .map((ingredient) => ({ ingredient_id: ingredient.ingredient_id, name: ingredient.name,
          reads: ingredient.operations.filter((operation) => operation.risk_tier === 'read').map((operation) => operation.operation_key) }))
        .filter((entry) => entry.reads.length > 0);
      for (const ingredient of ingredients) {
        if (!ingredient.operations.some((operation) => operation.recued_checks !== undefined)) continue;
        try {
          fill(ingredient.ingredient_id, await opts.rpc.list({ ingredient_id: ingredient.ingredient_id }), nextRows, nextUnreadable);
        } catch { /* its checks are shown as none */ }
      }
      return () => {
        rows = nextRows;
        unreadable = nextUnreadable;
        readable = nextReadable;
        // A recipe installed since is offered the next time the owner chooses one.
        recipeOptions = undefined;
      };
    },
    render,
  };
};

export const OWNER_CHECK_STYLES = `
[${OWNER_CHECKS_ATTR}] {
  grid-column: 1 / -1;
  display: grid;
  gap: 6px;
  min-width: 0;
}
[${OWNER_CHECKS_ATTR}] > button[${OWNER_CHECKS_TOGGLE_ATTR}] {
  justify-self: start;
  border: 0;
  background: none;
  color: var(--fg);
  padding: 2px 0;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  text-align: left;
}
[${OWNER_CHECKS_ATTR}] .owner-check-list {
  display: grid;
  gap: 8px;
  margin: 0;
  padding-left: 18px;
  min-width: 0;
  font-size: 12px;
}
[${OWNER_CHECKS_ATTR}] .owner-check-list li {
  overflow-wrap: anywhere;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: baseline;
}
[${OWNER_CHECKS_ATTR}] .owner-check-list li > p,
[${OWNER_CHECKS_ATTR}] .owner-check-list li > .owner-check-form { flex-basis: 100%; margin: 0; }
[${OWNER_CHECKS_ATTR}] .owner-check-state { font-size: 11px; }
[${OWNER_CHECKS_ATTR}] .owner-check-form {
  display: grid;
  gap: 6px;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
}
[${OWNER_CHECKS_ATTR}] .owner-check-form > p,
[${OWNER_CHECKS_ATTR}] .owner-check-form > .owner-check-match,
[${OWNER_CHECKS_ATTR}] .owner-check-form > .owner-operation-confirm { grid-column: 1 / -1; margin: 0; }
[${OWNER_CHECKS_ATTR}] .owner-check-match {
  display: grid;
  gap: 6px;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
  min-width: 0;
  padding-top: 6px;
  border-top: 1px dashed var(--border);
}
[${OWNER_CHECKS_ATTR}] .owner-check-field {
  display: grid;
  gap: 2px;
  min-width: 0;
  align-content: end;
  font-size: 11px;
  color: var(--muted);
}
[${OWNER_CHECKS_ATTR}] .owner-check-inline {
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 6px;
}
[${OWNER_CHECKS_ATTR}] .owner-check-field input:not([type="checkbox"]),
[${OWNER_CHECKS_ATTR}] .owner-check-field select {
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--fg);
  padding: 6px 8px;
}
[${OWNER_CHECKS_ATTR}] button[${OWNER_CHECK_ROW_ADD_ATTR}],
[${OWNER_CHECKS_ATTR}] > button[${OWNER_CHECK_ADD_ATTR}] { justify-self: start; align-self: end; }
[${OWNER_CHECKS_ATTR}] .owner-check-list li > .owner-operation-confirm { flex-basis: 100%; }
[${OWNER_CHECKS_ATTR}] .owner-operation-confirm { flex-wrap: wrap; }
`;
