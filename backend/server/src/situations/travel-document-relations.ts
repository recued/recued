import { assetDateAt, calendarDayMs, shiftAssetDate, type SituationFact, type SituationItem, type SituationQuery, type SituationRef, type TravelValidityRule, type TripDetails } from '@recued/contracts';
import { withDaysInWords } from './day-words.js';
import type { SituationReadContext } from './query.js';

/** The records whose travellers the owner can name (the trip store's subjects). */
const TRIP_SUBJECTS = new Set(['booking', 'mail_fact', 'calendar']);

/** Whether a reader is told a trip's travellers are not recorded: one asking about
 *  it, the chat or an AI app (`tool`, and the chat's own `prefetch`). Today, the
 *  digest and a push leave that to the one private "Who is travelling?" question. */
export const asksWhoTravels = (query: Pick<SituationQuery, 'surface'>): boolean =>
  ['tool', 'prefetch'].includes(query.surface ?? 'tool');

/** "No passport on file" is a claim about every travel document, so it needs a
 * reader that sees them all: the owner or an all-sphere contract granted the
 * asset source. Any other reader sees only the documents it was admitted. */
export const travelDocumentsVisible = (context: SituationReadContext, asset: { verb_op: string; collection: string } | undefined): boolean =>
  (context.owner || context.all_spheres === true) && asset !== undefined
  && context.grants.isVerbOpGranted(asset.verb_op) && context.grants.isCollectionReadGranted(asset.collection);

/** A check names this many of its traveller's visas and counts the rest. */
const VISAS_NAMED = 5;
/** The traveller's visas, as their owner recorded them, latest expiry first. */
const visasOnFile = (visas: readonly SituationFact[]): string => {
  if (!visas.length) return '';
  const named = visas.map(fact => fact.visa!)
    .sort((a, b) => (b.expires_on ?? '').localeCompare(a.expires_on ?? '') || a.name.localeCompare(b.name)).slice(0, VISAS_NAMED)
    .map(visa => {
      const recorded = [...(visa.valid_for ? [`valid for ${visa.valid_for}`] : []), ...(visa.expires_on ? [`expires ${visa.expires_on}`] : [])];
      return recorded.length ? `${visa.name} (${recorded.join(', ')})` : visa.name;
    });
  return ` · visas on file: ${named.join('; ')}${visas.length > named.length ? `; and ${visas.length - named.length} more` : ''}`;
};

const NO_RULE_VERDICT = 'Entry validity needs checking: no applicable short-stay rule';
/** A check that could not be made is brought up this long before the trip. */
const OPEN_CHECK_MONTHS = 3;
/** When a check is the owner's to act on. A passport that fails: from the moment it is known, since a new one takes
 *  weeks and a booking may still be changed. One that could not be checked: from three months before the trip, so a
 *  trip a year away does not sit in Today for a year. Both stood at the first day of the trip until 2026-12-24, so
 *  Today showed a passport too old for the trip six days before the flight. */
const actFrom = (entry: string, knownAt: number, fails: boolean): number => fails ? knownAt
  : Math.max(knownAt, calendarDayMs(shiftAssetDate(entry, { amount: OPEN_CHECK_MONTHS, unit: 'months' }, -1))!);

/** Table arithmetic only. The table belongs to an installed pack, with
 * jurisdiction and applicability explicitly recorded beside its source. */
