/** `recued measure` — the last count of the server's dark measure (D-348 §8, slice 0): how the owner's own chats
 *  handled what arrived, and whether an offer to arm one recipe (path 1) or a case for a chain (path 2) would have
 *  done what the owner did next. Counts only. The housekeeping scan behind them counts again as the chats grow, and
 *  once a day; what it keeps of each turn (the ids of the emails it read, its calls' hashes) is not printed here.
 *
 *  It opens the database read-only and creates nothing, so it reads the same answer whether or not the server is
 *  running. Not in the help: it reads an experiment, which nothing in the apps shows (D-348 §8.7). */

import { existsSync } from 'node:fs';

import { MAIL_FACT_BUILTIN_TYPES } from '@recued/contracts';

import type { ArrivalMeasureFileCounts, ArrivalMeasureNext } from '../arrival-measure.js';
import type { BootTrace } from '../cli/boot-trace.js';
import { getArg, getFlag } from '../cli/parse.js';
import { readArrivalMeasureState, type ArrivalMeasureState } from '../storage/arrival-measure-store.js';

export interface MeasureProfileOptions {
  readonly args: string[];
  readonly bootTrace: BootTrace;
  readonly exit?: (code: number) => void;
  readonly log?: (line: string) => void;
  /** Overridden in tests. Production resolves it as `recued doctor` does: `--db <path>`, else the standard path. */
  readonly realmPath?: string;
  readonly formatTime?: (ms: number) => string;
}

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const localTime = (ms: number): string => {
  const at = new Date(ms);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} at ${two(at.getHours())}:${two(at.getMinutes())}`;
};

const duration = (ms: number): string => (ms < 1_000 ? `${ms} ms` : `${(ms / 1_000).toFixed(1)} s`);

const typeName = (id: string): string =>
  id === 'custom' ? 'Kinds you made' : MAIL_FACT_BUILTIN_TYPES.find(type => type.id === id)?.name ?? id;

const SENDERS = ['company or sender', 'companies or senders'] as const;

/** What each path would have met after its pattern formed. On path 1 an email the owner left alone is a wrong
 *  answer, since the armed recipe would have acted on it; on path 2 it is a case that would have waited. D-417 —
 *  the same of a file. */
const nextLines = (title: string, next: ArrivalMeasureNext, path: 1 | 2, noun: 'email' | 'file' = 'email'): string[] => {
  const total = next.matched + next.differed + next.left_alone + next.unclear + next.stopped_by_floor;
  if (total === 0) return [`    ${title}: no ${noun} came after a pattern formed.`];
  return [
    `    ${title}: ${count(total, noun)} came after a pattern formed.`,
    path === 1
      ? `      ${next.matched} as you handled them; ${next.differed + next.left_alone} not: ${next.differed} you handled`
        + ` another way, ${next.left_alone} you left alone, which it would have acted on`
      : `      ${next.matched} as you handled them; ${next.differed} you handled another way; ${next.left_alone} you`
        + ' left alone, where its case would have waited for you',
    `      ${next.unclear} not known; ${next.stopped_by_floor} held back by the ${noun === 'email' ? 'mail ' : ''}checks`,
  ];
};

/** D-417 — where files came, in the owner's words: how a received file came, or a watched folder. */
const WHERE_NAMES: ReadonlyMap<string, string> = new Map([
  ['mail_attachment', 'Email attachments'],
  ['messenger_media', 'From a messenger'],
  ['reception_drop', 'Uploads through a form'],
  ['watched_folder', 'Watched files brought into Chat'],
  ['folder', 'Watched folders'],
]);

/** D-417 slice 0 — the files, counted apart. A count kept before files were counted has none: it says so. */
const fileLines = (files: ArrivalMeasureFileCounts | undefined): string[] => {
  const head = ['', '  Files (counted only: nothing is offered or suggested on a file yet)'];
  if (files === undefined) return [...head, '    Not counted yet: the next count adds them.'];
  const handled = files.handlings.one_file - files.handlings.more_turns_same_file;
  const cases = files.patterns.path2_one_call + files.patterns.path2_several_calls;
  const programs = count(files.items.program, 'program or script', 'programs or scripts');
  const uploads = count(files.items.stranger_upload, 'upload through a form', 'uploads through a form');
  const places = [...Object.entries(files.by_where)]
    .map(([id, bucket]) => [WHERE_NAMES.get(id) ?? 'Other files', bucket] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  return [
    ...head,
    ...nextLines('Arming one recipe (path 1)', files.next.path1, 1, 'file'),
    ...nextLines('A case for a chain (path 2)', files.next.path2, 2, 'file'),
    `    you handled files of ${count(files.keys.handled, 'kind')}; ${files.keys.reached_three} of them reached three:`
      + ` ${files.patterns.path1} would be armed (path 1), ${cases} a case (path 2)`,
    `    ${count(files.handlings.one_file, 'turn')} handled one file, ${files.handlings.more_turns_same_file} came back to`
      + ' a file already handled',
    `    of the ${count(handled, 'file')} handled: ${files.outcomes.clean} ran, ${files.outcomes.refused} you refused,`
      + ` ${files.outcomes.unclear} not known; ${files.items.keyed} had a name to count by, ${files.items.no_key} had none`,
    `    held back: ${files.items.flagged} flagged by a virus scan, ${programs}, ${uploads},`
      + ` ${files.items.auth_failed + files.items.lookalike} from mail that failed the mail checks`,
    `    attachments read with their own email count as that email's: ${files.read.with_its_email}; read alone,`
      + ` ${files.handlings.for_its_email} counted for an email with a mail fact`,
    `    not counted: ${files.read.not_arrived} that did not arrive (made by Recued, downloaded, or your own upload),`
      + ` ${files.read.gone} no longer kept`,
    ...places.map(([name, bucket]) =>
      `    ${name}: ${count(bucket.handled, 'file')} handled; ${count(bucket.reached_three, 'kind')} reached three`),
  ];
};

