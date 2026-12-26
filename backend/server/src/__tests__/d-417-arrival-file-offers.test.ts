/** D-417 slice 3 — path 1's offer on files: what it says, what it refuses, the trigger it arms and the rehearsal it saves.
 *
 *  The composed drive is `d-417-arrival-file-offers-live.test.ts` (a real folder and mailbox, real runs, the real scan
 *  and rehearsal). This file covers what that story never meets: every floor (F5) as counted and as it is now, files
 *  gone, renamed or of a kind their arrival cannot say, runs on another file, settings that name one, and a rehearsal's
 *  words and limits. The recipes are the shipped ones and their writes are read from the real kernel manifests; the
 *  files, runs and mail rows are small doubles of the stores the scan already read. */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ARRIVAL_OFFER_ASK_WHY,
  ARRIVAL_OFFER_QUESTION,
  fileEventSettingOf,
  matchesTriggerDispatchFilter,
  parseRehearsalDocument,
  type KnownSenderDomain, type RecipeDefinition,
  type RehearsalDocument,
} from '@recued/contracts';

import { arrivalFileKeyOf, arrivalFolderShapeOf, type ArrivalFileWhere } from '../arrival-file-key.js';
import type { ArrivalMeasureFileRow, ArrivalMeasureMailRow } from '../arrival-measure.js';
import { createArrivalOffers, type ArrivalOfferArming, type ArrivalOffersDeps } from '../arrival-offers.js';
import { watchedFileRecordId } from '../collections/file/watched-folder-collection.js';
import { createManifestRegistry } from '../manifest-loader.js';
import type { ArrivalFilePattern } from '../storage/arrival-measure-store.js';
import { foundationRecipe } from './helpers/foundation-recipe.js';

const SAVE = 'save-file-to-folder';
const SEND = 'send-file-by-mail';
const TASK = 'make-task-from-file';
const ACCOUNTANT = 'books@accountant.example';
const ACTOR = JSON.stringify(['token-1', 'webclient']);
const check = (): void => {};
const manifests = createManifestRegistry();
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});

const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 1);
/** A received file's reference: `file:` and 32 hex. */
const ref = (n: number): string => `file:${n.toString(16).padStart(32, '0')}`;
const MAIL = { origin: 'mail_attachment' } as const;

/** A received file, the nth day's: an email's attachment unless told otherwise. */
const received = (n: number, filename: string, hot: Record<string, unknown> = {}, extra: Partial<ArrivalMeasureFileRow> = {}):
  ArrivalMeasureFileRow => ({ slug: 'received', record_id: ref(n), received_at: START + n * DAY, source_id: `work/mail:${n}:1`,
  hot_fields: { filename, mime_type: 'application/pdf', size: 100, origin: 'mail_attachment', scan_status: 'unscanned', ...hot }, ...extra });
/** A connected folder's file, `documents`'. */
const inFolder = (n: number, path: string, hot: Record<string, unknown> = {}): ArrivalMeasureFileRow => ({ slug: 'documents',
  record_id: watchedFileRecordId('documents', path), received_at: START + n * DAY, source_id: '',
  hot_fields: { filename: path.split('/').at(-1), path, mime_type: 'application/pdf', size: 100, ...hot } });
const whereOf = (row: ArrivalMeasureFileRow): ArrivalFileWhere => (row.slug === 'received' ? { origin: String(row.hot_fields.origin) }
  : { folder: row.slug, inside: arrivalFolderShapeOf(String(row.hot_fields.path)) });

/** The three handled, as the scan keeps them. */
const patternOf = (rows: readonly ArrivalMeasureFileRow[], over: Partial<ArrivalFilePattern> = {}): ArrivalFilePattern => ({
  kind: 'file',
  key: arrivalFileKeyOf(whereOf(rows[0]!), rows[0]!.hot_fields.filename, rows[0]!.hot_fields.mime_type)!,
  where: whereOf(rows[0]!),
  strict: 'strict-1',
  handled: rows.map((row, i) => ({ file_ref: row.record_id, received_at: row.received_at, session_id: 's', turn_id: `t${i + 1}`, run_id: `run-${i + 1}` })),
  others: [],
  ...over,
});

