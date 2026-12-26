import type { Asset, AssetContributionKind, AssetEvidence, AssetFactSource, AssetPatch } from '@recued/contracts';
import type { RecordsRecordAddress } from '../data/records-navigation.js';
import { BODY_SIGNALS_RECORDS, assetFieldName, bodySignalsRow, readingDayDate, readingValueWords, sourceWords, type BodySignalsRow } from './reading-words.js';

/** D-325 §15.3 — where an asset's facts came from, in the owner's words. */

const FACT_MAPS = new Set(['dates', 'readings', 'observations', 'attributes', 'settings']);
const canonical = (value: unknown): string => JSON.stringify(value ?? null, (_key, inner: unknown) =>
  inner && typeof inner === 'object' && !Array.isArray(inner)
    ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b))) : inner);

/** An edit sends only what the owner changed. The store stamps every value it is
 * sent with the owner's source, so re-sending an untouched extracted date claimed
 * the owner typed it, and the owner's rank then refused the next extraction. */
export const changedAssetPatch = (patch: AssetPatch, own: Partial<Asset> | AssetPatch): AssetPatch => {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const before = (own as Record<string, unknown>)[key];
    if (FACT_MAPS.has(key) && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const prior = (before ?? {}) as Record<string, unknown>;
      const changed = Object.entries(value).filter(([field, next]) => canonical(next) !== canonical(prior[field]));
      if (changed.length) out[key] = Object.fromEntries(changed);
    } else if (canonical(value) !== canonical(before)) out[key] = value;
  }
  return out as AssetPatch;
};

/** The field a source stamp covers, for each fact the page lists. */
export const assetFactPath = (group: 'dates' | 'attributes' | 'settings' | 'core', name: string): string =>
  group === 'core' ? name : `${group}.${name}`;

const FROM: Record<AssetContributionKind, string> = {
  owner: 'Entered by you',
  confirmed_document: 'From a document you confirmed',
  observation: 'Reported by a device or recipe',
  extracted: 'Extracted from your data',
  ai_guess: 'An AI guess',
};
/** What can replace the value, which is what its rank means to the owner. */
const OUTRANKED_BY: Record<AssetContributionKind, string> = {
  owner: 'Nothing automatic replaces it.',
  confirmed_document: 'Only your own entry outranks it.',
  observation: 'A document you confirm or your own entry outranks it.',
  extracted: 'A device report, a document you confirm or your own entry outranks it.',
  ai_guess: 'Anything else outranks it.',
};
/** An owner-rank value the server stamped from the asset's type: an AI or a recipe
 * created the asset, and its type supplied its reminders and settings (D-325
 * §4.4). Only the server writes the owner rank with this ref. */
const fromType = (source: AssetFactSource): boolean => source.kind === 'owner' && source.ref.startsWith('type:');
/** A value an AI wrote down from a chat or from an AI app the owner connected. At the
 * owner's rank it is a reading the owner approved the write of (D-325, 2026-10-25), which
 * they did not type; only the server writes the owner rank with these refs. */
const fromAi = (source: AssetFactSource): string | null =>
  source.ref.startsWith('chat:') ? 'a chat' : source.ref.startsWith('mcp:') ? 'an AI app' : null;
const fromWords = (source: AssetFactSource): string => {
  if (source.ref.startsWith('reception:')) return 'From a request that came in';
  if (fromType(source)) return 'From its type';
  const ai = fromAi(source);
  if (ai && source.kind === 'owner') return `From ${ai}, approved by you`;
  if (ai && source.kind === 'extracted') return `From ${ai}`;
  return FROM[source.kind];
};
export const assetSourceWords = (source: AssetFactSource): { from: string; rank: string } => ({
  from: `${fromWords(source)}, ${new Date(source.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`,
  rank: OUTRANKED_BY[source.kind],
});

/** A short visible source keeps uncertainty explicit; the full precedence rule
 * stays available beside that same value. */
