/** D-348 §8 slice 0 — `recued measure` reads the dark measure's counts back to the owner: read-only, in plain words,
 *  and the same whether or not the server is running. */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { emptyArrivalMeasureCounts } from '../arrival-measure.js';
import { classifyBootProfile, createBootTrace } from '../cli/boot-trace.js';
import { describeArrivalMeasure, runMeasureProfile } from '../cli-context/measure.js';
import { ensureChatSchema } from '../storage/chat-store.js';
import { ARRIVAL_MEASURE_STATE_KEY, createArrivalMeasureStore, type ArrivalMeasureRecord } from '../storage/arrival-measure-store.js';

const counted = (): ArrivalMeasureRecord => {
  const counts = emptyArrivalMeasureCounts();
  counts.turns = { with_calls: 20, with_handling: 18, unreadable: 1 };
  counts.handlings = { one_item: 16, no_item: 1, several_items: 1, more_turns_same_item: 2 };
  counts.outcomes = { clean: 12, refused: 1, unclear: 1 };
  counts.items = { no_fact: 2, no_key: 1, keyed: 11, several_keys: 1, auth_failed: 1, lookalike: 0 };
  counts.keys = { handled: 4, reached_three: 2 };
  counts.patterns = { path1: 1, path2_one_call: 1, path2_several_calls: 0, one_call_by_kind: { mail_send: 1, work: 1, calendar: 0, other: 0 } };
  counts.next.path1 = { matched: 3, differed: 1, left_alone: 1, unclear: 0, stopped_by_floor: 0 };
  counts.next.path2 = { matched: 1, differed: 0, left_alone: 1, unclear: 0, stopped_by_floor: 2 };
  counts.by_type = { bill: { handled: 6, reached_three: 1 }, return_refund: { handled: 3, reached_three: 0 }, custom: { handled: 2, reached_three: 1 } };
  counts.span_days = 41;
  return { version: 1, measured_at: 1_800_000_000_000, took_ms: 1_250, counts };
};

