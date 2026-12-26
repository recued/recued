/** 2026-12-25 — the rule and the card's rows for a write over a value changed since its automation last wrote it. What the
 *  automations do with it, on a composed server: `owner-change-kept-live.test.ts`, and for a calendar event
 *  `calendar-invites-pack-live.test.ts`. */

import type { AdmissionDecision } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { createAskCardDetailResolver } from '../ask-card-held-op-details.js';
import { heldCommitmentLabels } from '../held-record-labels.js';
import { askOverChangedValue, changedSinceWritten, createRecordNowReader, type RecordNow } from '../changed-since-written.js';

const USD = (amount: string) => ({ amount, currency: 'USD' });
const WRITTEN = { statement: 'Pay Acme (30.00 USD)', monetary_value: USD('30.00'), promised_for_at: Date.UTC(2027, 0, 14) };
const CALL = { id: 'c1', monetary_value: USD('40.00'), source_extension_blob: { written: { ...WRITTEN, monetary_value: USD('40.00') } } };
const now = (values: object, sends: object = CALL, written: object = WRITTEN): RecordNow =>
  ({ values: { ...WRITTEN, ...values }, sends: { ...sends }, written: { ...written } });
/** The reader as the server composes it, over one commitment, one booking and one calendar event. */
const read = createRecordNowReader(() => ({
  readCommitment: (id: string) => (id === 'c1' ? { id, statement: 'S', source_extension_blob: { written: WRITTEN } } : null),
  readBooking: (id: string) => (id === 'b1' ? { id, title: 'T' } : null),
}) as never, (slug, source_id) => (slug === 'local' && source_id === 'e1' ? { summary: 'Dentist', start_at: 12 } : undefined));

describe('changedSinceWritten', () => {
  it('names what the call would write over a change, and nothing it leaves alone', () => {
    expect(changedSinceWritten(now({ monetary_value: USD('35.00') }))).toEqual(['monetary_value']);
    expect(changedSinceWritten(now({ promised_for_at: 1 }))).toEqual([]);
    expect(changedSinceWritten(now({ promised_for_at: 1 }, { ...CALL, promised_for_at: undefined }))).toEqual([]);
  });

  it('counts no value that only looks changed, or already is what the call writes', () => {
    expect(changedSinceWritten(now({ monetary_value: { currency: 'USD', amount: '30.00' } }))).toEqual([]);
    expect(changedSinceWritten(now({ monetary_value: USD('40.00') }))).toEqual([]);
    // Not there, and not written: the same. An empty text is not there either.
    expect(changedSinceWritten(now({ promised_for_at: undefined }, { promised_for_at: 5 }, { promised_for_at: null }))).toEqual([]);
    expect(changedSinceWritten(now({ location: undefined }, { location: 'Room 5' }, { location: '' }))).toEqual([]);
    expect(changedSinceWritten(now({ location: 'Room 4' }, { location: 'Room 5' }, { location: '' }))).toEqual(['location']);
  });

  it('counts nothing on a record with no note', () => {
    expect(changedSinceWritten({ values: { monetary_value: USD('35.00') }, sends: CALL })).toEqual([]);
    expect(changedSinceWritten(undefined)).toEqual([]);
  });
});

