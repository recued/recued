import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CollectionRecord, SourceRegistration, WorkEntity, ProactiveToday, SituationCluster } from '@recued/contracts';
import { loadToday, renderToday, TODAY_CREATE_ACTION, todayWindow } from '../data/today-view.js';
import type { TodaySnapshot } from '../data/today-view.js';
import type { BootstrapDataRouteOptions } from '../data/bootstrap-data-route.js';

const now = new Date(2026, 8, 8, 12).getTime();
const hour = 3_600_000;
const { tomorrow, before } = todayWindow(now);
const source: SourceRegistration = { id: 'recued.task', top_tier_kind: 'task', source_kind: 'builtin',
  source_label: 'My tasks', write_capable: true, registered_at: 1 };
const identity = { source_id: source.id, sync_state: 'live', conflict_policy: 'source_wins', last_seen_at: now,
  created_at: now, updated_at: now } as const;
const task = (id: string, due_at: number | undefined, done = false): WorkEntity => ({ ...identity,
  _kind: 'task', id, title: id, done, blocks_task_ids: [], ...(due_at === undefined ? {} : { due_at }) });
const commitment = (id: string, promised_for_at: number, lifecycle_state: 'pending' | 'fulfilled' | 'cancelled' | 'expired' = 'pending'): WorkEntity => ({
  ...identity, source_id: 'recued.commitment', _kind: 'commitment', id, statement: id, promised_for_at,
  promised_at: now, direction: 'outbound', lifecycle_state, due_status: 'not_due', expiry_policy: 'escalate_overdue',
  state_changed_at: now, lifecycle_changed_at: now, due_status_changed_at: now, derivation: 'user_declared',
  blocks_task_ids: [], blocks_project_ids: [],
});
const event = (id: string, start_at: number, end_at: number, status = 'confirmed'): CollectionRecord => ({
  record_id: id, source_id: id, received_at: 1, modified_at: 1, size_bytes: 0,
  hot_fields: { summary: id, start_at, end_at, status },
});
const instances = [{ platform: 'calendar', slug: 'work', adapter_type: 'gcal',
  caps: { read: 'yes', list_calendars: 'yes', create_event: 'yes', update_event: 'yes', delete_event: 'yes',
    rsvp: 'yes', search: 'local', watch: 'poll', auth: 'oauth', recurrence: 'server' },
  auth_state: 'healthy', last_synced_at: now }] as const;
const fresh = { last_success_at: now, age_ms: 0, pending: 0, degraded: false, stale: false };
const readers = (entities: WorkEntity[] = [], records: CollectionRecord[] = []): Parameters<typeof loadToday>[0] => ({
  workEntitySourceListCaller: async () => ({ sources: [source, { ...source, id: 'recued.commitment', top_tier_kind: 'commitment' }] }),
  workEntityListCaller: async ({ kind, offset = 0, limit = 100 }) => {
    const rows = entities.filter((entity) => entity._kind === kind);
    return { entities: rows.slice(offset, offset + limit), total: rows.length };
  },
  collectionListInstancesCaller: async () => ({ instances: [...instances] }),
  collectionListCaller: async ({ offset = 0, limit = 100, filters }) => {
    const rows = records.filter((record) => filters?.is_all_day === undefined
      || filters.is_all_day === (record.hot_fields.is_all_day === true || record.hot_fields.is_all_day === 1));
    return { records: rows.slice(offset, offset + limit), source_freshness: fresh };
  },
});

