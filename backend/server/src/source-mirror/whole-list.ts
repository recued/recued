/** D-437 — a vendor's whole list, however long, in one go. The gateway by itself follows the pages of a list to its 1,000th
 *  record. This is for a list that fits in memory, as an address book does; the copy of a CRM reads its lists part by part
 *  over several cycles (`canonical-crm-reconciler.ts`). */
import { PAGINATION_MAX_PAGES } from '@recued/contracts';
import { readsInParts } from '@recued/engine';

import {
  runSourceMirrorFetch,
  type SourceMirrorFetchDeps,
  type SourceMirrorFetchOutcome,
  type SourceMirrorFetchRequest,
} from './fetch.js';

/** All of it, or the failure of the part that failed. A list whose pack does not say how it goes on comes as it always did. */
export const fetchWholeList = async (
  deps: SourceMirrorFetchDeps, request: Omit<SourceMirrorFetchRequest, 'part'>,
): Promise<SourceMirrorFetchOutcome> => {
  if (!readsInParts(request.manifest, request.operationKey)) return runSourceMirrorFetch(deps, request);
  const records = new Map<string, Record<string, unknown>>();
  let pages = 0;
  let skipped_no_id = 0;
  for (let from = ''; ;) {
    // Sequential by construction: each part's place comes from the part before.
    // eslint-disable-next-line no-await-in-loop
    const got = await runSourceMirrorFetch(deps, { ...request, part: { from, pages: PAGINATION_MAX_PAGES } });
    if (!got.ok) return got;
    const known = records.size;
    for (const [id, record] of got.records) records.set(id, record);
    pages += got.pages ?? 1;
    skipped_no_id += got.skipped_no_id;
    // A list that goes on without bringing anything new would keep this from ever ending. It counts as not read to its end.
    if (typeof got.next !== 'string' || records.size === known) return { ...got, records, pages, skipped_no_id };
    from = got.next;
  }
};