describe('askOverChangedValue', () => {
  const mine = now({ monetary_value: USD('35.00') });
  const ask = (lift_reason?: 'review_commitment'): AdmissionDecision => ({ verdict: 'ask', risk_tier: 'write', detail: 'd',
    authorization_provenance: { pre_lift_approval: 'ask', ...(lift_reason !== undefined ? { lift_reason } : {}) } });

  it('asks every time over a changed value, admitted or already asking', () => {
    const detail = 'What it would replace was changed since this automation last wrote it, so it asks every time.';
    expect(askOverChangedValue(ask(), mine)).toMatchObject({ verdict: 'ask', risk_tier: 'write', detail,
      authorization_provenance: { pre_lift_approval: 'ask', lift_reason: 'changed_value' } });
    expect(askOverChangedValue({ verdict: 'admit' }, mine)).toMatchObject({ verdict: 'ask', risk_tier: 'write', detail,
      authorization_provenance: { pre_lift_approval: 'never', lift_reason: 'changed_value' } });
  });

  it('asks every time to add an event again that is no longer there', () => {
    const again = read('calendar-create', { slug: 'local', event: { summary: 'Dentist', start_at: 20 }, last_written: { summary: 'Dentist', start_at: 10 } });
    expect(askOverChangedValue({ verdict: 'admit' }, again)).toMatchObject({ verdict: 'ask',
      detail: 'This automation added it before and it is no longer on your calendar, so it asks every time.',
      authorization_provenance: { lift_reason: 'changed_value' } });
  });

  it('asks every time to close a commitment that was opened again, and not one that never was', () => {
    const closing = { id: 'c1', source_extension_blob: { written: {} } };
    const over = (lifecycle_state: string | undefined) => createRecordNowReader(() => ({
      readCommitment: () => ({ id: 'c1', lifecycle_state: 'pending', source_extension_blob: { written: { ...WRITTEN, ...(lifecycle_state !== undefined ? { lifecycle_state } : {}) } } }),
    }) as never, () => undefined);
    // Paid before and called off now, or the other way round, it was closed all the same.
    for (const [slug, before] of [['commitment-fulfill', 'fulfilled'], ['commitment-cancel', 'fulfilled'], ['core-commitment-cancel', 'cancelled']] as const) {
      expect(askOverChangedValue({ verdict: 'admit' }, over(before)(slug, closing))).toMatchObject({ verdict: 'ask',
        detail: 'It was opened again after this automation closed it, so it asks every time.', authorization_provenance: { lift_reason: 'changed_value' } });
    }
    expect(askOverChangedValue({ verdict: 'admit' }, over(undefined)('commitment-fulfill', closing))).toEqual({ verdict: 'admit' });
    // Another recipe's closing, or the owner's in Chat, brings no note.
    expect(askOverChangedValue({ verdict: 'admit' }, over('fulfilled')('commitment-fulfill', { id: 'c1' }))).toEqual({ verdict: 'admit' });
  });

  it('only ever tightens: a refusal, a review of its own and a call over nothing changed stay as they are', () => {
    const deny: AdmissionDecision = { verdict: 'deny', code: 'tool_not_in_contract', detail: 'no' };
    expect(askOverChangedValue(deny, mine)).toBe(deny);
    const review = ask('review_commitment');
    expect(askOverChangedValue(review, mine)).toBe(review);
    const plain = ask();
    expect(askOverChangedValue(plain, now({}))).toBe(plain);
    expect(askOverChangedValue(null, mine)).toBeNull();
  });
});