export const relateTravelDocuments = (facts: readonly SituationFact[], rules: readonly TravelValidityRule[], timeZone: string,
  documentsVisible = false, askWhoTravels = false): SituationFact[] => {
  const documents = [...new Map(facts.filter(fact => fact.travel_document).map(fact => [fact.ref.id, fact])).values()];
  const visas = [...new Map(facts.filter(fact => fact.visa).map(fact => [fact.ref.id, fact])).values()];
  const result: SituationFact[] = [];
  for (const tripFact of facts) {
    const trip = tripFact.trip; if (!trip || !tripFact.when) continue;
    const entry = trip.entry_on ?? assetDateAt(tripFact.when.from, timeZone);
    const exit = trip.exit_on ?? assetDateAt(tripFact.when.to, timeZone);
    // Each item about the trip carries the days it is checked against, the trip's first and
    // last, as the owner or its booking gave them. Its window is epoch ms, and a run that saw
    // only that and the first day said "November 14–23" for November 14–21 (2026-10-25).
    const days: TripDetails = { subject: trip.subject, travellers: [], entry_on: entry, exit_on: exit,
      ...(trip.destination_country ? { destination_country: trip.destination_country } : {}),
      ...(trip.special_entry_status ? { special_entry_status: true } : {}) };
    if (!trip.travellers.length) {
      // One private proposal asks the owner who is travelling, and no holder is
      // fabricated. A reader asking about the trip is told nothing was checked, or it
      // reads the missing check as a pass: on a trip with no travellers named, 2 of 6
      // answers said "the family is ready" (live family-trip run, 2026-10-25).
      if (askWhoTravels && documentsVisible && TRIP_SUBJECTS.has(tripFact.ref.collection)) {
        result.push({ ...tripFact, ref: { ...tripFact.ref, field: 'trip_travellers' }, kind: 'travel_validity',
          title: `${tripFact.title} · who is travelling is not recorded, so no traveller's passport was checked; ask who is travelling`,
          related: [tripFact.ref], subjects: [tripFact.ref], people: [], when: tripFact.when, when_day: entry,
          act_by: calendarDayMs(entry)!, valid_until: tripFact.when.to, missing: true, basis: 'derived', consequence: 'routine',
          evidence: [...tripFact.evidence], updated_at: tripFact.updated_at,
          represents: undefined, travel_document: undefined, trip: days });
      }
      continue;
    }
    for (const holder of trip.travellers) {
      const held = documents.filter(fact => fact.travel_document!.holder === holder);
      // The traveller's visas go with each check of theirs, tied to a passport or not.
      // Whether one covers this trip is the reader's call, so the check names each
      // with what its owner recorded and cites it (the owner, 2026-10-23).
      const theirs = visas.filter(fact => fact.people.includes(holder));
      const onFile = visasOnFile(theirs);
      const cited = theirs.map(fact => ({ collection: fact.ref.collection, id: fact.ref.id }));
      // §6.3 — each traveller's own document decides. A traveller with none on
      // file is asked about where the table covers the destination, never skipped;
      // without a document there is no nationality to rule them out.
      // A check names its traveller as its person (`people`), never in its title: the
      // holder is a contact id, which an owner cannot read and the egress aliases
      // only where it stands as a person.
      if (!held.length) {
        if (!documentsVisible || !rules.some(row => row.destination_countries.includes(trip.destination_country ?? ''))) continue;
        result.push({ ...tripFact, ref: { ...tripFact.ref, field: `trip_document:${holder}` }, kind: 'travel_validity',
          title: `${tripFact.title} · a traveller has no passport on file; check whether this trip needs one${onFile}`,
          related: [tripFact.ref], subjects: [tripFact.ref], people: [holder], when: tripFact.when, when_day: entry,
          act_by: actFrom(entry, tripFact.updated_at, false), valid_until: tripFact.when.to, missing: true, basis: 'derived', consequence: 'routine',
          evidence: [...tripFact.evidence, ...cited], updated_at: Math.max(tripFact.updated_at, ...theirs.map(fact => fact.updated_at)),
          represents: undefined, travel_document: undefined, trip: days });
        continue;
      }
      // A citizen going home, or a national every table covering the destination
      // exempts, has nothing to check, whatever other passport they also hold.
      const destination = trip.destination_country ?? '';
      const covering = rules.filter(row => row.destination_countries.includes(destination));
      if (held.some(fact => {
        const nationality = fact.travel_document!.nationality;
        return nationality !== undefined && (nationality === destination
          || covering.length > 0 && covering.every(row => row.except_nationalities.includes(nationality)));
      })) continue;
      for (const document of held) {
        const data = document.travel_document!;
        const rule = covering.find(row => data.nationality !== undefined && !row.except_nationalities.includes(data.nationality));
        let verdict: string;
        let missing = false;
        let floor = false;
        if (!rule || trip.special_entry_status) { verdict = NO_RULE_VERDICT; missing = true; }
        else {
          const minimum = shiftAssetDate(exit, { amount: rule.months_after_exit, unit: 'months' });
          const issueBoundary = shiftAssetDate(entry, { amount: rule.issued_within_years * 12, unit: 'months' }, -1);
          const problems: string[] = [];
          if (!data.expires_on) { problems.push('expiry date unknown'); missing = true; }
          else if (data.expires_on < minimum) { problems.push(`expires ${data.expires_on}; needs at least ${minimum}`); floor = true; }
          if (!data.issued_on) { problems.push('issue date unknown'); missing = true; }
          else if (data.issued_on <= issueBoundary) { problems.push(`issued ${data.issued_on}; needs one issued after ${issueBoundary}`); floor = true; }
          else if (data.issued_on > entry) { problems.push(`issued ${data.issued_on}; the trip starts on ${entry}`); floor = true; }
          verdict = `${problems.length ? problems.join('; ') : `Date requirements met: expires ${data.expires_on}, issued ${data.issued_on}`} · ${rule.label}, verified as of ${rule.verified_as_of} · ${rule.source_url}`;
        }
        result.push({ ...document, ref: { ...document.ref, field: `trip_validity:${tripFact.ref.collection}:${tripFact.ref.id}` }, kind: 'travel_validity', title: `${document.title} · ${verdict}${onFile}`,
          related: [tripFact.ref], subjects: [tripFact.ref, { collection: document.ref.collection, id: document.ref.id }], people: [holder],
          when: tripFact.when, when_day: entry,
          act_by: floor || missing ? actFrom(entry, Math.max(document.updated_at, tripFact.updated_at), floor) : undefined,
          valid_until: tripFact.when.to, missing, basis: 'derived', consequence: floor ? 'floor' : 'routine',
          evidence: [...document.evidence, ...tripFact.evidence, ...cited],
          updated_at: Math.max(document.updated_at, tripFact.updated_at, ...theirs.map(fact => fact.updated_at)),
          // A computed validity check is distinct from the renewal obligation.
          // Keeping its represents pointer would collapse the verdict into the
          // canonical commitment and discard the validity text entirely.
          represents: undefined, travel_document: undefined, trip: days });
      }
    }
  }
  return result;
};