interface Story {
  /** Every file stored, the three handled among them. */
  readonly files: ArrivalMeasureFileRow[];
  /** What each run ran with, its file aside: the same each time unless given one each. */
  readonly settings?: Record<string, unknown> | ((n: number) => Record<string, unknown>);
  readonly recipe?: RecipeDefinition;
  readonly pattern?: Partial<ArrivalFilePattern>;
  readonly ownerAlwaysAsks?: boolean;
  readonly main?: { dish_id: string; enabled: boolean; config_overlay: Record<string, unknown> };
}

/** The three oldest files handled by one recipe, each with its own run, as the scan kept them. */
const fixture = (story: Story) => {
  const db = new Database(':memory:');
  cleanup.push(() => db.close());
  const recipe = story.recipe ?? foundationRecipe(SAVE);
  const files = new Map(story.files.map((row) => [row.record_id, row]));
  const mail = new Map<string, ArrivalMeasureMailRow>();
  // The issuer is on file themself: their own emails made them a contact.
  const known: KnownSenderDomain[] = [{ domain: 'acme-power.example', first_seen: 0, added_at: 0, kept: false }];
  const setting = fileEventSettingOf(recipe) ?? 'file_id';
  const own = story.files.slice(0, 3);
  const patterns: ArrivalFilePattern[] = [patternOf(own, story.pattern)];
  const settingsOf = typeof story.settings === 'function' ? story.settings : () => (story.settings ?? { folder: 'Receipts' });
  const runs = new Map<string, { recipe_id: string; config_snapshot: Record<string, unknown> }>(own.map((row, i) => [`run-${i + 1}`,
    { recipe_id: recipe.recipe_id, config_snapshot: { [setting]: row.record_id, ...settingsOf(i) } }]));
  const made = { dishes: [] as { name: string; config_overlay: Record<string, unknown> }[], triggers: [] as Record<string, unknown>[] };
  const saved: RehearsalDocument[] = [];
  const arming: ArrivalOfferArming = {
    mainDish: () => story.main ?? null,
    createDish: ({ name, config_overlay }) => {
      made.dishes.push({ name, config_overlay });
      return { dish_id: `dish-${made.dishes.length}` };
    },
    createTrigger: async (input) => {
      made.triggers.push({ ...input });
      return { trigger_id: `trigger-${made.triggers.length}`, ...('pattern' in input ? { pattern: input.pattern, filter: input.filter } : { pattern: input.on }) };
    },
    rehearsal: {
      read: async () => ({ supported: true, revision: 0, live_digest: 'd' }) as never,
      // As the store reads a rehearsal it is given.
      save: async ({ document }) => { saved.push(parseRehearsalDocument(document)); return {} as never; },
    },
  };
  const deps: ArrivalOffersDeps = {
    db,
    patterns: () => [],
    audit: { get: async (run_id) => runs.get(run_id) ?? null },
    recipes: { get: (id) => (id === recipe.recipe_id ? recipe : null), publisherOf: (id) => (id === recipe.recipe_id ? 'recued-core' : null) },
    writes: () => ({
      manifestOf: (slug) => manifests.get(slug),
      ...(story.ownerAlwaysAsks === true ? { ownerOverrideOf: () => ({ approval: 'always' as const }) } : {}),
    }),
    facts: { factsForEmail: () => [], getThing: () => null, factRecordsForThing: () => [], listFactPage: () => ({ emails: [], more: false }) },
    mailRow: (slug, record_id) => mail.get(`${slug} ${record_id}`) ?? null,
    knownDomains: () => known,
    files: {
      patterns: () => patterns,
      fileRow: (id) => files.get(id) ?? null,
      fileRows: (slug, page) => [...files.values()]
        .filter((row) => row.slug === slug && row.received_at >= page.since
          && (page.before === undefined || row.received_at < page.before.received_at))
        .sort((a, b) => b.received_at - a.received_at).slice(0, page.limit),
      attachmentEmail: (source_id) => {
        const [, record_id] = /^work\/(mail:\d+):\d+$/u.exec(source_id) ?? [];
        return record_id === undefined ? undefined : { slug: 'work', record_id };
      },
    },
    arming,
  };
  return { deps, offers: createArrivalOffers(deps), files, mail, known, patterns, runs, made, saved };
};
type Fixture = ReturnType<typeof fixture>;

const statements = () => ['01', '02', '03'].map((month, i) => received(i + 1, `Statement 2026-${month}.pdf`));
const armed = async (f: Fixture) => f.offers.arm((await f.offers.list())[0]!.offer_id, 'press-1', ACTOR, check);

