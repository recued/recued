import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RpcError, type RecordsDuplicateReview, type RecordsPackRef, type RecordsRelatedAddress, type RecordsRelatedCursor, type RecordsRelatedLinkRequest,
  type RecordsRelatedListRequest, type RecordsRelatedPage, type RecordsRelatedUnlinkRequest,
} from '@recued/contracts';
import { RECORDS_TRASH_TABLE } from './trash.js';

const TABLE = 'core_records_related_links';
const PAGE_SIZE = 30;
type AddressParts = [publisher: string, pack: string, entity: string, id: string, incarnation: string];
export interface RecordsRelatedLinkRow extends RecordsRelatedCursor {
  first_row: string;
  second_row: string;
}

const key = ({ owner, entity, id, expected_incarnation }: RecordsRelatedAddress): string =>
  JSON.stringify([owner.publisher, owner.pack_slug, entity, id, expected_incarnation] satisfies AddressParts);

const address = (value: string): RecordsRelatedAddress => {
  const [publisher, pack_slug, entity, id, expected_incarnation] = JSON.parse(value) as AddressParts;
  return { owner: { publisher, pack_slug }, entity, id, expected_incarnation };
};

export const createRecordsRelated = (db: Database.Database, deps: {
  read(row: RecordsRelatedAddress): { label: string } | null;
  now(): number;
}) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      link_id TEXT NOT NULL PRIMARY KEY,
      first_row TEXT NOT NULL,
      second_row TEXT NOT NULL,
      linked_at INTEGER NOT NULL,
      UNIQUE(first_row, second_row)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS core_records_related_first ON ${TABLE}(first_row, linked_at DESC, link_id DESC);
    CREATE INDEX IF NOT EXISTS core_records_related_second ON ${TABLE}(second_row, linked_at DESC, link_id DESC);
  `);
  const ensureLive = (row: RecordsRelatedAddress): void => {
    if (!deps.read(row)) throw new RpcError('resource_changed', 'A record was removed or replaced. Reopen Records and try again.', 409);
  };
  const findPair = db.prepare<[string, string], { link_id: string }>(
    `SELECT link_id FROM ${TABLE} WHERE first_row=? AND second_row=?`,
  );
  const insert = db.prepare(`INSERT INTO ${TABLE}(link_id,first_row,second_row,linked_at) VALUES (?,?,?,?)`);
  const remove = db.prepare(`DELETE FROM ${TABLE} WHERE link_id=? AND (first_row=? OR second_row=?)`);
  const forget = db.prepare(`DELETE FROM ${TABLE} WHERE first_row=? OR second_row=?`);
  const packMatch = (column: 'first_row' | 'second_row') =>
    `(json_extract(${column}, '$[0]')=? AND json_extract(${column}, '$[1]')=?)`;
  const forgetPack = db.prepare(`DELETE FROM ${TABLE} WHERE ${packMatch('first_row')} OR ${packMatch('second_row')}`);
  const listRows = db.prepare<[string, string, number | null, number | null, string, number], RecordsRelatedLinkRow>(`
    SELECT * FROM ${TABLE} WHERE (first_row=? OR second_row=?)
      AND (? IS NULL OR (linked_at, link_id) < (?,?))
    ORDER BY linked_at DESC, link_id DESC LIMIT ?
  `);

  const mergeRows = db.prepare<[string, string, string, string], RecordsRelatedLinkRow>(`
    SELECT * FROM ${TABLE} WHERE first_row IN (?,?) OR second_row IN (?,?) ORDER BY link_id LIMIT 251
  `);
  const readMergeLinks = (keeper: RecordsRelatedAddress, duplicate: RecordsRelatedAddress) => {
    const keep = key(keeper), remove = key(duplicate);
    const rows = mergeRows.all(keep, remove, keep, remove);
    if (rows.length > 250) throw new RpcError('bad_request', 'This pair has too many related links for one merge.', 400);
    return rows;
  };
  const planMerge = (keeper: RecordsRelatedAddress, duplicate: RecordsRelatedAddress) => {
    const keep = key(keeper), remove = key(duplicate);
    const before = readMergeLinks(keeper, duplicate);
    const keptLinks = new Set(before.flatMap(row => row.first_row === keep ? [row.second_row]
      : row.second_row === keep ? [row.first_row] : []));
    const links: RecordsDuplicateReview['links'] = [];
    const after = before.flatMap(row => {
      const other = row.first_row === remove ? row.second_row : row.second_row === remove ? row.first_row : undefined;
      if (other === undefined) return [row];
      const target = address(other);
      const disposition = other === keep ? 'between_duplicates' : keptLinks.has(other) ? 'combine' : 'move';
      links.push({ entity: target.entity, pack_slug: target.owner.pack_slug,
        label: deps.read(target)?.label ?? target.id, disposition });
      if (disposition !== 'move') return [];
      const [first_row, second_row] = keep < other ? [keep, other] : [other, keep];
      return [{ ...row, first_row, second_row }];
    });
    return { before, after, links };
  };
  const retargetMergeLinks = (before: readonly RecordsRelatedLinkRow[], after: readonly RecordsRelatedLinkRow[]) => {
    // Move the existing link IDs and timestamps. A shared endpoint keeps the
    // keeper's original link, while the receipt retains both preimages.
    const unchanged = new Set(after.flatMap(row => before.some(previous => previous.link_id === row.link_id
      && previous.first_row === row.first_row && previous.second_row === row.second_row)
      ? [row.link_id] : []));
    for (const row of before) if (!unchanged.has(row.link_id)) remove.run(row.link_id, row.first_row, row.second_row);
    for (const row of after) if (!unchanged.has(row.link_id)) insert.run(row.link_id, row.first_row, row.second_row, row.linked_at);
  };

  const list = db.transaction(({ row, before }: RecordsRelatedListRequest): RecordsRelatedPage => {
    ensureLive(row);
    const source = key(row);
    const rows = listRows.all(source, source, before?.linked_at ?? null, before?.linked_at ?? null, before?.link_id ?? '', PAGE_SIZE + 1);
    const links = rows.slice(0, PAGE_SIZE).map(({ first_row, second_row, linked_at, link_id }) => {
      const record = address(first_row === source ? second_row : first_row);
      const target = deps.read(record);
      return { link_id, linked_at, record, available: target !== null, label: target?.label ?? record.id };
    });
    const last = links.at(-1);
    return { links, ...(rows.length > PAGE_SIZE && last ? { next_cursor: { linked_at: last.linked_at, link_id: last.link_id } } : {}) };
  });
  const link = db.transaction(({ row, related }: RecordsRelatedLinkRequest): { link_id: string } => {
    ensureLive(row);
    ensureLive(related);
    const firstKey = key(row), secondKey = key(related);
    if (firstKey === secondKey) throw new RpcError('bad_request', 'Choose a different record to link.', 400);
    const [first, second] = firstKey < secondKey ? [firstKey, secondKey] : [secondKey, firstKey];
    const existing = findPair.get(first, second);
    if (existing) return existing;
    const link_id = randomUUID();
    insert.run(link_id, first, second, deps.now());
    return { link_id };
  });
  const unlink = db.transaction(({ row, link_id }: RecordsRelatedUnlinkRequest): { removed: boolean } => {
    ensureLive(row);
    const source = key(row);
    return { removed: remove.run(link_id, source, source).changes === 1 };
  });
  return {
    list: list.deferred, link: link.immediate, unlink: unlink.immediate, readMergeLinks, planMerge, retargetMergeLinks,
    forget(row: RecordsRelatedAddress) {
      const source = key(row);
      forget.run(source, source);
    },
    forgetNamespace({ publisher, pack_slug }: RecordsPackRef) {
      forgetPack.run(publisher, pack_slug, publisher, pack_slug);
    },
    trackDiscardedTrash() {
      // Trash keeps the same row identity. Purging or expiring its last
      // recoverable copy retires its links. Consumed restore receipts are empty.
      const discarded = 'json_array(OLD.publisher,OLD.pack_slug,OLD.entity,OLD.record_id,OLD.incarnation)';
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS core_records_related_trash_discard AFTER DELETE ON ${RECORDS_TRASH_TABLE}
          WHEN OLD.sealed_row IS NOT NULL
        BEGIN DELETE FROM ${TABLE} WHERE first_row=${discarded} OR second_row=${discarded}; END;
      `);
    },
  };
};