describe('createRecordNowReader', () => {
  it('reads the commitment or the booking an update names, and nothing for any other call', () => {
    const kept = { id: 'c1', source_extension_blob: { written: {} } };
    expect(read('commitment-update', kept)).toMatchObject({ values: { statement: 'S' }, sends: kept, written: WRITTEN });
    expect(read('booking-update', { id: 'b1' })).toEqual({ values: { id: 'b1', title: 'T' }, sends: { id: 'b1' } });
    expect(read('commitment-update', { ...kept, id: 'gone' })).toBeUndefined();
    expect(read('commitment-create', kept)).toBeUndefined();
    expect(read('commitment-update', {})).toBeUndefined();
    // A closing names no field of its own: what it writes is the state.
    expect(read('commitment-fulfill', kept)).toEqual({ values: { id: 'c1', statement: 'S', source_extension_blob: { written: WRITTEN } },
      sends: { lifecycle_state: 'fulfilled' }, closes: true, written: WRITTEN });
    expect(read('commitment-cancel', { id: 'c1' })).toMatchObject({ sends: { lifecycle_state: 'cancelled' }, closes: true });
    expect(read('commitment-cancel', { id: 'gone' })).toBeUndefined();
    expect(createRecordNowReader(() => undefined, () => undefined)('commitment-update', kept)).toBeUndefined();
  });

  it('holds only a call that keeps the note itself', () => {
    for (const sent of [{ id: 'c1' }, { id: 'c1', source_extension_blob: { kind: 'other' } }]) {
      expect(read('commitment-update', sent)).not.toHaveProperty('written');
    }
    expect(read('calendar-update', { slug: 'local', source_id: 'e1', patch: { start_at: 20 } })).toBeUndefined();
  });

  it("reads a calendar event with the note its update brings, and what the call would change of it", () => {
    const last_written = { start_at: 10 };
    expect(read('core-calendar-update', { slug: 'local', source_id: 'e1', patch: { start_at: 20 }, last_written }))
      .toEqual({ values: { summary: 'Dentist', start_at: 12 }, sends: { start_at: 20 }, written: last_written, inside: 'patch' });
    expect(read('calendar-update', { slug: 'local', source_id: 'gone', patch: { start_at: 20 }, last_written })).toBeUndefined();
    expect(read('calendar-update', { slug: 'local', source_id: 'e1', last_written })).toBeUndefined();
  });

  it('counts an event as taken off only where it was added before and not cancelled since', () => {
    const adds = (last_written: unknown) => read('calendar-create', { slug: 'local', event: { summary: 'Dentist' }, last_written });
    expect(adds({ summary: 'Dentist', status: 'confirmed' })).toEqual({ values: {}, sends: { summary: 'Dentist' },
      written: { summary: 'Dentist', status: 'confirmed' }, inside: 'event' });
    for (const none of [undefined, null, {}, { summary: 'Dentist', status: 'cancelled' }]) expect(adds(none)).toBeUndefined();
  });
});

const NOTES = 'The workflow’s own notes';