describe('D-348 slice 0 — the counts, in the owner\'s words', () => {
  const at = { formatTime: () => '2026-12-20 at 14:03' };

  it('answers slice 0\'s question first: would each path have done what the owner did next', () => {
    const lines = describeArrivalMeasure({ state: 'measured', ...counted() }, at);
    expect(lines).toContain('  Counted on 2026-12-20 at 14:03, in 1.3 s. It read 41 days of your chats and kept only these counts.');
    expect(lines).toContain('    Arming one recipe (path 1): 5 emails came after a pattern formed.');
    // On path 1 an email left alone is a wrong answer: the armed recipe would have acted on it.
    expect(lines).toContain('      3 as you handled them; 2 not: 1 you handled another way, 1 you left alone, which it would have acted on');
    expect(lines).toContain('    A case for a chain (path 2): 4 emails came after a pattern formed.');
    expect(lines).toContain('      1 as you handled them; 0 you handled another way; 1 you left alone, where its case would have waited for you');
    expect(lines).toContain('      0 not known; 2 held back by the mail checks');
    expect(lines.indexOf('  Had it offered, would it have done what you did next?')).toBe(3);
  });

  it('counts the emails handled once each, and names each kind of email as the owner sees it', () => {
    const lines = describeArrivalMeasure({ state: 'measured', ...counted() }, at);
    // 16 turns that handled one email, 2 of them back on an email already handled: 14 emails.
    expect(lines).toContain('    of the 14 emails handled: 12 ran, 1 you refused (a refusal starts the count again), 1 not known');
    expect(lines).toContain('    4 companies or senders had an email you handled; 2 of them reached three');
    expect(lines).toContain('    Bill: 6 emails handled; 1 company or sender reached three');
    expect(lines).toContain('    Return or refund: 3 emails handled; 0 companies or senders reached three');
    expect(lines).toContain('    Kinds you made: 2 emails handled; 1 company or sender reached three');
    expect(lines).toContain('    20 turns of yours made calls, 18 more than reading; the calls of 1 reply could not be read back');
    expect(lines).toContain('    1 failed the sender check; 0 came from a domain a letter or two from a contact\'s');
    // No field name, type id or hole reaches the owner.
    expect(lines.join('\n')).not.toMatch(/_|undefined|NaN|\[object/);
  });

  it('says so when a path had nothing after its pattern, when nothing was counted, and before any count', () => {
    const record = counted();
    const quiet = emptyArrivalMeasureCounts();
    quiet.turns.with_calls = 3;
    expect(describeArrivalMeasure({ state: 'measured', ...record, counts: quiet }, at))
      .toContain('    Arming one recipe (path 1): no email came after a pattern formed.');
    expect(describeArrivalMeasure({ state: 'measured', ...record, counts: emptyArrivalMeasureCounts() }, at)).toEqual([
      '  How you handled what arrived (D-348 §8, slice 0)',
      '  Counted on 2026-12-20 at 14:03, in 1.3 s. None of your chats made a call, so there was nothing to count. It counts again as you chat.',
    ]);
    expect(describeArrivalMeasure({ state: 'not_measured' }).join(' ')).toContain('Not counted yet.');
    expect(describeArrivalMeasure({ state: 'unreadable' }).join(' ')).toContain('A count is kept but does not read back.');
  });
});

describe('D-348 slice 0 — `recued measure`', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'd348-measure-cli-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  const run = async (options: { args?: string[]; realmPath?: string }) => {
    const lines: string[] = [];
    let code: number | undefined;
    await runMeasureProfile({
      args: options.args ?? [],
      bootTrace: createBootTrace({ env: {}, entrypoint: 'test', profile: 'measure' }),
      log: line => lines.push(line),
      exit: c => { code = c; },
      ...(options.realmPath !== undefined ? { realmPath: options.realmPath } : {}),
      formatTime: () => '2026-12-20 at 14:03',
    });
    return { lines, text: lines.join('\n'), code };
  };

  const realm = async (prepare: (db: import('better-sqlite3').Database) => void): Promise<string> => {
    const { openDatabase } = await import('../open-database.js');
    const realmPath = join(dir, 'realm.db');
    const db = await openDatabase(realmPath);
    // As the server's: the scan's turns belong to their conversations.
    try { ensureChatSchema(db); prepare(db); } finally { db.close(); }
    return realmPath;
  };

  it('is routed to its own profile, not the help screen', () => {
    expect(classifyBootProfile({ subcommand: 'measure', version: false, help: false, mcp: false })).toBe('measure');
  });

  it('reads a server that never counted, read-only, and creates nothing in it', async () => {
    const realmPath = await realm(db => db.exec('DROP TABLE IF EXISTS server_state'));
    const { text, code } = await run({ realmPath });
    expect(code).toBe(0);
    expect(text).toContain('Not counted yet.');
    const { openDatabase } = await import('../open-database.js');
    const db = await openDatabase(realmPath, { readonly: true, fileMustExist: true });
    try {
      expect(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'server_state'`).get()).toBeUndefined();
    } finally {
      db.close();
    }
  });

  it('prints the kept counts, and the same record as JSON with --json', async () => {
    const realmPath = await realm(db => createArrivalMeasureStore(db).keepCount(counted(), [], undefined));
    const plain = await run({ realmPath });
    expect(plain.code).toBe(0);
    expect(plain.lines).toContain('    Arming one recipe (path 1): 5 emails came after a pattern formed.');
    const json = await run({ realmPath, args: ['--json'] });
    expect(json.code).toBe(0);
    expect(JSON.parse(json.text)).toEqual({ state: 'measured', ...counted() });
  });

  it('finds the database --db names', async () => {
    const realmPath = await realm(db => createArrivalMeasureStore(db).keepCount(counted(), [], undefined));
    const { lines, code } = await run({ args: ['--db', realmPath] });
    expect(code).toBe(0);
    expect(lines).toContain('    4 companies or senders had an email you handled; 2 of them reached three');
  });

  it('says a kept row that does not read back is unreadable, not that nothing was counted', async () => {
    const realmPath = await realm(db => {
      createArrivalMeasureStore(db);
      db.prepare('INSERT OR REPLACE INTO server_state (key, value, updated_at) VALUES (?, ?, ?)').run(ARRIVAL_MEASURE_STATE_KEY, '{not json', 0);
    });
    const { text, code } = await run({ realmPath });
    expect(code).toBe(0);
    expect(text).toContain('does not read back');
    expect(text).not.toContain('Not counted yet');
  });

  it('fails plainly where there is no database', async () => {
    const { text, code } = await run({ realmPath: join(dir, 'missing.db') });
    expect(code).toBe(1);
    expect(text).toContain('no database at');
  });
});

describe('D-417 slice 0 — the files, in the owner\'s words', () => {
  const at = { formatTime: () => '2026-12-21 at 09:30' };

  it('prints the files apart from the emails, and says of a count kept before files that it has none yet', () => {
    const counts = emptyArrivalMeasureCounts();
    counts.turns = { with_calls: 6, with_handling: 6, unreadable: 0 };
    counts.files.read = { with_its_email: 2, not_arrived: 1, gone: 0 };
    counts.files.handlings = { one_file: 4, more_turns_same_file: 1, for_its_email: 1 };
    counts.files.outcomes = { clean: 3, refused: 0, unclear: 0 };
    counts.files.items = { keyed: 3, no_key: 0, flagged: 0, program: 1, stranger_upload: 0, auth_failed: 0, lookalike: 0 };
    counts.files.keys = { handled: 1, reached_three: 1 };
    counts.files.patterns.path1 = 1;
    counts.files.next.path1 = { matched: 0, differed: 0, left_alone: 1, unclear: 0, stopped_by_floor: 0 };
    counts.files.by_where = { mail_attachment: { handled: 3, reached_three: 1 } };
    const record = { version: 5, measured_at: 1_800_000_000_000, took_ms: 900 };
    const lines = describeArrivalMeasure({ state: 'measured', ...record, counts }, at);
    expect(lines).toContain('  Files (counted only: nothing is offered or suggested on a file yet)');
    expect(lines).toContain('    Arming one recipe (path 1): 1 file came after a pattern formed.');
    expect(lines).toContain('      0 not known; 0 held back by the checks');
    expect(lines).toContain('    A case for a chain (path 2): no file came after a pattern formed.');
    expect(lines).toContain('    you handled files of 1 kind; 1 of them reached three: 1 would be armed (path 1), 0 a case (path 2)');
    expect(lines).toContain('    of the 3 files handled: 3 ran, 0 you refused, 0 not known; 3 had a name to count by, 0 had none');
    expect(lines).toContain('    held back: 0 flagged by a virus scan, 1 program or script, 0 uploads through a form, 0 from mail that'
      + ' failed the mail checks');
    expect(lines).toContain('    Email attachments: 3 files handled; 1 kind reached three');
    expect(lines.join('\n')).not.toMatch(/_|undefined|NaN|\[object/);
    // The emails' lines say what they said.
    expect(lines).toContain('    Arming one recipe (path 1): no email came after a pattern formed.');

    const before = JSON.parse(JSON.stringify(counts)) as Record<string, unknown>;
    delete before.files;
    expect(describeArrivalMeasure({ state: 'measured', ...record, counts: before as never }, at))
      .toContain('    Not counted yet: the next count adds them.');
  });
});