/** Whether an item is a check of a traveller's passport for the trip `subject` names. */
export const isTripCheckOf = (item: Pick<SituationItem, 'kind' | 'ref'>, subject: SituationRef): boolean => item.kind === 'travel_validity'
  && (item.ref.field === `trip_validity:${subject.collection}:${subject.id}`
    || item.ref.collection === subject.collection && item.ref.id === subject.id && item.ref.field?.startsWith('trip_document:') === true);

/** What the checks of a trip just saved say, for the answer to "Save and check" (2026-12-24): the owner is there to
 *  read it. What fails comes first. `covered` is whether an installed rule covers the destination, `documentName` a
 *  passport's name as it opens its check's title, and `personName` a traveller's. */
export const tripCheckAnswer = (checks: readonly SituationItem[], input: {
  covered: boolean; documentName(id: string): string | undefined; personName(id: string): string;
}): string => {
  if (!checks.length) return input.covered ? 'No passport here needs a check for this trip.'
    : 'Recued has no passport rule for this country, so nothing was checked.';
  const said = [...checks].sort((a, b) => Number(b.consequence === 'floor') - Number(a.consequence === 'floor')
    || Number(b.reasons.includes('missing')) - Number(a.reasons.includes('missing'))).map(check => {
    const fails = check.consequence === 'floor'; const open = !fails && check.reasons.includes('missing');
    const name = check.ref.collection === 'asset' ? input.documentName(check.ref.id) : undefined;
    if (name === undefined) return `${input.personName(check.who.value?.[0] ?? '')} has no passport on file. Check whether this trip needs one.`;
    // The verdict alone, after the passport's name ("Renew · Robin’s passport · …" when it is due for renewal too): the
    // rule behind it and its source stay with the check itself, in Today.
    const title = check.what.value ?? ''; const named = title.indexOf(`${name} · `);
    const verdict = title.slice(named < 0 ? 0 : named + name.length + 3).split(' · ')[0]!;
    return fails ? `${name} does not fit this trip: ${withDaysInWords(verdict)}.`
      : !open ? `${name} fits this trip’s dates.`
      : verdict === NO_RULE_VERDICT ? `${name} was not checked: Recued has no rule that fits this passport and this trip.`
      : `${name} could not be checked: ${verdict}.`;
  });
  return [...new Set(said), ...(checks.some(check => check.consequence === 'floor') ? ['Today lists it until the passport or the trip changes.'] : [])].join(' ');
};
