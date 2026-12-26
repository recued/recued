/** D-417 slice 3 — path 1's offer on files (§3.2 to §3.6): what `arrival-offers.ts` reads of the last three files of one
 *  kind the owner ran one recipe on, the trigger it arms for that kind, and that trigger's rehearsal over past files.
 *
 *  An offer on files is made when everything below holds, read each time it is asked for, as an email's is:
 *
 *   - each of the three is still stored, still of the key (F1) and meets no floor (F5), then or now;
 *   - a file's arrival can say it is of that kind: it came into a connected folder, by email or in a messenger, and a
 *     name with no extension has one type in all three, exactly as each event gives it;
 *   - the runs still kept are of one installed recipe that takes its file from the event that starts it
 *     (`fileEventSettingOf`), and each ran on the very file its turn was about.
 *
 *  The rest is one for both (`arrival-offers.ts`): the same settings each time, none naming a file, and nothing the
 *  recipe changes always asks. */

import {
  ARRIVAL_OFFER_FILE_CAME,
  FILE_EVENT_FOLDER_SHAPE,
  FILE_EVENT_NAME_SHAPE,
  arrivalOfferFilesText,
  fileEventSettingOf,
  type ArrivalFileOffer,
  type RehearsalDocument,
} from '@recued/contracts';

import { arrivalFileKeyOf, arrivalFileNameOf, arrivalFileShapesOf } from './arrival-file-key.js';
import {
  arrivalFileFloorOf,
  arrivalFileWhereOf,
  attachmentEmailOf,
  type ArrivalFileFloor,
  type ArrivalFileHandledHow,
  type ArrivalMeasureDeps,
  type ArrivalMeasureFileRow,
} from './arrival-measure.js';
import {
  ARRIVAL_OFFER_REHEARSAL_OTHER_KEYS,
  ARRIVAL_OFFER_REHEARSAL_PER_OTHER_KEY,
  ARRIVAL_OFFER_REHEARSAL_SAME_KEY,
  ARRIVAL_OFFER_REHEARSAL_SCAN,
  arrivalRehearsalDocumentOf,
  arrivalRunsOf,
  type ArrivalFileStart,
  type ArrivalOfferTrigger,
  type ArrivalRehearsalScenario,
  type ArrivalRuns,
  type ArrivalRunSources,
} from './arrival-offer-shared.js';
import { parseWatchedFileRecordId } from './collections/file/watched-folder-collection.js';
import type { ArrivalFilePattern } from './storage/arrival-measure-store.js';

/** Where the files are read (`arrival-file-rows.ts`), and the patterns the scan's last count kept of them. */
export interface ArrivalFileSources extends Pick<ArrivalMeasureDeps, 'fileRow' | 'fileRows' | 'attachmentEmail'> {
  readonly patterns: () => readonly ArrivalFilePattern[];
}

export interface ArrivalFileOfferDeps extends ArrivalRunSources, Pick<ArrivalMeasureDeps, 'mailRow' | 'knownDomains'> {
  readonly timeZone?: () => string | undefined;
}

export interface ArrivalFilePrecedent extends ArrivalRuns<ArrivalFilePattern['handled'][number]> {
  /** The setting the file fills. */
  readonly setting: string;
  /** "files named like “Statement 2026-12.pdf” in documents" (`arrivalOfferFilesText`). */
  readonly what: string;
  readonly name_shape: string;
  readonly files: ArrivalFileOffer['files'];
  readonly start: ArrivalFileStart;
}

/** A name as the owner reads it: without the control and direction characters that can make it look like another. */
const readable = (name: unknown): string => String(name ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '');
const pathOf = (row: ArrivalMeasureFileRow): string | undefined => parseWatchedFileRecordId(row.record_id)?.path;

/** Whether an arrival's event can say the file came so: how a received file's event names it (a later version of an
 *  attachment, or a copy of a folder's file, is told by another word or starts nothing), or its folder. */
const sayable = (row: ArrivalMeasureFileRow, where: ArrivalFilePattern['where']): boolean =>
  'folder' in where || (row.hot_fields.origin === where.origin && Object.hasOwn(ARRIVAL_OFFER_FILE_CAME, where.origin));