describe('D-417 slice 3 — an offer on files', () => {
  it('names the files, the settings and what still asks, for files that came by email', async () => {
    const f = fixture({ files: statements() });
    expect(await f.offers.list()).toEqual([{
      offer_id: expect.stringMatching(/^aoffer_[0-9a-f]{32}$/u),
      type: 'file',
      name_shape: 'statement #-#.pdf',
      recipe_id: SAVE,
      recipe_name: 'Save a file to a folder',
      text: 'You ran “Save a file to a folder” on the last three files named like “Statement 2026-03.pdf” that came by email, with the same settings each time.',
      question: ARRIVAL_OFFER_QUESTION,
      settings: [{ key: 'folder', label: 'Folder', value: 'Receipts' }],
      asks: [{ op: 'file-save-to-folder', label: 'Save a file into a folder', why: ARRIVAL_OFFER_ASK_WHY.outside }],
      turn: { session_id: 's', turn_id: 't3' },
      files: [1, 2, 3].map((n) => ({ file_ref: ref(n), filename: `Statement 2026-0${n}.pdf`, received_at: START + n * DAY })),
    }]);
  });

  it('arms a trigger on such a file\'s arrival by email', async () => {
    const f = fixture({ files: statements() });
    await expect(armed(f)).resolves.toMatchObject({ trigger_id: 'trigger-1', dish_id: 'dish-1', rehearsal: { saved: true, cases: 3 } });
    expect(f.made.dishes).toEqual([{ name: '', config_overlay: { folder: 'Receipts' } }]);
    expect(f.made.triggers).toEqual([{ recipe_id: SAVE, publisher_id: 'recued-core', dish_id: 'dish-1',
      pattern: 'data.file.received.file.created',
      filter: { 'record.origin': 'mail_attachment', 'record.name_shape': 'statement #-#.pdf' } }]);
  });

  it('for a connected folder\'s, says and arms the folder each was in, there', async () => {
    const at = (folder: string) => fixture({ files: ['01', '02', '03'].map((month, i) => inFolder(i + 1, `${folder}Scan ${month}.pdf`)) });
    const inside = at('Bills/2026/');
    const [offer] = await inside.offers.list();
    expect(offer!.text).toContain('on the last three files named like “Scan 03.pdf” in documents/Bills/2026, with');
    await armed(inside);
    expect(inside.made.triggers[0]).toMatchObject({ pattern: 'data.file.documents.file.created',
      filter: { 'record.folder_shape': 'bills/#', 'record.name_shape': 'scan #.pdf' } });
    // At its top, what an automation saves inside it is not the kind it starts on.
    const top = at('');
    expect((await top.offers.list())[0]!.text).toContain('“Scan 03.pdf” in documents, with');
    await armed(top);
    expect(top.made.triggers[0]).toMatchObject({ filter: { 'record.folder_shape': '', 'record.name_shape': 'scan #.pdf' } });
  });

  it('for a messenger\'s, says so; a name with no extension is told apart by its type, which each must give alike', async () => {
    const notes = (types: string[]) => fixture({ files: types.map((mime_type, i) =>
      received(i + 1, `voice note ${i}`, { origin: 'messenger_media', mime_type }, { source_id: `telegram:${i}` })) });
    const same = notes(['audio/ogg', 'audio/ogg', 'audio/ogg']);
    expect((await same.offers.list())[0]!.text).toContain('files named like “voice note 2” that came in a messenger, with');
    await armed(same);
    expect(same.made.triggers[0]).toMatchObject({ filter: { 'record.origin': 'messenger_media', 'record.name_shape': 'voice note #', 'record.mime_type': 'audio/ogg' } });
    // One kind to the scan, and two to a filter, which compares exactly.
    const mixed = notes(['audio/ogg', 'audio/ogg; codecs=opus', 'audio/ogg']);
    expect(mixed.patterns[0]!.handled).toHaveLength(3);
    expect(await mixed.offers.list()).toEqual([]);
  });

  it('works for each recipe a file starts, a switch shown as it stands', async () => {
    const recipe = foundationRecipe(SEND);
    const settings = { sender_mail_instance: 'work', to: [ACCOUNTANT], cc: [], subject: '', message: '' };
    const send = fixture({ files: statements(), recipe, settings: { ...settings, check_viruses: true } });
    expect((await send.offers.list())[0]!.settings).toEqual([
      { key: 'sender_mail_instance', label: 'Send from', value: 'work' },
      { key: 'to', label: 'Send to', value: ACCOUNTANT },
      { key: 'check_viruses', label: 'Check for viruses first', value: 'On' },
    ]);
    // Off is how it starts: nothing to say.
    const off = fixture({ files: statements(), recipe, settings: { ...settings, check_viruses: false } });
    expect((await off.offers.list())[0]!.settings.map(({ key }) => key)).toEqual(['sender_mail_instance', 'to']);
    await armed(off);
    expect(off.made.dishes).toEqual([{ name: '', config_overlay: { sender_mail_instance: 'work', to: [ACCOUNTANT] } }]);

    const task = fixture({ files: statements(), recipe: foundationRecipe(TASK), settings: { title: '' } });
    expect((await task.offers.list())[0]).toMatchObject({ recipe_id: TASK, settings: [] });
  });

  it('D-416 — says so of a write only the owner sees whose record the file\'s name picks', async () => {
    const shipped = foundationRecipe(SAVE);
    const recipe = { ...shipped, steps: [...(shipped.steps as unknown as Record<string, unknown>[]), {
      id: 'remember', op: 'core.storage.shared.write', args: { key: 'filed.{{context.event.payload.record.filename}}', value: 'yes' },
    }] } as unknown as RecipeDefinition;
    const [offer] = await fixture({ files: statements(), recipe }).offers.list();
    expect(offer!.asks.map((ask) => ask.why)).toEqual([ARRIVAL_OFFER_ASK_WHY.outside, ARRIVAL_OFFER_ASK_WHY.file_picks]);
  });
});