describe('the card of a held change', () => {
  const rows = (args: object, recordNow: RecordNow | undefined, slug = 'commitment-update', preflight_context: object = {}) => createAskCardDetailResolver({
    getCheckpoint: async () => ({ checkpoint_id: 'cp1', run_id: 'run1', gated_step_id: 'refreshed',
      step_state: { refreshed: { input: args } }, approved_target: { ingredient_slug: slug }, preflight_context } as never),
    getAnchor: async () => ({ commit_status: 'awaiting_approval', recipe_id: 'track-bill-from-mail' } as never),
    resolveArgEditSchema: () => ({ fields: [] }),
    timeZone: 'America/Los_Angeles',
    recordNow: () => recordNow,
  })({ ask_id: 'a1', handler_kind: 'gateway.preflight', handler_payload: { checkpoint_id: 'cp1' } } as never);

  it('says after each new value what the record holds now, and what the automation wrote when that was changed since', async () => {
    const sent = { ...CALL, statement: 'Pay Acme (40.00 USD)', promised_for_at: Date.UTC(2027, 0, 16) };
    const shown = await rows(sent, now({ monetary_value: USD('35.00'), promised_for_at: Date.UTC(2027, 0, 9) }, sent));
    expect(shown!.filter((row) => row.detail !== true && row.label !== 'id')).toEqual([
      { label: 'statement', value: 'Pay Acme (40.00 USD)' },
      { label: 'In Recued now', value: 'Pay Acme (30.00 USD)' },
      // A day, as its owner knows it: read in their zone it was the evening before.
      { label: 'due', value: 'Sat 16 Jan 2027' },
      { label: 'In Recued now', value: 'Sat 9 Jan 2027, changed since this automation wrote Thu 14 Jan 2027' },
      { label: 'amount', value: '40.00' },
      { label: 'In Recued now', value: '35.00, changed since this automation wrote 30.00' },
      // The currency stays what it is.
      { label: 'currency', value: 'USD' },
    ]);
  });

  it('says which record it is and where it holds nothing yet, and names no value the call does not send', async () => {
    const sent = { id: 'c1', statement: undefined, promised_for_at: Date.UTC(2027, 0, 16) };
    const shown = await rows(sent, { values: { statement: 'Pay Acme' }, sends: sent });
    expect(shown).toEqual([
      { label: 'commitment', value: 'Pay Acme' },
      { label: 'id', value: 'c1' },
      { label: 'due', value: 'Sat 16 Jan 2027' },
      { label: 'In Recued now', value: 'Not set' },
    ]);
  });

  it("keeps the record's side notes in one row under the technical bits, unless the call changes one", async () => {
    const kept = { kind: 'mail_fact', mail_slug: 'work' };
    const notes = (blob: object) => {
      const sent = { ...CALL, source_extension_blob: { ...blob, written: CALL.source_extension_blob.written } };
      return rows(sent, now({ source_extension_blob: { ...kept, written: WRITTEN } }, sent));
    };
    const blob = (shown: Awaited<ReturnType<typeof notes>>) => shown!.filter((row) => row.label === NOTES || row.label.startsWith('source_extension_blob'));
    expect(blob(await notes(kept))).toEqual([{ label: NOTES, detail: true,
      value: JSON.stringify({ ...kept, written: CALL.source_extension_blob.written }) }]);
    // One of them changed, or left out: each is a row in the open.
    expect(blob(await notes({ ...kept, mail_slug: 'home' }))).toContainEqual({ label: 'source_extension_blob.mail_slug', value: 'home' });
    expect(blob(await notes({ kind: 'mail_fact' }))).toContainEqual({ label: 'source_extension_blob.kind', value: 'mail_fact' });
  });

  it('2026-12-25 — keeps what a workflow notes on a record it makes in one row there too, unless an AI wrote it or it leaves Recued', async () => {
    const notes = { kind: 'mail_fact', fact_type: 'reservation', match_key: 'harbourhotel|h1234', mail_slug: 'work', authored_by_recipe_id: 'track-booking-from-mail' };
    const made = { title: 'Harbour Hotel stay (H-1234)', source_extension_blob: notes };
    const title = { label: 'title', value: made.title }, folded = { label: NOTES, detail: true, value: JSON.stringify(notes) };
    for (const slug of ['booking-create', 'task-create']) expect(await rows(made, undefined, slug), slug).toEqual([title, folded]);
    const open = Object.entries(notes).map(([key, value]) => ({ label: `source_extension_blob.${key}`, value }));
    const byAi = await rows(made, undefined, 'booking-create', { ai_written_args: ['source_extension_blob'] });
    expect(byAi!.map(({ label, value }) => ({ label, value }))).toEqual([title, ...open]);
    // A task for a list kept elsewhere, which the call names: what goes there is in the open.
    expect(await rows({ ...made, source_id: 'todoist-main' }, undefined, 'task-create')).toEqual(expect.arrayContaining(open));
  });

  it('names what a closing closes, says when that was opened again, and keeps its side notes under the technical bits', async () => {
    const blob = { kind: 'mail_fact', written: { ...WRITTEN, lifecycle_state: 'fulfilled' } };
    const closing = (lifecycle_state: string | undefined): RecordNow => ({ sends: { lifecycle_state: 'fulfilled' }, closes: true,
      values: { statement: 'Pay Acme', lifecycle_state: 'pending', source_extension_blob: { ...blob, written: WRITTEN } },
      written: { ...WRITTEN, ...(lifecycle_state !== undefined ? { lifecycle_state } : {}) } });
    const id = { label: 'id', value: 'c1' }, notes = { label: NOTES, detail: true, value: JSON.stringify(blob) };
    const sent = { id: 'c1', source_extension_blob: blob };
    expect(await rows(sent, closing(undefined), 'commitment-fulfill')).toEqual([{ label: 'commitment', value: 'Pay Acme' }, id, notes]);
    expect(await rows(sent, closing('fulfilled'), 'commitment-fulfill')).toEqual([{ label: 'commitment', value: 'Pay Acme' },
      { label: 'In Recued now', value: 'Open again, after this automation closed it' }, id, notes]);
  });

  it('says a code in words on both sides, so an unchanged one is no news', async () => {
    const value_labels = heldCommitmentLabels('commitment-update')!, sent = { id: 'c1', expiry_policy: 'strict_expire' };
    const against = async (expiry_policy: string) => (await rows(sent, { values: { statement: 'Pay Acme', expiry_policy }, sends: sent }, 'commitment-update', { value_labels }))!
      .filter((row) => !['commitment', 'id'].includes(row.label));
    const says = { label: 'after_the_due_day', value: 'Ends by itself' };
    expect(await against('strict_expire')).toEqual([says]);
    expect(await against('escalate_overdue')).toEqual([says, { label: 'In Recued now', value: 'Stays, as overdue' }]);
    // Only a commitment's: the same word in another action keeps its own meaning.
    expect(heldCommitmentLabels('booking-create')).toBeUndefined();
  });

  it('names a booking by the title it has now', async () => {
    const sent = { id: 'b1', lifecycle_state: 'cancelled' };
    expect((await rows(sent, { values: { title: 'Our hotel', lifecycle_state: 'confirmed' }, sends: sent }, 'booking-update'))!
      .filter((row) => row.label !== 'id')).toEqual([
      { label: 'booking', value: 'Our hotel' }, { label: 'status', value: 'cancelled' }, { label: 'In Recued now', value: 'confirmed' }]);
  });

  const MONDAY = Date.UTC(2027, 0, 4, 18), HOUR = 3_600_000;
  const DENTIST = { summary: 'Dentist', location: '', start_at: MONDAY, end_at: MONDAY + HOUR, status: 'confirmed' };
  const openRows = (shown: Awaited<ReturnType<typeof rows>>) => shown!.filter((row) => row.detail !== true && !['calendar', 'source_id', 'calendar_id'].includes(row.label));

  it("says after an event's new time what the calendar has now, and keeps the note it brings under the technical bits", async () => {
    const sent = { slug: 'local', source_id: 'e1', patch: { start_at: MONDAY + 24 * HOUR, location: 'Room 5' }, last_written: DENTIST };
    const shown = await rows(sent, { values: { ...DENTIST, start_at: MONDAY + 2 * HOUR, location: undefined }, sends: sent.patch, written: DENTIST, inside: 'patch' }, 'calendar-update');
    expect(openRows(shown)).toEqual([
      { label: 'new_start', value: '05 Jan 2027, 10:00 GMT-8' },
      { label: 'In your calendar now', value: '04 Jan 2027, 12:00 GMT-8, changed since this automation wrote 04 Jan 2027, 10:00 GMT-8' },
      { label: 'new_location', value: 'Room 5' },
      { label: 'In your calendar now', value: 'Not set' },
    ]);
    expect(shown!.filter((row) => row.label === NOTES)).toEqual([{ label: NOTES, value: JSON.stringify(DENTIST), detail: true }]);
  });

  it('says of an event to add again what it was added with before, where that differs', async () => {
    const sent = { slug: 'local', calendar_id: 'local', event: { ...DENTIST, start_at: MONDAY + 24 * HOUR, end_at: MONDAY + 25 * HOUR }, last_written: DENTIST };
    const shown = await rows(sent, { values: {}, sends: sent.event, written: DENTIST, inside: 'event' }, 'calendar-create');
    expect(openRows(shown).filter((row) => row.label === 'When it was added before').map((row) => row.value))
      .toEqual(['04 Jan 2027, 10:00 GMT-8', '04 Jan 2027, 11:00 GMT-8']);
    // Added for the first time: nothing to compare, and no open row of an empty note.
    const first = await rows({ ...sent, last_written: {} }, undefined, 'calendar-create');
    expect(openRows(first).filter((row) => /written|before/i.test(row.label))).toEqual([]);
  });

  it('reads as before for a record that is gone', async () => {
    expect(await rows({ id: 'c1', statement: 'Pay Acme' }, undefined)).toEqual([
      { label: 'statement', value: 'Pay Acme' }, { label: 'id', value: 'c1' }]);
  });
});