export const arrivalFilePrecedentOf = async (
  deps: ArrivalFileOfferDeps, files: ArrivalFileSources, pattern: ArrivalFilePattern,
): Promise<ArrivalFilePrecedent | null> => {
  const { where, handled } = pattern;
  if (handled.length !== 3) return null;
  const known = [...deps.knownDomains()];
  const rows: ArrivalMeasureFileRow[] = [];
  for (const { file_ref, read_as, floor, run_id } of handled) {
    const row = files.fileRow(read_as ?? file_ref);
    if (floor !== undefined || run_id === undefined || row === null || row.record_id !== file_ref || !sayable(row, where)
      || arrivalFileFloorOf(row, { ...files, mailRow: deps.mailRow }, known) !== undefined) return null;
    const now = arrivalFileWhereOf(row);
    if (now === undefined || arrivalFileKeyOf(now, row.hot_fields.filename, row.hot_fields.mime_type) !== pattern.key) return null;
    rows.push(row);
  }
  const newest = rows.at(-1)!;
  const name = arrivalFileNameOf(newest.hot_fields.filename)!;
  const type = name.extension ? undefined : String(newest.hot_fields.mime_type);
  if (type !== undefined && rows.some((row) => row.hot_fields.mime_type !== type)) return null;

  const runs = await arrivalRunsOf(deps, handled);
  const setting = runs === null ? null : fileEventSettingOf(runs.recipe);
  if (runs === null || setting === null) return null;
  for (const { handled: { file_ref }, snapshot } of runs.runs) {
    const ran = snapshot[setting];
    if (typeof ran !== 'string' || files.fileRow(ran)?.record_id !== file_ref) return null;
  }
  const filenameOf = (row: ArrivalMeasureFileRow): string => readable(row.hot_fields.filename);
  return {
    ...runs,
    setting,
    what: arrivalOfferFilesText(filenameOf(newest), 'folder' in where
      ? { folder: [where.folder, ...readable(pathOf(newest)).split('/').slice(0, -1)].join('/') } : where),
    name_shape: name.shape,
    files: rows.map((row) => ({ file_ref: row.record_id, filename: filenameOf(row), received_at: row.received_at })),
    start: {
      pattern: `data.file.${'folder' in where ? where.folder : 'received'}.file.created`,
      filter: {
        ...('folder' in where ? { [FILE_EVENT_FOLDER_SHAPE]: where.inside } : { 'record.origin': where.origin }),
        [FILE_EVENT_NAME_SHAPE]: name.shape,
        ...(type !== undefined ? { 'record.mime_type': type } : {}),
      },
    },
  };
};

// ── The rehearsal: past files, as each one's arrival announced it (§3.4) ─────────────────────────────────────

type How = ArrivalFileHandledHow | 'own' | 'left_alone';
const HOW_WORDS: Readonly<Record<How, string>> = {
  own: 'one of the three you ran it on',
  same: 'you ran it the same way',
  other: 'you handled it another way',
  refused: 'you refused what it asked',
  unclear: 'how your handling ended is not known',
  with_email: 'you handled it with its email',
  left_alone: 'you left it alone',
};
const FLOOR_WORDS: Readonly<Record<ArrivalFileFloor, string>> = {
  flagged: 'a virus scan flagged it',
  program: 'it is a program or a script',
  stranger_upload: 'someone sent it through a form',
  auth_failed: 'the sender of its email failed the sender check',
  lookalike: 'the sender of its email looks like someone you know',
};

/** The longest record id a rehearsed event takes: a folder file's holds its whole path. Nothing here reads it. */
const RECORD_ID_MAX = 200;

/** The three files handled, then others of their collection, newest first: the key's own and other kinds', each with
 *  what the owner did with it and whether the trigger is meant to start on it, as an email's rehearsal shows them. */