/** A cluster's items as the page writes them; there is no DOM here. */
const clusterRows = (html: string, id: string) => {
  const list = html.slice(html.indexOf(`data-today-cluster="${id}"`)); const body = list.slice(0, list.indexOf('</ul>'));
  return body.split('<li>').slice(1).map(row => ({ reasons: /data-today-reasons>([^<]*)</u.exec(row)?.[1],
    values: [...row.matchAll(/<dd data-today-verdict="([^"]*)">([^<]*)<\/dd>/gu)].map(([, verdict, text]) => `${text} [${verdict}]`),
    links: [...(/<div>Sources: (.*?)<\/div>/su.exec(row)?.[1] ?? '').matchAll(/<a href="([^"]*)">([^<]*)<\/a>/gu)].map(([, href, text]) => [text, href]) }));
};
const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
afterEach(() => vi.restoreAllMocks());
describe('D-340 states at the top of Today', () => {
  const dim = <T>(value: T | null, verdict: 'match' | 'unknown') => ({ value, verdict, basis: 'declared' as const, evidence: [] });
  const state: SituationCluster['items'][number] = { ref: { collection: 'asset', id: 'body', field: 'rules.short_sleep' }, kind: 'asset_state',
    what: dim('Short night · Body', 'match'), when: dim({ from: now - 5 * hour, to: tomorrow }, 'match'), where: dim(null, 'unknown'), who: dim(null, 'unknown'),
    reasons: ['holds'], basis: 'declared', evidence: [], consequence: 'routine', updated_at: now };
  const lasting = { ...state, ref: { collection: 'asset', id: 'ring', field: 'rules.worn' }, what: dim('Ring worn · Ring', 'match'),
    when: dim({ from: now - hour, to: 8.64e15 }, 'match') };
  const visit: SituationCluster['items'][number] = { ref: { collection: 'calendar', id: 'work:visit' }, kind: 'calendar', what: dim('Physio', 'match'),
    when: dim({ from: tomorrow + hour, to: tomorrow + 2 * hour }, 'match'), where: dim(null, 'unknown'), who: dim(null, 'unknown'),
    reasons: ['due'], basis: 'declared', evidence: [], consequence: 'routine', updated_at: now };
  const load = (clusters: SituationCluster[]) => loadToday({ ...readers([], [event('visit', tomorrow + hour, tomorrow + 2 * hour)]),
    proactiveTodayCaller: async () => ({ situations: { clusters, omitted: 0, ambiguous: [] }, occurrences: [], proposal_count: 0, newest_proposal: null,
      unmatched_replies: [], phone_ready: true }) }, now);

  it('lifts a state out of its cluster to the top band, with its until, and keeps the rest of the cluster', async () => {
    const snapshot = await load([
      { id: 'body', subjects: [], span: { from: now - 5 * hour, to: tomorrow }, omitted: 0, items: [state] },
      { id: 'week', subjects: [], span: { from: now - hour, to: tomorrow + 2 * hour }, omitted: 0, items: [lasting, visit] },
    ]);
    const held = snapshot.items.filter(item => item.group === 'holds');
    expect(held).toMatchObject([{ title: 'Short night · Body', until: tomorrow, href: '#yours/asset/body' }, { title: 'Ring worn · Ring' }]);
    // A state that holds until cleared has no until to show.
    expect(held[1]).not.toHaveProperty('until');
    const rest = snapshot.items.find(item => item.cluster?.id === 'week');
    expect(rest?.cluster?.items.map(item => item.kind)).toEqual(['calendar']);
    const html = renderToday(snapshot, false, 'data-action');
    expect(html.indexOf('data-today-states')).toBeGreaterThan(-1);
    expect(html.indexOf('data-today-states')).toBeLessThan(html.indexOf('data-today-group="overdue"'));
    expect(html).toContain(`until <time datetime="${new Date(tomorrow).toISOString()}">`);
    // No state appears again inside a group.
    expect(html.slice(html.indexOf('data-today-group="overdue"'))).not.toContain('Short night');
  });
  it('draws no band when nothing holds', async () => {
    const snapshot = await load([{ id: 'week', subjects: [], span: { from: tomorrow + hour, to: tomorrow + 2 * hour }, omitted: 0, items: [visit] }]);
    expect(renderToday(snapshot, false, 'data-action')).not.toContain('data-today-states');
  });
});
describe('D-340 slice 4 — the day\'s AI suggestions at the top of Today', () => {
  const state: SituationCluster['items'][number] = { ref: { collection: 'asset', id: 'body', field: 'rules.short_sleep' }, kind: 'asset_state',
    what: { value: 'Short night · Body', verdict: 'match', basis: 'declared', evidence: [] }, when: { value: { from: now - hour, to: tomorrow }, verdict: 'match', basis: 'declared', evidence: [] },
    where: { value: null, verdict: 'unknown', basis: 'declared', evidence: [] }, who: { value: null, verdict: 'unknown', basis: 'declared', evidence: [] },
    reasons: ['holds'], basis: 'declared', evidence: [], consequence: 'routine', updated_at: now };
  const load = (suggestions?: ProactiveToday['suggestions']) => loadToday({ ...readers([task('t1', now + hour)]),
    proactiveTodayCaller: async () => ({ situations: { clusters: [{ id: 'body', subjects: [], span: { from: now - hour, to: tomorrow }, omitted: 0, items: [state] }],
      omitted: 0, ambiguous: [] }, occurrences: [], proposal_count: 0, newest_proposal: null, unmatched_replies: [], phone_ready: true,
      ...(suggestions ? { suggestions } : {}) }) }, now);

  it('draws them above due work and what holds, with "Talk it over" opening their conversation', async () => {
    const html = renderToday(await load({ text: 'Leave at 06:40 <early>.\nBring the gym bag.', session_id: 'agenda suggestions/1', day: '2026-09-08' }), false, 'data-action');
    const block = html.slice(html.indexOf('data-today-suggestions'), html.indexOf('</section>', html.indexOf('data-today-suggestions')));
    expect(block).toContain('<h3 id="today-suggestions-title">Suggestions</h3>');
    expect(block).toContain('Leave at 06:40 &lt;early&gt;.\nBring the gym bag.');
    expect(block).toContain('<a href="#chat/session/agenda%20suggestions%2F1" data-today-suggestions-talk>Talk it over</a>');
    expect(html.indexOf('data-today-suggestions')).toBeLessThan(html.indexOf('data-today-item="task:t1"'));
    expect(html.indexOf('data-today-suggestions')).toBeLessThan(html.indexOf('data-today-states'));
  });

  it('draws nothing before they finish, or from a server before them', async () => {
    const html = renderToday(await load(), false, 'data-action');
    expect(html).not.toContain('data-today-suggestions');
    expect(html).toContain('data-today-states');
  });
});
describe('Today projection', () => {
  it('moves reminded canonical occurrences into Coming up, omits questions, and names the asset without copying its lifecycle', async () => {
    const due = commitment('renew', before + 30 * 86_400_000);
    const waiting = commitment('waiting', before + 40 * 86_400_000);
    const question = commitment('last-done-question', now);
    const proactive: ProactiveToday = { situations: { clusters: [], omitted: 0, ambiguous: [] },
      occurrences: [due, waiting, question].map((entity, i) => ({ id: `occ-${i}`, asset_id: 'passport', asset_name: 'Ana’s passport',
        question: i === 2, reminders_started: i !== 1, commitment: entity as Extract<WorkEntity, { _kind: 'commitment' }> })),
      proposal_count: 2, newest_proposal: { id: 'p1', title: 'LG television' }, unmatched_replies: [{ id: 'u1', text: 'done', reason: 'no_item_number', created_at: now }], phone_ready: false };
    const snapshot = await loadToday({ ...readers([due, waiting, question]), proactiveTodayCaller: async () => proactive }, now);
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.items[0]).toMatchObject({ group: 'coming_up', commitmentId: 'renew', href: '#yours/asset/passport' });
    const html = renderToday(snapshot, false, 'data-action', false, false, { canComplete: false, canReschedule: false, edit: null, notice: null, canCloseCommitment: true });
    expect(html).toContain('Coming up'); expect(html).toContain('Mark fulfilled renew · Ana’s passport'); expect(html).not.toContain('last-done-question');
    expect(html).toContain('2 proposals and questions wait'); expect(html).toContain('LG television'); expect(html).toContain('Unmatched replies'); expect(html).toContain('#connections');
  });
  it('offers acknowledgement for renewals and omits acknowledged items until their next reminder', async () => {
    const coming = commitment('renew', before + 30 * 86_400_000); const near = commitment('renew-near', now + 3_600_000);
    const occurrence = (entity: WorkEntity, patch: Partial<ProactiveToday['occurrences'][number]>): ProactiveToday['occurrences'][number] => ({ id: `occ-${entity.id}`,
      asset_id: 'passport', asset_name: 'Ana’s passport', question: false, reminders_started: true, commitment: entity as Extract<WorkEntity, { _kind: 'commitment' }>, ...patch });
    const proactive = (occurrences: ProactiveToday['occurrences']): ProactiveToday => ({ situations: { clusters: [], omitted: 0, ambiguous: [] }, occurrences,
      proposal_count: 0, newest_proposal: null, unmatched_replies: [], phone_ready: true });
    const renewal = { field: 'expires_on', current: '2027-04-17' };
    const shown = await loadToday({ ...readers([coming, near]), proactiveTodayCaller: async () => proactive([occurrence(coming, { renewal }), occurrence(near, { renewal })]) }, now);
    expect(shown.items.map(item => [item.commitmentId, item.renewalOccurrenceId])).toEqual([['renew-near', 'occ-renew-near'], ['renew', 'occ-renew']]);
    const actions = { canComplete: false, canReschedule: false, edit: null, notice: null, canCloseCommitment: true };
    expect(renderToday(shown, false, 'data-action', false, false, { ...actions, canAcknowledgeRenewal: true }))
      .toContain('aria-label="Acknowledge renew · Ana’s passport"');
    expect(renderToday(shown, false, 'data-action', false, false, actions))
      .toContain('aria-label="Mark fulfilled renew · Ana’s passport"');
    // Acknowledged, both leave Today: the one Coming up, and the one due within the window.
    const quiet = await loadToday({ ...readers([coming, near]), proactiveTodayCaller: async () => proactive([
      occurrence(coming, { renewal, acknowledged: true }), occurrence(near, { renewal, acknowledged: true })]) }, now);
    expect(quiet.items).toEqual([]);
  });
  it('attaches a shared cluster to its actual calendar row and renders near misses and source links', async () => {
    const evidence = [{ collection: 'asset', id: 'passport' }];
    const dimension = <T>(value: T | null, verdict: 'match' | 'outside' | 'unknown') => ({ value, verdict, basis: 'declared' as const, evidence });
    const cluster: SituationCluster = { id: 'trip', subjects: [], span: { from: tomorrow, to: tomorrow + hour }, omitted: 0, items: [{ ref: { collection: 'calendar', id: 'work:trip' }, kind: 'calendar',
      what: dimension('Lisbon trip', 'match'), when: dimension({ from: tomorrow, to: tomorrow + hour }, 'match'), where: dimension({ key: 'lisbon', name: 'Lisbon' }, 'match'), who: dimension(['contact-ana'], 'match'),
      reasons: ['due'], basis: 'declared', evidence: [], consequence: 'routine', updated_at: now }, { ref: { collection: 'asset', id: 'passport' }, kind: 'asset_rule',
      what: dimension('Renew passport', 'outside'), when: dimension({ from: before + 30 * 86_400_000, to: before + 30 * 86_400_000 }, 'outside'), where: dimension(null, 'unknown'), who: dimension(null, 'unknown'),
      reasons: ['related'], basis: 'declared', evidence, consequence: 'floor', updated_at: now }] };
    const snapshot = await loadToday({ ...readers([], [event('trip', tomorrow, tomorrow + hour)]), proactiveTodayCaller: async () => ({ situations: { clusters: [cluster], omitted: 0, ambiguous: [] },
      people: { 'contact-ana': 'Ana Lima' }, occurrences: [], proposal_count: 0, newest_proposal: null, unmatched_replies: [], phone_ready: true }) }, now);
    expect(snapshot.items).toHaveLength(1); expect(snapshot.items[0]?.cluster?.id).toBe('trip');
    const html = renderToday(snapshot, false, 'data-action'); expect(html).toContain('data-today-cluster="trip"');
    expect(clusterRows(html, 'trip')).toEqual([
      { reasons: 'Due · From your records', values: [`${day(tomorrow)} [match]`, 'Lisbon [match]', 'Ana Lima [match]'], links: [] },
      { reasons: 'Connected to this · From your records', values: [`${day(before + 30 * 86_400_000)} · well after this [outside]`, 'Not recorded [unknown]', 'Not recorded [unknown]'],
        links: [['Asset', '#yours/asset/passport']] },
    ]);
    expect(html).not.toContain('Reminders currently reach only the app');
  });
  // §6.2 — an item says why it is here, how Recued knows it and how it fits its group, in
  // words; its people by name, and the records it rests on as Data names them.
  it('says why an item is here, how it fits its group and whom it names, in the owner’s words', async () => {
    const span = { from: tomorrow, to: tomorrow + hour };
    const dimension = <T>(value: T | null, verdict: 'match' | 'near' | 'outside' | 'unknown') => ({ value, verdict, basis: 'derived' as const, evidence: [] });
    const item = (id: string, patch: Partial<SituationCluster['items'][number]>): SituationCluster['items'][number] => ({ ref: { collection: 'booking', id }, kind: 'booking',
      what: dimension(id, 'match'), when: dimension(span, 'match'), where: dimension(null, 'unknown'), who: dimension(null, 'unknown'),
      reasons: ['due'], basis: 'derived', evidence: [], consequence: 'routine', updated_at: now, ...patch });
    const earlier = { from: span.from - 2 * 86_400_000, to: span.from - 2 * 86_400_000 + hour };
    const cluster: SituationCluster = { id: 'evening', subjects: [], span, omitted: 0, items: [
      item('Bill: Acme Power', { ref: { collection: 'mail_fact', id: 'b1' }, kind: 'bill', reasons: ['due', 'related'], evidence: [{ collection: 'mail_fact', id: 'b1' }] }),
      item('Dinner', { reasons: ['collides', 'missing'], basis: 'inferred', when: dimension(earlier, 'near'),
        where: dimension({ key: 'london', name: 'London' }, 'outside'), who: dimension(['contact-ana', 'bob@example.test', 'contact-gone'], 'near'),
        evidence: [{ collection: 'booking', id: 'd1', field: 'slot' }, { collection: 'booking', id: 'd1' }, { collection: 'history_trace', id: 't1' }] }),
      item('Coffee', { who: dimension(['contact-gone'], 'outside') }),
    ] };
    const read = async (people?: Record<string, string>) => clusterRows(renderToday(await loadToday({ ...readers([], [event('evening', tomorrow, tomorrow + hour)]),
      proactiveTodayCaller: async () => ({ situations: { clusters: [cluster], omitted: 0, ambiguous: [] }, ...(people ? { people } : {}),
        occurrences: [], proposal_count: 0, newest_proposal: null, unmatched_replies: [], phone_ready: true }) }, now), false, 'data-action'), 'evening');
    expect(await read({ 'contact-ana': 'Ana Lima' })).toEqual([
      // Today reads a group again by its own items, so "connected" goes without saying beside another reason.
      { reasons: 'Due · Worked out from your records', values: [`${day(tomorrow)} [match]`, 'Not recorded [unknown]', 'Not recorded [unknown]'], links: [['Mail fact', '#data/mail_fact/thing/b1']] },
      { reasons: 'Overlaps something else, something is missing · Recued’s guess', values: [`${day(earlier.from)} · shortly before this [near]`, 'London · not where this is [outside]',
        'Ana Lima, bob@example.test, 1 person no longer in your contacts · some of the people in this [near]'],
      // One link per record, named as Data names it; a field inside it is not a word of the owner's.
      links: [['Booking', '#data/booking/d1'], ['Retained evidence', '#data/history_trace/t1']] },
      { reasons: 'Due · Worked out from your records', values: [`${day(tomorrow)} [match]`, 'Not recorded [unknown]', '1 person no longer in your contacts · none of the people in this [outside]'], links: [] },
    ]);
    // A server older than the names map: an address is still its own name, and an id is counted.
    expect((await read()).map(row => row.values[2])).toEqual(['Not recorded [unknown]', 'bob@example.test, 2 contacts · some of the people in this [near]',
      'A contact · none of the people in this [outside]']);
  });
  it('leaves Yours out on a server older than it, and still reports a real failure', async () => {
    const older = Object.assign(new Error('Unknown method'), { code: 'unknown_method' });
    // A task gives the sphere read something to place, so its fallback is reached too.
    const quiet = await loadToday({ ...readers([task('t1', now + hour)], []), proactiveTodayCaller: async () => { throw older; },
      spheres: { read: async () => { throw older; }, readMany: async () => { throw older; }, change: async () => { throw older; } } }, now);
    expect(quiet.items).toHaveLength(1); expect(quiet.issues).toEqual([]);
    const locked = new Error('database locked');
    const broken = await loadToday({ ...readers([task('t1', now + hour)], []), proactiveTodayCaller: async () => { throw locked; },
      spheres: { read: async () => { throw locked; }, readMany: async () => { throw locked; }, change: async () => { throw locked; } } }, now);
    expect(broken.issues.join(' ')).toContain('Yours and situations');
    expect(broken.issues).toContain('Sphere placements could not be read. Filters may be incomplete.');
  });
  it('says which situation sources were too large to check instead of looking complete', async () => {
    const snapshot = await loadToday({ ...readers([], []), proactiveTodayCaller: async () => ({ situations: { clusters: [], omitted: 0, ambiguous: [], partial: ['commitment', 'task'] },
      occurrences: [], proposal_count: 0, newest_proposal: null, unmatched_replies: [], phone_ready: true }) }, now);
    expect(snapshot.issues).toEqual(['Too many commitments, tasks to check in one read. Some may be missing.']);
    expect(renderToday(snapshot, false, 'data-action')).toContain('Results below may be incomplete.');
  });
  it('links an occasion and an episode to the Yours page that selects them', async () => {
    // ⛔ `#yours/occasions/<id>` opened the whole list: Yours selects one at
    // `#yours/occasions/occasion/<id>`.
    const dimension = <T>(value: T | null) => ({ value, verdict: 'match' as const, basis: 'declared' as const, evidence: [] });
    const item = (collection: 'occasion' | 'episode', id: string) => ({ ref: { collection, id }, kind: collection, what: dimension(id),
      when: dimension({ from: tomorrow, to: tomorrow + hour }), where: dimension(null), who: dimension(null),
      reasons: ['due' as const], basis: 'declared' as const, evidence: [], consequence: 'routine' as const, updated_at: now });
    const cluster: SituationCluster = { id: 'yours', subjects: [], span: { from: tomorrow, to: tomorrow + hour }, omitted: 0,
      items: [item('occasion', 'anniversary'), item('episode', 'dinner')] };
    const snapshot = await loadToday({ ...readers([], []), proactiveTodayCaller: async () => ({ situations: { clusters: [cluster], omitted: 0, ambiguous: [] },
      occurrences: [], proposal_count: 0, newest_proposal: null, unmatched_replies: [], phone_ready: true }) }, now);
    const html = renderToday(snapshot, false, 'data-action');
    expect(html).toContain('#yours/occasions/occasion/anniversary'); expect(html).toContain('#yours/episodes/episode/dinner');
  });
  // 2026-12-25 — a lent thing's return day is one to act by; a passport's expiry, passed, is a date that was.
  it('puts a lent thing that is not back by its day under Overdue, on its day under Today, and says the day', async () => {
    const dimension = <T>(value: T | null) => ({ value, verdict: 'match' as const, basis: 'declared' as const, evidence: [] });
    const line = (id: string, on: string, kind = 'asset_loan'): SituationCluster => {
      const from = new Date(`${on}T00:00:00`).getTime();
      return { id, subjects: [], span: { from, to: from + 24 * hour }, omitted: 0, items: [{ ref: { collection: 'asset', id, field: 'loan' }, kind,
        what: dimension(`Due back from Sam · ${id}`), when: dimension({ from, to: from + 24 * hour }), when_day: on, where: dimension(null), who: dimension(null),
        reasons: ['due'], basis: 'declared', evidence: [], consequence: 'routine', updated_at: now }] };
    };
    const clusters = [line('drill', '2026-09-07'), line('ladder', '2026-09-08'), line('tent', '2026-09-10'), line('passport', '2026-09-07', 'asset_rule')];
    const snapshot = await loadToday({ ...readers([], []), proactiveTodayCaller: async () => ({ situations: { clusters, omitted: 0, ambiguous: [] },
      occurrences: [], proposal_count: 0, newest_proposal: null, unmatched_replies: [], phone_ready: true }) }, now);
    expect(Object.fromEntries(snapshot.items.map(item => [item.ref!.id, item.group]))).toEqual({ drill: 'overdue', ladder: 'today', tent: 'next', passport: 'today' });
    expect(snapshot.items.find(item => item.ref!.id === 'drill')).toMatchObject({ allDay: true, when: new Date('2026-09-07T00:00:00').getTime() });
  });
  it('merges disjoint date groups and excludes completed, terminal, undated, ended, cancelled and out-of-window records', async () => {
    const snapshot = await loadToday(readers([
      task('overdue', now - hour), task('due-now', now), task('later', now + hour), task('tomorrow', tomorrow),
      task('last-minute', before - 1), task('beyond', before), task('done', now, true), task('undated', undefined),
      commitment('late-promise', now - 2 * hour), commitment('promise', now + 2 * hour),
      ...(['fulfilled', 'cancelled', 'expired'] as const).map((state) => commitment(state, now - hour, state)),
    ], [event('ended', now - hour, now), event('ongoing', now - hour, now + hour),
      event('meeting', now + 3 * hour, now + 4 * hour), event('cancelled', now, tomorrow, 'cancelled'),
      event('next-week', before, before + hour)]), now);
    expect(snapshot.items.filter((item) => item.group === 'overdue').map((item) => item.title)).toEqual(['late-promise', 'overdue']);
    expect(snapshot.items.filter((item) => item.group === 'today').map((item) => item.title)).toEqual(['ongoing', 'due-now', 'later', 'promise', 'meeting']);
    expect(snapshot.items.filter((item) => item.group === 'next').map((item) => item.title)).toEqual(['tomorrow', 'last-minute']);
    expect(snapshot.issues).toEqual([]);
  });

  it('pages both work kinds and all calendars with one fixed window, preserving source identity and exact detail URLs', async () => {
    const opts = readers([
      ...Array.from({ length: 205 }, (_, i) => task(`task /${i}`, now)),
      ...Array.from({ length: 205 }, (_, i) => commitment(`promise-${i}`, now)),
    ],
      Array.from({ length: 205 }, (_, i) => event(`event /${i}`, now, tomorrow)));
    opts.collectionListInstancesCaller = async () => ({ instances: [...instances, { ...instances[0], slug: 'personal /calendar' }] });
    const work = vi.fn(opts.workEntityListCaller!);
    const calendar = vi.fn(opts.collectionListCaller!);
    const snapshot = await loadToday({ ...opts, workEntityListCaller: work, collectionListCaller: calendar }, now);
    expect(snapshot.items).toHaveLength(820);
    expect(work.mock.calls.filter(([args]) => args.kind === 'task').map(([args]) => args.offset)).toEqual([0, 100, 200]);
    expect(work.mock.calls.filter(([args]) => args.kind === 'commitment').map(([args]) => args.offset)).toEqual([0, 100, 200]);
    for (const slug of ['work', 'personal /calendar']) {
      expect(calendar.mock.calls.filter(([args]) => args.slug === slug && args.filters?.is_all_day === false).map(([args]) => args.offset)).toEqual([0, 100, 200]);
    }
    expect(calendar.mock.calls.filter(([args]) => args.filters?.is_all_day === false)
      .every(([args]) => args.calendar_window?.from === now && args.calendar_window.before === before)).toBe(true);
    expect(snapshot.items.find((item) => item.title === 'task /0')?.href).toBe('#data/task/task%20%2F0');
    expect(snapshot.items.filter((item) => item.title === 'event /0').map((item) => item.href)).toEqual([
      '#data/calendar/record/personal%20%2Fcalendar/event%20%2F0', '#data/calendar/record/work/event%20%2F0',
    ]);
    expect(snapshot.sources.find((item) => item.key === `work:${source.id}`)?.label).toBe('My tasks');
  });

  it('keeps successful rows when another source or later page fails and never reports a clean empty result', async () => {
    const opts = readers([task('visible', now)]);
    opts.collectionListInstancesCaller = async () => ({ instances: [...instances, { ...instances[0], slug: 'broken' }] });
    opts.collectionListCaller = async ({ slug, offset }) => {
      if (slug === 'broken' || offset === 100) throw new Error('Source unavailable');
      return { records: Array.from({ length: 100 }, (_, i) => event(`kept-${i}`, now, tomorrow)), source_freshness: fresh };
    };
    const snapshot = await loadToday(opts, now);
    expect(snapshot.items).toHaveLength(101);
    expect(snapshot.issues).toHaveLength(2);
    const html = renderToday(snapshot, false, 'data-action');
    expect(html).toContain('Results below may be incomplete');
    expect(html).toContain('Recued found nothing');
    expect(html).not.toContain('Nothing is late.');
  });

  it('exposes unknown, stale, partial, empty, and read-on-demand source coverage', async () => {
    const opts = readers();
    opts.workEntitySourceListCaller = async () => ({ sources: [
      { ...source, source_kind: 'connection' },
      { ...source, id: 'live-read', source_kind: 'connection', sync_posture: 'read_through' },
    ] });
    opts.workEntityListCaller = async ({ kind }) => ({ entities: [], total: 0,
      ...(kind === 'task' ? { source_freshness: [{ source_id: source.id, state: 'fresh', last_success_at: now - hour,
        stale_after_ms: 100, list_complete: false }] } : {}),
    });
    opts.collectionListCaller = async () => ({ records: [] });
    const snapshot = await loadToday(opts, now);
    expect(snapshot.sources.map((item) => item.freshness.label)).toEqual(expect.arrayContaining(['Out of date · Partial sync', 'Not included', 'Recued does not know how old this is']));
    expect(renderToday(snapshot, false, 'data-action')).toContain('Results below may be incomplete');
  });

  it('distinguishes all-day ongoing events, escapes source text, and stops nonadvancing pagination', async () => {
    const opts = readers();
    const rows = Array.from({ length: 100 }, (_, i) => ({ ...event(`<script>${i}`, now - hour, tomorrow),
      hot_fields: { summary: `<script>${i}`, start_at: now - hour, end_at: tomorrow, is_all_day: true } }));
    const list = vi.fn(async () => ({ records: rows, source_freshness: fresh }));
    const snapshot = await loadToday({ ...opts, collectionListCaller: list }, now);
    expect(list).toHaveBeenCalledTimes(2);
    expect(snapshot.items).toHaveLength(100);
    expect(snapshot.issues[0]).toContain('got stuck reading your calendar');
    const html = renderToday(snapshot, false, 'data-action');
    expect(html).toContain('All day · In progress');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('abandons retired reads before requesting additional pages', async () => {
    let current = true;
    const opts = readers();
    const list = vi.fn<NonNullable<BootstrapDataRouteOptions['workEntityListCaller']>>(async () => {
      current = false;
      return { entities: [task('old', now)], total: 200 };
    });
    const result = await loadToday({ ...opts, workEntityListCaller: list }, now, () => current);
    expect(result.items).toEqual([]);
    expect(list).toHaveBeenCalledTimes(1);
  });

  // ⛔ Every adapter stores an all-day event as its days — the UTC midnights of
  // its first day and the day after its last (2026-10-07, `calendar-days.ts`).
  // This once built Outlook and local rows as local-midnight instants, the
  // view's mistaken belief, and passed only because local midnight west of UTC
  // falls on the same UTC date.
  it.each(['gcal', 'caldav', 'graph', 'local'] as const)('reads a %s all-day record as the day it names', async (adapter_type) => {
    const date = new Date(now);
    const localStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const start_at = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    const end_at = start_at + 86_400_000;
    const row = event('all-day', start_at, end_at);
    row.hot_fields.is_all_day = true;
    const opts = readers([], [row]);
    opts.collectionListInstancesCaller = async () => ({ instances: [{ ...instances[0], adapter_type }] });
    const snapshot = await loadToday(opts, now);
    expect(snapshot.issues).toEqual([]);
    expect(snapshot.items).toEqual([expect.objectContaining({ when: localStart, allDay: true, ongoing: true, group: 'today' })]);
  });

  it.each(['task', 'commitment'] as const)('reports changing %s totals while retaining readable pages', async (kind) => {
    const rows = Array.from({ length: 101 }, (_, i) => kind === 'task' ? task(`task-${i}`, now) : commitment(`promise-${i}`, now));
    const opts = readers(rows);
    opts.workEntityListCaller = async ({ kind: requested, offset = 0 }) => requested !== kind
      ? { entities: [], total: 0 }
      : { entities: rows.slice(offset, offset + 100), total: offset === 0 ? 102 : 101 };
    const snapshot = await loadToday(opts, now);
    expect(snapshot.items).toHaveLength(101);
    expect(snapshot.issues).toEqual([expect.stringContaining('changed while it was loading')]);
  });

  it('reports partially repeated pages even when they also contain new records', async () => {
    const opts = readers();
    opts.workEntityListCaller = async ({ kind, offset = 0 }) => kind !== 'task' ? { entities: [], total: 0 } : {
      entities: offset === 0 ? [task('one', now), task('two', now)] : [task('two', now), task('three', now)], total: 4,
    };
    opts.collectionListCaller = async ({ offset = 0 }) => ({ records: offset === 0
      ? Array.from({ length: 100 }, (_, i) => event(`event-${i}`, now, tomorrow))
      : [event('event-99', now, tomorrow), event('event-100', now, tomorrow)], source_freshness: fresh });
    const snapshot = await loadToday(opts, now);
    expect(snapshot.items).toHaveLength(104);
    expect(snapshot.issues).toEqual([
      expect.stringContaining('changed while it was loading'), expect.stringContaining('got stuck reading your calendar'),
    ]);
  });
});

describe('Today local calendar boundaries', () => {
  it('uses local midnight, including both daylight-saving transitions', () => {
    const previous = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      for (const [date, hours] of [['2026-03-08T00:00:00-08:00', 23], ['2026-11-01T00:00:00-07:00', 25]] as const) {
        const start = Date.parse(date);
        const window = todayWindow(start);
        expect(window.tomorrow - start).toBe(hours * hour);
        expect(window.before - start).toBe((hours + 6 * 24) * hour);
      }
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });
});

describe('D-267 — the Today zero-state', () => {
  it('⛔ offers a capture only when a host wired one, and never a dead button', async () => {
    const snapshot = await loadToday(readers(), now);
    expect(snapshot.items).toHaveLength(0);

    const wired = renderToday(snapshot, false, 'data-action', undefined, true);
    expect(wired).toContain('data-today-empty');
    expect(wired).toContain(`data-action="${TODAY_CREATE_ACTION}"`);
    expect(wired).toContain('Nothing is due in the next seven days.');
    // Bare `#data` now lands here, so this is a fresh install's first look at
    // its own warehouse — it says what it can do, not just that it is empty.
    expect(wired).toContain('No setup needed');

    // ⛔ A host with no opener renders NONE of it. Three empty group headings
    // is a worse first screen than one button, and a button that does nothing
    // is worse than either.
    const unwired = renderToday(snapshot, false, 'data-action');
    expect(unwired).not.toContain('data-today-empty');
    expect(unwired).not.toContain(`data-action="${TODAY_CREATE_ACTION}"`);
    // The honest per-group copy still stands in both.
    expect(unwired).toContain('Nothing is late.');
  });

  it('⛔ does NOT claim "nothing due" when a source failed to answer', async () => {
    const opts = readers();
    opts.collectionListCaller = async () => { throw new Error('Source unavailable'); };
    const snapshot = await loadToday(opts, now);
    expect(snapshot.items).toHaveLength(0);
    expect(snapshot.issues.length).toBeGreaterThan(0);

    const html = renderToday(snapshot, false, 'data-action', undefined, true);
    // The capture offer still stands — capturing is exactly what still works
    // when a source is down. The CLAIM is what changes: "nothing due" and
    // "nothing answered" are different facts and the owner is owed the second.
    expect(html).toContain(`data-action="${TODAY_CREATE_ACTION}"`);
    expect(html).toContain('The sources that answered had nothing to show.');
    expect(html).not.toContain('Nothing is due in the next seven days.');
  });

  it('leaves the zero-state out entirely once anything is due', async () => {
    const snapshot = await loadToday(readers([task('ship it', now + hour)]), now);
    expect(snapshot.items).toHaveLength(1);
    expect(renderToday(snapshot, false, 'data-action', undefined, true))
      .not.toContain('data-today-empty');
  });
});

describe('D-267 follow-on — a slow source may not erase the ones that answered', () => {
  /** One reader that never settles, standing in for a source that is slow
   *  rather than broken. ⛔ The distinction is the whole point: an ERRORING
   *  source was already handled (its issue is recorded and the rest render);
   *  a SLOW one used to hold the entire view. */
  const neverSettles = <T,>(): Promise<T> => new Promise<T>(() => {});

  it('⛔ emits what has landed while a source is still outstanding', async () => {
    const opts = readers([task('ship it', now + hour)]);
    opts.collectionListCaller = () => neverSettles();
    const partials: TodaySnapshot[] = [];
    let settled = false;
    void loadToday(opts, now, () => true, (snapshot) => partials.push(snapshot))
      .then(() => { settled = true; });
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The load is still running — the calendar read never answers.
    expect(settled).toBe(false);
    // ...and the task that DID answer has already been handed to the caller.
    expect(partials.length).toBeGreaterThan(0);
    const latest = partials[partials.length - 1]!;
    expect(latest.items.map((item) => item.title)).toContain('ship it');
    // ⛔ AND IT SAYS IT IS NOT FINISHED. Every "nothing due" claim the view can
    // make is gated on this; a partial that reported `complete` would tell a
    // fresh install its warehouse is empty while three sources are still out.
    expect(latest.complete).toBe(false);
  });

  it('renders the landed rows instead of a bare loading line, and claims nothing', async () => {
    const opts = readers([task('ship it', now + hour)]);
    opts.collectionListCaller = () => neverSettles();
    const partials: TodaySnapshot[] = [];
    void loadToday(opts, now, () => true, (snapshot) => partials.push(snapshot));
    await new Promise((resolve) => setTimeout(resolve, 20));

    const html = renderToday(partials[partials.length - 1]!, true, 'data-action', undefined, true);
    expect(html).toContain('ship it');
    expect(html).toContain('Still reading your sources');
    // An empty GROUP is a statement about a finished read, and so is the
    // capture offer. Neither may appear yet.
    expect(html).toContain('Still loading…');
    expect(html).not.toContain('Nothing is late.');
    expect(html).not.toContain('Nothing is due in the next seven days.');
    expect(html).not.toContain('data-today-empty');
  });

  it('the settled snapshot is complete and makes its claims normally', async () => {
    const snapshot = await loadToday(readers(), now);
    expect(snapshot.complete).toBe(true);
    const html = renderToday(snapshot, false, 'data-action', undefined, true);
    expect(html).toContain('Nothing is due in the next seven days.');
    expect(html).toContain('data-today-empty');
    expect(html).not.toContain('Still reading your sources');
  });
});

describe('Today — a due stored at UTC midnight is a DAY here', () => {
  // Found live: "due Monday" (Monday's UTC midnight) was listed overdue on
  // Sunday evening in Pacific time, and printed as "Sep 27 · 5:00 PM". A day-due
  // belongs to its day in THIS browser's calendar, all day, and is overdue only
  // once that day is over. Built from local dates, so it holds in any zone.
  const evening = new Date(2026, 8, 8, 21).getTime();
  const dayOf = (offsetDays: number): number => {
    const d = new Date(2026, 8, 8 + offsetDays);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  };

  it('is today all day, overdue only from the next day, and upcoming before its day', async () => {
    const snapshot = await loadToday(readers([
      task('due-today', dayOf(0)), task('due-yesterday', dayOf(-1)), task('due-in-two-days', dayOf(2)),
      commitment('promised-today', dayOf(0)),
    ]), evening);
    const group = (title: string) => snapshot.items.find((item) => item.title === title)?.group;
    expect(group('due-today')).toBe('today');
    expect(group('promised-today')).toBe('today');
    expect(group('due-yesterday')).toBe('overdue');
    expect(group('due-in-two-days')).toBe('next');
    expect(snapshot.items.find((item) => item.title === 'due-today')?.allDay).toBe(true);
  });

  it('prints the day, all day — not the previous evening', async () => {
    const snapshot = await loadToday(readers([task('due-today', dayOf(0))]), evening);
    const html = renderToday(snapshot, false, 'data-today-action');
    const dayLabel = new Date(2026, 8, 8).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    expect(html).toContain(`${dayLabel} · All day`);
  });
});