export const renderAssetSource = (host: HTMLElement, source: AssetFactSource, identity: string, name?: string) => {
  const words = assetSourceWords(source); const doc = host.ownerDocument;
  const details = doc.createElement('details'); details.className = 'yours-source'; details.dataset.yoursDisclosure = `source:${identity}`;
  const summary = doc.createElement('summary'); summary.textContent = `${name ? `${name} · ` : ''}${words.from}`; details.append(summary);
  const rank = doc.createElement('p'); rank.textContent = words.rank; details.append(rank); host.append(details);
};

const COLLECTION_WORDS: Record<string, string> = {
  'home-assistant': 'Home Assistant', file: 'Document', mail: 'Email', calendar: 'Calendar event', asset: 'Asset',
};
/** One line of evidence: where it is, and the value it showed. */
export const assetEvidenceText = (evidence: AssetEvidence): string => {
  const where = evidence.collection === 'file' ? COLLECTION_WORDS.file! : `${COLLECTION_WORDS[evidence.collection] ?? evidence.collection} · ${evidence.id}`;
  const field = evidence.field?.replace(/^(?:dates|readings|observations|attributes|settings)\./u, '').replaceAll('_', ' ');
  const value = evidence.value === undefined || evidence.value === null ? '' : String(evidence.value);
  return [where, field && value ? `${field}: ${value}` : field || value].filter(Boolean).join(' · ');
};

/** One line of what an observation rests on: an item the page opens itself, or a row in Records. */
export interface AssetEvidenceLine { text: string; item?: AssetEvidence; records?: RecordsRecordAddress }

/** §15.3 and D-339 — an observation's evidence as lines. A Body signals row is one line whatever
 *  fields its writer cited from it, in words, and opens in Records: "7 h 05 · Oura · Tue, Nov 17",
 *  its measure named only when the rows hold more than one ("Resting heart rate 58 bpm · …"). Its
 *  newest day's rows are `lines`, after any other items; the days before it, which a state's usual
 *  comes from, are `earlier`, newest first. Every other item is a line of its own, as
 *  `assetEvidenceText` writes it. `unitOf` gives a metric's unit, which a row's cited value leaves out. */
export const assetEvidenceLines = (evidence: readonly AssetEvidence[], unitOf: (metric: string) => string | undefined,
  now: Date): { lines: AssetEvidenceLine[]; earlier: AssetEvidenceLine[] } => {
  const lines: AssetEvidenceLine[] = [];
  const rows = new Map<string, { row: BodySignalsRow; value?: AssetEvidence['value']; at: number }>();
  evidence.forEach((item, at) => {
    const row = bodySignalsRow(item);
    if (!row) { lines.push({ text: assetEvidenceText(item), item }); return; }
    const kept = rows.get(row.id) ?? { row, at };
    if (item.field === 'value' && item.value !== undefined && item.value !== null) kept.value = item.value;
    rows.set(row.id, kept);
  });
  const sorted = [...rows.values()].sort((a, b) => b.row.day.localeCompare(a.row.day) || a.at - b.at);
  const named = new Set(sorted.map(kept => kept.row.metric)).size > 1;
  const line = ({ row, value }: { row: BodySignalsRow; value?: AssetEvidence['value'] }): AssetEvidenceLine => {
    const unit = unitOf(row.metric);
    const measure = [named ? assetFieldName(row.metric) : '',
      value === undefined ? '' : typeof value === 'number' && unit ? readingValueWords(value, unit) : String(value)].filter(Boolean).join(' ');
    return { text: [measure, sourceWords(row.source), readingDayDate(row.day, now)].filter(Boolean).join(' · '),
      records: { owner: { ...BODY_SIGNALS_RECORDS.owner }, entity: BODY_SIGNALS_RECORDS.entity, id: row.id } };
  };
  const newest = sorted[0]?.row.day;
  return { lines: [...lines, ...sorted.filter(kept => kept.row.day === newest).map(line)],
    earlier: sorted.filter(kept => kept.row.day !== newest).map(line) };
};