export const arrivalFileRehearsalOf = (
  deps: ArrivalFileOfferDeps, files: ArrivalFileSources,
  plan: { readonly pattern: ArrivalFilePattern; readonly what: string }, trigger: ArrivalOfferTrigger,
): RehearsalDocument => {
  const { pattern, what } = plan;
  const known = [...deps.knownDomains()];
  const own = new Set(pattern.handled.map(({ file_ref }) => file_ref));
  const how = new Map(pattern.others.map((other) => [other.file_ref, other.how] as const));
  /** When it came, as the owner would date it: a folder's file by its own date, an attachment by its email's. Past ones
   *  are all stored when their folder or mailbox is first read. */
  const cameAt = (row: ArrivalMeasureFileRow): number => {
    const { mtime } = row.hot_fields;
    if (pathOf(row) !== undefined) return typeof mtime === 'number' ? mtime : row.received_at;
    const email = attachmentEmailOf(row, files);
    return (email === undefined || email.slug === null ? undefined : deps.mailRow(email.slug, email.record_id)?.received_at) ?? row.received_at;
  };
  const scenarioOf = (row: ArrivalMeasureFileRow): ArrivalRehearsalScenario => {
    const handled: How = own.has(row.record_id) ? 'own' : how.get(row.record_id) ?? 'left_alone';
    const floor = handled === 'own' ? undefined : arrivalFileFloorOf(row, { ...files, mailRow: deps.mailRow }, known);
    const path = pathOf(row);
    const named = readable(path ?? row.hot_fields.filename);
    return {
      at: cameAt(row),
      name: `${named.length > 100 ? `…${named.slice(-99)}` : named} · ${HOW_WORDS[handled]}`
        + (floor === undefined ? '' : `, but ${FLOOR_WORDS[floor]}`),
      expected: floor === undefined && (handled === 'own' || handled === 'same') ? 'start' : 'skip',
      event: {
        platform: 'file', slug: row.slug, entity_type: 'file', event_kind: 'created',
        record_id: row.record_id.slice(0, RECORD_ID_MAX), at: row.received_at,
        record: { ...row.hot_fields, ...(row.hot_fields.origin === 'mail_attachment' ? { sent: row.sent === true } : {}),
          ...arrivalFileShapesOf({ ...row.hot_fields, ...(path !== undefined ? { path } : {}) }) },
      },
    };
  };
  const owns = pattern.handled.flatMap(({ file_ref, read_as }) => files.fileRow(read_as ?? file_ref) ?? []);
  const sameKey: ArrivalRehearsalScenario[] = [];
  const otherKeys: ArrivalRehearsalScenario[] = [];
  const perOtherKey = new Map<string, number>();
  const slug = 'folder' in pattern.where ? pattern.where.folder : 'received';
  let before: { received_at: number; record_id: string } | undefined;
  for (let read = 0; read < ARRIVAL_OFFER_REHEARSAL_SCAN;) {
    const page = files.fileRows(slug, { since: 0, limit: 50, ...(before !== undefined ? { before } : {}) });
    for (const row of page) {
      read++;
      const where = arrivalFileWhereOf(row);
      const key = where === undefined ? undefined : arrivalFileKeyOf(where, row.hot_fields.filename, row.hot_fields.mime_type);
      // No arrival, or no kind: neither the key's nor another's.
      if (own.has(row.record_id) || key === undefined) continue;
      if (key === pattern.key) { sameKey.push(scenarioOf(row)); continue; }
      const taken = perOtherKey.get(key) ?? 0;
      // The owner did the same for another kind: the trigger is not meant to start on it, nor to skip it.
      if (taken >= ARRIVAL_OFFER_REHEARSAL_PER_OTHER_KEY || how.get(row.record_id) === 'same') continue;
      perOtherKey.set(key, taken + 1);
      otherKeys.push(scenarioOf(row));
    }
    const tail = page.at(-1);
    if (page.length < 50 || tail === undefined) break;
    before = { received_at: tail.received_at, record_id: tail.record_id };
  }
  return arrivalRehearsalDocumentOf(`${what}: past files`, trigger, [
    ...owns.map(scenarioOf),
    ...sameKey.slice(0, ARRIVAL_OFFER_REHEARSAL_SAME_KEY),
    ...otherKeys.slice(0, ARRIVAL_OFFER_REHEARSAL_OTHER_KEYS),
  ], deps.timeZone);
};