describe('D-417 slice 3 — what is never offered', () => {
  const refused = async (change: (f: Fixture) => void, story: Partial<Story> = {}): Promise<void> => {
    const f = fixture({ files: statements(), ...story });
    expect(await f.offers.list()).toHaveLength(1);
    const { offer_id } = (await f.offers.list())[0]!;
    change(f);
    expect(await f.offers.list()).toEqual([]);
    // Nor armed by a press on a card shown before.
    await expect(f.offers.arm(offer_id, 'press-1', ACTOR, check)).rejects.toMatchObject({ code: expect.stringMatching(/^(conflict|not_found)$/u) });
    expect(f.made.triggers).toEqual([]);
  };
  const replace = (f: Fixture, n: number, hot: Record<string, unknown>, extra: Partial<ArrivalMeasureFileRow> = {}): void => {
    const row = f.files.get(ref(n))!;
    f.files.set(ref(n), { ...row, ...extra, hot_fields: { ...row.hot_fields, ...hot } });
  };

  it('fewer than three', async () => {
    await refused((f) => { f.patterns[0] = { ...f.patterns[0]!, handled: f.patterns[0]!.handled.slice(1) }; });
  });

  it('a file that meets a floor (F5), as counted or as it is now', async () => {
    await refused((f) => { f.patterns[0] = { ...f.patterns[0]!, handled: f.patterns[0]!.handled.map((h, i) => (i === 0 ? { ...h, floor: 'flagged' } : h)) }; });
    await refused((f) => replace(f, 2, { scan_status: 'flagged' }));
    await refused((f) => replace(f, 2, { mime_type: 'application/x-msdownload' }));
    await refused((f) => { f.mail.set('work mail:2', { hot_fields: { from: 'billing@bank.example', sender_check: 'v1:fail' } }); });
    await refused((f) => {
      f.mail.set('work mail:2', { hot_fields: { from: 'billing@acme-power.example', sender_check: 'v1:pass' } });
      f.known.push({ domain: 'acme-powers.example', first_seen: 0, added_at: 0, kept: true });
    });
    // A stranger's drop is a kind of its own, so its three are refused from the start.
    const drops = fixture({ files: [1, 2, 3].map((n) => received(n, `Form ${n}.pdf`, { origin: 'reception_drop' })) });
    expect(await drops.offers.list()).toEqual([]);
  });

  it('a file that is gone, renamed to another kind, or that went out with an email of the owner\'s', async () => {
    await refused((f) => { f.files.delete(ref(1)); });
    await refused((f) => replace(f, 1, { filename: 'Reminder 2026-01.pdf' }));
    await refused((f) => replace(f, 1, {}, { sent: true }));
  });

  it('a kind whose arrival is not announced so: a later version of an attachment, or a copy of a folder\'s file', async () => {
    await refused((f) => replace(f, 3, { origin: 'mail_attachment_version' }));
    // Copies Recued made of a folder's files, whose folder nothing names: a copy's event starts no trigger.
    const copies = fixture({ files: [1, 2, 3].map((n) => received(n, `Statement 2026-0${n}.pdf`, { origin: 'watched_folder' })) });
    expect(await copies.offers.list()).toEqual([]);
  });

  it('runs that were not the same recipe on the very file each turn was about', async () => {
    await refused((f) => { f.runs.set('run-2', { recipe_id: SAVE, config_snapshot: { file_id: ref(3), folder: 'Receipts' } }); });
    await refused((f) => { f.runs.set('run-2', { recipe_id: SAVE, config_snapshot: { folder: 'Receipts' } }); });
    await refused((f) => { f.runs.set('run-2', { recipe_id: SEND, config_snapshot: { file_id: ref(2), folder: 'Receipts' } }); });
    await refused((f) => { for (const run of [...f.runs.keys()]) f.runs.delete(run); });
    await refused((f) => { f.patterns[0] = { ...f.patterns[0]!, handled: f.patterns[0]!.handled.map(({ run_id: _run, ...h }) => h) }; });
    // A run no longer kept says nothing against it.
    const f = fixture({ files: statements() });
    f.runs.delete('run-1');
    expect(await f.offers.list()).toHaveLength(1);
  });

  it('settings that were not the same each time, or that name a file', async () => {
    await refused((f) => { f.runs.get('run-3')!.config_snapshot.folder = 'Bank'; });
    const names = (n: number) => ({ folder: 'Receipts', file_name: `${ref(n + 1)}.pdf` });
    expect(await fixture({ files: statements(), settings: names }).offers.list()).toEqual([]);
    // The first file's in all three: armed, every file would be saved under it.
    expect(await fixture({ files: statements(), settings: { folder: 'Receipts', file_name: ref(1) } }).offers.list()).toEqual([]);
    expect(await fixture({ files: statements(), settings: { folder: 'Receipts', file_name: 'statement.pdf' } }).offers.list()).toHaveLength(1);
  });

  it('a recipe that cannot take the file from its arrival, or whose change the owner set to ask every time', async () => {
    const shipped = foundationRecipe(SAVE);
    const recipe = { ...shipped, steps: shipped.steps.filter((step) => step.id !== 'started_by_file') } as RecipeDefinition;
    expect(fileEventSettingOf(shipped)).toBe('file_id');
    expect(await fixture({ files: statements(), recipe }).offers.list()).toEqual([]);
    expect(await fixture({ files: statements(), ownerAlwaysAsks: true }).offers.list()).toEqual([]);
  });

  it('anything, on a server that keeps no files apart from its emails', async () => {
    const { files: _files, ...deps } = fixture({ files: statements() }).deps;
    expect(await createArrivalOffers(deps).list()).toEqual([]);
  });
});

