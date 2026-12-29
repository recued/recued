import { assetFactBasis, assetLinkIdentity, yoursParentSettings, workEntityIdFromIdempotencyKey, ASSET_DOCUMENT_DETAILS_ATTRIBUTE, assetDateAt, evaluateAssetRuleClock, shiftAssetDate, type Asset, type AssetClassPreset, type AssetRule, type Commitment, type ContactRecord, type Episode, type EpisodeInput, type FileAttachmentSelection, type Link, type Occasion, type ProactiveProposal, type ProactiveSuppression, type ProactiveToday, type SituationAgendaStatus, type SituationCluster, type SituationDeliveryStatus, type YoursAssetSummary, type YoursCommand, type YoursReadRequest, type YoursSnapshot } from '@recued/contracts';
import type { CalendarEventDestinations, ChatQueuedTurn, OccasionCalendarChoice, Task, YoursPursuitHistoryEntry, YoursPursuitMilestone, YoursAssetServiceCorrectionInput, YoursServiceAppointmentEvent } from '@recued/contracts';
import { compareSavedAssetReading } from '../../../../backend/server/src/asset-reading-comparison.js';

/** UI fixture only. The independent server drive uses the real SQLite stores. */
declare global {
  interface Window { __householdFixture?: { setGroup(on: boolean): void } }
}
export const createYoursFixture = () => {
  const ruleWrites: YoursCommand[] = [];
  (globalThis as { __assetRuleWrites?: YoursCommand[] }).__assetRuleWrites = ruleWrites;
  const renewals: YoursCommand[] = [];
  (globalThis as { __occurrenceRenewals?: YoursCommand[] }).__occurrenceRenewals = renewals;
  const laterReminders = new Map<string, number>();
  let failRenewal = new URLSearchParams(location.search).has('yours_fail_renewal_once');
  let failEpisodeSave = new URLSearchParams(location.search).has('yours_episode_fail_save');
  // §15.7 (2026-10-24) — Today's Done on the passport acknowledges its latest reminder.
  let acknowledged = false;
  let competingParent = new URLSearchParams(location.search).has('yours_concurrent_parent');
  let competingFact = new URLSearchParams(location.search).has('yours_concurrent_fact');
  let competingDate = new URLSearchParams(location.search).has('yours_concurrent_date');
  const savedFacts = new Set<string>();
  const factWrites: YoursCommand[] = [];
  const relationshipWrites: YoursCommand[] = [];
  const enrolledWriters: NonNullable<YoursSnapshot['observation_bindings']> = [];
  const writerFixture = new URLSearchParams(location.search);
  if (writerFixture.has('yours_handoff_writer')) {
    enrolledWriters.push({ id: 'monitor', asset_id: 'passport', actor_ref: 'recipe:health', source_ref: 'recipe:Fixture/health#fixture',
      recipe_hash: 'fixture', fields: ['readings.odometer', 'observations.damage'], enabled: true, available: true });
    if (writerFixture.has('yours_writer_history')) enrolledWriters.push({ id: 'former', asset_id: 'passport',
      actor_ref: 'recipe:health', source_ref: 'recipe:Fixture/health#previous', recipe_hash: 'previous',
      fields: ['readings.pressure'], enabled: false, available: false });
  }
  (globalThis as { __assetRelationshipWrites?: YoursCommand[] }).__assetRelationshipWrites = relationshipWrites;
  (globalThis as { __assetFactWrites?: YoursCommand[] }).__assetFactWrites = factWrites;
  const navigationOpens: YoursCommand[] = [];
  (globalThis as { __navigationOpens?: YoursCommand[] }).__navigationOpens = navigationOpens;
  const handoffWrites: YoursCommand[] = [];
  (globalThis as { __assetHandoffWrites?: YoursCommand[] }).__assetHandoffWrites = handoffWrites;
  const handoffs: NonNullable<YoursSnapshot['observation_handoffs']> = [];
  let factRevision = 0;
  let handoffFailures = new URLSearchParams(location.search).has('yours_handoff_fail_once') ? 1 : 0;
  let handoffStale = new URLSearchParams(location.search).has('yours_handoff_stale') ? 1 : 0;
  const chatCalls: Array<{ method: string; args: Record<string, unknown> }> = [];
  (globalThis as { __assetChatCalls?: typeof chatCalls }).__assetChatCalls = chatCalls;
  // D-336 (spec §45) — under `yours_claims=link`, the calls "Link to this thing" makes, and the
  // notes it changed, so the next read of the Relationships shows them linked.
  const memoryLinkCalls: Array<{ method: string; args: Record<string, unknown> }> = [];
  (globalThis as { __memoryLinkCalls?: typeof memoryLinkCalls }).__memoryLinkCalls = memoryLinkCalls;
  const linkedNotes = new Map<string, { memory_id: string; origin_actor: 'user_self'; claim: unknown }>();
  // UI-only withdrawal state; the independent queue harness proves durable admission.
  const assetQueue = new URLSearchParams(location.search).has('yours_asset_queue');
  let queuedAssetQuestion: ChatQueuedTurn | undefined;
  let queueRevision = 0;
  const time = Date.parse('2026-10-17T12:00Z');
  const ana: ContactRecord = { _id: 'ana@example.test', _collection: 'contact', email: 'ana@example.test', contact_id: 'ana', name: 'Ana',
    first_seen: time, last_interaction: time, interaction_count: 0, source: 'manual', created_at: time, updated_at: time };
  const mira: ContactRecord = { ...ana, _id: 'mira@example.test', email: 'mira@example.test', contact_id: 'mira', name: 'Mira' };
  const lendingDemo = new URLSearchParams(location.search).has('yours_lending');
  const lending: NonNullable<YoursSnapshot['asset_loans']> = { asset_id: 'projector', can_lend: true, lend_revision: 'projector', current: null, history: [] };
  const appointmentDemo = new URLSearchParams(location.search).has('yours_service_appointments');
  const mileageDemo = new URLSearchParams(location.search).has('yours_service_mileage');
  const serviceDemo = appointmentDemo || mileageDemo || new URLSearchParams(location.search).has('yours_service_visits');
  let appointmentLinked = false;
  // 2026-12-06 (D-342 §35) — the tasks for the demo's reading pursuit, and what the page asked to write.
  const pursuitTask = (id: string, title: string, completed_at?: number): Task => ({ id, title, done: completed_at !== undefined,
    ...(completed_at !== undefined ? { completed_at } : {}), pursuit_ids: ['read-books'], created_at: 0, updated_at: 0, blocks_task_ids: [],
    source_id: 'recued.task', last_seen_at: 0, sync_state: 'live', conflict_policy: 'recued_wins' });
  const pursuitTasks: Task[] = [pursuitTask('task-done', 'Finish The Trial', Date.parse('2026-10-14T20:00:00'))];
  const pursuitTaskWrites: Array<Record<string, unknown>> = [];
  let missTask = new URLSearchParams(location.search).has('pursuit_miss_task');
  let loseMilestone = new URLSearchParams(location.search).has('pursuit_lose_milestone');
  (globalThis as { __pursuitTaskWrites?: typeof pursuitTaskWrites }).__pursuitTaskWrites = pursuitTaskWrites;
  const calendarAppointment = (): YoursServiceAppointmentEvent | undefined => {
    const saved = window.__calendarEvent?.saved();
    if (!saved?.incarnation || saved.event.status === 'cancelled') return;
    const { source_id, record_id, calendar_id, summary, start_at, is_all_day } = saved.event;
    return { ref: { slug: 'local', source_id, record_id, calendar_id, received_at: saved.record.received_at,
      incarnation: saved.incarnation }, title: summary, calendar_name: 'Planning', start_at, is_all_day };
  };
  const serviceHistory: NonNullable<YoursSnapshot['asset_service_visits']> = {
    asset_id: mileageDemo ? 'service-van' : 'kitchen-boiler', can_log: true, can_attach_receipt: true, can_correct: true, today: '2026-10-17', visits: [],
    next_due: appointmentDemo ? [{ rule_id: 'service', title: 'Service boiler', due_on: '2026-10-21', appointment_revision: 'first' }] : [],
  };
  const serviceScenario = new URLSearchParams(location.search).get('yours_service_visits');
  let loseServiceReply = serviceScenario === 'lost';
  let interruptedLog: string | undefined;
  const serviceSnapshot = (input: YoursReadRequest) => {
    const history = structuredClone(serviceHistory);
    if (mileageDemo) {
      const van = assets.get(serviceHistory.asset_id)!;
      const rule = van.rules.find(rule => rule.id === 'service')!;
      const clock = evaluateAssetRuleClock(van, rule, { now: time, timeZone: 'UTC' });
      history.next_due = clock.due_on ? [{ rule_id: rule.id, title: rule.title, due_on: clock.due_on,
        ...(clock.mileage ? { mileage: clock.mileage } : {}) }] : [];
    }
    if (input.service_visit_id) history.requested_visit = history.visits.find(row => row.id === input.service_visit_id) ?? null;
    if (serviceScenario === 'lost') {
      // The owner backfills an older job. Newer entries keep it outside the initial page.
      history.visits.unshift(...Array.from({ length: 20 }, (_, i) => ({ id: 'service:inspection-' + i, revision: 1,
        work_performed: 'Safety inspection ' + (i + 1), serviced_on: '2026-10-17' })));
    }
    const costTotals = new Map<string, bigint>();
    let missing_count = 0;
    for (const { cost } of history.visits) {
      if (cost) costTotals.set(cost.currency, (costTotals.get(cost.currency) ?? 0n) + BigInt(cost.amount_minor));
      else missing_count++;
    }
    history.cost_summary = { totals: Array.from(costTotals, ([currency, amount]) => ({ currency, amount_minor: String(amount) })), missing_count };
    const offset = input.service_visit_offset ?? 0;
    if (history.visits.length > offset + 20) history.next_offset = offset + 20;
    history.visits = history.visits.slice(offset, offset + 20);
    const due = history.next_due[0];
    if (due && appointmentLinked) {
      const event = calendarAppointment();
      due.appointment = event ? { state: 'booked', event } : { state: 'cancelled' };
    }
    return history;
  };
  const reviewService = (input: YoursAssetServiceCorrectionInput) => {
    const visit = serviceHistory.visits.find(row => row.id === input.visit_id);
    if (!serviceDemo || input.asset_id !== serviceHistory.asset_id || !visit || visit.revision !== input.expected_revision) {
      return { error: { code: 'bad_request', message: 'The service visit changed.' } };
    }
    const due = serviceHistory.next_due[0]!;
    const after = shiftAssetDate(input.serviced_on, { amount: 12, unit: 'months' });
    const revision = JSON.stringify([input.asset_id, input.visit_id, input.expected_revision, input.request_id, input.serviced_on, input.work_performed, input.cost]);
    const beforeCost = visit.cost ?? null;
    const afterCost = input.cost === undefined ? beforeCost : input.cost;
    const cost_change = beforeCost?.currency === afterCost?.currency && beforeCost?.amount_minor === afterCost?.amount_minor
      ? undefined : { before: beforeCost, after: afterCost };
    return { result: { revision, due_dates: due.due_on === after ? [] : [{ rule_id: due.rule_id, title: due.title, before: due.due_on, after }],
      ...(cost_change ? { cost_change } : {}) } };
  };
  const rule: AssetRule = { id: 'renew', title: 'Renew', enabled: true, muted: false, pinned: false, consequence: 'floor',
    expiry_policy: 'escalate_overdue', when: { kind: 'expiry', field: 'expires_on' }, reaction: { notify: true, occurrence: 'action', emit: false },
    schedule: { before: [{ amount: 6, unit: 'months' }, { amount: 3, unit: 'months' }, { amount: 1, unit: 'months' }], on_day: true, after: { amount: 1, unit: 'months' } } };
  const classes: AssetClassPreset[] = [{ id: 'passport', name: 'Passport', version: 1, origin: 'builtin', fields: { dates: { expires_on: null, issued_on: null }, readings: {}, observations: {}, settings: {} },
    rules: [rule], audience: 'owner', retirement: 'part' }, { id: 'warranty_purchase', name: 'Warranty-bearing purchase', version: 1, origin: 'builtin',
    fields: { dates: { warranty_ends_on: null }, readings: {}, observations: {}, settings: {} }, rules: [], audience: 'owner', retirement: 'part' },
    { id: 'boiler', name: 'Boiler', version: 1, origin: 'builtin', fields: { dates: { last_serviced_on: null }, readings: {}, observations: {}, settings: {} },
      rules: [], audience: 'household', retirement: 'part' },
    { id: 'visa', name: 'Visa', version: 1, origin: 'builtin', fields: { dates: { expires_on: null, issued_on: null }, readings: {}, observations: {}, settings: { sensitive: true } },
      rules: [], audience: 'owner', retirement: 'part' }];
  // `&with_pursuit_type=1` — the Pursuit type a real server lists beside the others (D-404 slice A:
  // `#yours/new/pursuit` must not open the asset form with it, since a pursuit has its own tab).
  if (new URLSearchParams(location.search).has('with_pursuit_type')) {
    classes.push({ id: 'pursuit', name: 'Pursuit', version: 1, origin: 'builtin', fields: { dates: { target_on: null }, readings: { progress: null },
      observations: {}, settings: {} }, rules: [], audience: 'owner', sphere: 'personal', retirement: 'part' });
  }
  const make = (id: string, input: Partial<Asset> & { name: string }): Asset => ({ id, source_id: 'recued.asset',
    status: input.status ?? 'active', dates: input.dates ?? {}, readings: {}, observations: {}, values: [], anchors: [], attributes: {}, settings: {}, rules: [],
    retirement: 'part', created_at: time, updated_at: time, last_seen_at: time, sync_state: 'live', conflict_policy: 'recued_wins', field_sources: {}, ...input });
  const assets = new Map<string, Asset>();
  if (lendingDemo) assets.set(lending.asset_id, make(lending.asset_id, { name: 'Projector' }));
  if (mileageDemo) {
    assets.set(serviceHistory.asset_id, make(serviceHistory.asset_id, { name: 'Service van', class_id: 'vehicle',
      dates: { last_serviced_on: '2026-01-03' },
      readings: { odometer: { value: 11_050, unit: 'mi', as_of: time - 3_600_000, evidence: [] } },
      rules: [{ id: 'service', title: 'Service', when: { kind: 'interval', field: 'last_serviced_on', every: { amount: 12, unit: 'months' } },
        enabled: true, muted: false, pinned: false, consequence: 'routine', expiry_policy: 'escalate_overdue',
        reaction: { notify: true, occurrence: 'action', emit: false }, schedule: { before: [], on_day: true } }],
    }));
  } else if (serviceDemo) assets.set(serviceHistory.asset_id, make(serviceHistory.asset_id, { name: 'Kitchen boiler', class_id: 'boiler' }));
  // Authoritative UI responses only; native projection tests exercise the clocks.
  const summaryRows: YoursAssetSummary[] = [];
  (globalThis as { __assetSummaries?: YoursAssetSummary[] }).__assetSummaries = summaryRows;
  if (new URLSearchParams(location.search).get('yours') === 'summaries') {
    for (const [id, name, status, sync_state] of [
      ['card-renewal', 'Home cover', 'active', 'live'], ['card-missing', 'Boiler', 'active', 'live'],
      ['card-empty', 'Spare key', 'active', 'live'], ['card-estimate', 'Bike', 'active', 'live'],
      ['card-retired', 'Old light', 'retired', 'live'], ['card-stale', 'Remote monitor', 'active', 'stale_unreachable'],
    ] as const) assets.set(id, make(id, { name, status, sync_state }));
    Object.assign(assets.get('card-missing')!, {
      dates: { last_serviced_on: null, inspected_on: null, purchased_on: '2020-03-01' },
      readings: { battery: { value: 15, unit: '%', as_of: time + 86_400_000, evidence: [] }, counter: { value: 7, unit: 'cycles', as_of: time, evidence: [] } },
      observations: { leak: { active: true, certainty: 'conditional', source: 'owner', as_of: time, evidence: [] } },
      rules: [
        { ...rule, id: 'service', when: { kind: 'interval', field: 'last_serviced_on', every: { amount: 12, unit: 'months' } } },
        { ...rule, id: 'inspect', when: { kind: 'expiry', field: 'inspected_on' } },
        { ...rule, id: 'battery', when: { kind: 'objective', field: 'battery', target: 20, unit: '%', direction: 'falling', mode: 'condition', lead_days: 0 } },
        { ...rule, id: 'leak', when: { kind: 'condition', field: 'leak', certainty: 'confirmed' } },
      ],
    } satisfies Partial<Asset>);
    assets.get('card-stale')!.dates.reviewed_on = null;
    assets.get('card-retired')!.dates.reviewed_on = null;
    summaryRows.push(
      { asset_id: 'card-renewal', open_tasks: 2, active_rules: 1, missing: [], next_due: {
        on: '2026-10-16', title: 'Renew cover', rule_id: 'renew', commitment_id: 'renew-task', state: 'overdue', estimated: false } },
      { asset_id: 'card-missing', open_tasks: 1, active_rules: 4, next_due: null, missing: [
        { path: 'dates.last_serviced_on', reason: 'unknown' }, { path: 'readings.battery', reason: 'future' },
        { path: 'observations.leak', reason: 'unconfirmed' }, { path: 'dates.inspected_on', reason: 'unknown' },
      ] },
      { asset_id: 'card-empty', open_tasks: 0, active_rules: 0, missing: [], next_due: null },
      { asset_id: 'card-estimate', open_tasks: 1, active_rules: 1, missing: [], next_due: {
        on: '2026-10-22', title: 'Service by distance', rule_id: 'service', state: 'upcoming', estimated: true } },
      { asset_id: 'card-retired', open_tasks: 0, active_rules: 0, missing: [], next_due: null },
      { asset_id: 'card-stale', open_tasks: 0, active_rules: 1, missing: [], next_due: {
        on: '2026-10-17', title: 'Review monitor', rule_id: 'review', state: 'today', estimated: false } },
    );
  }
  if (new URLSearchParams(location.search).has('yours_asset_filter_pages')) {
    const count = new URLSearchParams(location.search).has('yours_asset_filter_last_page') ? 51 : 55;
    for (let index = 0; index < count; index++) {
      const suffix = String(index).padStart(2, '0');
      for (const kind of ['missing', 'overdue', 'clear'] as const) {
        const id = `filter-${kind}-${suffix}`;
        assets.set(id, make(id, { name: kind === 'missing' ? `Workshop / meter #${suffix}` : `${kind} cover ${suffix}`,
          updated_at: time + (kind === 'clear' ? 1000 : kind === 'missing' ? 100 : 1) + index,
          dates: kind === 'missing' ? { inspected_on: null } : {}, rules: kind === 'missing' ? [{ ...rule, when: { kind: 'expiry', field: 'inspected_on' } }] : [] }));
        summaryRows.push({ asset_id: id, open_tasks: 0, active_rules: kind === 'clear' ? 0 : 1,
          missing: kind === 'missing' ? [{ path: 'dates.inspected_on', reason: 'unknown' }] : [],
          next_due: kind === 'overdue' ? { on: '2026-10-16', title: 'Renew cover', rule_id: 'renew', state: 'overdue', estimated: false } : null });
      }
    }
  }
  // UI-only authoritative snapshot update; native store tests enforce admission.
  (globalThis as { __assetSetAttributes?: (id: string, attributes: Asset['attributes']) => void }).__assetSetAttributes = (id, attributes) => {
    // Previously returned snapshots retain their old values, like a wire read.
    assets.set(id, { ...assets.get(id)!, attributes: structuredClone(attributes) });
  };
  (globalThis as { __assetReportReading?: (id: string, field: string, value: number, unit: string, asOf: number) => void }).__assetReportReading = (id, field, value, unit, asOf) => {
    const asset = assets.get(id)!;
    asset.readings[field] = { value, unit, as_of: asOf, evidence: [] };
    asset.field_sources[`readings.${field}`] = { kind: 'observation', ref: 'recipe:Fixture/health#fixture', at: asOf };
    if (asset.automatic_updates) delete asset.automatic_updates[`readings.${field}`];
  };
  const occasions = new Map<string, Occasion>();
  const episodes = new Map<string, Episode>(); const suppressions: ProactiveSuppression[] = []; let lastTime: 'on' | 'off' | 'unasked' = 'unasked';
  // `&yours_last_time_ready=1` — a kind of "last time" offer has cleared the owner's rate;
  // `&yours_last_time_asked=1` — and the once-only question waits in the bell (D-325 P21).
  const memoryPlaces: NonNullable<YoursSnapshot['memory_places']> = [];
  const recallRates: NonNullable<YoursSnapshot['recall_rates']> = new URLSearchParams(location.search).has('yours_last_time_ready')
    ? [{ class_id: 'flowers', scored: 6, relevant: 5, rate: 5 / 6, minimum_rate: 0.8, qualified: true }]
    : [{ class_id: 'flowers', scored: 4, relevant: 3, rate: 0.75, minimum_rate: null, qualified: false }];
  const derived: EpisodeInput = { id: 'vegas-episode', title: 'Las Vegas trip', when: { from: Date.parse('2025-10-17'), to: Date.parse('2025-10-20') },
    people: ['ana'], where: { key: 'label:las vegas', name: 'Las Vegas' }, subjects: [], evidence: [{ collection: 'mail', id: 'personal:flowers' }],
    notes: 'Flowers · Bloom & Co · 45.00 USD', basis: 'derived', assembly_rule: 'plan_trace.v1', sensitive: [], storage_reason: 'proposal_citation' };
  const demo = new URLSearchParams(location.search).get('yours') === 'demo';
  // `?yours=absent` plays a server older than D-325: every `yours.*` method is unknown.
  // `&yours_absent=1` does the same over the demo records.
  const absent = new URLSearchParams(location.search).get('yours') === 'absent' || new URLSearchParams(location.search).has('yours_absent');
  if (new URLSearchParams(location.search).has('contact_history')) {
    occasions.set('ana-birthday', { id: 'ana-birthday', title: 'Ana birthday', month_day: '10-24', people: ['ana'], rules: [], muted: false, created_at: time, updated_at: time });
    episodes.set('museum', { ...derived, id: 'museum', title: 'Museum afternoon', storage_reason: 'owner_record', created_at: time, updated_at: time });
  }
  // `&closing_record=1` — a day closed in the chat recorded a lesson with Ana as skipped (D-343 slice 2).
  if (new URLSearchParams(location.search).has('closing_record')) {
    episodes.set('skipped-spanish', { id: 'skipped-spanish', title: 'Spanish lesson', when: { from: Date.parse('2025-10-21T18:00:00Z'), to: Date.parse('2025-10-21T19:00:00Z') },
      people: ['ana'], subjects: [], evidence: [], basis: 'declared', assembly_rule: 'owner_record.v1', sensitive: [], storage_reason: 'owner_record', outcome: 'skipped',
      created_at: time, updated_at: time });
  }
  // `&closing_days=1` — days closed in the chat (D-343 slice 5), each record a whole day on the owner's
  // clock: Wednesday's written that night, then Monday's written on Thursday. And two pursuits: "Read
  // more books", recorded over the past month, and "Learn guitar", never recorded.
  const closingDays = new URLSearchParams(location.search).has('closing_days');
  if (closingDays) {
    const day = (month: number, date: number) => ({ from: new Date(2026, month - 1, date).getTime(), to: new Date(2026, month - 1, date + 1).getTime() });
    const record = (id: string, title: string, when: { from: number; to: number }, outcome: 'done' | 'skipped', written: number, subject?: string) =>
      episodes.set(id, { id, title, when, people: [], subjects: subject ? [{ collection: 'asset', id: subject }] : [], evidence: subject ? [{ collection: 'asset', id: subject }] : [],
        basis: 'declared', assembly_rule: 'owner_record.v1', sensitive: [], storage_reason: 'owner_record', outcome, created_at: written, updated_at: written });
    record('walk', 'Went for a walk', day(10, 14), 'done', time - 3 * 86_400_000);
    record('run', 'Ran 5 km', day(10, 12), 'done', time - 2 * 86_400_000);
    record('spanish', 'Spanish lesson', day(10, 12), 'skipped', time - 2 * 86_400_000);
    record('books-16', 'Read 40 pages', day(10, 16), 'done', time - 86_400_000, 'read-books');
    record('books-15', 'No reading', day(10, 15), 'skipped', time - 2 * 86_400_000, 'read-books');
    record('books-10', 'Read 30 pages', day(10, 10), 'done', time - 7 * 86_400_000, 'read-books');
    record('books-01', 'Read a chapter', day(9, 1), 'done', time - 46 * 86_400_000, 'read-books');
    // 2026-12-06 (`&pursuit_history=1`, D-342 §37) — the reading pursuit has a part, "Read the classics", with a record.
    if (new URLSearchParams(location.search).has('pursuit_history')) {
      record('classics-14', 'Read 20 pages of Middlemarch', day(10, 14), 'done', time - 3 * 86_400_000, 'read-classics');
    }
    // 2026-12-06 (`&said_no=1`, D-342 §36) — a step the owner said no to, and why.
    if (new URLSearchParams(location.search).has('said_no')) {
      record('books-13', 'A poetry collection', day(10, 13), 'skipped', time - 4 * 86_400_000, 'read-books');
      Object.assign(episodes.get('books-13')!, { declined: true, reason: 'I hated the last one' });
      // 2026-12-08 (`&said_no_until=1`, D-342 §51) — a no until a day.
      if (new URLSearchParams(location.search).has('said_no_until')) Object.assign(episodes.get('books-13')!, { until: '2027-01-04' });
    }
    assets.set('read-books', make('read-books', { name: 'Read more books', class_id: 'pursuit', attributes: { horizon: 'this year', where_i_am: 'Halfway through the second book',
      // 2026-12-07 (`&pursuit_pace=1`) — a number to reach by a day.
      ...(new URLSearchParams(location.search).has('pursuit_pace') ? { target: '12 books' } : {}) },
      ...(new URLSearchParams(location.search).has('pursuit_pace') ? { dates: { target_on: '2026-12-31' } } : {}),
      // 2026-12-08 (`&pursuit_off=1`, D-342 §47) — taken off: How often Off, and no milestone ideas.
      ...(new URLSearchParams(location.search).has('pursuit_off') ? { settings: { how_often: 'off', milestone_ideas: false } } : {}),
      // A Daily pursuit saved before the owner could choose how to go about it.
      ...(new URLSearchParams(location.search).has('pursuit_daily') ? { settings: { how_often: 'daily', days: ['sat'] } } : {}),
      // 2026-12-08 (`&pursuit_place=1`, D-342 §48) — where it is done.
      ...(new URLSearchParams(location.search).has('pursuit_place') ? { anchors: [{ kind: 'place' as const, name: 'The library on Main Street' }] } : {}) }));
    if (new URLSearchParams(location.search).has('pursuit_history')) {
      assets.set('read-classics', make('read-classics', { name: 'Read the classics', class_id: 'pursuit', belongs_to: 'read-books' }));
    }
    // 2026-12-06 (`&milestones=1`, D-342 §39) — two milestones on the reading pursuit's path: one reached, one ahead.
    if (new URLSearchParams(location.search).has('milestones')) {
      assets.set('m-series', make('m-series', { name: 'Finish the Earthsea series', class_id: 'pursuit', belongs_to: 'read-books', status: 'retired',
        settings: { milestone: true }, dates: { target_on: '2026-09-30' }, attributes: { ended_as: 'reached' } }));
      assets.set('m-club', make('m-club', { name: 'Join a book club', class_id: 'pursuit', belongs_to: 'read-books',
        settings: { milestone: true }, dates: { target_on: '2026-11-20' } }));
    }
    assets.set('guitar', make('guitar', { name: 'Learn guitar', class_id: 'pursuit' }));
  }
  if (demo) assets.set('passport', make('passport', { name: 'Ana’s passport', class_id: 'passport', holder_contact: 'ana', dates: { expires_on: '2027-04-17' }, rules: [structuredClone(rule)] }));
  const bodyReview = new URLSearchParams(location.search).has('yours_body_review');
  let bodyGoals: YoursSnapshot['goal_progress'];
  const bodyRange = new URLSearchParams(location.search).has('yours_body_range');
  const bodyMissingReading = new URLSearchParams(location.search).has('yours_body_missing_reading');
  const staleWeight = new URLSearchParams(location.search).has('yours_body_stale_weight');
  const bodyReviewAt = Date.now() - (staleWeight ? 35 : bodyMissingReading ? 3 : 0) * 86_400_000;
  if (bodyReview) assets.set('sample-body', make('sample-body', {
    name: 'Sample Body', class_id: 'body', audience: 'owner', dates: { birth_date: '1994-02-03' },
    readings: { height: { value: 169, unit: 'cm', as_of: bodyReviewAt, evidence: [] },
      weight: { value: 65, unit: 'kg', as_of: bodyReviewAt, evidence: [] },
      ...(bodyMissingReading ? { body_fat: null } : {}) },
    // Every setting a Body has from its pack, and the two its class writes.
    settings: { sensitive: true, values_on_request: true, sources: {}, baseline_days: 14, min_days: 7, trend_days: 30,
      hrv_drop_percent: 20, resting_hr_rise_bpm: 5, short_sleep_minutes: 360, stale_weight_change_kg: 2, stale_after_days: 90,
      stale_weight_days: 30, stale_height_days: 180, class_version: 2,
      class_rule_ids: ['recovery_low', 'short_sleep', 'hrv_below_usual', 'resting_hr_above_usual'],
      chat_conversation: { session_id: 'old-body-chat', sent: [] },
      ...(bodyRange ? { ranges: { weight: { low: 62, high: 66, unit: 'kg', set_on: '2025-01-01' } } } : {}) },
  }));
  // `&yours_provenance=1` — facts from several sources, and a condition a recipe
  // reported with its evidence (D-325 §15.3).
  const provenance = demo && new URLSearchParams(location.search).has('yours_provenance');
  if (provenance) Object.assign(assets.get('passport')!, {
    document_number: 'X1234', settings: { radius_km: 5 }, attributes: { cover: new URLSearchParams(location.search).has('yours_crlf_fact') ? 'Blue\r\nSecond line' : 'Blue' },
    observations: { flickering: { active: true, certainty: 'conditional', as_of: time, source: 'recipe:fixture/porch#hash',
      evidence: [{ collection: 'home-assistant', id: 'light.porch', field: 'transitions', value: 'on and off 14 times in two minutes, not from an automation' }] } },
    field_sources: { 'dates.expires_on': { kind: 'extracted', ref: 'reception:request-1', at: time }, document_number: { kind: 'owner', ref: 'paired-owner', at: time },
      'settings.radius_km': { kind: 'confirmed_document', ref: 'file:policy', at: time }, 'attributes.cover': { kind: 'ai_guess', ref: 'guess', at: time },
      holder_contact: { kind: 'owner', ref: 'paired-owner', at: time }, 'observations.flickering': { kind: 'observation', ref: 'recipe:fixture/porch#hash', at: time } },
  } satisfies Partial<Asset>);
  const ruleFields = new URLSearchParams(location.search).has('yours_rule_fields');
  const compareReadings = new URLSearchParams(location.search).has('yours_reading_comparisons');
  if (demo && ruleFields) {
    const passport = assets.get('passport')!;
    assets.set('passport', { ...passport, dates: { ...passport.dates, issued_on: null, last_serviced_on: null },
      readings: { odometer: { value: 9000, unit: 'km', as_of: time, evidence: [] }, battery: null,
        pressure: { value: 2, unit: 'bar', as_of: time, evidence: [{ collection: 'file', id: 'pressure-certificate' }] } }, observations: { damage: null },
      rules: [...passport.rules, { ...rule, id: 'meter_service', title: 'Service by distance', consequence: 'routine', muted: true,
        verified_as_of: '2026-10-01', reaction: { notify: false, occurrence: null, emit: true }, schedule: { before: [], on_day: false },
        when: { kind: 'objective', field: 'odometer', target: 10000, unit: 'km', direction: 'rising', mode: 'usage', lead_days: 9, lead_value: 250, every: 5000 } }] });
    if (new URLSearchParams(location.search).has('yours_missing_rule')) assets.get('passport')!.rules = assets.get('passport')!.rules.filter(rule => rule.id !== 'renew');
    if (new URLSearchParams(location.search).has('yours_handoff_unknown')) assets.get('passport')!.field_sources['readings.battery'] = { kind: 'owner', ref: 'owner', at: time, revision: 'manual-unknown' };
  }
  // `?yours=parts`: a boiler that belongs to a house and sets none of the house's facts itself.
  if (new URLSearchParams(location.search).get('yours') === 'parts') {
    assets.set('house', make('house', { name: 'House', audience: 'household', exact_address: '1 Main Street', anchors: [{ kind: 'place', name: 'Home' }] }));
    assets.set('boiler', make('boiler', { name: 'Boiler', class_id: 'boiler', belongs_to: 'house' }));
  }
  const relationships = new URLSearchParams(location.search).get('yours') === 'relations';
  if (relationships) {
    for (let index = 0; index < 55; index++) { const id = `asset-${String(index).padStart(2, '0')}`; assets.set(id, make(id, { name: `Stored asset ${index}` })); }
    assets.set('house-a', make('house-a', { name: 'Main house', audience: 'household', anchors: [{ kind: 'place', name: 'Home' }] }));
    assets.set('flat-b', make('flat-b', { name: 'Garden flat', anchors: [{ kind: 'place', name: 'Garden' }] }));
    assets.set('boiler-current', make('boiler-current', { name: 'Kitchen boiler', class_id: 'boiler', serial_number: 'CUR001', belongs_to: 'house-a' }));
    assets.set('boiler-duplicate', make('boiler-duplicate', { name: 'Kitchen boiler', class_id: 'boiler', serial_number: 'ALT002', belongs_to: 'house-a' }));
    assets.set('sensor', make('sensor', { name: 'Boiler sensor', belongs_to: 'boiler-current' }));
    assets.set('probe', make('probe', { name: 'Boiler probe', belongs_to: 'sensor' }));
    assets.set('kit-private', make('kit-private', { name: 'Camera kit', serial_number: 'KIT-47', audience: 'owner' }));
    assets.set('kit-shared', make('kit-shared', { name: 'Camera kit', serial_number: 'KIT-12', audience: 'household' }));
    assets.set('lens', make('lens', { name: 'Zoom lens', serial_number: 'ZL-82', belongs_to: 'kit-private' }));
    assets.set('zz-cabin', make('zz-cabin', { name: 'Mountain cabin', audience: 'owner', anchors: [{ kind: 'place', name: 'Mountains' }] }));
  }
  // The server's effective read: a part inherits what it does not set itself.
  const effective = (asset: Asset): Asset => {
    const parent = asset.belongs_to ? assets.get(asset.belongs_to) : undefined; if (!parent) return asset;
    const view = structuredClone(asset); const inherited: Record<string, string> = {};
    if (view.audience === undefined && parent.audience !== undefined) { view.audience = parent.audience; inherited.audience = parent.id; }
    if (!view.anchors.some(anchor => anchor.kind === 'place')) {
      const places = parent.anchors.filter(anchor => anchor.kind === 'place'); if (places.length) { view.anchors.push(...places); inherited.anchors = parent.id; }
      if (view.exact_address === undefined && parent.exact_address !== undefined) { view.exact_address = parent.exact_address; inherited.exact_address = parent.id; }
    }
    return Object.keys(inherited).length ? { ...view, inherited_fields: inherited } : view;
  };
  const commitment: Commitment = { id: 'passport-commitment', source_id: 'recued.commitment', direction: 'outbound', statement: 'Renew · Ana’s passport', derivation: 'rule_emitted',
    promised_at: time, promised_for_at: Date.parse('2027-04-17'), expiry_policy: 'escalate_overdue', lifecycle_state: 'pending', due_status: 'not_due',
    lifecycle_changed_at: time, due_status_changed_at: time, state_changed_at: time, created_at: time, updated_at: time, last_seen_at: time,
    sync_state: 'live', conflict_policy: 'recued_wins', blocks_task_ids: [], blocks_project_ids: [] };
  const dueOccurrences: YoursSnapshot['occurrences'] = [];
  if (demo && new URLSearchParams(location.search).has('yours_due_queue')) {
    const dueItem = (id: string, title: string, due_on: string | null, task: Commitment | null = null): YoursSnapshot['occurrences'][number] =>
      ({ id, title, due_on, commitment: task, asset_id: 'passport', rule_id: id, question: false, current_ask_id: null, later_until: null });
    const dueTask = (id: string, title: string, at: string, status: Commitment['due_status']) => dueItem(id, title, at.slice(0, 10), {
      ...commitment, id: `${id}-commitment`, statement: title, promised_for_at: Date.parse(at), due_status: status,
    });
    // The timed task has a different UTC date from its local date in the Pacific test.
    dueOccurrences.push(
      dueTask('meter', 'Inspect the meter', '2026-11-22', 'overdue'),
      dueTask('insurance', 'Check insurance', '2026-11-24', 'due_soon'),
      dueTask('gate', 'Check gate tonight', '2026-11-25T07:30:00Z', 'due_soon'),
      dueTask('alarm', 'Test smoke alarm', '2026-11-25', 'not_due'),
      { ...dueItem('birthday-notice', 'Birthday reminder', '2026-11-24'), asset_id: 'ana-birthday', subject_kind: 'occasion' },
      { ...dueItem('boiler-date', 'When was the boiler serviced?', null), question: true },
    );
    if (new URLSearchParams(location.search).has('yours_due_queue_extended')) {
      for (let index = 1; index <= 10; index++) {
        dueOccurrences.push(dueTask(`work-demo-${index}`, `Workshop check ${index}`, '2026-12-01', 'not_due'));
      }
    }
  }
  const proposals = new Map<string, ProactiveProposal>();
  // `&occasion_history=1` (with contact_history) — Ana's birthday has a history of two
  // episodes and a suggestion that would change its reminder (D-325 §15.2, P44).
  if (new URLSearchParams(location.search).has('occasion_history')) {
    occasions.set('ana-birthday', { ...occasions.get('ana-birthday')!, rules: [{ ...rule, id: 'date', title: 'Ana birthday', consequence: 'routine', expiry_policy: 'strict_expire',
      when: { kind: 'expiry', field: 'next_on' }, reaction: { notify: true, occurrence: 'notice', emit: false }, schedule: { before: [{ amount: 1, unit: 'weeks' }], on_day: true } }] });
    episodes.set('museum', { ...episodes.get('museum')!, occasion_id: 'ana-birthday' });
    episodes.set('dinner', { ...derived, id: 'dinner', title: 'Birthday dinner', occasion_id: 'ana-birthday', evidence: [{ collection: 'mail', id: 'personal:dinner' }],
      basis: 'declared', storage_reason: 'owner_record', created_at: time, updated_at: time });
    proposals.set('occasion-timing', { id: 'occasion-timing', key: 'occasion-timing', kind: 'schedule', title: 'Review reminder timing · Ana birthday',
      explanation: 'You bought flowers about ten days ahead each year. Start the reminder two weeks before?', state: 'proposed', confidence: 'medium', origin: 'learner',
      sources: [{ collection: 'occasion', id: 'ana-birthday' }], subject: { collection: 'occasion', id: 'ana-birthday' },
      payload: { occasion_id: 'ana-birthday', rule_id: 'date', schedule: { before: [{ amount: 2, unit: 'weeks' }], on_day: true } }, created_at: time, updated_at: time });
  }
  if (ruleFields) proposals.set('rule-review', { id: 'rule-review', key: 'rule-review', kind: 'rule', title: 'Review issue-date check',
    explanation: 'Review this proposed rule before enabling it.', state: 'proposed', confidence: 'medium', origin: 'owner', sources: [],
    payload: { asset_id: 'passport', rule: { ...rule, id: 'issue_check', title: 'Check issue date', enabled: false, consequence: 'routine',
      when: { kind: 'expiry', field: 'issued_on' }, schedule: { before: [], on_day: true } } }, created_at: time, updated_at: time });
  if (ruleFields) proposals.set('schedule-review', { id: 'schedule-review', key: 'schedule-review', kind: 'schedule', title: 'Review renewal reminders',
    explanation: 'Review a proposed change to renewal reminder times.', state: 'proposed', confidence: 'medium', origin: 'owner', sources: [],
    payload: { asset_id: 'passport', rule_id: 'renew', schedule: { before: [{ amount: 2, unit: 'weeks' }], on_day: true } }, created_at: time, updated_at: time });
  // A stay read from an email: its country and days are known, who travels is not.
  if (new URLSearchParams(location.search).has('yours_trip')) proposals.set('trip', { id: 'trip', key: 'trip-details:booking:stay', kind: 'trip',
    title: 'Who is travelling? · Casa Limón stay (CL-77120)', explanation: 'Choose each traveller and the trip dates.', state: 'proposed', confidence: 'high', origin: 'pack',
    sources: [{ collection: 'booking', id: 'stay' }], subject: { collection: 'booking', id: 'stay' }, created_at: time, updated_at: time,
    payload: { proposal_class: 'trip-details', trip: { subject: { collection: 'booking', id: 'stay' }, travellers: [], destination_country: 'ES', entry_on: '2027-02-14', exit_on: '2027-02-21' } } });
  if (relationships) proposals.set('link-review', { id: 'link-review', key: 'link-review', kind: 'link', title: 'Boiler belongs to a home',
    explanation: 'Choose the home this boiler belongs to.', state: 'proposed', confidence: 'high', origin: 'owner', sources: [],
    payload: { asset_id: 'boiler-current', parent_id: 'zz-cabin' }, created_at: time, updated_at: time });
  if (demo) proposals.set('receipt', { id: 'receipt', key: 'receipt', kind: 'asset', title: 'LG television', explanation: 'A stored Store receipt names this television. Warranty ends 2027-10-10.',
    confidence: 'high', state: 'proposed', origin: 'intake', lane: 'likely_asset', merchant: 'Store', sources: [{ collection: 'mail', id: 'personal:receipt' }],
    payload: { asset: { name: 'LG television', class_id: 'warranty_purchase', dates: { warranty_ends_on: '2027-10-10' } } }, created_at: time, updated_at: time });
  if (demo && new URLSearchParams(location.search).has('yours_focus_corrections')) {
    for (const id of ['passport-review-a', 'passport-review-b']) proposals.set(id, { ...proposals.get('receipt')!, id, key: id,
      title: 'Review passport', explanation: 'Check this proposed passport update.', merchant: undefined, sources: [],
      subject: { collection: 'asset', id: 'passport' }, payload: { asset: { name: 'Ana’s passport', class_id: 'passport' } } });
  }
  if (demo && new URLSearchParams(location.search).has('yours_proposal_pages')) {
    const receipt = proposals.get('receipt')!;
    for (let n = 1; n <= 59; n++) {
      const id = `receipt-${String(n).padStart(2, '0')}`;
      const title = `Workshop purchase ${String(n).padStart(2, '0')}`;
      proposals.set(id, { ...receipt, id, key: id, title,
        payload: { ...receipt.payload, asset: { name: title, class_id: 'warranty_purchase' } } });
    }
  }
  if (demo && new URLSearchParams(location.search).has('yours_proposal_service')) {
    const id = 'service-review';
    proposals.set(id, { id, key: id, kind: 'completion', title: 'Review service details', explanation: 'Confirm when the service happened.',
      confidence: 'medium', state: 'proposed', origin: 'owner', sources: [], subject: { collection: 'asset', id: 'passport' },
      payload: { asset_id: 'passport', on: '2026-10-10', reading: 120, unit: 'hours' }, created_at: time, updated_at: time });
  }
  if (new URLSearchParams(location.search).has('learning')) {
    const base = { confidence: 'medium' as const, state: 'proposed' as const, origin: 'learner' as const, sources: [], created_at: time, updated_at: time };
    proposals.set('ranking', { ...base, id: 'ranking', key: 'ranking', kind: 'ranking', title: 'Review passport ranking', explanation: 'Three owner completions support this ranking.', payload: { ranking_factor: 1.3 } });
    proposals.set('relation', { ...base, id: 'relation', key: 'relation', kind: 'relation', title: 'Relate trips to travel documents', explanation: 'Three distinct trip openings.', payload: { relation: { target_class: 'passport', sphere: 'personal', evidence: [] } } });
    proposals.set('habit', { ...base, id: 'habit', key: 'habit', kind: 'habit', title: 'An annual task? · Buy flowers', explanation: 'Three consecutive years of owner acceptance.', payload: {
      occasion: { title: 'Ana birthday', month_day: '10-24', people: ['ana'], muted: false, rules: [] },
      rule: { ...rule, id: 'habit_flowers', title: 'Buy flowers', enabled: false, consequence: 'routine', expiry_policy: 'strict_expire', when: { kind: 'expiry', field: 'next_on', offset: { amount: 2, unit: 'days' } }, schedule: { before: [{ amount: 1, unit: 'weeks' }], on_day: true } } } });
  }
  let failures = new URLSearchParams(location.search).has('yours_fail_once') ? 1 : 0;
  let progressMeanwhile = new URLSearchParams(location.search).has('yours_progress_meanwhile');
  let loseMute = new URLSearchParams(location.search).has('yours_lose_rule_mute');
  let failRule = new URLSearchParams(location.search).has('yours_fail_rule_once');
  let proposalToFail = new URLSearchParams(location.search).get('yours_fail_proposal_once');
  let withdrawProposalRead = new URLSearchParams(location.search).has('yours_fail_confirmation_once');
  let proposalReadUnavailable = false;
  let number = 0;
  const fileLinks: Link[] = [];
  const identityLinks = new Map<string, Set<string>>();
  let assetSearchFailures = new URLSearchParams(location.search).has('yours_asset_search_fail_once') ? 1 : 0;
  const receipt: FileAttachmentSelection = { file_id: 'file:received:receipt', source_file_id: 'file:received:receipt',
    filename: 'Passport receipt.txt', mime_type: 'text/plain', media_class: 'document', size: 16, selection_revision: 'fixture-v1', library_version_key: 'receipt-v1' };
  let currentReceipt = receipt;
  const citedFiles = new Map<string, FileAttachmentSelection>();
  (globalThis as { __assetReplaceEvidenceFile?: () => void }).__assetReplaceEvidenceFile = () => {
    currentReceipt = { ...receipt, filename: 'Updated passport receipt.txt', selection_revision: 'fixture-v2', library_version_key: 'receipt-v2' };
  };
  const pagedFiles = new URLSearchParams(location.search).has('yours_file_pages');
  const retainedFiles = () => [currentReceipt, ...(pagedFiles ? [{ ...receipt, file_id: 'file:received:certificate',
    source_file_id: 'file:received:certificate', filename: 'Boiler certificate.txt' }] : [])];
  const selectedFile = (id: string) => citedFiles.get(id) ?? retainedFiles().find(file => file.file_id === id);
  const fileDetailsMode = new URLSearchParams(location.search).get('yours_file_details');
  let linkFailure = fileDetailsMode === 'links-fail-once';
  let attachmentChange = new URLSearchParams(location.search).get('yours_attachment_change');
  let metadataFailures = fileDetailsMode === 'retry' ? 1 : 0;
  if (fileDetailsMode) fileLinks.push({ _id: 'existing-file', _collection: 'link', from_collection: 'asset', from_id: 'passport', to_collection: 'file', to_id: receipt.file_id, role: 'attachment', authored_by_recipe_id: 'owner', created_at: time });
  if (fileDetailsMode === 'duplicates') {
    const other = 'file:received:older';
    citedFiles.set(other, { ...receipt, file_id: other, source_file_id: other, selection_revision: 'other-v1', library_version_key: 'other' });
    fileLinks.unshift({ ...fileLinks[0]!, _id: 'old-file', to_id: other });
    assets.get('passport')!.attributes[ASSET_DOCUMENT_DETAILS_ATTRIBUTE] = {
      [other]: { purpose: 'Old inspection', revision: 'A1' }, [receipt.file_id]: { purpose: 'Renewal', revision: 'B2' },
    };
  }
  let savedEvidence: import('@recued/contracts').YoursCommandResult | undefined;
  if (fileDetailsMode === 'unconfirmed') assets.get('passport')!.readings.odometer!.evidence.push({ collection: 'file', id: receipt.file_id });
  const spherePlacements = new Map<string, { sphere?: 'personal' | 'professional'; reason: string; pinned: boolean; source?: string }>();
  const occasionWorkspace = new URLSearchParams(location.search).has('yours_occasion_workspace');
  const appointments = { slug: 'work', calendar_id: 'appointments', name: 'Appointments' };
  let occasionCalendar: OccasionCalendarChoice | null = appointments;
  let loseMuteReply = new URLSearchParams(location.search).has('yours_occasion_lost_mute');
  let failNextDate = new URLSearchParams(location.search).has('yours_occasion_fail_next');
  if (occasionWorkspace) {
    const add = (id: string, title: string, on: string, options: Partial<Occasion> = {}) => {
      occasions.set(id, { id, title, month_day: on.slice(5), source_next_on: on, people: [], rules: [], muted: false,
        created_at: time, updated_at: time + 1, ...options });
      spherePlacements.set(JSON.stringify(['occasion', id]), { sphere: 'professional', reason: 'placed by you', pinned: true });
    };
    add('clinic-follow-up', 'Clinic follow-up', '2026-11-20', {
      after_each: true, time: '09:30', time_zone: 'America/Los_Angeles', alert_minutes: 30, in_calendar: true, updated_at: time + 2,
      rules: [{ ...rule, id: 'clinic-records', title: 'Bring clinic records', consequence: 'routine', when: { kind: 'expiry', field: 'next_on' } }],
    });
    add('team-review', 'Team review', '2026-12-03', { updated_at: time + 2 });
    add('last-year-review', 'Last year’s review', '2026-10-18');
    for (let index = 1; index <= 52; index++) {
      const name = String(index).padStart(2, '0');
      add(`site-visit-${name}`, `Site visit ${name}`, new Date(Date.UTC(2027, 0, index * 2 - 1)).toISOString().slice(0, 10));
    }
    // The nearest date is on the last server page, which is ordered by last update.
    add('permit-renewal', 'Permit renewal', '2026-12-01', { updated_at: time });
    episodes.set('clinic-first-visit', { ...derived, id: 'clinic-first-visit', title: 'First clinic appointment', occasion_id: 'clinic-follow-up',
      basis: 'declared', storage_reason: 'owner_record', created_at: time, updated_at: time });
  }
  if (new URLSearchParams(location.search).has('yours_episode_workspace')) {
    const add = (id: string, title: string, from: number, options: Partial<Episode> = {}) => {
      const episode: Episode = { id, title, when: { from, to: from + 30 * 60_000 }, people: [], subjects: [], evidence: [], sensitive: [],
        basis: 'declared', storage_reason: 'owner_record', sphere: 'professional', created_at: time, updated_at: time, ...options };
      episodes.set(id, episode);
      spherePlacements.set(JSON.stringify(['episode', id]), { sphere: episode.sphere, reason: 'placed by you', pinned: true });
    };
    for (let index = 1; index <= 65; index++) {
      const number = String(index).padStart(2, '0');
      add(`daily-entry-${number}`, index === 1 ? 'Design review' : `Daily entry ${number}`, Date.UTC(2026, 10, 23 - index, 18),
        index === 61 ? { evidence: [{ collection: 'asset', id: 'passport' }] } : {});
    }
    add('personal-check-in', 'Personal check-in', Date.UTC(2026, 10, 23, 18), { sphere: 'personal' });
    if (new URLSearchParams(location.search).has('episode_people')) add('team-lunch', 'Team lunch', Date.UTC(2026, 9, 17, 19), {
      people: ['ana', 'mira', 'missing-83612340'], notes: 'Window seat', where: { key: 'hall', name: 'Harbor Hall' },
    });
    add('design-review', 'Design review', Date.UTC(2026, 9, 17, 20), {
      people: ['ana'], where: { key: 'studio', name: 'Studio' }, notes: 'Confirm the prototype photos before sharing.',
      evidence: [{ collection: 'mail', id: 'personal:flowers' }],
    });
  }
  if (dueOccurrences.length) {
    const workTasks = dueOccurrences.flatMap(item => item.id.startsWith('work-demo-') && item.commitment ? [item.commitment.id] : []);
    for (const id of [commitment.id, 'gate-commitment', ...workTasks]) {
      spherePlacements.set(JSON.stringify(['commitment', id]), { sphere: 'professional', reason: 'placed by you', pinned: true });
    }
  }
  if (new URLSearchParams(location.search).has('yours_asset_spheres')) for (const asset of assets.values()) {
    const sphere = asset.id.startsWith('filter-missing-') ? 'professional' : asset.id.startsWith('filter-overdue-') ? 'personal' : undefined;
    if (sphere) spherePlacements.set(JSON.stringify(['asset', asset.id]), { sphere, reason: 'placed by you', pinned: true });
  }
  if (closingDays && new URLSearchParams(location.search).has('yours_pursuit_workspace')) {
    for (let day = 1; day <= 12; day++) {
      const dayOfMonth = String(day).padStart(2, '0'); const id = `practice-${dayOfMonth}`;
      assets.set(id, make(id, { name: `Practice ${dayOfMonth}`, class_id: 'pursuit', dates: { target_on: `2026-11-${dayOfMonth}` } }));
    }
    const books = assets.get('read-books')!;
    books.dates.target_on = '2026-12-01';
    books.readings.progress = { value: 2, unit: 'books', as_of: time, evidence: [] };
    spherePlacements.set(JSON.stringify(['asset', 'guitar']), { sphere: 'professional', reason: 'placed by you', pinned: true });
  }
  const placementFor = (ref: { collection: string; id: string }): Omit<YoursSnapshot['sphere_placements'][number], 'ref'> => spherePlacements.get(JSON.stringify([ref.collection, ref.id])) ?? { reason: 'unsorted', pinned: false };
  const sourceSpheres = new Map<string, 'personal' | 'professional'>([['mail:personal', 'personal'], ['calendar:work', 'professional']]);
  let delivery: SituationDeliveryStatus = { settings: { frequency: 'weekly', weekday: 1, time: '08:00', day_of: true, look_ahead_days: 7 }, last_run: null, last_sent: null };
  // `&close_day=1` — a server that names Close the day (D-343 slice 4), so its card shows.
  let agenda: SituationAgendaStatus = { settings: { enabled: false, time: '07:00', day: 'today', frequency: 'daily', weekday: 1 }, last_run: null, last_sent: null, pending: 0, uncertain: 0,
    ...(new URLSearchParams(location.search).has('close_day') ? { close_day: { settings: { enabled: false, time: '21:00' }, last_run: null, last_sent: null, pending: 0, uncertain: 0 } } : {}) };
  let householdTelegram: NonNullable<YoursSnapshot['household']>['telegram'] = null;
  let householdHA: import('@recued/contracts').HouseholdHomeAssistantSelection | null = null;
  const familyGroup = () => ({ connection_name: 'Family', connection_enrolled_at: 200, recipient: '-100123', selected_at: time });
  // The group chosen, or switched off, on another device while Settings was away.
  if (typeof window !== 'undefined') window.__householdFixture = { setGroup: on => { householdTelegram = on ? familyGroup() : null; } };
  // `?household=group`: the household's Telegram group is already chosen.
  if (new URLSearchParams(location.search).get('household') === 'group') householdTelegram = familyGroup();
  const today = (input: { now: number; before: number }): ProactiveToday => {
    const when = { from: input.now + 2 * 86_400_000, to: input.now + 2 * 86_400_000 + 3600_000 };
    const evidence = [{ collection: 'asset', id: 'passport' }];
    const dimension = <T>(value: T | null, verdict: 'match' | 'outside' | 'unknown') => ({ value, verdict, basis: 'declared' as const, evidence });
    // `?today_bill`: a bill, which Today links to its own facts (D-325 Option A).
    const bills: SituationCluster[] = new URLSearchParams(location.search).has('today_bill') ? [{ id: 'bills', subjects: [], span: null, omitted: 0, items: [
      { ref: { collection: 'mail_fact', id: 'mthing_bill' }, kind: 'bill', what: dimension('Bill: Acme Power', 'match'), when: dimension(null, 'unknown'),
        where: dimension(null, 'unknown'), who: dimension(null, 'unknown'), reasons: ['due'], basis: 'derived', evidence: [], consequence: 'routine', updated_at: time },
    ] }] : [];
    const trip: SituationCluster[] = demo ? [{ id: 'lisbon-trip', subjects: [{ collection: 'booking', id: 'trip' }], span: when, omitted: 0, items: [
      { ref: { collection: 'booking', id: 'trip' }, kind: 'booking', what: dimension('Lisbon trip', 'match'), when: dimension(when, 'match'),
        where: dimension({ key: 'city:lisbon', name: 'Lisbon' }, 'match'), who: dimension(['contact-ana'], 'match'), reasons: ['due'], basis: 'declared', evidence: [], consequence: 'routine', updated_at: time },
      { ref: { collection: 'asset', id: 'passport' }, kind: 'asset_rule', what: dimension('Passport expiry', 'outside'),
        when: dimension({ from: commitment.promised_for_at!, to: commitment.promised_for_at! }, 'outside'), where: dimension(null, 'unknown'), who: dimension(['contact-ana'], 'match'),
        reasons: ['related'], basis: 'declared', evidence, consequence: 'floor', updated_at: time },
    ] }] : [];
    return { situations: { clusters: [...trip, ...bills], omitted: 0, ambiguous: [] }, ...(demo ? { people: { 'contact-ana': 'Ana Lima' } } : {}),
      occurrences: demo && commitment.lifecycle_state === 'pending' ? [{ id: 'passport-occurrence', asset_id: 'passport', asset_name: 'Ana’s passport', question: false, reminders_started: true, commitment,
        renewal: { field: 'expires_on', current: '2027-04-17' }, ...(acknowledged ? { acknowledged: true as const } : {}) }] : [],
      proposal_count: proposals.size, newest_proposal: proposals.size ? { id: 'receipt', title: 'LG television' } : null, phone_ready: false,
      unmatched_replies: demo ? [{ id: 'unmatched', text: 'done', reason: 'no_item_number', created_at: time }] : [],
      ...(new URLSearchParams(location.search).has('streams') ? { stream: true as const } : {}),
      // `&suggestions=1` — today's AI suggestions, finished (D-340 slice 4): a long word in them, to wrap.
      ...(new URLSearchParams(location.search).has('suggestions') ? { suggestions: { day: '2026-09-08', session_id: 'agenda suggestions/1',
        text: 'Leave at 08:10 for the dentist: the A4 is closed.\nBring the referral, https://clinic.example.test/referrals/AnaLimaOrthodonticsFollowUpReferralLetter2026November.' } } : {}) };
  };
  const snapshot = (input: YoursReadRequest): YoursSnapshot => {
    const term = input.search?.trim().toLowerCase() ?? '';
    const legacyFilters = new URLSearchParams(location.search).has('yours_without_asset_filters');
    const onLoan = input.asset_filter === 'on_loan' && !legacyFilters;
    const legacySpheres = new URLSearchParams(location.search).has('yours_without_asset_sphere');
    const unavailable = new URLSearchParams(location.search).has('yours_asset_filter_unavailable') ? 1 : 0;
    const summaryFor = (asset: Asset): YoursAssetSummary => summaryRows.find(row => row.asset_id === asset.id) ?? {
      asset_id: asset.id, open_tasks: demo && asset.id === 'passport' && commitment.lifecycle_state === 'pending' ? 1 : 0,
      active_rules: ['active', 'lent'].includes(asset.status) ? asset.rules.filter(rule => rule.enabled).length : 0, missing: [],
      next_due: demo && asset.id === 'passport' && commitment.lifecycle_state === 'pending' ? {
        on: '2027-04-17', title: commitment.statement, rule_id: 'renew', commitment_id: commitment.id, state: 'upcoming', estimated: false } : null,
    };
    const matching = [...assets.values()].filter(asset => !asset.deleted_at && (!term || asset.name.toLowerCase().includes(term) || asset.class_id?.toLowerCase().includes(term)
      || input.parent_picker && (asset.serial_number?.toLowerCase().includes(term)
        || asset.anchors.some(a => a.kind === 'place' && a.name?.toLowerCase().includes(term)))))
      .filter(asset => !input.asset_sphere || legacySpheres || (placementFor({ collection: 'asset', id: asset.id }).sphere ?? 'unsorted') === input.asset_sphere)
      .filter(asset => !input.asset_filter || legacyFilters || (onLoan ? asset.id === lending.asset_id && !!lending.current
        : input.asset_filter === 'missing_facts' ? summaryFor(asset).missing.length > 0 : summaryFor(asset).next_due?.state === 'overdue'));
    // D-342 — the Pursuits tab reads pursuits alone, and the Assets tab every asset but them.
    const pursuitsListed = input.pursuits === undefined ? matching
      : matching.filter(asset => (asset.class_id === 'pursuit') === (input.pursuits === 'only'));
    const ordered = pursuitsListed.sort((a, b) => b.updated_at - a.updated_at || a.id.localeCompare(b.id));
    const selected = (input.asset_id ? [...assets.values()].filter(asset => input.asset_id === asset.id && !asset.deleted_at)
      : ordered.slice(input.offset ?? 0, (input.offset ?? 0) + (input.limit ?? 50))).map(effective);
    const current = lending.current;
    const today = assetDateAt(time, 'UTC');
    const asset_open_loans: YoursSnapshot['asset_open_loans'] = current && selected.some(asset => asset.id === lending.asset_id)
      ? [{ ...current, asset_id: lending.asset_id,
          due_state: !current.due_on ? 'undated' : current.due_on < today ? 'overdue' : current.due_on === today ? 'today' : 'upcoming' }] : [];
    const parent = input.asset_id && selected[0]?.belongs_to ? assets.get(selected[0].belongs_to) : undefined;
    const related = new Map<string, Asset>(parent ? [[parent.id, effective(parent)]] : []);
    const queue = input.asset_id ? [...assets.values()].filter(asset => asset.belongs_to === input.asset_id) : [];
    while (queue.length) { const asset = queue.shift()!; if (related.has(asset.id)) continue; related.set(asset.id, effective(asset));
      if (asset.retirement === 'part') queue.push(...[...assets.values()].filter(row => row.belongs_to === asset.id)); }
    const linked = identityLinks.get(input.asset_id ?? '') ?? new Set<string>();
    const asset_links = [...linked].flatMap(id => {
      const asset = assets.get(id);
      return asset ? [{ kind: 'linked' as const, record: assetLinkIdentity(effective(asset)) }] : [];
    });
    const other = input.review_asset_link && assets.get(input.review_asset_link);
    const asset_link_review: YoursSnapshot['asset_link_review'] = selected[0] && other ? {
      asset: assetLinkIdentity(selected[0]), other: assetLinkIdentity(effective(other)),
      kind: linked.has(other.id) ? 'linked' : 'unlinked', revision: 'fixture-review',
    } : undefined;
    // As the server reads them: an occasion's page gets the suggestions that would change
    // it (§15.2), and no list but an episode's own address shows one the owner hid (P44).
    const hidden = (id: string) => suppressions.some(row => row.kind === 'episode' && !row.of && row.value === id);
    // D-343 slice 5 — as the server lists them: by when each happened, the latest first; an asset's
    // page the episodes that cite it; and each pursuit's activity from those done.
    const cites = (row: Episode, id: string) => row.subjects.some(ref => ref.collection === 'asset' && ref.id === id);
    const listedEpisodes = [...episodes.values()].filter(row => input.episode_id ? row.id === input.episode_id
      : !hidden(row.id) && (!input.occasion_id || row.occasion_id === input.occasion_id) && (!input.asset_id || cites(row, input.asset_id)))
      .sort((a, b) => b.when.from - a.when.from || b.updated_at - a.updated_at || a.id.localeCompare(b.id));
    const episodeLimit = input.limit ?? 50;
    const requestedOffset = input.offset ?? 0;
    const anchor = input.episode_anchor ? listedEpisodes.findIndex(row => row.id === input.episode_anchor) : -1;
    const episodeOffset = anchor >= 0 && (anchor < requestedOffset || anchor >= requestedOffset + episodeLimit)
      ? Math.floor(anchor / episodeLimit) * episodeLimit : requestedOffset;
    const episodePage = input.episode_id ? listedEpisodes : listedEpisodes.slice(episodeOffset, episodeOffset + episodeLimit);
    const listedOccasions = [...occasions.values()].filter(row => !input.occasion_id || row.id === input.occasion_id);
    const occasionPage = occasionWorkspace && !input.occasion_id
      ? listedOccasions.sort((a, b) => b.updated_at - a.updated_at || a.id.localeCompare(b.id)).slice(input.offset ?? 0, (input.offset ?? 0) + (input.limit ?? 50))
      : listedOccasions;
    const localDay = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const pursuitIds = new URLSearchParams(location.search).has('yours_without_pursuit_activity') ? undefined
      : input.pursuits === 'only' ? selected.map(asset => asset.id) : input.asset_id && selected[0]?.class_id === 'pursuit' ? [selected[0].id] : undefined;
    const pursuit_activity = pursuitIds ? Object.fromEntries(pursuitIds.flatMap(id => {
      const days = [...new Set([...episodes.values()].filter(row => !hidden(row.id) && row.outcome !== 'skipped' && cites(row, id)).map(row => localDay(row.when.from)))].sort();
      const first = localDay(time - 29 * 86_400_000);
      return days.length ? [[id, { last_on: days.at(-1)!, days_30: days.filter(on => on >= first).length }]] : [];
    })) : undefined;
    // 2026-12-06 (`&pursuit_tasks=1`, D-342 §35) — a pursuit's own page lists its tasks, open first, then done.
    const pursuit_tasks = new URLSearchParams(location.search).has('pursuit_tasks') && input.asset_id && selected[0]?.class_id === 'pursuit'
      ? [...pursuitTasks.filter(row => row.pursuit_ids?.includes(selected[0]!.id) && !row.done), ...pursuitTasks.filter(row => row.pursuit_ids?.includes(selected[0]!.id) && row.done)
        .sort((a, b) => (b.completed_at ?? 0) - (a.completed_at ?? 0))] : undefined;
    // 2026-12-06 (`&pursuit_history=1`, D-342 §37) — a pursuit's own page gets its History: the records of it and of its
    // part, and its tasks done, newest first; `&history_page=N` reads N lines until the page asks for more.
    let pursuit_history: YoursPursuitHistoryEntry[] | undefined; let pursuit_history_more = false;
    if (new URLSearchParams(location.search).has('pursuit_history') && input.asset_id && selected[0]?.class_id === 'pursuit') {
      const own = selected[0].id; const parts = own === 'read-books' ? [{ id: 'read-classics', name: 'Read the classics' }] : [];
      const lines: YoursPursuitHistoryEntry[] = [
        ...[...episodes.values()].filter(row => !hidden(row.id) && (cites(row, own) || parts.some(part => cites(row, part.id)))).map((row): YoursPursuitHistoryEntry => {
          const via = cites(row, own) ? undefined : parts.find(part => cites(row, part.id));
          return { kind: 'record', at: row.when.from, episode: row, ...(via ? { through: via } : {}) };
        }),
        ...pursuitTasks.filter(row => row.done && row.completed_at !== undefined && row.pursuit_ids?.includes(own))
          .map((row): YoursPursuitHistoryEntry => ({ kind: 'task', at: row.completed_at!, task: row })),
      ].sort((a, b) => b.at - a.at);
      const limit = input.history_limit ?? Number(new URLSearchParams(location.search).get('history_page') ?? 50);
      pursuit_history = lines.slice(0, limit); pursuit_history_more = lines.length > limit;
    }
    // 2026-12-06 (`&milestones=1`, D-342 §39) — a pursuit's page gets its path, and says this server keeps milestones.
    const milestonesOn = new URLSearchParams(location.search).has('milestones');
    let pursuit_path: YoursPursuitMilestone[] | undefined;
    if (milestonesOn && input.asset_id && selected[0]?.class_id === 'pursuit') {
      const own = selected[0]; const found: YoursPursuitMilestone[] = []; const walk = [own];
      while (walk.length > 0) {
        const parent = walk.shift()!;
        for (const child of [...assets.values()].filter(row => row.belongs_to === parent.id && row.class_id === 'pursuit')) {
          walk.push(child);
          if (child.settings.milestone !== true) continue;
          const on = typeof child.dates.target_on === 'string' ? child.dates.target_on : undefined;
          const status = child.status === 'active' || child.status === 'lent' ? 'ahead' as const : child.attributes.ended_as === 'reached' ? 'reached' as const : 'let_go' as const;
          found.push({ id: child.id, name: child.name, ...(on ? { on } : {}), status, ...(parent.id !== own.id ? { through: { id: parent.id, name: parent.name } } : {}) });
        }
      }
      found.sort((a, b) => (a.on ?? '9999-12-31').localeCompare(b.on ?? '9999-12-31'));
      const next = found.find(row => row.status === 'ahead'); if (next) next.next = true;
      pursuit_path = found;
    }
    // 2026-11-30 (`&pursuit_schedule=1`) — a pursuit's own page says when it next comes up.
    // 2026-12-07 (`&pursuit_pace=1`, D-342 §42 slice 3) — and where it stands against 12 books by the year's end, as the
    //   server works it out for the morning (`YoursPursuitSchedule.pace`).
    const pacePage = new URLSearchParams(location.search).has('pursuit_pace');
    const offPage = new URLSearchParams(location.search).has('pursuit_off');
    // 2026-12-11 (D-342 §53) — paused as the server reads it (`pursuitPausedUntil`): until the day the latest no that names one
    //   gives (`&said_no_until=1`'s, or one paused from its page), unless the owner ended the pause after that no (§52).
    const pausingNo = listedEpisodes.find(row => row.declined === true && typeof row.until === 'string');
    const liftedAt = selected[0]?.settings?.pause_lifted_at;
    const pausedUntil = pausingNo && pausingNo.until! > localDay(time) && !(typeof liftedAt === 'number' && pausingNo.updated_at <= liftedAt)
      ? pausingNo.until : undefined;
    const pursuit_schedule = new URLSearchParams(location.search).has('pursuit_schedule') && input.asset_id && selected[0]?.class_id === 'pursuit'
      ? { pursuit_id: selected[0].id, today: localDay(time), last_done_on: '2026-10-16',
        // 2026-12-08 (`&pursuit_off=1`) — none while it is Off, and no milestone idea with its ideas off.
        ...(offPage ? { step: { off: 'how_often_off' as const }, evening: { off: 'how_often_off' as const } }
          // 2026-12-08 (`&said_no_until=1`) — paused until the day the no names; 2026-12-11 (D-342 §52) — until the owner ends it.
          : pausedUntil !== undefined
            ? { step: { from: pausedUntil, paused_until: pausedUntil },
            evening: { from: pausedUntil, paused_until: pausedUntil } }
          : { step: { from: '2026-10-23' }, evening: { from: localDay(time), last_on: '2026-10-09' }, milestone: { from: '2027-01-14', once_moved: true as const } }),
        ...(pacePage ? { pace: { unit: 'books', by: '2026-12-31', days_left: 75, state: 'behind' as const, to_go: 10,
          needed: { value: 0.93, per: 'week' as const }, so_far: { value: 0.5, per: 'week' as const, since: '2026-09-01' } } } : {}),
        // 2026-12-11 (`&pursuit_reached=1`, D-342 §56) — its target reached, as the server reads it: the pursuit stays on.
        ...(new URLSearchParams(location.search).has('pursuit_reached') ? { target_reached: true as const } : {}) } : undefined;
    const occurrences = input.asset_id || input.occasion_id ? [] : [...dueOccurrences];
    if (demo && (!input.asset_id || input.asset_id === 'passport') && commitment.lifecycle_state === 'pending') {
      occurrences.push({ id: 'passport-occurrence', asset_id: 'passport', rule_id: 'renew', title: commitment.statement,
        due_on: '2027-04-17', question: false, commitment, current_ask_id: null, later_until: null, closes_by_proof: true,
        renewal: { field: 'expires_on', current: '2027-04-17' } });
    }
    const comparisonAsset = compareReadings && input.asset_id === 'passport' ? selected[0] : undefined;
    const comparisonRule = comparisonAsset?.rules.find(rule => rule.id === 'meter_service');
    const comparison = comparisonAsset && comparisonRule?.when.kind === 'objective' ? {
      asset_id: comparisonAsset.id, rules: [{ rule_id: comparisonRule.id,
        comparison: compareSavedAssetReading(comparisonAsset.readings[comparisonRule.when.field], comparisonRule.when, Date.now()) }],
    } : undefined;
    const matchingProposals = [...proposals.values()].filter(row => !input.proposal_kind || row.kind === input.proposal_kind);
    const proposalOffset = input.proposal_offset ?? 0;
    return { evidence_review_available: true, assets: selected, asset_links, ...(asset_link_review ? { asset_link_review } : {}), related_assets: [...related.values()], total_assets: ordered.length, classes,
      ...(input.review_pursuit_end && selected[0]?.class_id === 'pursuit' ? { pursuit_end_review: {
        revision: 'fixture-review', contracts: [], parts: [...related.values()].filter(row => row.belongs_to === input.asset_id
          && row.retirement === 'part' && row.status === 'active').map(row => row.name),
      } } : {}),
      proposals: input.asset_id ? [] : input.occasion_id ? [...proposals.values()].filter(row => row.subject?.collection === 'occasion' && row.subject.id === input.occasion_id)
        : matchingProposals.slice(proposalOffset, proposalOffset + (input.limit ?? 50)),
      total_proposals: proposals.size, matching_proposals: matchingProposals.length,
      ...(input.asset_filter && !legacyFilters ? { asset_filter: { kind: input.asset_filter, unavailable } } : {}),
      ...(onLoan ? { asset_open_loans } : {}),
      ...(input.asset_sphere && !legacySpheres ? { asset_sphere: input.asset_sphere } : {}),
      ...(input.include_asset_summaries === true && !new URLSearchParams(location.search).has('yours_without_asset_summaries') ? { asset_summaries: selected.map(summaryFor) } : {}),
      ...(input.asset_id && input.include_asset_rule_reviews ? { asset_rule_reviews: (assets.get(input.asset_id)?.rules ?? []).map(rule => ({
        rule_id: rule.id, revision: JSON.stringify(rule),
        ...(occurrences.some(row => row.rule_id === rule.id && row.commitment?.id === commitment.id)
          ? { task: { id: commitment.id, state: commitment.lifecycle_state } } : {}),
        due_on: rule.when.kind === 'expiry' ? assets.get(input.asset_id!)?.dates[rule.when.field] ?? null : null,
      })) } : {}),
      ...(comparison ? { reading_comparisons: comparison } : {}),
      ...(bodyReview && input.asset_id === 'sample-body' ? { goal_progress: bodyGoals, body_edits: true as const, body_numbers: { chats: 'ask' as const } } : {}),
      ...(bodyReview && input.asset_id === 'sample-body' && input.include_reading_trends ? {
        ...(staleWeight ? { reading_staleness: { asset_id: input.asset_id, readings: [
          { field: 'weight', reason: 'too_old' as const, day: new Date(bodyReviewAt).toISOString().slice(0, 10), days_old: 35 },
        ] } } : {}),
        reading_trends: { asset_id: input.asset_id, readings: [{ field: 'weight', unit: 'kg', points: [
          { at: bodyReviewAt - 86_400_000, value: 64 }, { at: bodyReviewAt, value: 65 },
        ] }] },
      } : {}),
      occurrences: occurrences.map(item => ({ ...item, later_until: laterReminders.get(item.id) ?? item.later_until })),
      // `&yours_proof=1` — a mailbox takes forwarded proof (D-325 §5.3).
      ...(new URLSearchParams(location.search).has('yours_proof') ? { proof_addresses: ['ana+done@example.test'] } : {}),
      occasions: occasionPage,
      occasion_context: Object.fromEntries(occasionPage.map(row => [row.id, { revision: JSON.stringify(row),
        rules: Object.fromEntries(row.rules.map(rule => [rule.id, JSON.stringify(rule)])) }])),
      ...(occasionWorkspace ? { occasion_next: true as const, occasion_alert: true as const, occasion_privacy: true as const, occasion_calendar_events: true as const,
        occasion_events: occasionCalendar && (occasions.get('clinic-follow-up')?.source_next_on ?? '') >= '2026-11-24'
          ? { 'clinic-follow-up': { name: occasionCalendar.name } } : {} } : {}),
      episodes: episodePage,
      episode_context: Object.fromEntries([derived, ...episodes.values()].map(row => [row.id!, {
        revision: JSON.stringify(row), excluded: suppressions.some(item => item.kind === 'person' && row.people.includes(item.value!)), open_offers: 0,
      }])),
      ...(episodeOffset !== requestedOffset ? { episode_page_offset: episodeOffset } : {}),
      ...(input.pursuits ? { pursuits: input.pursuits } : {}), ...(pursuit_activity ? { pursuit_activity } : {}),
      ...(pursuit_schedule ? { pursuit_schedule } : {}),
      // 2026-12-07 (`&pursuit_outline=1`, D-342 §43) — how the demo pursuit has gone, as the server counts it.
      ...(new URLSearchParams(location.search).has('pursuit_outline') && input.asset_id && selected[0]?.class_id === 'pursuit'
        ? { pursuit_outline: { pursuit_id: selected[0].id, sessions: 15, since: '2026-09-01', recent: 4, declined: 5, skipped: 3 } } : {}),
      ...(pursuit_tasks ? { pursuit_tasks } : {}),
      ...(milestonesOn ? { pursuit_milestones: true as const, ...(pursuit_path?.length ? { pursuit_path } : {}) } : {}),
      // 2026-12-08 (`&pursuit_off=1`, D-342 §47) — a server that reads How often's Off and Milestone ideas.
      ...(new URLSearchParams(location.search).has('pursuit_off') ? { pursuit_off: true as const } : {}),
      // 2026-12-11 (`&pursuit_kinds=1`, D-342 §56) — a server that reads a target as a total or a best.
      ...(new URLSearchParams(location.search).has('pursuit_kinds') ? { pursuit_target_kinds: true as const } : {}),
      ...(new URLSearchParams(location.search).has('pursuit_rhythms') ? { pursuit_rhythms: true as const, pursuit_days: true as const,
        pursuit_off: true as const, pursuit_target_kinds: true as const, close_day_on: new URLSearchParams(location.search).has('close_day_on') } : {}),
      ...(pursuit_history ? { pursuit_history, ...(pursuit_history_more ? { pursuit_history_more: true as const } : {}) } : {}),
      ...(input.include_derived && demo && (!input.episode_id || input.episode_id === derived.id)
        && !suppressions.some(row => row.kind === 'episode' && row.value === derived.id) ? { derived_episodes: [derived] } : {}),
      recall_rates: recallRates, ...(input.include_memory_places ? { memory_places: memoryPlaces } : {}),
      sources: [{ id: 'mail:personal', name: 'Personal mail', enabled: true, proposals: proposals.size }], suppressions,
      observation_handoffs: input.asset_id ? handoffs.filter(row => row.id.startsWith(`${input.asset_id}:`)) : [],
      ...(new URLSearchParams(location.search).has('yours_handoff_writer') ? {
        observation_recipes: [{ id: 'health', name: 'Asset monitor', publisher: 'Fixture', hash: 'fixture' },
          ...(new URLSearchParams(location.search).has('yours_multiple_writers') ? [{ id: 'second', name: 'Second monitor', publisher: 'Fixture', hash: 'second-fixture' }] : [])],
        writer_reviews: ['health', 'second'].map(recipe_id => ({ recipe_id, revision: recipe_id + '-' + relationshipWrites.length })),
      } : provenance ? {
        observation_recipes: [{ id: 'porch', name: 'Porch light check', publisher: 'Fixture', hash: 'hash' }],
        observation_bindings: [{ id: 'porch', asset_id: 'passport', actor_ref: 'recipe:porch', source_ref: 'recipe:fixture/porch#hash', fields: ['observations.flickering'], enabled: true, available: true }],
      } : {}),
      ...(enrolledWriters.length ? { observation_bindings: structuredClone(enrolledWriters) } : {}),
      ...(lendingDemo && input.asset_id === lending.asset_id && input.review_return && current ? { return_plan: {
        asset: { id: lending.asset_id, created_at: assets.get(lending.asset_id)!.created_at, name: 'Projector' },
        outgoing: structuredClone(current), revision: 'projector-return', today: '2026-10-17', issues: [], can_transfer: false, can_report: false,
      } } : {}),
      ...(lendingDemo && input.asset_id === lending.asset_id ? { asset_loans: { ...structuredClone(lending),
        ...(current ? { can_change_return_date: true as const, ...(input.review_return_date ? { return_date_review: {
          asset: { id: lending.asset_id, created_at: assets.get(lending.asset_id)!.created_at, name: 'Projector' },
          loan: structuredClone(current), revision: 'projector-date', today: '2026-10-17', windows: [], unavailable_parts: [],
        } } : {}) } : {}) } } : {}),
      ...(serviceDemo && input.asset_id === serviceHistory.asset_id ? { asset_service_visits: serviceSnapshot(input) } : {}),
      // D-404 slice E — `&yours_thing_recipes=1`: on the passport's page, the installed recipes that work on a passport.
      ...(input.asset_id === 'passport' && new URLSearchParams(location.search).has('yours_thing_recipes')
        ? { thing_recipes: [{ id: 'check-passport-for-trip', name: 'Check a passport for a trip' }, { id: 'renew-passport', name: 'Renew a passport' }] } : {}),
      // `&yours_holder_gone=1` — the server says the holder's contact is no longer on file.
      ...(input.asset_id === 'passport' && new URLSearchParams(location.search).has('yours_holder_gone') ? { holder: { contact_id: 'ana', name: null } } : {}),
      intake: { emails_read: 42, receipts_found: 3, likely_assets: proposals.size, last_scan_at: time }, unmatched_replies: [], phone_ready: false,
      settings: { digest: 'weekly', last_time: lastTime, measures: false, ...(occasionWorkspace ? { occasion_calendar: occasionCalendar } : {}) }, sphere_placements: [
        ...selected.map(row => ({ collection: 'asset', id: row.id })), ...(occasionWorkspace ? occasionPage : [...occasions.values()]).map(row => ({ collection: 'occasion', id: row.id })),
        ...[...episodePage, derived].map(row => ({ collection: 'episode', id: row.id! })), { collection: 'commitment', id: commitment.id },
        ...dueOccurrences.flatMap(item => item.commitment ? [{ collection: 'commitment', id: item.commitment.id }] : []),
      ].map(ref => ({ ref, ...placementFor(ref) })),
      sphere_sources: ['mail:personal', 'calendar:work'].map(source => ({ source, name: source, ...(sourceSpheres.has(source) ? { sphere: sourceSpheres.get(source)! } : {}) })),
      household: { telegram: householdTelegram, telegram_connections: [{ name: 'Family', enrolled_at: 200, recipient: '-100123' }],
        home_assistant: { selection: householdHA, connections: [{ name: 'house', enrolled_at: 300 }], issue: null, uncertain: 0 },
        // The server's list for Settings, from each asset's own audience (the fixture has no inheritance).
        shared_assets: (shared => ({ assets: shared.slice(0, 6).map(({ id, name }) => ({ id, name })), total: shared.length }))([...assets.values()]
          .filter(row => row.audience === 'household' && ['active', 'lent'].includes(row.status) && row.deleted_at == null).sort((a, b) => a.name.localeCompare(b.name))) },
      ...(input.asset_id ? { retirement_impact: { parts: 0, contracts: 0, open_occurrences: commitment.lifecycle_state === 'pending' ? 1 : 0 } } : {}) };
  };
  const observationRace = new URLSearchParams(location.search).get('yours_observation_race');
  let interruptedObservation: string | undefined;
  const change = (input: YoursCommand): { result?: unknown; error?: { code: string; message: string; details?: Record<string, unknown> } } => {
    if (bodyRange && input.action === 'goal.set' && input.target !== undefined) {
      factWrites.push(structuredClone(input));
      const id = input.pursuit_id ?? workEntityIdFromIdempotencyKey('asset', input.idempotency_key ?? '');
      if (!id) return { error: { code: 'bad_request', message: 'Missing goal identity.' } };
      bodyGoals = [{ pursuit_id: id, name: 'Weight goal', way: 'down', reached: false,
        goal: { asset_id: input.asset_id, reading: input.reading, target: input.target, unit: 'kg', start: 65, start_day: '2026-11-27' } }];
      return { result: { id, message: 'Goal saved.' } };
    }
    if (bodyRange && input.action === 'range.set') {
      factWrites.push(structuredClone(input));
      if (input.expected?.unit !== assets.get(input.asset_id)?.readings[input.reading]?.unit) {
        return { error: { code: 'resource_changed', message: 'The reading changed unit.' } };
      }
      if (input.intent === 'confirm' && input.expected?.range) {
        assets.get(input.asset_id)!.settings.ranges = { weight: { ...input.expected.range, set_on: new Date().toISOString().slice(0, 10) } };
      }
      return { result: { id: input.asset_id, message: 'Range changed.' } };
    }
    if (appointmentDemo && input.action === 'asset.service.appointment.set') {
      const due = serviceHistory.next_due[0];
      if (input.asset_id !== serviceHistory.asset_id || due?.rule_id !== input.rule_id || due.appointment_revision !== input.expected_revision
        || input.event && JSON.stringify(input.event) !== JSON.stringify(calendarAppointment()?.ref)) {
        return { error: { code: 'resource_changed', message: 'Choose a current Calendar event.' } };
      }
      appointmentLinked = input.event !== null;
      due.appointment_revision += '-changed';
      return { result: { id: input.asset_id, message: appointmentLinked ? 'Appointment linked.' : 'Appointment link removed.' } };
    }
    if (serviceDemo && input.action === 'asset.service.log' && input.asset_id === serviceHistory.asset_id) {
      if (serviceScenario === 'interrupted') {
        if (!interruptedLog) {
          interruptedLog = input.request_id;
          return { error: { code: 'timeout', message: 'Connection interrupted.' } };
        }
        if (interruptedLog !== input.request_id) return { error: { code: 'bad_request', message: 'A second job was started.' } };
      }
      const receipt = input.receipt && selectedFile(input.receipt.file_id);
      if (input.receipt && receipt?.selection_revision !== input.receipt.selection_revision) {
        return { error: { code: 'resource_changed', message: 'Review the receipt and try again.' } };
      }
      const retained = receipt ? { ...receipt, file_id: 'file:received:retained-service-receipt' } : undefined;
      if (retained) citedFiles.set(retained.file_id, retained);
      serviceHistory.visits.unshift({ id: input.request_id, revision: 1, serviced_on: input.serviced_on, work_performed: input.work_performed,
        ...(retained ? { receipt: { file_id: retained.file_id, filename: retained.filename } } : {}), ...(input.cost ? { cost: input.cost } : {}),
        ...(input.odometer ? { odometer: input.odometer } : {}) });
      if (mileageDemo) {
        const van = assets.get(input.asset_id)!;
        const odometer = input.odometer;
        assets.set(van.id, { ...van, dates: { ...van.dates, last_serviced_on: input.serviced_on },
          rules: van.rules.map(rule => !odometer || rule.when.kind !== 'interval' || !rule.when.mileage ? rule
            : { ...rule, when: { ...rule.when, mileage: { ...rule.when.mileage,
              last_service: { on: input.serviced_on, value: odometer.value } } } }) });
      }
      serviceHistory.next_due = [{ rule_id: 'service', title: 'Service boiler',
        due_on: shiftAssetDate(input.serviced_on, { amount: 12, unit: 'months' }),
        ...(appointmentDemo ? { appointment_revision: 'next-service' } : {}) }];
      appointmentLinked = false;
      if (loseServiceReply) {
        loseServiceReply = false;
        return { error: { code: 'timeout', message: 'The reply was lost.' } };
      }
      return { result: { id: input.asset_id, message: 'Service recorded.' } };
    }
    if (serviceDemo && input.action === 'asset.service.correct') {
      const checked = reviewService(input);
      if (checked.error) return checked;
      if (checked.result.revision !== input.review_revision) return { error: { code: 'bad_request', message: 'Review the correction again.' } };
      const visit = serviceHistory.visits.find(row => row.id === input.visit_id)!;
      visit.last_correction = { corrected_at: time, serviced_on: visit.serviced_on, work_performed: visit.work_performed,
        ...(visit.cost ? { cost: visit.cost } : {}) };
      visit.revision = input.expected_revision + 1;
      visit.serviced_on = input.serviced_on;
      visit.work_performed = input.work_performed;
      if (input.cost === null) delete visit.cost;
      else if (input.cost) visit.cost = input.cost;
      const date = checked.result.due_dates[0]?.after;
      if (date) serviceHistory.next_due[0]!.due_on = date;
      return { result: { id: input.asset_id, message: 'Service visit corrected.' } };
    }
    if (lendingDemo && input.action === 'asset.lend' && input.id === lending.asset_id) {
      const contact = [ana, mira].find(person => person.contact_id === input.borrower_id);
      if (!contact || !lending.can_lend) return { error: { code: 'bad_request', message: 'This loan cannot be recorded.' } };
      lending.current = { id: input.request_id, borrower: { contact_id: contact.contact_id!, name: contact.name! }, lent_at: time, due_on: input.due_on ?? null };
      lending.can_lend = false;
      assets.get(input.id)!.status = 'lent';
      return { result: { message: 'Loan recorded.' } };
    }
    if (lendingDemo && input.action === 'asset.return.save' && input.id === lending.asset_id) {
      if (!lending.current || lending.current.id !== input.loan_id) return { error: { code: 'bad_request', message: 'This loan is no longer open.' } };
      lending.history.unshift({ ...lending.current, outcome: 'returned', closed_at: time + 60_000 });
      lending.can_lend = true;
      lending.current = null;
      assets.get(input.id)!.status = 'active';
      return { result: { id: input.id, message: 'Return recorded.', return_resolution: {
        request_id: input.request_id, asset_created_at: input.asset_created_at, loan_id: input.loan_id,
        state: 'saved', returned_at: time + 60_000,
      } } };
    }
    if (lendingDemo && input.action === 'asset.change_return_date' && input.id === lending.asset_id) {
      if (lending.current?.id !== input.loan_id || lending.current.due_on !== input.expected_due_on)
        return { error: { code: 'bad_request', message: 'The loan changed.' } };
      lending.current = { ...lending.current, due_on: input.due_on };
      return { result: { id: input.id, message: 'Return date updated.', return_date_resolution: {
        request_id: input.request_id, asset_created_at: input.asset_created_at, loan_id: input.loan_id,
        state: 'saved', requested_due_on: input.due_on, current_due_on: input.due_on,
      } } };
    }
    // §15.7 (2026-10-24) — as the server: the passport's renewal is done by its new date.
    if (input.action === 'occurrence.acknowledge') {
      renewals.push(structuredClone(input)); acknowledged = true;
      return { result: { message: 'Noted. It stays open until its new date is entered under Yours → Due, and Today shows it again at its next reminder.' } };
    }
    if (input.action === 'occurrence.renewed') {
      renewals.push(structuredClone(input));
      if (!(input.on > '2027-04-17')) return { error: { code: 'bad_request', message: 'Enter a date after 2027-04-17' } };
      if (failRenewal) { failRenewal = false; return { error: { code: 'unavailable', message: 'The new date could not be saved. Try again.' } }; }
      commitment.lifecycle_state = 'fulfilled';
      return { result: { message: 'New date saved. This task is done, and the next reminders follow the new date.' } };
    }
    if (input.action === 'occurrence.later') {
      laterReminders.set(input.id, input.until);
      return { result: { message: 'Next reminder moved. The deadline and schedule stay the same.' } };
    }
    if (input.action === 'asset.automatic_updates') {
      handoffWrites.push(structuredClone(input));
      if (handoffFailures-- > 0) return { error: { code: 'UNAVAILABLE', message: 'The fixture handoff is unavailable. Try again.' } };
      const asset = assets.get(input.id)!; const [kind, field] = input.path.split('.') as ['readings' | 'observations', string];
      if (handoffStale-- > 0) {
        asset.field_sources[input.path] = { kind: 'owner', ref: 'owner', at: time, revision: `changed-${++factRevision}` };
        if (kind === 'readings') asset.readings[field] = { value: 9800, unit: 'km', as_of: time, evidence: [] };
      }
      const value = asset[kind][field]!; const source = asset.field_sources[input.path]!;
      if (JSON.stringify(input.expected) !== JSON.stringify({ value, source })) return { error: { code: 'CONFLICT', message: 'This field changed. Refresh the asset before allowing automatic updates.' } };
      if (asset.automatic_updates?.[input.path] === undefined) {
        asset.automatic_updates = { ...asset.automatic_updates, [input.path]: Math.max(time, source.at, value?.as_of ?? 0) };
        handoffs.push({ id: `${asset.id}:${handoffs.length + 1}`, path: input.path, at: time, value: structuredClone(value), source: structuredClone(source) });
      }
      return { result: { message: 'Automatic updates allowed. Your entry stays until a fresh authorized observation arrives.' } };
    }
    if (input.action === 'binding.resolve') {
      const saved = relationshipWrites.find(row => row.action === 'binding.save' && row.request_id === input.request_id);
      relationshipWrites.push(structuredClone(input));
      if (!saved) return { error: { code: 'bad_request', message: 'Unknown writer request' } };
      return { result: { id: 'monitor', writer_resolution: 'saved', message: 'The earlier change was saved.' } };
    }
    if (input.action === 'binding.disable') {
      relationshipWrites.push(structuredClone(input));
      const binding = enrolledWriters.find(row => row.id === input.id); if (binding) binding.enabled = false;
      return { result: { id: input.id, writer_resolution: 'disabled', message: 'Writer disabled.' } };
    }
    if (input.action === 'binding.save') {
      relationshipWrites.push(structuredClone(input));
      const existing = enrolledWriters.find(item => item.actor_ref === 'recipe:' + input.recipe_id && item.recipe_hash === input.expected_recipe_hash);
      const id = existing?.id ?? `writer-${input.recipe_id}`;
      if (existing) { existing.enabled = true; existing.fields = input.fields; }
      else enrolledWriters.push({ id, asset_id: input.asset_id, actor_ref: `recipe:${input.recipe_id}`,
        source_ref: `recipe:Fixture/${input.recipe_id}#${input.expected_recipe_hash}`, recipe_hash: input.expected_recipe_hash,
        fields: input.fields, enabled: true, available: true });
      if (existing && writerFixture.has('yours_writer_lost_reply')) {
        // The save succeeded. Another tab disabled the writer before recovery.
        existing.enabled = false;
        return { error: { code: 'timeout', message: 'Response timed out' } };
      }
      return { result: { id, writer_resolution: 'saved', message: 'Writer enrolled for the reviewed fields.' } };
    }
    if (input.action === 'asset.evidence.resolve') return { result: savedEvidence };
    if (input.action === 'asset.add_evidence') {
      const selected = selectedFile(input.evidence.id);
      if (!selected?.library_version_key || selected.selection_revision !== input.selection_revision) {
        return { error: { code: 'resource_changed', message: 'The file changed. Review it again.' } };
      }
      relationshipWrites.push(structuredClone(input));
      const [group, field] = input.path.split('.') as ['readings' | 'observations', string];
      const observation = assets.get(input.id)![group][field]!;
      const versionId = `file:cited:${selected.library_version_key}`;
      citedFiles.set(versionId, { ...selected, file_id: versionId, selection_revision: `cited-${selected.selection_revision}` });
      const citation = { ...input.replace_evidence, collection: 'file', id: versionId,
        file_version: { source_id: selected.file_id, key: selected.library_version_key } };
      if (input.replace_evidence) observation.evidence = observation.evidence.map(item => item.id === input.replace_evidence!.id ? citation : item);
      else observation.evidence.push(citation);
      savedEvidence = { id: input.id, message: input.replace_evidence ? 'Document evidence confirmed.' : 'Document evidence added.',
        evidence_resolution: { status: 'saved', version_id: versionId, path: input.path, as_of: observation.as_of, replaced: !!input.replace_evidence } };
      if (new URLSearchParams(location.search).has('yours_evidence_lost_reply')) return { error: { code: 'timeout', message: 'Response timed out' } };
      return { result: savedEvidence };
    }
    if (input.action === 'asset.record_attribute_reading') {
      factWrites.push(structuredClone(input));
      if (new URLSearchParams(location.search).has('yours_copy_conflict')) return { error: { code: 'bad_request', message: 'This text or its source changed. Refresh and review it before recording a reading.' } };
      const asset = assets.get(input.id)!;
      asset.readings[input.field] = { ...input.reading, evidence: [{ collection: 'asset', id: asset.id, field: `attributes.${input.attribute}`, value: input.expected_source.value }] };
      asset.field_sources[`readings.${input.field}`] = { kind: 'owner', ref: 'paired-owner', at: Date.now(), revision: `copy:${input.request_id}` };
      if (new URLSearchParams(location.search).has('yours_copy_lost_reply')) {
        asset.readings[input.field] = { ...input.reading, value: 27, as_of: input.reading.as_of + 1000, evidence: [] };
        return { error: { code: 'timeout', message: 'Reading reply lost.' } };
      }
      return { result: { id: asset.id, attribute_reading_resolution: { status: 'saved', field: input.field, reading: input.reading },
        message: 'Reading recorded. The original text is unchanged.' } };
    }
    if (input.action === 'asset.attribute_reading.resolve') {
      factWrites.push(structuredClone(input));
      const saved = factWrites.find(change => change.action === 'asset.record_attribute_reading' && change.request_id === input.request_id);
      if (saved?.action !== 'asset.record_attribute_reading') throw new Error('Check the original request.');
      return { result: { id: input.id, message: 'Reading recorded. The original text is unchanged.',
        attribute_reading_resolution: { status: 'saved', field: saved.field, reading: saved.reading } } };
    }
    if (input.action === 'asset.fact.resolve') {
      const saved = savedFacts.has(input.request_id);
      return { result: { id: input.id, fact_resolution: saved ? 'saved' : 'stopped', message: saved ? 'Fact saved.' : 'The request was stopped.' } };
    }
    // 2026-12-27 — the server's own guard (`yours-handler.ts`): without it here, a form it refuses passed every test.
    if (input.action === 'asset.update' && (input.patch.observations || (input.patch.readings && input.expected_progress === undefined)))
      return { error: { code: 'resource_changed', message: 'Reload the webclient to review this observation before saving.' } };
    // The evening's answer reached the server while the form was open.
    if (input.action === 'asset.update' && input.patch.readings && progressMeanwhile) {
      progressMeanwhile = false;
      const current = assets.get(input.id)!; const progress = { value: 5, unit: 'books' };
      assets.set(input.id, { ...current, readings: { ...current.readings, progress: { ...progress, as_of: time, evidence: [] } } });
      return { error: { code: 'resource_changed', message: 'The progress changed while this form was open. Review it before saving.', details: { progress } } };
    }
    if (input.action === 'asset.update' || input.action === 'asset.edit' || input.action === 'asset.observation.record') factWrites.push(structuredClone(input));
    if (input.action === 'navigation.open') navigationOpens.push(structuredClone(input));
    if (input.action.startsWith('rule.') || input.action === 'proposal.edit' || input.action === 'class.save') ruleWrites.push(structuredClone(input));
    if (input.action === 'rule.save' && failRule) {
      failRule = false;
      return { error: { code: 'unavailable', message: 'The rule was not saved. Try again.' } };
    }
    if (input.action === 'household.telegram') householdTelegram = input.connection_name === null ? null : {
      connection_name: input.connection_name, connection_enrolled_at: input.connection_enrolled_at!, recipient: '-100123', selected_at: time };
    if (input.action === 'household.home_assistant') householdHA = input.connection_name === null ? null : {
      connection_name: input.connection_name, connection_enrolled_at: input.connection_enrolled_at!, entity_id: input.entity_id!, base_url: 'http://ha.local:8123', selected_at: time };
    if (input.action === 'delivery.update') delivery = { ...delivery, settings: { ...delivery.settings, ...input.settings } };
    if (input.action === 'agenda.update') agenda = { ...agenda, settings: { ...agenda.settings, ...input.settings } };
    if (input.action === 'agenda.send_now') { const row = { at: time, mode: 'agenda_manual', state: 'sent', text: '06:30 Jogging\n09:00 Morning briefing · prep notes ready', delivered_to: ['in_app'] };
      agenda = { ...agenda, last_run: row, last_sent: row }; }
    if (input.action === 'occasion.save') {
      const id = input.occasion.id ?? `occasion-${++number}`; const old = occasions.get(id);
      if (input.occasion.id && (!old || input.expected_revision !== JSON.stringify(old))) {
        return { error: { code: 'resource_changed', message: 'Review the latest occasion.' } };
      }
      occasions.set(id, { ...input.occasion, id, created_at: old?.created_at ?? time, updated_at: time, rules: input.occasion.rules.length || old ? input.occasion.rules : [{ ...rule, id: 'date', title: input.occasion.title,
        when: { kind: 'expiry', field: 'next_on' }, consequence: 'routine', expiry_policy: 'strict_expire', reaction: { notify: true, occurrence: 'notice', emit: false }, schedule: { before: [{ amount: 1, unit: 'weeks' }], on_day: true } }] }); }
    if (input.action === 'occasion.mute' || input.action === 'occasion.rule') {
      const old = occasions.get(input.id);
      const id = input.action === 'occasion.mute' ? input.rule_id : input.rule.id;
      const prior = old?.rules.find(rule => rule.id === id);
      if (!old || (prior ? JSON.stringify(prior) : null) !== input.expected_rule) {
        return { error: { code: 'resource_changed', message: 'The reminder changed.' } };
      }
      const rule = input.action === 'occasion.rule' ? input.rule : { ...prior!, muted: input.muted, pinned: true };
      occasions.set(old.id, { ...old, rules: prior ? old.rules.map(value => value.id === id ? rule : value) : [...old.rules, rule] });
      if (input.action === 'occasion.mute' && loseMuteReply) {
        loseMuteReply = false;
        return { error: { code: 'timeout', message: 'The reply was lost.' } };
      }
      return { result: { id: old.id, message: 'Reminder saved.' } };
    }
    if (input.action === 'occasion.next' && occasionWorkspace) {
      if (failNextDate) {
        failNextDate = false;
        return { error: { code: 'unavailable', message: 'The next date could not be saved. Try again.' } };
      }
      const occasion = occasions.get(input.id);
      if (!occasion?.after_each) return { error: { code: 'bad_request', message: 'This occasion does not ask for its next date.' } };
      const updated = { ...occasion, updated_at: Date.now() };
      if (input.on === null) delete updated.after_each;
      else {
        updated.source_next_on = input.on;
        updated.month_day = input.on.slice(5);
        if (input.time) updated.time = input.time;
        else if (input.time === null) { delete updated.time; delete updated.time_zone; delete updated.alert_minutes; }
      }
      occasions.set(input.id, updated);
      return { result: { id: input.id, message: input.on ? `Next one saved: ${input.on}.` : 'No next one: it keeps its last date.' } };
    }
    if (input.action === 'occasion.delete') occasions.delete(input.id);
    if (input.action === 'episode.save' || input.action === 'episode.edit') {
      if (failEpisodeSave) {
        failEpisodeSave = false;
        return { error: { code: 'unavailable', message: 'The episode could not be saved. Try again.' } };
      }
      const id = input.action === 'episode.edit' ? input.id : input.episode.id ?? `episode-${++number}`;
      let next: EpisodeInput;
      if (input.action === 'episode.edit') {
        const row = episodes.get(id) ?? (derived.id === id ? derived : undefined);
        if (!row || JSON.stringify(row) !== input.expected_revision) return { error: { code: 'resource_changed', message: 'Episode changed.' } };
        const { place, sphere, from, to, ...changes } = input.changes;
        next = { ...row, ...changes, when: { ...row.when, from: from ?? row.when.from, to: to ?? row.when.to } };
        if (place === null) delete next.where;
        else if (place) next.where = { key: `label:${place}`, name: place };
        if (sphere === null) delete next.sphere;
        else if (sphere) next.sphere = sphere;
        if (input.proposal_id) proposals.delete(input.proposal_id);
      } else next = input.episode;
      episodes.set(id, { ...next, id, basis: 'declared', storage_reason: next.id ? 'owner_correction' : 'owner_record',
        created_at: episodes.get(id)?.created_at ?? time, updated_at: Date.now() });
      return { result: { id, message: 'Episode saved from your record.' } };
    }
    // 2026-12-11 (D-342 §53) — a pause started on a pursuit's page: the server keeps the chat's no until a day, on today's
    //   record in the pursuit's name, one record a day (paused again that day, the same record).
    if (input.action === 'pursuit.pause') {
      const pursuit = assets.get(input.id);
      if (!pursuit) return { error: { code: 'bad_request', message: 'Asset not found' } };
      const from = new Date(time); from.setHours(0, 0, 0, 0);
      const id = `pause-${input.id}-${from.getTime()}`; const at = Date.now();
      episodes.set(id, { id, title: pursuit.name, when: { from: from.getTime(), to: time }, people: [], subjects: [{ collection: 'asset', id: input.id }],
        evidence: [{ collection: 'asset', id: input.id }], basis: 'declared', assembly_rule: 'owner_record.v1', sensitive: [], storage_reason: 'owner_record',
        outcome: 'skipped', declined: true, until: input.until, ...(input.reason ? { reason: input.reason } : {}),
        created_at: episodes.get(id)?.created_at ?? at, updated_at: at });
      return { result: { id: input.id, message: `${pursuit.name} is paused until ${input.until}.` } };
    }
    if (input.action === 'episode.delete') { episodes.delete(input.id); suppressions.push({ id: `suppression-${++number}`, kind: 'episode', value: input.id, created_at: time }); }
    if (input.action === 'suppression.save') {
      const id = `suppression-${++number}`;
      suppressions.push({ ...input.suppression, id, created_at: time });
      return { result: { id, message: 'Exclusion saved.' } };
    }
    if (input.action === 'suppression.delete') { const index = suppressions.findIndex(row => row.id === input.id); if (index >= 0) suppressions.splice(index, 1); }
    if (input.action === 'episode.hide') {
      const episode = episodes.get(input.id) ?? (input.id === derived.id ? derived : undefined);
      if (!episode) return { error: { code: 'bad_request', message: 'Episode not found' } };
      suppressions.push({ id: `suppression-${++number}`, kind: 'episode', value: input.id, label: episode.title, created_at: time });
      // As the server does, one more row per item of its evidence, belonging to it.
      for (const ref of episode.evidence) suppressions.push({ id: `suppression-${++number}`, kind: 'episode', value: `episode-evidence-${ref.id}`, of: input.id, created_at: time });
      return { result: { message: 'Hidden. Recued will not show it again or suggest anything from it. Undo it under Memory exclusions in Episodes.' } };
    }
    if (input.action === 'settings.update') {
      if (input.last_time) lastTime = input.last_time;
      if (input.occasion_calendar !== undefined) occasionCalendar = input.occasion_calendar;
    }
    if (input.action === 'place.save' || input.action === 'place.exclude') {
      let place = memoryPlaces.find(item => [item.name, ...item.aliases].includes(input.name));
      if (!place) {
        place = { key: `place-${++number}`, name: input.name, aliases: [] };
        memoryPlaces.push(place);
      }
      if (input.action === 'place.save') {
        place.aliases.push(...input.aliases);
        return { result: { id: place.key, message: 'Place names saved.' } };
      }
      const id = `suppression-${++number}`;
      suppressions.push({ id, kind: 'place', value: place.key, created_at: time });
      return { result: { id, message: 'Exclusion saved.' } };
    }
    if (input.action === 'recall.class') {
      const rate = recallRates.find(row => row.class_id === input.class_id)!;
      rate.minimum_rate = input.minimum_rate;
      rate.qualified = rate.scored >= 5 && rate.rate >= rate.minimum_rate;
      return { result: { message: 'Minimum saved.' } };
    }
    if (input.action === 'delivery.send_now') { const row = { at: time, mode: 'manual', state: 'sent', text: 'Lisbon trip · Passport expiry', delivered_to: ['in_app'] }; delivery = { ...delivery, last_run: row, last_sent: row }; }
    if (input.action === 'asset.observation.record' && observationRace && !interruptedObservation) {
      interruptedObservation = input.request_id;
      const current = assets.get(input.id)!;
      assets.set(input.id, { ...current, observations: { ...current.observations,
        damage: { active: true, certainty: 'confirmed', source: 'owner', as_of: time + 3600000, evidence: [] } } });
      return { error: observationRace === 'conflict' ? { code: 'resource_changed', message: 'Review the observation.' }
        : { code: 'timeout', message: 'Missing reply' } };
    }
    if ((input.action === 'asset.update' || input.action === 'asset.edit' || input.action === 'asset.observation.record') && failures-- > 0) return { error: { code: 'UNAVAILABLE', message: 'The fixture write is unavailable. Try again.' } };
    if (input.action === 'asset.create') {
      const id = input.input.idempotency_key && (input.class_id !== 'pursuit' || input.input.settings?.milestone === true)
        ? workEntityIdFromIdempotencyKey('asset', input.input.idempotency_key)! : `new-${++number}`;
      const message = input.class_id === 'pursuit' ? 'Pursuit added.' : 'Asset created.';
      if (assets.has(id)) return { result: { id, message } };
      const preset = classes.find(preset => preset.id === input.class_id);
      // The wire patch uses null to clear optional top-level facts. A stored
      // Asset omits those fields; null values inside its date map stay unknown.
      const facts = { ...Object.fromEntries(Object.entries(input.input).filter(([, value]) => value !== null)), name: input.input.name } as Partial<Asset> & { name: string };
      assets.set(id, make(id, { source_extension_blob: { recued_asset_idempotency_key: input.input.idempotency_key },
        ...(preset ? { dates: preset.fields.dates, rules: structuredClone(preset.rules), class_id: preset.id, audience: preset.audience }
        : input.class_id === 'pursuit' ? { class_id: 'pursuit' } : {}), ...facts }));
      if (loseMilestone && input.input.settings?.milestone === true) {
        loseMilestone = false; return { error: { code: 'timeout', message: 'Response timed out' } };
      }
      return { result: { id, message } };
    }
    if (input.action === 'asset.update' || input.action === 'asset.edit' || input.action === 'asset.observation.record') {
      // As on the server, null clears a fact the asset set itself.
      const patch: import('@recued/contracts').AssetPatch = input.patch;
      const current = assets.get(input.id)!;
      // Another owner updates the document after this browser opened its asset
      // editor. The server merges attribute keys rather than replacing the map.
      if (new URLSearchParams(location.search).has('yours_concurrent_document')) {
        assets.set(current.id, { ...current, attributes: { ...current.attributes,
          [ASSET_DOCUMENT_DETAILS_ATTRIBUTE]: { [receipt.file_id]: { purpose: 'Updated elsewhere', revision: 'Edition 2026' } } } });
      }
      const latest = assets.get(input.id)!;
      const automatic = { ...latest.automatic_updates };
      for (const kind of ['readings', 'observations'] as const) for (const key of Object.keys(patch[kind] ?? {})) delete automatic[`${kind}.${key}`];
      // Typed as an Asset throughout: a whole-object `as Asset` here hid that the
      // spread of an untyped copy supplied none of its fields (check:object-casts).
      const next: Asset = { ...latest }; const fields = next as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(patch)) if (value === null) delete fields[key]; else fields[key] = value;
      assets.set(input.id, { ...next, dates: { ...latest.dates, ...patch.dates },
        readings: { ...latest.readings, ...patch.readings }, observations: { ...latest.observations, ...patch.observations },
        field_sources: { ...latest.field_sources, ...Object.fromEntries(['readings', 'observations'].flatMap(kind =>
          Object.keys(patch[kind as 'readings' | 'observations'] ?? {}).map(key => [`${kind}.${key}`, { kind: 'owner' as const, ref: 'owner', at: time, revision: `manual-${++factRevision}` }]))) },
        automatic_updates: automatic,
        attributes: { ...latest.attributes, ...patch.attributes }, settings: { ...latest.settings, ...patch.settings } });
      // Acknowledge only the submitted facts. Native tests prove the independent
      // clock/task projection; this UI fixture does not calculate those clocks.
      const summary = summaryRows.find(row => row.asset_id === input.id);
      if (summary) summary.missing = summary.missing.filter(fact => {
        const [kind, key] = fact.path.split('.');
        if (kind === 'dates') return !patch.dates?.[key!];
        if (kind === 'readings') return !patch.readings?.[key!];
        const condition = patch.observations?.[key!];
        return !condition || condition.active && condition.certainty !== 'confirmed';
      });
      if (input.action === 'asset.edit' && input.fact_field) {
        savedFacts.add(input.request_id);
        return { result: { id: input.id, fact_resolution: 'saved', message: 'Fact saved.' } };
      }
      return { result: { id: input.id, message: 'Asset updated.' } };
    } else if (input.action === 'asset.link') {
      const asset = assets.get(input.id); if (!asset) return { error: { code: 'bad_request', message: 'Asset not found' } };
      let parent = input.parent_id; const seen = new Set([asset.id]);
      while (parent) {
        if (seen.has(parent)) return { error: { code: 'bad_request', message: 'belongs_to would create a cycle' } };
        seen.add(parent); const next = assets.get(parent); if (!next) return { error: { code: 'bad_request', message: 'Parent asset not found' } }; parent = next.belongs_to ?? null;
      }
      const next = { ...asset }; if (input.parent_id) next.belongs_to = input.parent_id; else delete next.belongs_to;
      assets.set(asset.id, next);
    } else if (input.action === 'asset.record_link') {
      const { asset_id, other_id, operation } = input;
      if (asset_id === other_id || !assets.has(asset_id) || !assets.has(other_id)) return { error: { code: 'bad_request', message: 'Choose two different assets' } };
      for (const [left, right] of [[asset_id, other_id], [other_id, asset_id]] as const) {
        const links = identityLinks.get(left) ?? new Set<string>();
        if (operation === 'link') links.add(right);
        else links.delete(right);
        identityLinks.set(left, links);
      }
      return { result: { id: asset_id, link_resolution: operation === 'link' ? 'linked' : 'removed', message: 'Change saved.' } };
    } else if (input.action === 'asset.delete') assets.delete(input.id);
    else if (input.action === 'class.save') {
      const index = classes.findIndex(row => row.id === input.preset.id);
      const old = classes[index];
      if (input.create && old) return { error: { code: 'bad_request', message: 'This class id already exists.' } };
      if (input.create === false && (!old || old.version !== input.preset.version || old.owner_revision !== input.preset.owner_revision)) {
        return { error: { code: 'bad_request', message: 'This class changed.' } };
      }
      const saved = { ...input.preset, version: (old?.version ?? 0) + 1, owner_revision: input.request_id,
        owner_generation: old ? old.owner_generation : input.request_id };
      if (old) classes[index] = saved; else classes.push(saved);
      return { result: { id: saved.id, message: 'Class saved.' } };
    } else if (input.action === 'class.delete') {
      const index = classes.findIndex(row => row.id === input.id);
      if (classes[index]?.version !== input.expected_version || classes[index]?.owner_revision !== input.expected_revision) {
        return { error: { code: 'bad_request', message: 'This class changed.' } };
      }
      classes.splice(index, 1);
    }
    else if (input.action === 'sphere.item') spherePlacements.set(JSON.stringify([input.ref.collection, input.ref.id]), { ...(input.sphere ? { sphere: input.sphere } : {}), reason: input.sphere ? 'placed by you' : 'unsorted', pinned: !!input.sphere, source: 'mail:personal' });
    else if (input.action === 'sphere.source') { if (input.sphere) sourceSpheres.set(input.source, input.sphere); else sourceSpheres.delete(input.source); }
    else if (input.action === 'file.attach') {
      if (selectedFile(input.record_id)?.selection_revision !== input.selection_revision) {
        return { error: { code: 'file_selection_changed', message: 'Review the latest file.' } };
      }
      const existing = fileLinks.find(row => row.from_id === input.asset_id && row.to_id === input.record_id);
      const id = existing?._id ?? `file-link-${++number}`;
      if (!existing) fileLinks.push({ _id: id, _collection: 'link', from_collection: 'asset', from_id: input.asset_id,
        to_collection: 'file', to_id: input.record_id, role: 'attachment', authored_by_recipe_id: 'owner', created_at: time });
      return { result: { id, message: 'File attached by reference.' } };
    }
    else if (input.action === 'file.details' || input.action === 'file.detach') {
      const current = assets.get(input.asset_id)!;
      const documents = { ...current.attributes[ASSET_DOCUMENT_DETAILS_ATTRIBUTE] as Record<string, unknown> | undefined };
      if (attachmentChange === 'conflict') {
        attachmentChange = null;
        documents[input.record_id] = { purpose: 'Updated elsewhere', revision: 'Edition 2026' };
        assets.set(current.id, { ...current, attributes: { ...current.attributes, [ASSET_DOCUMENT_DETAILS_ATTRIBUTE]: documents } });
      }
      if (JSON.stringify(input.expected_details) !== JSON.stringify(documents[input.record_id] ?? {})) {
        return { error: { code: 'resource_changed', message: 'Review the attachment.' } };
      }
      if (input.action === 'file.details') documents[input.record_id] = Object.fromEntries(Object.entries(input.details).filter(([, value]) => value?.trim()).map(([key, value]) => [key, value.trim()]));
      else { delete documents[input.record_id]; const index = fileLinks.findIndex(row => row._id === input.link_id); if (index >= 0) fileLinks.splice(index, 1); }
      assets.set(current.id, { ...current, attributes: { ...current.attributes, [ASSET_DOCUMENT_DETAILS_ATTRIBUTE]: documents } });
      if (attachmentChange === 'offline') {
        linkFailure = true;
        attachmentChange = null;
        return { error: { code: 'timeout', message: 'Save reply lost' } };
      }
    }
    else if (input.action === 'class.apply') { const old = assets.get(input.asset_id)!; const preset = classes.find(preset => preset.id === input.class_id)!; assets.set(old.id, { ...old, class_id: preset.id, rules: structuredClone(preset.rules), dates: { ...preset.fields.dates, ...old.dates } }); }
    else if (input.action === 'rule.edit' || input.action === 'rule.mute' || input.action === 'rule.delete') {
      const old = assets.get(input.asset_id)!;
      const rules = input.action === 'rule.delete' ? old.rules.filter(rule => rule.id !== input.rule_id)
        : old.rules.map(rule => rule.id === input.rule_id ? { ...rule, pinned: true, ...(input.action === 'rule.edit' ? input.changes : { muted: input.muted }) } : rule);
      assets.set(old.id, { ...old, rules });
      if (input.action === 'rule.mute' && loseMute) {
        loseMute = false;
        return { error: { code: 'timeout', message: 'Response timed out' } };
      }
    }
    else if (input.action === 'rule.save') { const old = assets.get(input.asset_id)!; assets.set(old.id, { ...old, rules: [...old.rules.filter(rule => rule.id !== input.rule.id), input.rule] }); }
    else if (input.action === 'proposal.edit') { const proposal = proposals.get(input.id)!; proposals.set(input.id, { ...proposal,
      ...(input.title !== undefined ? { title: input.title } : {}), ...(input.payload ? { payload: input.payload } : {}) }); }
    else if (input.action === 'proposal.accept') {
      let changed = 0;
      const failed: Array<{ id: string; reason: string }> = [];
      for (const id of input.ids) {
        const proposal = proposals.get(id); if (!proposal) continue;
        if (id === proposalToFail) {
          proposalToFail = null;
          failed.push({ id, reason: 'The proposed record is currently unavailable.' });
          continue;
        }
        if (proposal.kind === 'asset') { const data = proposal.payload.asset as Partial<Asset> & { name: string }; assets.set(`accepted-${id}`, make(`accepted-${id}`, data)); }
        if (proposal.kind === 'habit') { const data = proposal.payload.occasion as Occasion; occasions.set(`accepted-${id}`, { ...data, id: `accepted-${id}`, rules: [{ ...(proposal.payload.rule as AssetRule), enabled: true, pinned: true }], created_at: time, updated_at: time }); }
        proposals.delete(id); changed++;
      }
      if (changed && withdrawProposalRead) { withdrawProposalRead = false; proposalReadUnavailable = true; }
      return { result: { changed, ...(failed.length ? { failed } : {}), message: 'Change saved.' } };
    }
    else if (input.action === 'proposal.dismiss' || input.action === 'proposal.delete') proposals.delete(input.id);
    return { result: { message: 'Change saved.' } };
  };
  return (method: string, raw: unknown): { result?: unknown; error?: { code: string; message: string; details?: Record<string, unknown> } } | null => {
    if (method === 'chat.send' || method === 'chat.session.create') chatCalls.push({ method, args: structuredClone(raw as Record<string, unknown>) });
    if (assetQueue && method === 'chat.send') {
      const input = raw as { session_id: string; message: string };
      queuedAssetQuestion = { session_id: input.session_id, turn_id: 'asset-question-turn', message: input.message,
        status: 'queued', position: 0, created_at: time, duplicate_count: 0, withdraw_to_edit_available: true };
      queueRevision++;
    }
    if (assetQueue && method === 'chat.turns.list') return { result: { generation: 'gen_fixture_1', revision: queueRevision,
      turns: queuedAssetQuestion?.session_id === (raw as { session_id: string }).session_id ? [structuredClone(queuedAssetQuestion)] : [] } };
    if (assetQueue && method === 'chat.turn.withdraw' && queuedAssetQuestion) {
      const input = raw as { session_id: string; turn_id: string };
      if (input.session_id !== queuedAssetQuestion.session_id || input.turn_id !== queuedAssetQuestion.turn_id) return { error: { code: 'not_found', message: 'Queued question not found.' } };
      queuedAssetQuestion.status = 'withdrawn'; queueRevision++;
      return { result: { ...input, message: queuedAssetQuestion.message } };
    }
    if (absent && method.startsWith('yours.')) return { error: { code: 'unknown_method', message: 'Unknown method' } };
    // §15.7 amendment — `?household_lists=1`: the Home Assistant connection's lists, read live.
    // Otherwise a server before the menu, which keeps the typed list id.
    if (method === 'yours.household_lists') {
      const input = raw as { connection_name: string; connection_enrolled_at: number };
      if (!new URLSearchParams(location.search).has('household_lists')) return { error: { code: 'unknown_method', message: 'Unknown method' } };
      if (input.connection_name !== 'house' || input.connection_enrolled_at !== 300) return { error: { code: 'bad_request', message: 'Choose an enrolled Home Assistant connection' } };
      return { result: { lists: [{ entity_id: 'todo.chores', name: 'Chores', usable: true },
        { entity_id: 'todo.household', name: 'Household', usable: true }] } };
    }
    if (method === 'yours.today') return { result: today(raw as { now: number; before: number }) };
    // `&streams=1` — a server whose daily and weekly streams took over (D-340 slice 2).
    if (method === 'yours.delivery') return { result: new URLSearchParams(location.search).has('streams') ? { ...delivery, streams: true } : delivery };
    if (method === 'yours.agenda') {
      if (!new URLSearchParams(location.search).has('streams')) return { result: agenda };
      const stream = { settings: { enabled: true, time: '07:30', day: 'today' as const, weekday: 1, agenda: true, coming_up: true, look_ahead_days: 7 as const,
        suggestions: false, due_today: false, include_private: false, reminders: false, channels: null }, last_run: null, last_sent: null, pending: 0, uncertain: 0 };
      return { result: { ...agenda, close_day: agenda.close_day ?? { settings: { enabled: false, time: '21:00' }, last_run: null, last_sent: null, pending: 0, uncertain: 0 },
        streams: { daily: stream, weekly: { ...stream, settings: { ...stream.settings, enabled: false } } } } };
    }
    if (method === 'yours.learning') return { result: { last_time: lastTime, classes: recallRates,
      asked: lastTime === 'unasked' && new URLSearchParams(location.search).has('yours_last_time_asked') } };
    if (method === 'yours.context') {
      const { root } = raw as import('@recued/contracts').AssetFactContextRequest;
      const asset = assets.get(root.asset_id)!;
      const rule = root.kind === 'rule' ? asset.rules.find(value => value.id === root.rule_id)! : undefined;
      const field: import('@recued/contracts').AssetFieldRef = root.kind === 'field' ? root : { kind: 'field', asset_id: asset.id,
        group: rule!.when.kind === 'objective' ? 'readings' : rule!.when.kind === 'condition' ? 'observations' : 'dates', field: rule!.when.field };
      const value = asset[field.group][field.field] ?? null;
      const fieldNode: import('@recued/contracts').AssetFactContextNode = { kind: 'field', ref: field, label: field.field.replaceAll('_', ' '), value, known: value !== null,
        source: asset.field_sources[`${field.group}.${field.field}`] ?? null };
      const rules: import('@recued/contracts').AssetFactContextNode[] = asset.rules.filter(row => row.when.field === field.field).map(row => ({ kind: 'rule', ref: { kind: 'rule', asset_id: asset.id, rule_id: row.id }, title: row.title, rule: row }));
      const packet: import('@recued/contracts').AssetFactContext = { root, asset: { id: asset.id, name: asset.name, status: new URLSearchParams(location.search).has('yours_retired_context') ? 'retired' : asset.status }, nodes: [fieldNode, ...rules],
        edges: rules.map(node => ({ from: node.ref, to: field, kind: 'uses' })), read_at: Date.now(), freshness: 'current', completeness: 'complete', omitted: [], missing: value === null ? [field] : [] };
      return { result: packet };
    }
    if (method === 'data.timeline' && new URLSearchParams(location.search).has('yours_timeline')) return { result: { entries: [
      { ts: time, source: 'collection', kind: 'asset.updated', payload: {} },
      { ts: time - 60_000, source: 'collection', kind: 'rule.updated', payload: {} },
      { ts: time - 86_400_000, source: 'memory', kind: 'observation.accepted', payload: {} },
    ] } };
    if (method === 'yours.read') {
      if (proposalReadUnavailable) {
        proposalReadUnavailable = false;
        return { error: { code: 'unavailable', message: 'Proposal list unavailable.' } };
      }
      if ((raw as YoursReadRequest).search !== undefined && assetSearchFailures-- > 0) return { error: { code: 'unavailable', message: 'Asset search unavailable. Try again.' } };
      // P44: a list read must never ask the server to assemble derived episodes.
      if ((raw as YoursReadRequest).include_derived && !(raw as YoursReadRequest).episode_id) {
        (globalThis as { __yoursDerivedListReads?: number }).__yoursDerivedListReads = ((globalThis as { __yoursDerivedListReads?: number }).__yoursDerivedListReads ?? 0) + 1;
      }
      if (competingParent && (raw as YoursReadRequest).asset_id === 'boiler-current' && (raw as YoursReadRequest).mark_shown === false) {
        competingParent = false;
        assets.set('boiler-current', { ...assets.get('boiler-current')!, belongs_to: 'zz-cabin' });
      }
      const copy = (raw as YoursReadRequest).attribute_reading_review;
      if (copy) return { result: { ...snapshot(raw as YoursReadRequest), attribute_reading_review: {
        request_id: copy.request_id, revision: 'reviewed', occupied: false, tasks: [],
      } } };
      const check = (raw as YoursReadRequest).observation_check;
      if (check && observationRace) return { result: { ...snapshot(raw as YoursReadRequest), observation_check: {
        request_id: check.request_id, saved: observationRace === 'saved' && check.request_id === interruptedObservation,
      } } };
      return { result: snapshot(raw as YoursReadRequest) };
    }
    if (method === 'yours.asset.edit.review') {
      const { id, patch, date_field, fact_field } = raw as import('@recued/contracts').YoursAssetEditRequest;
      let item = assets.get(id)!;
      const selected = date_field?.name ?? 'expires_on';
      if (competingFact && fact_field?.name === 'cover') {
        item = { ...item, attributes: { ...item.attributes, cover: 'Red' } };
        assets.set(id, item);
        competingFact = false;
      }
      if (competingDate && patch.dates?.[selected]) {
        // A second tab writes a new record. The open editor keeps its original snapshot.
        item = { ...item, dates: { ...item.dates, [selected]: '2028-01-07' } };
        assets.set(id, item);
        competingDate = false;
      }
      const parent = item.belongs_to && assets.get(item.belongs_to);
      const inherited = parent && parent.audience || 'owner';
      const current = item.audience ?? inherited;
      const audience = patch.audience === undefined ? current : patch.audience ?? inherited;
      // Rule clocks and linked records are covered by the native service tests.
      const review: import('@recued/contracts').YoursAssetEditReview = { revision: 'fixture-edit', today: '2026-10-17', tasks: [],
        ...(fact_field ? { fact_basis: assetFactBasis(effective(item), fact_field.group, fact_field.name) } : {}),
        current: (date_field ? [date_field.name] : Object.keys(patch.dates ?? {})).map(field => ({ path: ['dates', field], value: item.dates[field] ?? null })),
        destinations: householdTelegram ? ['Family on Telegram'] : [], audience,
        expands_audience: audience === 'household' && current !== audience };
      if ('belongs_to' in patch) {
        const before = effective(item);
        const after = effective({ ...item, belongs_to: patch.belongs_to ?? undefined });
        review.audience = after.audience ?? 'owner';
        review.expands_audience = review.audience === 'household' && current !== 'household';
        review.parent_change = { asset: item, from: parent || null, to: patch.belongs_to ? assets.get(patch.belongs_to)! : null,
          before: yoursParentSettings(before), after: yoursParentSettings(after), affected: [], kit_holds: [] };
      }
      return { result: { saved: false, review } };
    }
    if (method === 'yours.asset.service.review') return reviewService(raw as YoursAssetServiceCorrectionInput);
    if (appointmentDemo && method === 'yours.asset.service.appointments') {
      const { query } = raw as { query: string };
      const event = calendarAppointment();
      return { result: { events: event && event.title.toLowerCase().includes(query.trim().toLowerCase()) ? [event] : [] } };
    }
    if (method === 'collection.calendar.event.destinations' && occasionWorkspace) return { result: {
      destinations: [
        { ...appointments, provider: 'local', incarnation: 'fixture-appointments' },
        { slug: 'personal', calendar_id: 'personal-dates', name: 'Personal dates', provider: 'local', incarnation: 'fixture-personal' },
      ],
      unavailable: [],
    } satisfies CalendarEventDestinations };
    if (method === 'yours.change') return change(raw as YoursCommand);
    // 2026-12-06 (D-342 §35) — a task for a pursuit, added and ticked done from its page.
    if (method === 'work_entity.upsert' && (raw as { kind?: string }).kind === 'task' && (raw as { pursuit_ids?: string[] }).pursuit_ids?.length) {
      const input = raw as { title: string; pursuit_ids: string[] };
      const task = { ...pursuitTask(`task-${String(pursuitTasks.length + 1)}`, input.title), pursuit_ids: input.pursuit_ids };
      pursuitTaskWrites.push({ method, ...input });
      if (missTask) { missTask = false; return { error: { code: 'timeout', message: 'Response timed out' } }; }
      pursuitTasks.push(task);
      return { result: { entity: { _kind: 'task', ...task } } };
    }
    if (method === 'work_entity.task.mark_done') {
      const { id } = raw as { id: string; done: boolean };
      const task = pursuitTasks.find(row => row.id === id);
      if (task) { Object.assign(task, { done: true, completed_at: time }); pursuitTaskWrites.push({ method, id }); return { result: { task } }; }
    }
    if (method === 'yours.sphere') { const ref = (raw as { ref: { collection: string; id: string } }).ref; return { result: spherePlacements.get(JSON.stringify([ref.collection, ref.id])) ?? { reason: 'unsorted', pinned: false, source: 'mail:personal' } }; }
    if (method === 'yours.spheres') return { result: { placements: (raw as { refs: Array<{ collection: string; id: string }> }).refs.map(ref => ({ ref,
      ...(spherePlacements.get(JSON.stringify([ref.collection, ref.id])) ?? { sphere: 'personal', reason: 'from: personal source', pinned: false }) })) } };
    if (!location.hash.startsWith('#yours') && !demo) return null;
    if (demo && method === 'work_entity.list') {
      const kind = (raw as { kind: string }).kind;
      const entities = kind === 'commitment' && commitment.lifecycle_state === 'pending' ? [{ ...commitment, _kind: 'commitment' }] : [];
      return { result: { entities, total: entities.length } };
    }
    if (demo && method === 'work_entity.source.list') return { result: { sources: [{ id: 'recued.commitment', top_tier_kind: 'commitment', source_kind: 'builtin', source_label: 'My commitments', write_capable: true, registered_at: time }] } };
    // More contacts than the lists of Yours are made from: Mira is found by a search alone.
    const manyContacts = new URLSearchParams(location.search).has('yours_many_contacts');
    if (method === 'contact.list') return { result: manyContacts
      ? { contacts: [ana, ...Array.from({ length: 199 }, (_, at) => ({ ...ana, contact_id: `guest-${at}`, email: `guest${at}@example.test`, name: `Guest ${at}` }))], total: 201 }
      : { contacts: [ana], total: 1 } };
    if ((lendingDemo || manyContacts || new URLSearchParams(location.search).has('episode_people')) && method === 'contact.search.local') {
      const query = (raw as { query?: string } | undefined)?.query?.toLowerCase();
      const contacts = query ? [ana, mira].filter(person => person.name!.toLowerCase().includes(query) || person.email.includes(query)) : [];
      return { result: { contacts, total: contacts.length } };
    }
    if (demo && method === 'contact.get') {
      const id = (raw as { email: string }).email;
      return { result: { contact: [ana, mira].find(row => row.email === id || row.contact_id === id) ?? null } };
    }
    if (method === 'link.forRecord' && linkFailure) {
      linkFailure = false;
      return { error: { code: 'unavailable', message: 'Could not read links' } };
    }
    if (method === 'link.forRecord') return { result: { links: fileLinks.filter(row => row.from_id === (raw as { id: string }).id) } };
    // D-336 slice D — a thing's Relationships section: under `yours_claims`, two notes
    // whose claims name it, one by its record and one by its name; otherwise none, the
    // plain state (an unanswered read would hold the page at loading).
    // D-336 (spec §45) — two notes that name the passport only in words: the owner's own, and an
    // AI's. Linking one writes it here; the next read lists it by its record.
    if (new URLSearchParams(location.search).get('yours_claims') === 'link') {
      const NOTES: Record<string, { memory_id: string; origin_actor: 'user_self' | 'contracted_user'; kind: string; summary: string; body: string;
        claim: { subject: unknown; relation: string; object: unknown } }> = {
        umem_lent: { memory_id: 'umem_lent', origin_actor: 'user_self', kind: 'note', summary: 'Ana’s passport is lent to Dana.', body: '',
          claim: { subject: { text: 'Ana’s passport' }, relation: 'lent to', object: { text: 'Dana' } } },
        umem_gift: { memory_id: 'umem_gift', origin_actor: 'contracted_user', kind: 'chat_memory', summary: 'Ana’s passport was a gift from Rosa.', body: 'From chat.',
          claim: { subject: { text: 'Ana’s passport' }, relation: 'gift from', object: { text: 'Rosa' } } },
        // Its name where "friend of" takes a person: not this thing, so nothing to link.
        umem_friend: { memory_id: 'umem_friend', origin_actor: 'user_self', kind: 'note', summary: 'Ana’s passport, a friend of Rosa.', body: '',
          claim: { subject: { text: 'Ana’s passport' }, relation: 'friend of', object: { text: 'Rosa' } } },
      };
      if (method === 'memory.claims') {
        return { result: { claims: Object.values(NOTES).map((note) => {
          const linked = linkedNotes.get(note.memory_id);
          return linked !== undefined
            ? { memory_id: linked.memory_id, origin_actor: linked.origin_actor, ts: time, by: 'record', claim: linked.claim }
            : { memory_id: note.memory_id, origin_actor: note.origin_actor, ts: time, by: 'name', claim: note.claim };
        }) } };
      }
      if (method === 'memory.get') return { result: { ...NOTES[(raw as { memory_id: string }).memory_id]!, ts: time } };
      if (method === 'memory.update' || method === 'memory.replace') {
        const args = raw as { memory_id: string; claim: unknown };
        memoryLinkCalls.push({ method, args: args as unknown as Record<string, unknown> });
        const next = method === 'memory.replace' ? `${args.memory_id}_mine` : args.memory_id;
        linkedNotes.set(args.memory_id, { memory_id: next, origin_actor: 'user_self', claim: args.claim });
        return { result: { memory_id: next, provenance_edges_written: 0 } };
      }
    }
    if (method === 'memory.claims') {
      return { result: { claims: new URLSearchParams(location.search).has('yours_claims') ? [
        { memory_id: 'umem_rel_1', origin_actor: 'contracted_user', ts: time - 1_000, by: 'record',
          claim: { subject: { text: 'Mia' }, relation: 'owns', object: { asset_id: (raw as { asset: string }).asset, name: 'the blue bicycle' } } },
        { memory_id: 'umem_rel_2', origin_actor: 'user_self', ts: time - 2_000, by: 'name',
          claim: { subject: { text: 'the blue bicycle' }, relation: 'kept at', object: { text: 'the boat club' } } },
      ] : [] } };
    }
    if (method === 'data.file.attachments.list') {
      const args = raw as { query?: string; cursor?: string }; const query = args.query?.trim().toLowerCase() ?? '';
      const matching = retainedFiles().filter(file => file.filename.toLowerCase().includes(query));
      const offset = args.cursor === 'fixture-next' ? 1 : 0;
      return { result: { files: pagedFiles ? matching.slice(offset, offset + 1) : matching,
        ...(pagedFiles && matching.length > offset + 1 ? { next_cursor: 'fixture-next' } : {}) } };
    }
    if (method === 'data.file.attachments.get') {
      if (fileDetailsMode === 'missing' || metadataFailures-- > 0) return { error: { code: 'file_not_found', message: 'File is unavailable' } };
      const selected = selectedFile((raw as { record_id: string }).record_id) ?? receipt;
      return { result: { ...selected, ...(fileDetailsMode === 'mismatch' ? { file_id: 'file:received:wrong', filename: 'Unrelated private file.txt' } : {}) } };
    }
    if (method === 'data.file.attachments.preview') {
      const args = raw as { record_id: string; selection_revision?: string; metadata_only?: boolean };
      const selected = selectedFile(args.record_id) ?? receipt;
      if (args.selection_revision && args.selection_revision !== selected.selection_revision) {
        return { error: { code: 'resource_changed', message: 'The file changed. Review it again.' } };
      }
      const content = selected.library_version_key === 'receipt-v2' ? 'Updated passport receipt'
        : selected.library_version_key === 'other' ? 'Old receipt' : 'Passport receipt';
      return { result: { record_id: selected.file_id, filename: selected.filename, mime_type: selected.mime_type, size_bytes: content.length,
        transient: false, can_download: false, selection_revision: selected.selection_revision,
        ...(args.metadata_only ? {} : { content: { kind: 'text', bytes_b64: btoa(content) } }) } };
    }
    if (method === 'data.timeline') return { result: { entries: [] } };
    if (method === 'work_entity.commitment.fulfill' || method === 'work_entity.commitment.cancel') {
      // §15.7 (2026-10-24) — as the server: Done alone does not renew the passport.
      if (method.endsWith('fulfill')) return { error: { code: 'bad_request', message: `“${commitment.statement}” is done once its new date is entered. Enter it under Yours → Due.` } };
      commitment.lifecycle_state = 'cancelled'; return { result: { entity: { ...commitment, _kind: 'commitment' } } };
    }
    if (method === 'work_entity.commitment.reopen') {
      commitment.lifecycle_state = 'pending'; return { result: { entity: { ...commitment, _kind: 'commitment' }, days_corrected: ['2026-11-24'] } };
    }
    return null;
  };
};