/** The kept state, in the owner's words. Pure, so a test reads the same lines the command prints. */
export const describeArrivalMeasure = (
  state: ArrivalMeasureState,
  options: { readonly formatTime?: (ms: number) => string } = {},
): string[] => {
  const title = '  How you handled what arrived (D-348 §8, slice 0)';
  if (state.state === 'not_measured') {
    return [
      title,
      '  Not counted yet. The server counts in its housekeeping, when it is idle, not paused and its vault',
      '  is unlocked.',
    ];
  }
  if (state.state === 'unreadable') {
    return [
      title,
      '  A count is kept but does not read back. The server counts again over it in its housekeeping, when',
      '  it is idle, not paused and its vault is unlocked.',
    ];
  }
  const c = state.counts;
  const when = `  Counted on ${(options.formatTime ?? localTime)(state.measured_at)}, in ${duration(state.took_ms)}.`;
  if (c.turns.with_calls === 0) {
    return [title, `${when} None of your chats made a call, so there was nothing to count. It counts again as you chat.`];
  }
  const emails = c.handlings.one_item - c.handlings.more_turns_same_item;
  const kinds = c.patterns.one_call_by_kind;
  const lines = [
    title,
    `${when} It read ${count(c.span_days, 'day')} of your chats and kept only these counts.`,
    '',
    '  Had it offered, would it have done what you did next?',
    ...nextLines('Arming one recipe (path 1)', c.next.path1, 1),
    ...nextLines('A case for a chain (path 2)', c.next.path2, 2),
    '',
    '  Patterns',
    `    ${count(c.keys.handled, ...SENDERS)} had an email you handled; ${c.keys.reached_three} of them reached three`,
    `    ${c.patterns.path1} would be armed (path 1); ${c.patterns.path2_one_call} would be a case of one step and`
      + ` ${c.patterns.path2_several_calls} of several (path 2)`,
    `    one-step patterns, by what the step does: ${kinds.mail_send} sent mail, ${kinds.work} added or changed a`
      + ` work item, ${kinds.calendar} the calendar, ${kinds.other} something else`,
    '',
    '  What it read',
    `    ${count(c.turns.with_calls, 'turn')} of yours made calls, ${c.turns.with_handling} more than reading;`
      + ` the calls of ${count(c.turns.unreadable, 'reply', 'replies')} could not be read back`,
    `    ${c.handlings.one_item} handled one email, ${c.handlings.several_items} several, ${c.handlings.no_item} none;`
      + ` ${c.handlings.more_turns_same_item} came back to an email already handled`,
    `    of the ${count(emails, 'email')} handled: ${c.outcomes.clean} ran, ${c.outcomes.refused} you refused (a`
      + ` refusal starts the count again), ${c.outcomes.unclear} not known`,
    `    ${c.items.keyed} had a company or sender to count by (${c.items.several_keys} more than one);`
      + ` ${c.items.no_fact} had no mail fact; ${c.items.no_key} a fact without one`,
    `    ${c.items.auth_failed} failed the sender check; ${c.items.lookalike} came from a domain a letter or two`
      + ' from a contact\'s',
  ];
  const types = Object.entries(c.by_type).sort(([a], [b]) => typeName(a).localeCompare(typeName(b)));
  if (types.length > 0) {
    lines.push('', '  By kind of email');
    for (const [id, bucket] of types) {
      lines.push(`    ${typeName(id)}: ${count(bucket.handled, 'email')} handled; ${count(bucket.reached_three, ...SENDERS)}`
        + ' reached three');
    }
  }
  lines.push(
    '',
    '  A pattern is three emails from one company or sender (the shop, the biller, the service), handled the same',
    '  way in your own chats. The mail checks hold back mail that failed its sender check, or came from a domain a',
    '  letter or two from a contact\'s. Not known: a call failed, nobody answered it, or its run is no longer kept.',
  );
  lines.push(...fileLines(c.files));
  return lines;
};