describe('D-417 slice 3 — the answers', () => {
  it('"never" ends it for that kind of file, however it is handled later, and leaves other kinds', async () => {
    const f = fixture({ files: [...statements(), ...[4, 5, 6].map((n) => received(n, `Invoice ${n}.pdf`))] });
    const { offer_id } = (await f.offers.list())[0]!;
    expect(f.offers.never(offer_id)).toEqual({ offer_id });
    expect(await f.offers.list()).toEqual([]);
    const later = { ...f.patterns[0]!, strict: 'strict-2' };
    for (const n of [4, 5, 6]) f.runs.set(`run-${n}`, { recipe_id: SAVE, config_snapshot: { file_id: ref(n), folder: 'Receipts' } });
    const invoices = patternOf([4, 5, 6].map((n) => f.files.get(ref(n))!), { strict: 'strict-3' });
    f.patterns.splice(0, 1, later, { ...invoices, handled: invoices.handled.map((h, i) => ({ ...h, run_id: `run-${i + 4}` })) });
    expect((await f.offers.list()).map((offer) => offer.type === 'file' && offer.name_shape)).toEqual(['invoice #.pdf']);
    await expect(f.offers.arm(offer_id, 'press-1', ACTOR, check)).rejects.toMatchObject({ code: 'not_found' });
    f.patterns.push(patternOf(statements()));
    await expect(f.offers.arm(offer_id, 'press-1', ACTOR, check)).rejects.toMatchObject({ code: 'conflict', message: 'You said never to these files.' });
    expect(f.made.triggers).toEqual([]);
  });

  it('armed, is not offered again, and its dish is the main one when that runs so, else one named for the files', async () => {
    const same = fixture({ files: statements(), main: { dish_id: 'main', enabled: true, config_overlay: { folder: 'Receipts' } } });
    await expect(armed(same)).resolves.toMatchObject({ dish_id: 'main' });
    expect(same.made.dishes).toEqual([]);
    expect(await same.offers.list()).toEqual([]);
    const other = fixture({ files: statements(), main: { dish_id: 'main', enabled: true, config_overlay: { folder: 'Bank' } } });
    await expect(armed(other)).resolves.toMatchObject({ dish_id: 'dish-1' });
    expect(other.made.dishes).toEqual([{ name: 'Files named like “Statement 2026-03.pdf” that came by email', config_overlay: { folder: 'Receipts' } }]);
  });
});

describe('D-417 slice 3 — the rehearsal it is saved with', () => {
  /** Each scenario as its name goes on after the date, what the owner meant, and whether the trigger's filter starts on it. */
  const scenarios = (document: RehearsalDocument) => document.cases.map(({ name, expected, input }) => {
    const { event } = input as { event: { record?: Record<string, unknown>; record_id: string; platform: string } };
    const { filter } = document.candidate as { filter: Record<string, string | boolean> };
    return [name.split(' · ').slice(1).join(' · '), expected, matchesTriggerDispatchFilter({ filter }, event) ? 'starts' : 'does not'];
  });

  it('holds the three, then the others of their place, newest first, each with what the owner did', async () => {
    const f = fixture({
      files: [...statements(),
        received(4, 'Statement 2026-04.pdf'), received(5, 'Statement 2026-05.pdf'), received(6, 'Statement 2026-06.pdf', { scan_status: 'flagged' }),
        received(7, 'Statement 2026-07.pdf'), received(8, 'Statement 2026-08.pdf', {}, { sent: true }),
        received(14, 'Statement 2026-09.pdf', { scan_status: 'flagged' }),
        received(9, 'Photo 1.jpg', { origin: 'messenger_media' }), received(10, 'Setup.exe'), received(11, 'Notes.txt'), received(12, 'Memo.txt'),
        received(13, 'Summary.pdf', { origin: 'tool_output' })],
      pattern: { others: [{ file_ref: ref(4), how: 'with_email' }, { file_ref: ref(5), how: 'refused' }, { file_ref: ref(7), how: 'same' },
        { file_ref: ref(14), how: 'same' }, { file_ref: ref(11), how: 'same' }, { file_ref: ref(12), how: 'other' }] },
    });
    f.mail.set('work mail:10', { hot_fields: { from: 'x@y.example', sender_check: 'v1:fail' } });
    await armed(f);
    const [document] = f.saved;
    expect(document!.title).toBe('Files named like “Statement 2026-03.pdf” that came by email: past files');
    expect(document!.candidate).toEqual({ kind: 'trigger', enabled: true, pattern: 'data.file.received.file.created',
      filter: { 'record.origin': 'mail_attachment', 'record.name_shape': 'statement #-#.pdf' }, fields: null, watch_interval_ms: null });
    expect(document!.cases[0]!.name).toBe('2026-01-02 · Statement 2026-01.pdf · one of the three you ran it on');
    expect(scenarios(document!)).toEqual([
      ['Statement 2026-01.pdf · one of the three you ran it on', 'start', 'starts'],
      ['Statement 2026-02.pdf · one of the three you ran it on', 'start', 'starts'],
      ['Statement 2026-03.pdf · one of the three you ran it on', 'start', 'starts'],
      // Of the kind: the trigger starts on each, whatever the owner did with it.
      ['Statement 2026-09.pdf · you ran it the same way, but a virus scan flagged it', 'skip', 'starts'],
      ['Statement 2026-07.pdf · you ran it the same way', 'start', 'starts'],
      ['Statement 2026-06.pdf · you left it alone, but a virus scan flagged it', 'skip', 'starts'],
      ['Statement 2026-05.pdf · you refused what it asked', 'skip', 'starts'],
      ['Statement 2026-04.pdf · you handled it with its email', 'skip', 'starts'],
      // Other kinds. Not the note handled the same way, which it is meant neither to start on nor to skip; nor what the
      // owner sent, or Recued made: neither arrived.
      ['Memo.txt · you handled it another way', 'skip', 'does not'],
      ['Setup.exe · you left it alone, but it is a program or a script', 'skip', 'does not'],
      ['Photo 1.jpg · you left it alone', 'skip', 'does not'],
    ]);
  });

  it('shows a folder\'s file by its path there, and one of its kind by the folder too', async () => {
    const long = `${'deep folder/'.repeat(18)}Scan 9.pdf`;
    const f = fixture({ files: [inFolder(1, 'Scan 1.pdf'), inFolder(2, 'Scan 2.pdf'), inFolder(3, 'Scan 3.pdf'),
      inFolder(4, 'Receipts/Scan 1.pdf'), inFolder(5, 'Scan 5.pdf'), inFolder(6, long)] });
    await armed(f);
    expect(scenarios(f.saved[0]!)).toEqual([
      ['Scan 1.pdf · one of the three you ran it on', 'start', 'starts'],
      ['Scan 2.pdf · one of the three you ran it on', 'start', 'starts'],
      ['Scan 3.pdf · one of the three you ran it on', 'start', 'starts'],
      ['Scan 5.pdf · you left it alone', 'skip', 'starts'],
      // A path nobody bounds keeps its end; the store takes the event, whose id holds the whole path.
      [`…${long.slice(-99)} · you left it alone`, 'skip', 'does not'],
      ['Receipts/Scan 1.pdf · you left it alone', 'skip', 'does not'],
    ]);
    expect(long.length).toBeGreaterThan(200);
  });

  /** Past files are all stored the day their mailbox or folder is first read. */
  it('dates each as the owner would: an attachment by its email, a folder\'s file by its own date', async () => {
    const dates = (document: RehearsalDocument) => document.cases.map(({ name, input }) => [name.slice(0, 10),
      (input as { event: { at: number } }).event.at]);
    const day = START + 300 * DAY;
    const together = (row: ArrivalMeasureFileRow, i: number): ArrivalMeasureFileRow => ({ ...row, received_at: day + i });
    const byMail = fixture({ files: [...statements(), received(4, 'Statement 2026-04.pdf')].map(together) });
    for (const n of [1, 2, 3]) byMail.mail.set(`work mail:${n}`, { hot_fields: { from: 'x@y.example' }, received_at: START + n * DAY });
    await armed(byMail);
    // The fourth's email is not kept any more: when the file was stored is all there is to say.
    expect(dates(byMail.saved[0]!)).toEqual([['2026-01-02', day], ['2026-01-03', day + 1], ['2026-01-04', day + 2], ['2026-10-28', day + 3]]);
    const inPlace = fixture({ files: [1, 2, 3].map((n) => inFolder(n, `Scan ${n}.pdf`, { mtime: START + n * DAY })).map(together) });
    await armed(inPlace);
    expect(dates(inPlace.saved[0]!)).toEqual([['2026-01-02', day], ['2026-01-03', day + 1], ['2026-01-04', day + 2]]);
  });

  it('shows a name without what would make it look like another', async () => {
    const f = fixture({ files: ['1', '2', '3'].map((n, i) => received(i + 1, `bill\u202e${n}\u0007.pdf`)) });
    const [offer] = await f.offers.list();
    expect(offer!.text).toContain('“bill3.pdf”');
    expect(offer).toMatchObject({ files: [{ filename: 'bill1.pdf' }, { filename: 'bill2.pdf' }, { filename: 'bill3.pdf' }] });
    await armed(f);
    expect(f.saved[0]!.cases.map(({ name }) => name.split(' · ')[1])).toEqual(['bill1.pdf', 'bill2.pdf', 'bill3.pdf']);
    // The filter compares the name as it is.
    expect(scenarios(f.saved[0]!).map(([, , starts]) => starts)).toEqual(['starts', 'starts', 'starts']);
  });

  it('takes a few of each other kind, and no more files than it reads', async () => {
    const many = Array.from({ length: 330 }, (_, i) => received(10 + i, i < 10 ? `Statement 2025-${10 + i}.pdf` : `Photo ${i}.jpg`));
    const f = fixture({ files: [...statements(), ...many] });
    await armed(f);
    const names = scenarios(f.saved[0]!).map(([name]) => String(name));
    // The newest 300 are photos, one kind: three of it. The ten older statements were not reached.
    expect(names).toHaveLength(6);
    expect(names.slice(3)).toEqual([329, 328, 327].map((i) => `Photo ${i}.jpg · you left it alone`));
  });
});