export async function runMeasureProfile(options: MeasureProfileOptions): Promise<void> {
  const log = options.log ?? ((line: string) => process.stdout.write(`${line}\n`));
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const fail = (lines: string[]): void => {
    for (const line of lines) log(line);
    options.bootTrace.mark('measure', 'failed');
    exit(1);
  };

  let realmPath = options.realmPath;
  if (realmPath === undefined) {
    try {
      const { resolveRealmDbPath } = await import('../realm-db-path.js');
      // ⚠ `getArg` prepends the dashes itself (`doctor.ts` has the story).
      realmPath = resolveRealmDbPath(getArg(options.args, 'db'), { note: () => {} });
    } catch (err) {
      fail([`  could not work out where the database lives: ${err instanceof Error ? err.message : String(err)}`,
        '  pass one with --db <path>.']);
      return;
    }
  }
  if (!existsSync(realmPath)) {
    fail([`  no database at ${realmPath}: this install has never booted. Pass another with --db <path>.`]);
    return;
  }

  let state: ArrivalMeasureState;
  try {
    const { openDatabase } = await import('../open-database.js');
    const db = await openDatabase(realmPath, { readonly: true, fileMustExist: true });
    try {
      state = readArrivalMeasureState(db);
    } finally {
      db.close();
    }
  } catch (err) {
    fail([
      `  ${realmPath} will not open: ${err instanceof Error ? err.message : String(err)}`,
      '  at-rest encryption seals this database to a keyfile. If the keyfile moved, was re-scoped, or the',
      '  passphrase changed, `recued recover-keyfile` is the way back.',
    ]);
    return;
  }

  if (getFlag(options.args, 'json')) {
    log(JSON.stringify(state, null, 2));
  } else {
    for (const line of ['', ...describeArrivalMeasure(state, options.formatTime ? { formatTime: options.formatTime } : {}), '']) {
      log(line);
    }
  }
  options.bootTrace.mark('measure', 'ok');
  exit(0);
}
