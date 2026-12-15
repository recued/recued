import { createTripDetailsStore, tripFromSource } from '../storage/trip-details-store.js';
import { createHash } from 'node:crypto';
import { canonicalRecipeDefinition, canonicalJsonString } from '@recued/recipes';
import type Database from 'better-sqlite3';
import { OCCASION_TIME, occasionIsPrivate, ASSET_DOCUMENT_DETAILS_ATTRIBUTE, assetConditionHolds, normalizeAssetDocumentDetails, isAssetDate, assetDateAt, calendarDayMs, kernelOpForBackingSlug, occasionNextDate, PROACTIVE_PROPOSAL_KINDS, PURSUIT_CLASS_ID, PURSUIT_OFF, pursuitHowOften, pursuitIsMilestone, YOURS_PURSUIT_HISTORY_DEFAULT, YOURS_PURSUIT_HISTORY_MAX, YOURS_PURSUIT_TASKS_MAX, shiftAssetDate, zonedWallClockToEpochMs, type Asset, type AssetCreateInput, type AssetPatch, type AssetReading, type AssetRule, type ExecutionSource,
  type ProactiveProposal, type SituationRef, type YoursAssetLendingAvailability, type YoursAssetLendingSearch, type YoursAssetSummary, type YoursCommand, type YoursCommandResult, type YoursReadRequest, type YoursSnapshot,
  BODY_CLASS_ID, WEARABLE_CLASS_ID, BODY_GOAL_SETTING, BODY_RANGES_SETTING, bodyGoalWay, isBodyGoalField, readBodyGoal, readBodyRanges, type BodyGoal, type BodyGoalField,
  type BodyGoalProgress, type BodyRange } from '@recued/contracts';
import type { ConnectionRow } from '@recued/contracts';
import type { AssetReadingCorrectionReviewRequest, AssetReadingHistoryRequest } from '@recued/contracts';
import type { Episode } from '@recued/contracts';
import { pursuitOutline, PURSUIT_OUTLINE_READ } from './pursuit-outline.js';
import type { NotificationBlock } from '@recued/notification';
import { assetSummaryHistoryFields, type WorkEntityStore } from '../storage/work-entity-store.js';
import { createAssetLoanStore, openAssetLoan, validateAssetReservationDates } from '../storage/asset-loan-store.js';
import { createAssetReplacementStore } from '../storage/asset-replacement-store.js';
import { createAssetContentsCheckStore } from '../storage/asset-contents-check-store.js';
import { createAssetInventoryStore } from '../storage/asset-inventory-store.js';
import { createAssetOccurrenceStore, type AssetOccurrence } from '../storage/asset-occurrence-store.js';
import { createSituationDismissalStore, situationItemKey, situationKindKey } from '../storage/situation-dismissal-store.js';
import { createOccurrenceReminderStore } from '../storage/occurrence-reminder-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { createProactiveHistoryStore, EPISODE_REASON_MAX, type ContactInteractionPage } from '../storage/proactive-history-store.js';
import type { ClosingRecords } from './closing-records.js';
import { pauseUntilFits } from './pursuit-pause.js';
import { createContactInteractions } from './contact-interactions.js';
import { createSphereStore, type SphereStore } from '../storage/sphere-store.js';
import type { SituationStore } from '../storage/situation-store.js';
import type { MailFactStore } from '../storage/mail-fact-store.js';
import { LINK_TABLE, type AnnotationStore } from '../storage/annotation-store.js';
import type { FileAttachmentLifecycle } from '../storage/file-attachment-lifecycle.js';
import type { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createAssetClassStore, assetClassPatch } from './asset-classes.js';
import { typeIdsNamedLike, typesARecipeActsOn } from '../next-steps/thing-steps.js';
import { assetTypeNeedsHolder } from './asset-types.js';
import { createAssetIntake } from './asset-intake.js';
import { createMailProof, MAIL_PROOF_TAG, proofTarget } from './mail-proof.js';
import type { AssetOccurrenceService } from './asset-occurrence-service.js';
import { assetOccurrenceClock } from './asset-interval-cycle.js';
import { assetRenewal } from './asset-rule-timing.js';
import { summarizeYoursAsset } from './asset-summary.js';
import { assetReadingTrends } from './asset-reading-trends.js';
import { assetReadingStaleness, readingDay } from './asset-reading-staleness.js';
import { bodyGoalProgress } from './body-goals.js';
import { readingWords } from './values-on-request.js';
import type { AssetReminderService } from './asset-reminder-service.js';
import type { EpisodeRuntime } from './episode-runtime.js';
import { createHouseholdDeliveryStore, telegramHouseholdRoute } from '../storage/household-delivery-store.js';
import { reachesPhone } from './reminder-destinations.js';
import { createContactStore, type ContactStore } from '../storage/contact-store.js';
import { kindLearningPool, kindRankingFloor, kindWords, learningDigest, learningPool } from './learning.js';
import { publishProposalEvents } from './proposal-events.js';
import { recordDigestResponse } from './measures.js';
import { completionQuestionKey, lastDoneQuestionKey } from './owner-completion.js';
import type { ProactiveLearning } from './learning-runtime.js';
import { ruleNotice } from './rule-titles.js';
import { assetContextWriters, createAssetFactContextReader } from './asset-fact-context.js';
import { createAssetWriterSetup, type AssetWriterSetup, type AssetWriterRuntime } from './asset-writer-setup.js';
import { createBodySummarySetup, type BodySummarySetup } from './body-summary-setup.js';
import { createWearableCheckSetup, type WearableCheckSetup } from './wearable-check-setup.js';
import { pursuitPartsCounted } from './pursuit-schedule.js';
import { compareSavedAssetReading } from '../asset-reading-comparison.js';

/** "Never this kind" names what stops, in the owner's words; a mail fact kind as the learner names it. */
const DISMISSED_KINDS: Record<string, string> = { travel_validity: 'travel document checks', episode: 'last-time suggestions',
  asset_rule: 'asset clocks', occasion: 'occasion suggestions', booking: 'booking suggestions' };
const definitionDigest = (recipe: import('@recued/contracts').RecipeDefinition): string => createHash('sha256').update(canonicalJsonString(canonicalRecipeDefinition(recipe))).digest('hex');
const observationRecipe = (recipe: import('@recued/contracts').RecipeDefinition): boolean => {
  const visit = (steps: unknown[]): boolean => steps.some(value => {
    if (!value || typeof value !== 'object') return false;
    const step = value as Record<string, unknown>;
    return step.op === 'core.work-entity.asset.observe' || (typeof step.ingredient === 'string' && kernelOpForBackingSlug(step.ingredient.replace(/^core-/u, '')) === 'core.work-entity.asset.observe')
      || (Array.isArray(step.steps) && visit(step.steps));
  });
  return visit(recipe.steps);
};
/** How many shared assets Settings names before "and N more". */
export const HOUSEHOLD_ASSETS_SHOWN = 6;
const record = (raw: unknown): Record<string, unknown> => raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
const text = (raw: unknown, field: string): string => {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2000) throw new Error(`${field} is required`); return raw;
};
export interface YoursServiceDeps {
  db: Database.Database;
  /** D-339 slice 12a — the owner's chats' switch for a Body's numbers, shown on a Body's page. Absent ⇒
   *  the page shows no switch. */
  bodyNumbers?: () => import('@recued/contracts').BodyNumbersMode;
  work: WorkEntityStore;
  dispatchers: ReturnType<typeof createWorkEntityDispatchers>;
  occurrences: AssetOccurrenceService;
  reminders?: AssetReminderService;
  situations: SituationStore;
  spheres?: SphereStore;
  mailFacts?: MailFactStore;
  annotations?: AnnotationStore;
  fileEvidence?: Pick<FileAttachmentLifecycle, 'retainEvidence' | 'rootId' | 'configured' | 'selection'>;
  episodeRuntime?: EpisodeRuntime;
  contacts?: ContactStore;
  connections?(): readonly ConnectionRow[];
  homeAssistant?: import('./household-home-assistant.js').HouseholdHomeAssistant;
  /** D-407 slice 4 — each occasion's own calendar event as last written. Absent: this server writes none, and the
   *  snapshot does not offer it. */
  occasionEvents?(): NonNullable<YoursSnapshot['occasion_events']>;
  /** D-407 slice 5 — the Occasion tick on an event in the owner's calendar (`occasion.adopt_event`, `occasion.release_event`). */
  occasionEventAdoption?: import('./occasion-event-adoption.js').OccasionEventAdoption;
  learning?: ProactiveLearning;
  sphereSources?(): Array<{ source: string; name: string }>;
  /** The mailboxes whose mail is read for facts, each with its own address:
   *  with `+done` it takes forwarded proof (§5.3). */
  mailboxes?(): ReadonlyArray<{ slug: string; address: string }>;
  isVaultUnlocked?(): boolean;
  now?(): number;
  timeZone?(): string;
  /** D-339 slice 10 — a reading's days for its page's line, when they live elsewhere than its
   *  history: a Body reading's in Records (`asset-reading-days.ts`). Undefined for a reading they
   *  don't, which keeps its history. Absent ⇒ every reading draws its history. */
  readingDays?(asset: Asset, field: string, limit: number, since: number): ReadonlyArray<AssetReading & { day: string }> | undefined;
  /** D-343 slice 4 (ruling 20) — opens a conversation in the app holding a notice (`chat-notices.ts`
   *  `openNoticeConversation`), for Today's "Close the day". Absent ⇒ Today offers no button. */
  openNoticeConversation?(notice: { title: string; text: string }): Promise<{ session_id: string; message_id: string }>;
  /** 2026-12-11 (D-342 §53) — the owner's days as the chat records them (`createClosingRecords`): a pause started on a
   *  pursuit's page is kept there, as the chat's no until a day is. Read when used, as the composition makes them after this
   *  service. Absent ⇒ a pursuit's page cannot pause it. */
  closingRecords?(): ClosingRecords | undefined;
}
/** Where the owner forwards proof: the address with `+done` of each mailbox whose
 * mail can propose (`mail:<slug>` on). An address already carrying a tag cannot
 * take another. */
const proofAddresses = (mailboxes: ReadonlyArray<{ slug: string; address: string }>, proposes: (source: string) => boolean): string[] =>
  [...new Set(mailboxes.flatMap(({ slug, address }) => {
    const at = address.lastIndexOf('@'); const local = address.slice(0, at);
    return at > 0 && at < address.length - 1 && !local.includes('+') && proposes(`mail:${slug}`)
      ? [`${local}+${MAIL_PROOF_TAG}@${address.slice(at + 1)}`] : [];
  }))];
export const createYoursService = (deps: YoursServiceDeps) => {
  const now = deps.now ?? Date.now;
  const proposals = createProactiveProposalStore(deps.db);
  const history = createProactiveHistoryStore(deps.db, proposals);
  const contactInteractions = deps.contacts && createContactInteractions(deps.db, history, deps.contacts, now);
  const classes = createAssetClassStore(deps.db);
  const trips = createTripDetailsStore(deps.db);
  const household = createHouseholdDeliveryStore(deps.db);
  const spheres = deps.spheres ?? createSphereStore(deps.db, deps.work);
  const rows = createAssetOccurrenceStore(deps.db);
  const points = createOccurrenceReminderStore(deps.db);
  const intake = createAssetIntake({ db: deps.db, proposals, ...(deps.mailFacts ? { mailFacts: deps.mailFacts } : {}),
    ...(deps.isVaultUnlocked ? { isVaultUnlocked: deps.isVaultUnlocked } : {}), now });
  const mailProof = createMailProof({ db: deps.db, work: deps.work, proposals, ...(deps.mailFacts ? { mailFacts: deps.mailFacts } : {}),
    ...(deps.isVaultUnlocked ? { isVaultUnlocked: deps.isVaultUnlocked } : {}), ...(deps.timeZone ? { timeZone: deps.timeZone } : {}), now });
  const dismissals = createSituationDismissalStore(deps.db);
  const mutations = new Map<string, Promise<unknown>>();
  let notifier: NotificationBlock | undefined;
  let recipes: import('../recipe-store.js').RecipeStore | undefined;
  let writers: AssetWriterSetup | undefined;
  let scheduled: import('./scheduled-situations.js').ScheduledSituations | undefined;
  let emailCloseDay: import('../email-close-day.js').EmailCloseDay | undefined;
  /** D-340 slice 2 — once the streams take over, the Agenda's and Coming up's own settings and Send
   *  now no longer send anything: a client that still offers them is told where they went. */
  const streamsTookOver = (): void => {
    if (scheduled?.streamsActive()) throw new Error('Your Agenda and Coming up are part of your daily and weekly streams now. Set them on Today: open Daily stream.');
  };
  let subscribers: { store: import('../triggers/store.js').EventTriggersStore; contracts: import('../storage/contract-definition-store.js').ContractDefinitionStore; changed(): void } | undefined;
  deps.db.exec(`CREATE TABLE IF NOT EXISTS asset_identity_links (
    left_id TEXT NOT NULL, right_id TEXT NOT NULL, merged INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL,
    PRIMARY KEY(left_id,right_id)
  );`);
  const requireOpen = () => { if (deps.isVaultUnlocked?.() === false) throw new Error('Unlock the vault to open Yours'); };
  const asset = (id: string): Asset => {
    const value = deps.work.readAsset(id); if (!value || value.deleted_at != null) throw new Error('Asset not found'); return value;
  };
  // §15.3 — the asset page names its holder. The picker stores a contact id, or an
  // email for a contact without one, as mail-proof reads it.
  let contactStore: ContactStore | undefined;
  const savedContact = (id: string) =>
    (contactStore ??= createContactStore(deps.db)).getByContactIdResolved(id) ?? contactStore.get(id);
  const holderOf = (id: string): NonNullable<YoursSnapshot['holder']> => {
    const contact = savedContact(id);
    return { contact_id: id, name: contact ? contact.name ?? contact.email : null };
  };
  const assetDay = (at: number) => assetDateAt(at, deps.timeZone?.() ?? 'UTC');
  const contentsChecks = createAssetContentsCheckStore(deps.db, deps.work);
  const loans = createAssetLoanStore(deps.db, deps.work, id => {
    const contact = savedContact(id);
    return contact && !contact.merged_into ? { contact_id: contact.contact_id ?? contact.email, name: contact.name ?? contact.email } : null;
  }, assetDay, contentsChecks, deps.fileEvidence);
  const inventory = createAssetInventoryStore(deps.db, deps.work, loans.inventoryCustody);
  const publishLoanChange = async (changed: ReturnType<typeof loans.recordReturn>) => {
    if (!changed) return;
    deps.dispatchers.ruleAssetWritten(changed.after, changed.before);
    await deps.occurrences.reconcileAsset(changed.after.id);
  };
  const replacements = createAssetReplacementStore(deps.db, deps.work);
  const ownerArgs = (owner: ExecutionSource) => ({ origin_execution_source: owner, source: { kind: 'owner' as const, ref: 'paired-owner' } });
  const silencesClock = (rule: AssetRule | undefined): boolean => !rule?.enabled || rule.muted || !rule.reaction.notify || rule.consequence !== 'floor'
    || rule.when.kind !== 'condition' && !rule.schedule.before.length && !rule.schedule.on_day;
  const update = (id: string, patch: AssetPatch, owner: ExecutionSource) => deps.dispatchers.assetUpdate({ ...patch, id, ...ownerArgs(owner) });
  const saveRule = async (asset_id: string, rule: AssetRule, owner: ExecutionSource, confirmFloor = false,
    expectedMileage?: Extract<YoursCommand, { action: 'rule.save' }>['expected_mileage_service']) => {
    const current = asset(asset_id); const previous = current.rules.find(row => row.id === rule.id);
    const mileage = (previous?.when.kind === 'interval' ? previous.when.mileage : undefined) ?? null;
    if (expectedMileage && ((current.dates.last_serviced_on ?? null) !== expectedMileage.serviced_on
      || JSON.stringify(mileage) !== JSON.stringify(expectedMileage.mileage)))
      throw new Error('The service schedule changed. Reopen this rule and review the odometer.');

    if (previous?.consequence === 'floor' && previous.enabled && !previous.muted
      && silencesClock(rule) && !confirmFloor) {
      throw new Error('Confirm stopping this safety, legal or travel clock');
    }
    const rules = [...current.rules.filter(row => row.id !== rule.id), { ...rule, pinned: true }];
    await update(asset_id, { rules }, owner);
  };
  const applyClass = async (asset_id: string, class_id: string, owner: ExecutionSource) => {
    const current = asset(asset_id); const preset = classes.get(class_id); if (!preset) throw new Error('Class not found');
    const source = deps.work.getSource(current.source_id);
    if (current.sync_state !== 'live' || !source?.write_capable || source.source_kind !== 'builtin') throw new Error('This asset source cannot confirm a preset update');
    const previousIds = Array.isArray(current.settings.class_rule_ids) ? current.settings.class_rule_ids : [];
    // Every asset holds a retirement, so only one that differs from what its
    // previous class (or the store's 'part') gave is the owner's to keep.
    const previous = current.class_id ? classes.get(current.class_id) : null;
    const own = { ...current, ...(current.retirement === (previous?.retirement ?? 'part') ? { retirement: undefined } : {}),
      rules: current.rules.filter(rule => rule.pinned || !previousIds.includes(rule.id)) };
    const patch = assetClassPatch(preset, own);
    for (const rule of current.rules.filter(rule => rule.enabled && !rule.muted && rule.consequence === 'floor')) {
      const next = patch.rules.find(row => row.id === rule.id);
      if (silencesClock(next)) {
        throw new Error('This preset would stop a safety, legal or travel clock. Review that rule and confirm its change first.');
      }
    }
    const updated = deps.work.writeAsset({ ...patch, id: current.id, source_id: current.source_id,
      source: { kind: 'owner', ref: `owner:${owner.channel === 'user' ? owner.user_id : 'local'}` }, preset_application: true }, now());
    if (JSON.stringify(updated) !== JSON.stringify(current)) deps.dispatchers.ruleAssetWritten(updated, current);
    await deps.occurrences.reconcileAsset(updated.id);
    // D-339 slice 19 — a Body's type update can add readings: its summary is enrolled again for every one, or its
    // write is refused whole for a field the binding lacks (slice 14). The update stands whatever happens here;
    // the Body's page offers Set up the summary while it is not ready.
    if (updated.class_id === BODY_CLASS_ID) { try { bodySummary()?.ensure(updated); } catch { /* the page offers it */ } }
    return { asset: updated };
  };
  /** A recipe enrolled as an asset's writer (`binding.save`): the installed version, for these fields. */
  const enrolWriter = (asset_id: string, recipe_id: string, fields: readonly string[], expected_recipe_hash?: string): { id: string } => {
    const current = asset(asset_id); const row = recipes?.getStored(recipe_id);
    if (!['active', 'lent'].includes(current.status) || current.sync_state !== 'live') throw new Error('Choose an active local asset before enrolling its writer');
    if (!row) throw new Error('Select an installed recipe');
    const recipe = recipes!.get(recipe_id);
    if (!recipe || definitionDigest(recipe) !== definitionDigest(JSON.parse(row.recipe_json))) throw new Error('The effective recipe differs from its installed version. Review that version first');
    if (!observationRecipe(recipe)) throw new Error('This installed recipe has no asset observation write');
    const recipe_hash = definitionDigest(recipe); const actor_ref = `recipe:${recipe_id}`;
    if (expected_recipe_hash !== undefined && expected_recipe_hash !== recipe_hash) throw new Error('This recipe changed while you were reviewing it. Refresh and review its current version before enrolling it.');
    const source_ref = `recipe:${row.publisher_id}/${recipe_id}#${recipe_hash}`;
    const id = `binding-${createHash('sha256').update(JSON.stringify([current.id, actor_ref, source_ref])).digest('hex')}`;
    deps.db.transaction(() => {
      for (const old of deps.work.listAssetObservationBindings(current.id)) if (old.actor_ref === actor_ref && old.id !== id && old.enabled) deps.work.bindAssetObservations({ ...old, enabled: false });
      deps.work.bindAssetObservations({ id, asset_id: current.id, actor_ref, source_ref, recipe_hash, fields: [...fields], enabled: true });
    })();
    return { id };
  };
  /** D-339 slice 19 — the Body's summary set up by itself. Needs the dishes, which the composition binds late. */
  let writerDishes: AssetWriterRuntime['dishes'] | undefined;
  let writerSchedules: AssetWriterRuntime['schedules'] | undefined;
  const bodySummary = () => recipes && writerDishes ? createBodySummarySetup({ recipes, dishes: writerDishes, enrol: enrolWriter }) : undefined;
  /** D-339 slice 20 — a Wearable's sync check, set up by itself once it belongs to a Body (dishes and schedules). */
  const wearableCheck = () => recipes && writerDishes && writerSchedules ? createWearableCheckSetup({ recipes, dishes: writerDishes,
    schedules: writerSchedules, enrol: enrolWriter, assetOf: id => deps.work.readAsset(id) ?? undefined }) : undefined;
  const wearableCheckWords = (done: WearableCheckSetup) => done.dish === 'kept' && done.schedule === 'kept'
    ? 'Its sync check is already set up.'
    : 'Its sync check is set up: each day, and after each post or pull, it looks for this device’s newest reading.';
  /** A Wearable that belongs to a Body: its check, set up; the message to add; undefined for anything else. */
  const setUpWearableCheck = (current: Asset): string | undefined => {
    if (current.class_id !== WEARABLE_CLASS_ID || !current.belongs_to) return undefined;
    try {
      const done = wearableCheck()?.ensure(current);
      return done ? wearableCheckWords(done) : undefined;
    } catch (error) {
      return `Its sync check could not be set up (${error instanceof Error ? error.message : String(error)}): choose Set up the sync check on its page.`;
    }
  };
  /** D-339 slice 22 — a Wearable whose parent changed: under a Body, its check set up (or kept); under none, or under
   *  a parent that is not a Body, its check switched off until it has one again. The message to add, if any. */
  const followWearableBody = (current: Asset): string | undefined => {
    if (current.class_id !== WEARABLE_CLASS_ID) return undefined;
    if (current.belongs_to && deps.work.readAsset(current.belongs_to)?.class_id === BODY_CLASS_ID) return setUpWearableCheck(current);
    try {
      return wearableCheck()?.pause(current) ? 'Its sync check is off until it belongs to a Body again.' : undefined;
    } catch (error) {
      return `Its sync check could not be switched off (${error instanceof Error ? error.message : String(error)}).`;
    }
  };
  const bodySummaryWords = (done: BodySummarySetup) => done.dish === 'kept'
    ? 'The summary is already set up for this Body.'
    : 'The summary is set up: it writes this Body’s readings from Records after each post, and after a weight or height you type.';
  const create = async (input: Omit<AssetCreateInput, 'source'>, class_id: string | undefined, owner: ExecutionSource, evidence?: string) => {
    const chosen = class_id ?? input.class_id ?? undefined;
    const preset = chosen ? classes.get(chosen) : null;
    if (chosen && !preset) throw new Error('Class not found');
    if (preset && assetTypeNeedsHolder(preset) && !input.holder_contact) throw new Error('Choose the contact who holds this document');
    const patch = preset ? { ...assetClassPatch(preset), ...input,
      dates: { ...preset.fields.dates, ...input.dates }, readings: { ...preset.fields.readings, ...input.readings },
      observations: { ...preset.fields.observations, ...input.observations }, settings: { ...preset.fields.settings, ...input.settings,
        class_version: preset.version, class_rule_ids: preset.rules.map(rule => rule.id) }, rules: input.rules ?? structuredClone(preset.rules) } : input;
    return deps.dispatchers.assetCreate({ ...patch, ...ownerArgs(owner),
      ...(evidence ? { source: { kind: 'confirmed_document', ref: evidence } } : {}) });
  };
  // D-339 slice 15 (§6; D-342 §17) — body goals. A goal is a pursuit whose `settings.goal` names a Body and
  // one of its body-composition readings; its progress is that reading, worked out when read.
  const GOAL_PROPOSAL_CLASS = 'goal-reached';
  const goalZone = () => deps.timeZone?.() ?? 'UTC';
  /** D-407 slice 2 (Q2, D-269) — a time of day sent without its zone is on the owner's clock: the server stamps the
   *  owner's zone, never the zone of whichever browser sent it. */
  const ownerZoned = <T extends { time?: string; time_zone?: string }>(occasion: T): T =>
    typeof occasion.time === 'string' && occasion.time_zone === undefined ? { ...occasion, time_zone: goalZone() } : occasion;
  /** The active pursuits that keep a goal, with it. */
  const goalPursuits = (): Array<{ pursuit: Asset; goal: BodyGoal }> =>
    deps.work.listAssets({ asset_class: { id: PURSUIT_CLASS_ID, match: 'only' }, limit: 200 }).flatMap(pursuit => {
      const goal = pursuit.deleted_at == null && ['active', 'lent'].includes(pursuit.status) ? readBodyGoal(pursuit.settings) : undefined;
      return goal ? [{ pursuit, goal }] : [];
    });
  /** From the Body's days in Records, as its page reads them; else the reading's own history. */
  const goalProgress = (pursuit: Pick<Asset, 'id' | 'name' | 'dates'>, goal: BodyGoal): BodyGoalProgress => {
    const body = deps.work.readAsset(goal.asset_id);
    return bodyGoalProgress(pursuit, goal, body, (field, limit, since) => (body ? deps.readingDays?.(body, field, limit, since) : undefined)
      ?? deps.work.assetReadingHistory(goal.asset_id, field, limit, since), now(), goalZone());
  };
  /** A goal's reading at the start of its name: "Weight", "Body fat". */
  const goalReadingTitle = (reading: BodyGoalField): string => { const words = readingWords(reading); return words.charAt(0).toUpperCase() + words.slice(1); };
  const setGoal = async (input: Extract<YoursCommand, { action: 'goal.set' }>, owner: ExecutionSource): Promise<YoursCommandResult> => {
    const body = asset(text(input.asset_id, 'Body'));
    if (body.class_id !== BODY_CLASS_ID || !['active', 'lent'].includes(body.status)) throw new Error('A goal is set on a Body.');
    if (!isBodyGoalField(input.reading)) throw new Error('A goal can be set on weight, body fat, lean body mass, muscle mass or waist.');
    const words = readingWords(input.reading);
    const reading = body.readings[input.reading] ?? null;
    if (!reading || !Number.isFinite(reading.value)) throw new Error(`Set a goal once the Body has a ${words} reading.`);
    const target = input.target;
    if (typeof target !== 'number' || !Number.isFinite(target) || target <= 0 || reading.unit === '%' && target >= 100)
      throw new Error(`Enter the ${words} you are working toward, in ${reading.unit}.`);
    if (input.target_on != null && !isAssetDate(input.target_on)) throw new Error('Choose a date, or leave it empty.');
    const why = typeof input.why === 'string' ? input.why.trim() : '';
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (name.length > 200) throw new Error('Keep the name under 200 characters.');
    // One goal a reading: a Body with a weight goal changes that one.
    const mine = goalPursuits().filter(row => row.goal.asset_id === body.id && row.goal.reading === input.reading);
    if (input.pursuit_id !== undefined) {
      const own = mine.find(row => row.pursuit.id === input.pursuit_id);
      if (!own) throw new Error('This goal has ended or changed. Refresh the page.');
      // Its start stays: it says which way the goal goes. A Body whose reading is in another unit now starts it there.
      const goal: BodyGoal = own.goal.unit === reading.unit ? { ...own.goal, target }
        : { ...own.goal, target, unit: reading.unit, start: reading.value, start_day: readingDay(reading, goalZone()) };
      if (target === goal.start) throw new Error(`That is where it started. Enter the ${words} you are working toward.`);
      await update(own.pursuit.id, { settings: { [BODY_GOAL_SETTING]: goal }, ...(name ? { name } : {}),
        ...(input.target_on !== undefined ? { dates: { target_on: input.target_on } } : {}),
        ...(input.why !== undefined ? { attributes: { why: why || null } } : {}) }, owner);
      return { id: own.pursuit.id, message: 'Goal changed.' };
    }
    if (mine.length) throw new Error(`${body.name} already has a ${words} goal. Change that one.`);
    if (target === reading.value) throw new Error(`That is where it is now. Enter the ${words} you are working toward.`);
    // The start and the unit are the Body's, never the page's.
    const goal: BodyGoal = { asset_id: body.id, reading: input.reading, target, unit: reading.unit, start: reading.value, start_day: readingDay(reading, goalZone()) };
    const created = await create({ name: name || `${goalReadingTitle(input.reading)} goal · ${body.name}`,
      // It takes the Body's privacy (D-342 §17): private in messages, its numbers held from a model's general reads.
      settings: { [BODY_GOAL_SETTING]: goal, sensitive: body.settings.sensitive === true, values_on_request: body.settings.values_on_request === true },
      ...(input.target_on ? { dates: { target_on: input.target_on } } : {}), ...(why ? { attributes: { why } } : {}) }, PURSUIT_CLASS_ID, owner);
    return { id: created.asset.id, message: 'Goal set.' };
  };
  /** D-339 slice 16 — the owner's own range for a Body's reading, kept on the Body: not a pursuit, since nothing
   *  ends. The same bounds again say it is still right (its day is today's); both null remove it. */
  const setRange = async (input: Extract<YoursCommand, { action: 'range.set' }>, owner: ExecutionSource): Promise<YoursCommandResult> => {
    const body = asset(text(input.asset_id, 'Body'));
    if (body.class_id !== BODY_CLASS_ID || !['active', 'lent'].includes(body.status)) throw new Error('A range is set on a Body.');
    if (!isBodyGoalField(input.reading)) throw new Error('A range can be set on weight, body fat, lean body mass, muscle mass or waist.');
    const words = readingWords(input.reading);
    const ranges = readBodyRanges(body.settings);
    if (input.low == null && input.high == null) {
      if (!ranges[input.reading]) return { id: body.id, message: 'There was no range to remove.' };
      const { [input.reading]: _removed, ...rest } = ranges;
      await update(body.id, { settings: { [BODY_RANGES_SETTING]: rest } }, owner);
      return { id: body.id, message: 'Range removed.' };
    }
    // The unit is the Body's reading's, never the page's.
    const reading = body.readings[input.reading] ?? null;
    if (!reading || !Number.isFinite(reading.value)) throw new Error(`Set a range once the Body has a ${words} reading.`);
    const bound = (value: number | null | undefined, end: string): number | undefined => {
      if (value == null) return undefined;
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || reading.unit === '%' && value >= 100)
        throw new Error(`Enter the ${end} of your ${words} range, in ${reading.unit}.`);
      return value;
    };
    const low = bound(input.low, 'low end'); const high = bound(input.high, 'high end');
    if (low !== undefined && high !== undefined && low >= high) throw new Error('Make the low end less than the high end.');
    const range: BodyRange = { ...(low !== undefined ? { low } : {}), ...(high !== undefined ? { high } : {}), unit: reading.unit,
      set_on: assetDateAt(now(), goalZone()) };
    await update(body.id, { settings: { [BODY_RANGES_SETTING]: { ...ranges, [input.reading]: range } } }, owner);
    return { id: body.id, message: ranges[input.reading] ? 'Range changed.' : 'Range set.' };
  };
  const sameGoal = (goal: BodyGoal, payload: Record<string, unknown>): boolean =>
    payload.reading === goal.reading && payload.target === goal.target && payload.unit === goal.unit;
  /** "Looks reached" (§6): proposed once the 7-day average is at or past the target, withdrawn when it moves
   *  off before the owner answers or the goal changes or ends, and not asked again for a target the owner
   *  answered. No number in it: a proposal is published as a situation, which Today, messages and a model's
   *  reads can show. */
  const refreshGoals = () => {
    let rows: ReturnType<typeof goalPursuits>;
    try { rows = goalPursuits(); } catch (error) { console.warn('[yours] Goals unavailable', error); return; }
    const live = new Map<string, { pursuit: Asset; goal: BodyGoal; reached: boolean }>();
    for (const { pursuit, goal } of rows) {
      let reached = false;
      try { reached = goalProgress(pursuit, goal).reached; } catch (error) { console.warn('[yours] Goal progress unavailable', pursuit.id, error); }
      live.set(pursuit.id, { pursuit, goal, reached });
    }
    const open: ProactiveProposal[] = [];
    for (const proposal of proposals.list({ state: 'proposed', kind: 'goal', limit: 10000 })) {
      const row = live.get(String(proposal.payload.asset_id));
      if (!row || !row.reached || !sameGoal(row.goal, proposal.payload)) proposals.outcome(proposal.id, 'retracted', now());
      else open.push(proposal);
    }
    const answered = [...proposals.list({ state: 'dismissed', kind: 'goal', limit: 10000 }), ...proposals.list({ state: 'accepted', kind: 'goal', limit: 10000 })];
    for (const { pursuit, goal, reached } of live.values()) {
      if (!reached) continue;
      const mine = (proposal: ProactiveProposal) => proposal.payload.asset_id === pursuit.id && sameGoal(goal, proposal.payload);
      if (open.some(mine) || answered.some(mine)) continue;
      const payload = { asset_id: pursuit.id, reading: goal.reading, target: goal.target, unit: goal.unit, proposal_class: GOAL_PROPOSAL_CLASS };
      if (!proposals.allows({ kind: 'goal', payload })) continue;
      // A key a day: one withdrawn today is not offered again today, and one that holds again later is.
      proposals.ensure({ key: `goal-reached:${pursuit.id}:${goal.reading}:${String(goal.target)}:${goal.unit}:${assetDateAt(now(), goalZone())}`, kind: 'goal',
        title: `Looks reached · ${pursuit.name}`,
        explanation: `The ${readingWords(goal.reading)} has averaged at or ${bodyGoalWay(goal) === 'down' ? 'under' : 'over'} your goal over the last week. `
          + 'Mark it reached, or keep going.',
        payload, subject: { collection: 'asset', id: pursuit.id },
        sources: [{ collection: 'asset', id: pursuit.id }, { collection: 'asset', id: goal.asset_id }], confidence: 'high', origin: 'pack' }, now());
    }
  };
  const refreshQuestions = () => {
    for (const row of rows.all()) {
      if (row.subject_kind === 'occasion') continue;
      const completion = rows.completion(row.id); const keyCompletion = completionQuestionKey(row.id);
      const completedAsset = deps.work.readAsset(row.asset_id); const completedRule = completedAsset?.rules.find(rule => rule.id === row.rule_id);
      const needsDetails = completion && (completion.known === false || completion.owner_action !== true) && completedAsset && ['active', 'lent'].includes(completedAsset.status)
        && (completedRule?.when.kind === 'interval' || completedRule?.when.kind === 'objective' && completedRule.when.mode === 'usage' && completedRule.when.every);
      if (needsDetails) proposals.ensure({ key: keyCompletion, kind: 'completion', title: `Confirm service details · ${completedAsset.name}`,
        explanation: 'Done closed the original task. Confirm the actual service date and, for a usage clock, its service reading before the clock advances.',
        confidence: 'high', origin: 'owner', subject: { collection: 'asset', id: completedAsset.id }, sources: [{ collection: 'asset', id: completedAsset.id }],
        payload: { occurrence_id: row.id, asset_id: completedAsset.id, rule_id: row.rule_id,
          ...(completedRule.when.kind === 'objective' ? { unit: completedRule.when.unit }
            : completedRule.when.kind === 'interval' && completedRule.when.mileage ? { unit: completedRule.when.mileage.unit } : {}) } }, now());
      else { const old = proposals.byKey(keyCompletion); if (old?.state === 'proposed') proposals.outcome(old.id, 'retracted', now()); }
      if (!row.question) continue;
      const commitment = row.commitment_id ? deps.work.readCommitment(row.commitment_id) : null;
      const current = deps.work.readAsset(row.asset_id);
      const key = lastDoneQuestionKey(row.id);
      if (!current || (commitment && commitment.lifecycle_state !== 'pending')) {
        const old = proposals.byKey(key); if (old?.state === 'proposed') proposals.outcome(old.id, 'retracted', now()); continue;
      }
      proposals.ensure({ key, kind: 'last_done', title: `When was ${current.name} last done?`, explanation: 'The date is unknown. This clock has no deadline until you choose one.',
        payload: { occurrence_id: row.id }, sources: [{ collection: 'asset', id: current.id }], subject: { collection: 'asset', id: current.id },
        confidence: 'high', origin: 'pack' }, now());
    }
  };
  const refreshEvidence = async () => {
    for (let cursor = ''; ;) {
      const page = deps.work.walkAssetsForEvidenceRefresh(cursor, 500); if (!page.assets.length) break;
      const candidates = page.assets;
      let prefetched: ReturnType<WorkEntityStore['listAssetObservationBindingsForAssets']> | undefined = deps.work.listAssetObservationBindingsForAssets(candidates.map(current => current.id));
      for (const current of candidates) {
        const bindings = prefetched?.get(current.id) ?? deps.work.listAssetObservationBindings(current.id);
        for (const [field, observation] of Object.entries(current.observations)) {
          if (!observation || !assetConditionHolds(observation, now()) || current.field_sources[`observations.${field}`]?.kind !== 'observation') continue;
          const binding = bindings.find(row => row.enabled && row.source_ref === observation.source && row.fields.includes(`observations.${field}`) && row.recipe_hash?.length === 64);
          if (!binding) continue;
          for (const evidence of observation.evidence) {
            if (evidence.collection !== 'file' || !evidence.id.startsWith('file:') || !evidence.field?.startsWith('dates.') || !isAssetDate(evidence.value)) continue;
            const dateField = evidence.field.slice(6); const on = evidence.value;
            if (!Object.hasOwn(current.dates, dateField)) continue;
            const offered: ProactiveProposal[] = [];
            if (!current.dates[dateField] || on > current.dates[dateField]!) for (const rule of current.rules) {
              if (!rule.enabled || !['expiry', 'interval'].includes(rule.when.kind) || rule.when.field !== dateField || rule.reaction.occurrence !== 'action') continue;
              if (rule.when.kind === 'interval' && on > assetDateAt(now(), 'UTC')) continue;
              const payload = { asset_id: current.id, rule_id: rule.id, on, evidence_file: evidence.id, observation_source: observation.source, proposal_class: 'document-close' };
              if (!proposals.allows({ kind: 'close', payload })) continue;
              offered.push(proposals.ensure({ key: `document-close:${current.id}:${rule.id}:${on}`, kind: 'close', title: `${rule.title} · evidence for ${current.name}`,
                explanation: `A bound source reports ${dateField.replaceAll('_', ' ')} as ${on}. Open the attached document and confirm its actual date.`, payload,
                sources: [{ collection: 'file', id: evidence.id, field: evidence.field }], subject: { collection: 'asset', id: current.id }, confidence: 'medium', origin: 'pack' }, now()));
            }
            for (const proposal of offered) {
              if (proposal.state === 'proposed' && deps.annotations) {
                const input = { from_collection: 'asset', from_id: current.id, to_collection: 'file', to_id: evidence.id, role: 'attachment', authored_by_recipe_id: binding.actor_ref.slice('recipe:'.length), origin_actor: 'system' as const, origin_surface: 'engine' as const };
                if (deps.annotations.upsertLink) await deps.annotations.upsertLink(input);
                else if (!(await deps.annotations.listLinks({ from_collection: 'asset', from_id: current.id, to_collection: 'file', to_id: evidence.id, role: 'attachment' })).length) await deps.annotations.link(input);
                // An owner can change bindings during either annotation await.
                // Keep this asset's original read, but read later assets afresh.
                // Falling back avoids repeatedly prefetching the remaining page.
                prefetched = undefined;
              }
            }
          }
        }
      }
      cursor = page.cursor;
    }
    // A closure requires a rule. Retire old suggestions whose adapter no
    // longer supplies a supported closure intent, while retaining history.
    for (const proposal of proposals.list({ state: 'proposed', kind: 'close', limit: 10000 })) {
      if (typeof proposal.payload.rule_id !== 'string') proposals.outcome(proposal.id, 'retracted', now());
    }
  };
  const refreshTrips = () => {
    if (!classes.list().some(row => row.travel_validity?.length)) return;
    const inspect = (ref: SituationRef, title: string, raw: unknown) => {
      const trip = trips.get(ref) ?? tripFromSource(ref, raw); if (!trip) return;
      const previous = proposals.byKey(`trip-details:${ref.collection}:${ref.id}`);
      if (trip.travellers.length && trip.destination_country && trip.entry_on && trip.exit_on) {
        if (previous?.state === 'proposed') proposals.outcome(previous.id, 'retracted', now());
        return;
      }
      const payload = { trip, proposal_class: 'trip-details' };
      if (proposals.allows({ kind: 'trip', payload })) proposals.ensure({ key: `trip-details:${ref.collection}:${ref.id}`, kind: 'trip', title: `Who is travelling? · ${title}`,
        explanation: 'Choose each traveller and the trip dates so each holder’s passport can be checked. The booking counterparty is not assumed to be travelling.',
        payload, subject: ref, sources: [ref], confidence: 'high', origin: 'pack' }, now());
    };
    // A reservation tracked as a booking is asked about once, on the booking.
    const booked = new Set<string>();
    for (let offset = 0; offset < 20000; offset += 500) {
      const rows = deps.work.listByKind('booking', { limit: 500, offset, sync_states: ['live', 'stale_unreachable'] });
      for (const row of rows) if (row._kind === 'booking' && ['pending', 'confirmed'].includes(row.lifecycle_state)) {
        const blob = row.source_extension_blob as { fact_type?: unknown; thing_id?: unknown } | undefined;
        if (blob?.fact_type === 'reservation' && typeof blob.thing_id === 'string') booked.add(blob.thing_id);
        inspect({ collection: 'booking', id: row.id }, row.title, row.source_extension_blob);
      }
      if (rows.length < 500) break;
    }
    if (deps.mailFacts) {
      let cursor: { updated_at: number; thing_id: string } | undefined;
      for (let scanned = 0; scanned < 20000; scanned += 500) {
        const page = deps.mailFacts.listThings({ limit: 500, ...(cursor ? { cursor_before: cursor } : {}) });
        for (const row of page) if (row.type === 'reservation' && row.variables.state !== 'cancelled' && !booked.has(row.thing_id)) inspect({ collection: 'mail_fact', id: row.thing_id }, String(row.variables.provider ?? 'Reservation'), row.variables);
        if (page.length < 500) break;
        const last = page.at(-1)!; cursor = { updated_at: last.updated_at, thing_id: last.thing_id };
      }
    }
  };
  // An offer belongs to the asset's current class and live lifecycle. Recheck
  // when accepting too: an owner need not open another snapshot after editing.
  const classUpdateApplies = (current: Asset | null, class_id: string, version: number): boolean => !!current
    && current.deleted_at == null && current.class_id === class_id && ['active', 'lent'].includes(current.status)
    && ['live', 'stale_unreachable'].includes(current.sync_state) && !(Number(current.settings.class_version ?? 0) >= version);
  const refreshClassUpdates = () => {
    // Share hits and misses across this synchronous scan and offer cleanup.
    // Later refreshes and direct acceptance must read the presets afresh.
    const presets = new Map<string, ReturnType<typeof classes.get>>();
    const presetFor = (id: string) => {
      const cached = presets.get(id); if (cached !== undefined) return cached;
      const preset = classes.get(id); presets.set(id, preset); return preset;
    };
    // Load once, only when this refresh finds a preset update to offer.
    let suppressions: ReturnType<typeof proposals.suppressions> | undefined;
    for (let cursor = ''; ;) {
      const page = deps.work.walkAssetsForClassUpdates(cursor, 100); if (!page.length) break;
      let prefetched: ReturnType<typeof proposals.prefetchKeys>; let loaded = false;
      for (const current of page) {
        if (!current.class_id || !['active', 'lent'].includes(current.status)) continue;
        const preset = presetFor(current.class_id); if (!preset || !classUpdateApplies(current, preset.id, preset.version)) continue;
        const payload = { asset_id: current.id, class_id: preset.id, preset_version: preset.version, apply_class: true, proposal_class: `class-update:${preset.id}` };
        if (!proposals.allows({ kind: 'rule', payload }, suppressions ??= proposals.suppressions())) continue;
        const pinned = current.rules.filter(rule => rule.pinned).length;
        const changes = preset.rules.slice(0, 12).map(rule => `${rule.title}: ${rule.when.field}; remind ${rule.schedule.before.map(point => `${point.amount} ${point.unit}`).join(', ')}${rule.schedule.on_day ? ', on the day' : ''}`).join('\n');
        if (!loaded) {
          loaded = true;
          try {
            const keys = page.flatMap(candidate => {
              if (!candidate.class_id || !['active', 'lent'].includes(candidate.status)) return [];
              const nextPreset = presetFor(candidate.class_id);
              if (!nextPreset || !classUpdateApplies(candidate, nextPreset.id, nextPreset.version)) return [];
              const nextPayload = { asset_id: candidate.id, class_id: nextPreset.id, preset_version: nextPreset.version,
                apply_class: true, proposal_class: `class-update:${nextPreset.id}` };
              return proposals.allows({ kind: 'rule', payload: nextPayload }, suppressions)
                ? [`class-update:${candidate.id}:${nextPreset.id}:${nextPreset.version}`] : [];
            });
            prefetched = proposals.prefetchKeys(keys);
          } catch { /* Keep earlier saves before a later legacy eligibility error, or fall back if prefetch is unavailable. */ }
        }
        proposals.ensure({ key: `class-update:${current.id}:${preset.id}:${preset.version}`, kind: 'rule', title: `${preset.name} preset update · ${current.name}`,
          explanation: `Version ${preset.version} is available. ${pinned} edited rows stay pinned.\n${changes}${preset.rules.length > 12 ? '\nSee Classes for the remaining rows.' : ''}`.slice(0, 4000),
          payload,
          subject: { collection: 'asset', id: current.id }, sources: [{ collection: 'asset', id: current.id }], confidence: 'high', origin: preset.origin === 'owner' ? 'owner' : 'pack' }, now(), prefetched);
      }
      cursor = page.at(-1)!.id;
    }
    const pending = proposals.list({ state: 'proposed', kind: 'rule', limit: 10000 });
    for (let offset = 0; offset < pending.length; offset += 200) {
      const page = pending.slice(offset, offset + 200);
      let assets: ReturnType<WorkEntityStore['readAssets']>;
      try {
        const ids = page.filter(proposal => proposal.payload.apply_class === true).map(proposal => String(proposal.payload.asset_id));
        if (ids.length) assets = deps.work.readAssets(ids);
      } catch { /* Point reads retain payload/hydration errors and earlier retractions in proposal order. */ }
      for (const proposal of page) {
        if (proposal.payload.apply_class !== true) continue;
        const id = String(proposal.payload.asset_id);
        const cached = assets?.get(id); const current = cached === undefined ? deps.work.readAsset(id) : cached;
        const preset = presetFor(String(proposal.payload.class_id));
        if (!preset || preset.version !== proposal.payload.preset_version || !classUpdateApplies(current, preset.id, preset.version)) proposals.outcome(proposal.id, 'retracted', now());
      }
    }
  };
  const lastDone = async (id: string, on: string | null): Promise<void> => {
    const row = rows.get(id); if (!row) throw new Error('Occurrence not found');
    if (on === null) {
      points.consumeQuestion(id, now()); deps.reminders?.withdraw(id); await deps.reminders?.reconcileClosedAsks();
      const proposal = proposals.byKey(lastDoneQuestionKey(id)); if (proposal?.state === 'proposed') proposals.outcome(proposal.id, 'not_this_one', now());
      return;
    }
    await deps.occurrences.recordLastDone({ asset_id: row.asset_id, rule_id: row.rule_id, on,
      confirmed: true, evidence_ref: `owner-last-done:${id}` });
    const proposal = proposals.byKey(lastDoneQuestionKey(id)); if (proposal?.state === 'proposed') proposals.outcome(proposal.id, 'accepted', now(), { collection: 'asset', id: row.asset_id });
  };
  /** §15.7 (2026-10-24) — Today's Done on a renewal: the owner has seen its latest reminder.
   * Nothing closes, and Today shows it again once the next reminder is sent. */
  const acknowledge = (id: string): void => {
    const row = rows.get(id); if (!row) throw new Error('Occurrence not found');
    const target = proofTarget(row, key => deps.work.readAsset(key)); const renewal = target ? assetRenewal(target.asset, target.rule) : null;
    const commitment = row.commitment_id ? deps.work.readCommitment(row.commitment_id) : null;
    if (!renewal || renewal.current !== row.cycle || commitment?.lifecycle_state !== 'pending') throw new Error('Only an open renewal is acknowledged; mark any other task done');
    points.acknowledge(id, now());
  };
  /** §15.7 (2026-10-24) — Due's Done on a renewal: its new date, which closes the task. */
  const renewed = async (id: string, on: string): Promise<void> => {
    const row = rows.get(id); if (!row) throw new Error('Occurrence not found');
    const evidence_ref = `owner-renewal:${id}`;
    const target = proofTarget(row, key => deps.work.readAsset(key)); const renewal = target ? assetRenewal(target.asset, target.rule) : null;
    // A retry after a lost reply finds its own date already saved.
    if (renewal && renewal.current === on && target?.asset.field_sources[`dates.${renewal.field}`]?.ref === evidence_ref) return;
    if (!renewal || renewal.current !== row.cycle) throw new Error('This task is not waiting for a new date');
    if (!isAssetDate(on) || on <= renewal.current) throw new Error(`Enter a date after ${renewal.current}`);
    await deps.occurrences.recordRenewal({ asset_id: row.asset_id, rule_id: row.rule_id, on, confirmed: true, evidence_ref });
  };
  const sameThing = async (id: string, other_id: string, merge: boolean, owner: ExecutionSource): Promise<void> => {
    if (id === other_id) throw new Error('Choose two different assets');
    const current = asset(id); const other = asset(other_id);
    if (merge) {
      if (openAssetLoan(deps.db, other.id) || loans.hasOpenKitLoan(other)) throw new Error('Record the return on the duplicate asset before merging it.');
      if (loans.hasUpcomingReservations(other, assetDay(now())))
        throw new Error('Cancel the duplicate asset’s upcoming reservations before merging it.');
      const hasLinks = !!deps.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='link'").get();
      if (hasLinks && !deps.annotations) throw new Error('The attachment store is unavailable; retry the merge when it is ready');
      // Re-point references, keeping both source rows and their history. The
      // duplicate is retired only after those writes, so a retry can finish.
      for (const child of deps.work.listAssetChildren(other.id)) if (child.id !== id) await update(child.id, { belongs_to: id }, owner);
      if (current.belongs_to === other.id) await update(id, { belongs_to: other.belongs_to ?? null }, owner);
      // The duplicate's clocks and the fact slots they and its device feed use move
      // too, without overwriting the kept asset's own; then its bindings and reading
      // history, since a binding could never write to the retired duplicate. A
      // reading or observation slot moves empty: an owner write of its value would
      // outrank the device for good, and the history keeps what it measured.
      const missing = <T>(from: Record<string, T>, into: Record<string, T>) => Object.fromEntries(Object.entries(from).filter(([key]) => !Object.hasOwn(into, key)));
      const slots = (from: Record<string, unknown>, into: Record<string, unknown>) => Object.fromEntries(Object.keys(missing(from, into)).map(key => [key, null]));
      // Only references still on the duplicate can bring their context. Its
      // retained source row must not restore cleared details on a merge retry.
      const incomingFiles = new Set((await deps.annotations?.outboundLinks('asset', other_id) ?? [])
        .filter(link => link.role === 'attachment' && link.to_collection === 'file').map(link => link.to_id));
      const keptDocuments = record(asset(id).attributes[ASSET_DOCUMENT_DETAILS_ATTRIBUTE]);
      const movedDocuments = Object.fromEntries(Object.entries(missing(record(other.attributes[ASSET_DOCUMENT_DETAILS_ATTRIBUTE]), keptDocuments))
        .filter(([recordId]) => incomingFiles.has(recordId)));
      const carried = { dates: missing(other.dates, current.dates), readings: slots(other.readings, current.readings),
        observations: slots(other.observations, current.observations),
        attributes: Object.keys(movedDocuments).length ? { [ASSET_DOCUMENT_DETAILS_ATTRIBUTE]: { ...keptDocuments, ...movedDocuments } } : {} };
      const rules = other.rules.filter(rule => !current.rules.some(row => row.id === rule.id));
      if (rules.length || Object.values(carried).some(map => Object.keys(map).length)) {
        await update(id, { ...carried, ...(rules.length ? { rules: [...asset(id).rules, ...rules] } : {}) }, owner);
      }
      deps.work.moveAssetObservations(other_id, id);
      await deps.annotations?.rewriteRecordId('asset', other_id, id);
      deps.db.transaction(() => {
        const has = (name: string) => !!deps.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
        if (has('work_entity_edge')) {
          deps.db.prepare("UPDATE OR IGNORE work_entity_edge SET target_local_id=?,target_scoped_key=?,target_source_id=?,target_remote_entity=NULL,target_remote_id=NULL WHERE target_kind='asset' AND target_local_id=? AND deleted_at IS NULL")
            .run(id, `work:asset:local:${id}`, current.source_id, other_id);
          // An already-existing canonical edge wins a tuple collision. Retire
          // only that duplicate edge, preserving its history.
          deps.db.prepare("UPDATE work_entity_edge SET deleted_at=? WHERE target_kind='asset' AND target_local_id=? AND deleted_at IS NULL").run(now(), other_id);
        }
        deps.db.prepare('INSERT INTO asset_identity_links(left_id,right_id,merged,at) VALUES(?,?,1,?) ON CONFLICT(left_id,right_id) DO UPDATE SET merged=1')
          .run(id, other_id, now());
      })();
      await update(other_id, { status: 'retired' }, owner);
    } else deps.db.prepare('INSERT OR IGNORE INTO asset_identity_links(left_id,right_id,merged,at) VALUES(?,?,0,?)')
      .run(...[id, other_id].sort(), now());
  };
  const accept = async (proposal: ProactiveProposal, owner: ExecutionSource): Promise<SituationRef | undefined> => {
    if (proposal.state !== 'proposed') return proposal.result;
    const payload = proposal.payload;
    if (proposal.origin === 'intake' && (typeof payload.fact_id !== 'string' || !deps.mailFacts?.getFact(payload.fact_id))) throw new Error('The source was removed; this proposal needs fresh evidence');
    if (proposal.kind === 'goal') {
      // D-339 slice 15 — Mark reached ends the pursuit as Reached (D-342 ruling 8), if its goal is still the one proposed.
      const id = text(payload.asset_id, 'Goal'); const current = asset(id); const goal = readBodyGoal(current.settings);
      if (!goal || !['active', 'lent'].includes(current.status) || !sameGoal(goal, payload)) throw new Error('This goal has changed or ended. Review it on its page.');
      await update(id, { status: 'retired', attributes: { ended_as: 'reached' } }, owner);
      return { collection: 'asset', id };
    }
    if (proposal.kind === 'asset') {
      const input = record(payload.asset) as Omit<AssetCreateInput, 'source'>;
      if (proposal.lane === 'gift' && !input.holder_contact) throw new Error('Choose the recipient before tracking a gift');
      const proposedRules = proposal.origin !== 'owner' ? input.rules ?? [] : [];
      if (!Array.isArray(proposedRules) || proposedRules.length > 100) throw new Error('Invalid proposed rules');
      for (const rule of proposedRules) { text(rule?.id, 'Proposed rule id'); text(rule?.title, 'Proposed rule title'); }
      const created = await create({ ...input, ...(proposal.origin !== 'owner' ? { rules: undefined } : {}),
        name: text(input.name, 'Asset name'), idempotency_key: `proposal:${proposal.id}` }, input.class_id ?? undefined, owner,
        proposal.sources.length ? `proposal:${proposal.id}` : undefined);
      // Accepting a thing does not enable rules invented for it. Known preset
      // rows are the declared defaults; guessed rows get their own owner choice.
      for (const rule of proposedRules) {
        const childPayload = { asset_id: created.asset.id, rule: { ...rule, enabled: false, pinned: false }, proposal_class: `asset-rule:${input.class_id ?? 'unclassified'}` };
        if (!proposals.allows({ kind: 'rule', payload: childPayload })) continue;
        proposals.ensure({ key: `asset-rule:${proposal.id}:${rule.id}`, kind: 'rule', title: rule.title,
          explanation: `Proposed rule for ${created.asset.name}. Review its field, condition and schedule before switching it on.`,
          payload: childPayload, sources: proposal.sources, subject: { collection: 'asset', id: created.asset.id }, confidence: proposal.confidence, origin: proposal.origin }, now());
      }
      return { collection: 'asset', id: created.asset.id };
    }
    if (proposal.kind === 'link' || proposal.kind === 'merge') {
      const id = text(payload.asset_id, 'Asset'); const other = text(payload.other_id ?? payload.parent_id, 'Related asset');
      if (proposal.kind === 'merge' || payload.same_thing === true) await sameThing(id, other, proposal.kind === 'merge', owner);
      else await update(id, { belongs_to: other }, owner);
      return { collection: 'asset', id };
    }
    if (proposal.kind === 'rule' || proposal.kind === 'schedule') {
      if (proposal.origin === 'learner' && payload.learning_pool) {
        const ref = typeof payload.asset_id === 'string' ? { collection: 'asset', id: payload.asset_id } : { collection: 'occasion', id: text(payload.occasion_id, 'Occasion') };
        const target = deps.learning?.targetOf(ref, text(payload.rule_id, 'Rule'));
        if (!target || learningDigest(target.rule) !== payload.baseline_rule_hash || learningPool(target.class_id, target.sphere, target.rule) !== payload.learning_pool)
          throw new Error('This rule changed. Review a current suggestion before applying it.');
        const next = { ...(proposal.kind === 'rule' ? record(payload.rule) as unknown as AssetRule : { ...target.rule, schedule: payload.schedule as AssetRule['schedule'] }), enabled: true, pinned: true };
        if (next.id !== target.rule.id) throw new Error('A learning suggestion changes its original rule only');
        if (target.rule.consequence === 'floor' && (next.consequence !== 'floor' || !next.reaction.notify || next.muted
          || next.when.kind !== 'condition' && !next.schedule.before.length && !next.schedule.on_day)) throw new Error('A learning suggestion cannot silence a safety, legal or travel clock');
        if (ref.collection === 'asset') {
          const current = asset(ref.id); const source = deps.work.getSource(current.source_id);
          if (!source?.write_capable || source.source_kind !== 'builtin' || current.sync_state !== 'live') throw new Error('This source cannot confirm a learned rule change');
          const updated = deps.db.transaction(() => {
            const after = deps.work.writeAsset({ id: current.id, source_id: current.source_id, source: { kind: 'owner', ref: `accepted-proposal:${proposal.id}` },
              rules: current.rules.map(rule => rule.id === next.id ? next : rule) }, now());
            proposals.outcome(proposal.id, 'accepted', now(), ref); return after;
          })();
          deps.dispatchers.ruleAssetWritten(updated, current); await deps.occurrences.reconcileAsset(current.id);
        } else {
          const current = history.occasion(ref.id)!;
          deps.db.transaction(() => { history.saveOccasion({ ...current, source_pinned: true, rules: current.rules.map(rule => rule.id === next.id ? next : rule) }, now());
            proposals.outcome(proposal.id, 'accepted', now(), ref); })();
          await deps.reminders?.tick();
        }
        return ref;
      }
      const id = text(payload.asset_id, 'Asset'); const current = asset(id);
      if (payload.apply_class === true) {
        const preset = classes.get(text(payload.class_id, 'Class'));
        if (!preset || preset.version !== payload.preset_version || !classUpdateApplies(current, preset.id, preset.version)) throw new Error('This preset offer has changed; review the current version');
        await applyClass(id, preset.id, owner); return { collection: 'asset', id };
      }
      const next = proposal.kind === 'rule' ? record(payload.rule) as unknown as AssetRule
        : { ...current.rules.find(rule => rule.id === payload.rule_id), schedule: payload.schedule } as AssetRule;
      if (!next.id) throw new Error('Choose the rule');
      await saveRule(id, { ...next, ...(proposal.kind === 'rule' ? { enabled: true } : {}) }, owner, false); return { collection: 'asset', id };
    }
    if (proposal.kind === 'ranking' && typeof payload.item_kind === 'string') {
      // A kind of Today item (§8): no rule, so its pool and weight are the whole check.
      if (!deps.learning) throw new Error('The learner is unavailable');
      const pool = kindLearningPool(payload.item_kind);
      if (payload.learning_pool !== pool || deps.learning.store.weight(pool) !== payload.baseline_weight) throw new Error('This ranking suggestion changed. Refresh it before accepting.');
      // A reservation or a tax form never ranks below where it starts, edited or not.
      const floor = kindRankingFloor(payload.item_kind);
      if (typeof payload.ranking_factor !== 'number' || !Number.isFinite(payload.ranking_factor) || payload.ranking_factor < floor || payload.ranking_factor > 1.5)
        throw new Error(`Choose a ranking factor from ${floor} to 1.5`);
      deps.db.transaction(() => { deps.learning!.store.setWeight(pool, payload.ranking_factor as number); proposals.outcome(proposal.id, 'accepted', now()); })(); return undefined;
    }
    if (proposal.kind === 'ranking') {
      if (!deps.learning) throw new Error('The learner is unavailable');
      const ref = typeof payload.asset_id === 'string' ? { collection: 'asset', id: payload.asset_id } : { collection: 'occasion', id: text(payload.occasion_id, 'Occasion') };
      const target = deps.learning.targetOf(ref, text(payload.rule_id, 'Rule')); const pool = String(payload.learning_pool);
      if (!target || learningDigest(target.rule) !== payload.baseline_rule_hash || learningPool(target.class_id, target.sphere, target.rule) !== pool
        || deps.learning.store.weight(pool) !== payload.baseline_weight) throw new Error('This ranking suggestion changed. Refresh it before accepting.');
      if (typeof payload.ranking_factor !== 'number' || !Number.isFinite(payload.ranking_factor) || payload.ranking_factor < (target.rule.consequence === 'floor' ? 1 : 0.5) || payload.ranking_factor > 1.5)
        throw new Error('Choose a ranking factor from 0.5 to 1.5; a consequence floor cannot be reduced');
      deps.db.transaction(() => { deps.learning!.store.setWeight(pool, payload.ranking_factor as number); proposals.outcome(proposal.id, 'accepted', now(), ref); })(); return ref;
    }
    if (proposal.kind === 'relation') {
      if (!deps.learning) throw new Error('The learner is unavailable'); const raw = record(payload.relation); const target_class = text(raw.target_class, 'Asset class');
      const subject = proposal.subject?.collection === 'asset' ? deps.work.readAssetEffective(proposal.subject.id) : null;
      if (!classes.get(target_class) && subject?.class_id !== target_class) throw new Error('Choose an existing asset class');
      const sphere = raw.sphere === undefined || raw.sphere === null ? undefined : raw.sphere;
      if (sphere !== undefined && sphere !== 'personal' && sphere !== 'professional') throw new Error('Choose a sphere');
      const evidence = Array.isArray(raw.evidence) ? raw.evidence as SituationRef[] : [];
      if (new Set(evidence.map(ref => JSON.stringify(ref))).size < 3 || evidence.length > 10 || evidence.some(ref => !ref || typeof ref.id !== 'string'
        || !deps.learning!.tripExists(ref) || spheres.resolve(ref).sphere !== sphere)) throw new Error('This trip evidence is no longer available in the selected sphere');
      const key = learningDigest(['trip', target_class, sphere]); const result = proposal.subject ?? evidence[0]!;
      deps.db.transaction(() => { deps.learning!.store.setRelation({ key, from: 'trip', target_class, ...(sphere ? { sphere } : {}), evidence });
        proposals.outcome(proposal.id, 'accepted', now(), result); })(); return result;
    }
    if (proposal.kind === 'completion') {
      if (!isAssetDate(payload.on)) throw new Error('Confirm the actual service date');
      if (payload.unit && (typeof payload.reading !== 'number' || !Number.isFinite(payload.reading))) throw new Error('Confirm the actual service reading');
      await deps.occurrences.confirmCompletion({ occurrence_id: text(payload.occurrence_id, 'Occurrence'), on: payload.on,
        ...(payload.unit ? { reading: { value: Number(payload.reading), unit: String(payload.unit) } } : {}) });
      return proposal.subject;
    }
    if (proposal.kind === 'last_done') {
      if (!isAssetDate(payload.on)) throw new Error('Choose the actual last-done date, or use I don’t know');
      await lastDone(text(payload.occurrence_id, 'Occurrence'), payload.on);
      const row = rows.get(String(payload.occurrence_id)); return row ? { collection: 'asset', id: row.asset_id } : undefined;
    }
    if (proposal.kind === 'close') {
      const id = text(payload.asset_id, 'Asset'); const current = asset(id); const rule = current.rules.find(rule => rule.id === payload.rule_id);
      if (!rule || !isAssetDate(payload.on)) throw new Error('Confirm the actual evidence date');
      if (rule.when.kind === 'interval') await deps.occurrences.recordLastDone({ asset_id: id, rule_id: rule.id, on: payload.on,
        confirmed: true, evidence_ref: `proposal:${proposal.id}` });
      else if (rule.when.kind === 'expiry') {
        await deps.occurrences.recordRenewal({ asset_id: id, rule_id: rule.id, on: payload.on, confirmed: true, evidence_ref: `proposal:${proposal.id}` });
      } else throw new Error('This close needs a matching service reading or condition evidence');
      return { collection: 'asset', id };
    }
    if (proposal.kind === 'trip') {
      const trip = record(payload.trip) as unknown as import('@recued/contracts').TripDetails;
      if (!trip.travellers?.length || !trip.destination_country || !trip.entry_on || !trip.exit_on) throw new Error('Choose the travellers, destination and real trip dates');
      trips.save(trip); return trip.subject;
    }
    if (proposal.kind === 'occasion') {
      const input = record(payload.occasion) as unknown as import('@recued/contracts').OccasionInput;
      const episodeIds = Array.isArray(payload.episode_ids) ? payload.episode_ids as string[] : [];
      // A trip suggestion cites the trips themselves; any other cites its episodes.
      const tripRefs = Array.isArray(payload.trip_refs) ? payload.trip_refs : undefined;
      if (proposal.origin === 'learner' && tripRefs && !deps.learning?.tripEvidenceAllowed(tripRefs)) throw new Error('These trips are no longer on file');
      if (proposal.origin === 'learner' && !tripRefs && !deps.learning?.memoryEvidenceAllowed(episodeIds)) throw new Error('This episode evidence is no longer available');
      return deps.db.transaction(() => {
        const occasion = history.saveOccasion(ownerZoned({ ...input, id: input.id ?? `occasion-${proposal.id}` }), now());
        for (const id of episodeIds) { const episode = history.episode(id); if (episode) history.saveEpisode({ ...episode, occasion_id: occasion.id, storage_reason: 'recurrence' }, now()); }
        const result = { collection: 'occasion', id: occasion.id }; proposals.outcome(proposal.id, 'accepted', now(), result); return result;
      })();
    }
    if (proposal.kind === 'habit') {
      const episodeIds = Array.isArray(payload.episode_ids) ? payload.episode_ids as string[] : [];
      if (!deps.learning?.habitEvidenceAllowed(proposal)) throw new Error('This standing-task offer needs its original owner-accepted episodes in the same season and sphere');
      const accepted = proposals.list({ kind: 'recall', state: 'accepted', limit: 10000 }).filter(row => episodeIds.includes(String(row.payload.episode_id)));
      const years = new Set(accepted.map(row => Number(String(row.payload.on).slice(0, 4)))); const last = Math.max(...years);
      if (!years.has(last - 1) || !years.has(last - 2)) throw new Error('This standing-task offer needs three consecutive years of owner acceptance');
      const rule = { ...record(payload.rule), enabled: true, pinned: true } as unknown as AssetRule;
      if (rule.when?.kind !== 'expiry' || rule.when.field !== 'next_on' || rule.expiry_policy !== 'strict_expire' || rule.reaction?.occurrence !== 'action' || rule.consequence !== 'routine') throw new Error('An occasion habit is a low-stakes task that expires after its due day');
      let current = typeof payload.occasion_id === 'string' ? history.occasion(payload.occasion_id) : null;
      if (typeof payload.occasion_id === 'string' && (!current || learningDigest(current.rules) !== payload.baseline_occasion_hash)) throw new Error('This occasion changed. Review a new standing-task offer.');
      const proposed = record(payload.occasion) as unknown as import('@recued/contracts').OccasionInput;
      const input = current ?? ownerZoned({ ...proposed, id: `occasion-${proposal.id}`, rules: [] });
      const result = deps.db.transaction(() => {
        current ??= history.saveOccasion(input, now());
        if (!deps.learning?.allowsOccasion(current)) throw new Error('This occasion is excluded from memory suggestions');
        const occasion = history.saveOccasion({ ...current, source_pinned: true, rules: [...current.rules.filter(row => row.id !== rule.id), rule] }, now());
        for (const id of episodeIds) { const episode = history.episode(id)!; history.saveEpisode({ ...episode, occasion_id: occasion.id, storage_reason: 'recurrence' }, now()); }
        const result = { collection: 'occasion', id: occasion.id }; proposals.outcome(proposal.id, 'accepted', now(), result); return result;
      })();
      await deps.reminders?.tick(); return result;
    }
    if (proposal.kind === 'recall') {
      if (proposal.origin === 'learner' && deps.situations.readSetting<'on' | 'off' | 'unasked'>('last_time.choice', 'unasked') !== 'on') throw new Error('Last-time suggestions are off');
      const episode = history.episode(text(payload.episode_id, 'Precedent'));
      if (!episode || history.suppressed(episode) || episode.sensitive.length) throw new Error('This precedent is no longer available');
      if (deps.episodeRuntime && !deps.episodeRuntime.episodeAllowed(episode.id)) throw new Error('This precedent is excluded from memory suggestions');
      if (!isAssetDate(payload.on) || payload.on < assetDateAt(now(), deps.timeZone?.() ?? 'UTC')) throw new Error('Review the future date for this task');
      const on = payload.on;
      const statement = text(payload.statement, 'Task');
      const result = deps.db.transaction(() => {
        const value = deps.work.ensureCommitment({ id: `commitment-${proposal.id}`, source_id: 'recued.commitment', direction: 'outbound',
          statement, derivation: 'user_declared', expiry_policy: 'strict_expire', promised_for_at: calendarDayMs(on)!,
          source_extension_blob: { recall_proposal_id: proposal.id, episode_id: episode.id },
        }, now());
        proposals.outcome(proposal.id, 'accepted', now(), { collection: 'commitment', id: value.commitment.id }); return value;
      })();
      if (result.created) deps.dispatchers.ownerCommitmentWritten(result.commitment, owner);
      return { collection: 'commitment', id: result.commitment.id };
    }
    throw new Error('Unknown proposal kind');
  };
  const runOne = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const previous = mutations.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(fn); mutations.set(key, next);
    void next.finally(() => { if (mutations.get(key) === next) mutations.delete(key); }).catch(() => {}); return next;
  };
  const command = async (input: YoursCommand, owner: ExecutionSource): Promise<YoursCommandResult> => {
    requireOpen();
    if (!owner || owner.channel !== 'user' || owner.actor !== 'user_self') throw new Error('Yours changes require the owner');
    if (!input || JSON.stringify(input).length > 256000) throw new Error('Invalid or oversized Yours change');
    switch (input.action) {
      case 'asset.create': {
        const result = await create(input.input, input.class_id, owner);
        // D-339 slice 19 — a Body's summary sets itself up when it is added. The Body stands whatever happens to it.
        // D-339 slice 20 — a Wearable added under a Body: its sync check sets itself up.
        const wearableWords = setUpWearableCheck(result.asset);
        if (wearableWords) return { id: result.asset.id, message: `Wearable added. ${wearableWords}` };
        if (result.asset.class_id === BODY_CLASS_ID) {
          try {
            const done = bodySummary()?.ensure(result.asset);
            if (done) return { id: result.asset.id, message: `Body added. ${bodySummaryWords(done)}` };
          } catch (error) {
            return { id: result.asset.id, message: `Body added. Its summary could not be set up (${error instanceof Error ? error.message : String(error)}): choose Set up the summary on its page.` };
          }
        }
        return { id: result.asset.id, message: 'Asset created.' };
      }
      case 'goal.set': return setGoal(input, owner);
      case 'range.set': return setRange(input, owner);
      case 'asset.change_return_date':
        loans.changeReturnDate(input, now());
        return { id: input.id, message: input.due_on ? 'Return date updated.' : 'Return date cleared.' };
      case 'asset.lending_block.save':
        loans.saveBlock(input, now());
        return { id: input.asset_id, message: input.block ? 'Blocked dates updated.' : 'Lending dates blocked.' };
      case 'asset.lending_block.clear':
        loans.clearBlock(input);
        return { id: input.asset_id, message: 'Blocked dates cleared.' };
      case 'asset.lending.pause':
        loans.savePause(input, now());
        return { id: input.asset_id, message: 'Lending paused.' };
      case 'asset.lending.resume':
        loans.resume(input, now());
        return { id: input.asset_id, message: 'Lending resumed.' };
      case 'asset.repair.report':
        loans.reportRepair(input, now());
        return { id: input.asset_id, message: 'Damage recorded. Lending is paused for repair.' };
      case 'asset.repair.recheck':
        loans.recheckRepair(input, now());
        return { id: input.asset_id, message: 'Recheck recorded. Repair hold cleared.' };
      case 'asset.reserve':
        loans.reserve(input, now());
        return { id: input.id, message: 'Reservation saved.' };
      case 'asset.reservation.edit':
        loans.editReservation(input, now());
        return { id: input.id, message: 'Reservation updated.' };
      case 'asset.reservation.move':
        loans.moveReservation(input, now());
        return { id: input.target_asset_id, message: 'Reservation moved.' };
      case 'asset.reservation.cancel':
        loans.cancelReservation(input);
        return { id: input.id, message: 'Reservation cancelled.' };
      case 'asset.reservation.transfer': {
        const change = loans.transferReservation(input, ownerArgs(owner).source, now());
        await publishLoanChange(change);
        return { id: input.id, message: 'Loan transferred.' };
      }
      case 'asset.return_with_check': {
        const result = loans.recordCheckedReturn(input, ownerArgs(owner).source, now());
        await publishLoanChange(result.change);
        return { id: input.id, message: input.repair ? 'Return and damage recorded. A repair hold was saved.'
          : result.paused ? 'Return and contents check recorded. Lending is paused.' : 'Return and contents check recorded.' };
      }
      case 'asset.lend':
      case 'asset.return':
      case 'asset.reservation.checkout': {
        const source = ownerArgs(owner).source;
        const at = now();
        const changed = input.action === 'asset.lend' ? loans.lend(input, source, at)
          : input.action === 'asset.return' ? loans.recordReturn(input, source, at) : loans.checkoutReservation(input, source, at);
        await publishLoanChange(changed);
        return { id: input.id, message: input.action === 'asset.return'
          ? input.repair ? 'Return and damage recorded. Lending is paused for repair.' : 'Return recorded.'
          : 'Loan recorded.' };
      }
      case 'asset.check_contents':
        contentsChecks.save(input, now());
        return { id: input.asset_id, message: 'Contents check saved.' };
      case 'asset.service.log': {
        const files = deps.fileEvidence;
        const saved = await deps.occurrences.logServiceVisit(input, files?.configured() ? selection => {
          const { file_id, selection_revision } = selection;
          const { filename } = files.selection(file_id);
          const retained = files.retainEvidence(input.asset_id, file_id, selection_revision);
          return { file_id: retained.id, filename };
        } : undefined);
        return { id: input.asset_id, message: saved.advanced ? 'Service recorded.' : 'Service added to history.' };
      }
      case 'asset.service.correct': {
        await deps.occurrences.correctServiceVisit(input);
        await deps.reminders?.reconcileClosedAsks();
        return { id: input.asset_id, message: 'Service visit corrected.' };
      }
      case 'asset.service.appointment.set':
        deps.occurrences.setServiceAppointment(input);
        return { id: input.asset_id, message: input.event ? 'Appointment linked.' : 'Appointment link removed.' };
      case 'asset.update': {
        const previous = asset(input.id);
        if (input.patch.status && ['sold', 'lost', 'retired'].includes(input.patch.status) && input.patch.status !== previous.status && !input.confirm_retirement) throw new Error('Review the parts, contracts and open occurrences before retiring this asset');
        // 2026-12-11 (D-342 §52) — a pause ended from Yours is ended at this server's time at the latest: a device clock ahead
        //   of it would hold off a no the owner gives just after.
        const lifted = input.patch.settings?.pause_lifted_at;
        const patch = typeof lifted === 'number' && lifted > now() ? { ...input.patch, settings: { ...input.patch.settings, pause_lifted_at: now() } } : input.patch;
        await update(input.id, patch, owner); return { id: input.id, message: 'Asset updated.' };
      }
      // 2026-12-11 (D-342 §53; the owner: "yes go ahead with 1") — a pause started on a pursuit's page: the no until a day the
      //   chat records (`episode.record`'s `until`, §51), kept through the same closing records on today's record in the
      //   pursuit's name. So the morning, the evening and the page read it as the chat's, it ends as the chat's does (on its
      //   day, a session after it, its deletion, End the pause), and the chat's no of it in the same words that day is the
      //   same record.
      case 'pursuit.pause': {
        const closing = deps.closingRecords?.();
        if (closing === undefined) throw new Error('Pausing a pursuit is not available on this server');
        const pursuit = asset(input.id);
        if (pursuit.class_id !== PURSUIT_CLASS_ID) throw new Error(`${pursuit.name} is not a pursuit`);
        if (pursuit.status !== 'active' && pursuit.status !== 'lent') throw new Error(`${pursuit.name} has ended: bring it back first`);
        if (pursuitIsMilestone(pursuit)) throw new Error(`${pursuit.name} is a milestone, which has no steps of its own to pause`);
        if (pursuitHowOften(pursuit.settings) === PURSUIT_OFF) throw new Error(`${pursuit.name}'s How often is Off, so nothing suggests it now`);
        const day = closing.today();
        if (!pauseUntilFits(day, input.until)) throw new Error('Pause it until a day after today, within a year. For longer, set How often to Off.');
        const reason = typeof input.reason === 'string' ? input.reason.trim().replace(/\s+/gu, ' ') : '';
        if (reason.length > EPISODE_REASON_MAX) throw new Error(`Say why in at most ${String(EPISODE_REASON_MAX)} characters`);
        const served = closing.pursuit({ collection: 'asset', id: pursuit.id }, day);
        if (served === null) throw new Error(`${pursuit.name} has ended: bring it back first`);
        closing.record({ day, records: [{ title: pursuit.name, outcome: 'skipped', declined: true, until: input.until, pursuit: served,
          ...(reason ? { reason } : { keepReason: true as const }) }] });
        return { id: pursuit.id, message: `${pursuit.name} is paused until ${input.until}.` };
      }
      case 'asset.replace': {
        const changes = replacements.apply(input, ownerArgs(owner).source, now());
        for (const { before, after } of changes) deps.dispatchers.ruleAssetWritten(after, before);
        for (const { after } of changes) {
          try {
            if (after.id === input.asset_id) await deps.occurrences.retireAsset(after.id);
            else await deps.occurrences.reconcileAsset(after.id);
          } catch (error) { console.warn('[assets] replacement clock reconcile failed; the minute service will retry', error); }
        }
        return { id: input.asset_id, message: 'Asset replaced.' };
      }
      case 'asset.record_attribute_reading': {
        await deps.dispatchers.assetRecordAttributeReading(input, owner);
        return { id: input.id, message: 'Reading recorded. The original text is unchanged.' };
      }
      case 'asset.reading.correct': {
        const written = deps.work.readingCorrections.apply(input, now());
        if (written) {
          deps.dispatchers.ruleAssetWritten(written.after, written.before);
          try { await deps.occurrences.reconcileAsset(written.after.id); }
          catch (error) { console.warn('[assets] reading correction clock reconcile failed; the minute service will retry', error); }
        }
        return { id: input.asset_id, message: 'correction_id' in input.target ? 'Reading restored.' : 'Reading marked incorrect.' };
      }
      case 'asset.add_evidence': {
        if (!deps.annotations) throw new Error('File links are unavailable');
        const files = deps.fileEvidence;
        if (!files) throw new Error('File versions are unavailable');
        await deps.dispatchers.assetAddEvidence(input, owner, assetId => {
          const attachment = deps.db.prepare(`SELECT to_id FROM ${LINK_TABLE} WHERE id=? AND from_collection='asset' AND from_id=? AND to_collection='file' AND role='attachment'`)
            .get(input.attachment_id, assetId) as { to_id: string } | undefined;
          const selected = input.evidence.id;
          if (!attachment || (input.replace_evidence ? files.rootId(attachment.to_id) : attachment.to_id) !== selected) {
            throw new Error('This file is no longer attached. Refresh and choose supporting evidence again.');
          }
          if (input.replace_evidence && files.rootId(input.replace_evidence.id) !== selected) {
            throw new Error('Choose the current version of the same supporting file.');
          }
          return files.retainEvidence(assetId, selected, input.selection_revision);
        });
        return { id: input.id, message: input.replace_evidence ? 'Document evidence confirmed.' : 'Document evidence added.' };
      }
      case 'asset.delete': if (!input.confirmed) throw new Error('Confirm removing the asset and its open clocks');
        await deps.dispatchers.assetDelete({ id: input.id }); return { message: 'Asset removed.' };
      case 'asset.automatic_updates': {
        const { asset } = await deps.dispatchers.assetAllowAutomaticUpdates({ id: input.id, path: input.path, expected: input.expected }, owner);
        return { message: asset.field_sources[input.path]?.kind === 'observation'
          ? 'Automatic updates are already active for this field.'
          : 'Automatic updates allowed. Your entry stays until a fresh authorized observation arrives.' };
      }
      case 'asset.link': {
        await update(input.id, { belongs_to: input.parent_id }, owner);
        // D-339 slice 20 — a Wearable moved under a Body: its sync check sets itself up. Slice 22: moved out of one,
        // its check is switched off until it belongs to a Body again.
        const words = followWearableBody(asset(input.id));
        return { message: words ? `Parent updated. ${words}` : 'Parent updated.' };
      }
      case 'asset.same_thing': await sameThing(input.id, input.other_id, input.merge, owner); return { message: input.merge ? 'References now point to the kept asset. Both source records remain in history.' : 'The two source records are linked.' };
      case 'class.save': classes.saveOwner(input.preset, input.create === true); return { id: input.preset.id, message: 'Class saved. Existing assets keep their edited rows.' };
      case 'class.delete': classes.deleteOwner(input.id); return { message: 'Class removed. Existing assets keep their rules.' };
      case 'class.apply': await applyClass(input.asset_id, input.class_id, owner); return { message: 'Class applied; pinned rules and known facts kept.' };
      case 'proposal.create': { const proposal = proposals.ensure({ ...input.proposal, origin: 'owner' }, now()); return { id: proposal.id, message: 'Proposal saved for review.' }; }
      case 'proposal.edit': proposals.edit(input.id, { ...(input.title !== undefined ? { title: input.title } : {}), ...(input.payload !== undefined ? { payload: input.payload } : {}) }, now()); return { message: 'Proposal updated.' };
      case 'proposal.accept': {
        if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 100 || input.ids.some(id => typeof id !== 'string')) throw new Error('Choose up to 100 proposals');
        let changed = 0; const failed: NonNullable<YoursCommandResult['failed']> = [];
        for (const id of new Set(input.ids)) {
          try { await runOne(id, async () => { const proposal = proposals.read(id); if (!proposal) throw new Error('Proposal not found');
            const result = await accept(proposal, owner); proposals.outcome(id, 'accepted', now(), result); }); changed += 1; }
          catch (error) { failed.push({ id, reason: error instanceof Error ? error.message : String(error) }); }
        }
        return { changed, ...(failed.length ? { failed } : {}), message: `${changed} proposal${changed === 1 ? '' : 's'} accepted.${failed.length ? ` ${failed.length} need more information.` : ''}` };
      }
      case 'proposal.dismiss': {
        if (!['not_now', 'not_this_one', 'never_this_kind', 'wrong', 'not_an_asset'].includes(input.code)) throw new Error('Choose a dismissal reason');
        const proposal = proposals.read(input.id); if (!proposal) throw new Error('Proposal not found');
        if (input.code === 'wrong') {
          if (proposal.kind === 'recall' && input.episode_correction) {
            const id = text(input.episode_correction.id, 'Episode');
            if (id !== proposal.payload.episode_id) throw new Error('Correct this proposal’s own episode');
            const previous = history.episode(id);
            history.saveEpisode({ ...input.episode_correction, basis: 'declared', storage_reason: 'owner_correction' }, now());
            history.recordOwnerCorrection(id, now(), previous?.assembly_rule);
            deps.situations.measure('episode.correction', 1, { basis: previous?.basis ?? 'inferred' }, now(), `episode-correction:${id}:${now()}`);
          } else {
            if (!input.correction) throw new Error('Choose the underlying fact to correct');
            await update(input.correction.asset_id, input.correction.patch, owner);
          }
        }
        if (input.code === 'never_this_kind') proposals.saveSuppression({ kind: 'proposal_kind', value: String(proposal.payload.proposal_class ?? proposal.kind) }, now());
        if (proposal.kind === 'recall' && input.code === 'not_this_one' && typeof proposal.payload.episode_id === 'string') history.suppressEpisode(proposal.payload.episode_id, now());
        proposals.outcome(input.id, input.code, now()); return { message: input.code === 'not_now' ? 'Put aside for this window.' : input.code === 'never_this_kind' ? 'Stopped suggestions of this kind.' : input.code === 'wrong' ? 'Fact corrected and proposal dismissed.' : 'This proposal was dismissed.' };
      }
      case 'proposal.delete': proposals.delete(input.id); return { message: 'Proposal removed.' };
      case 'source.set': proposals.setSource(input.id, input.enabled); return { message: input.enabled ? 'Proposals enabled for this source.' : 'New proposals stopped for this source.' };
      case 'merchant.stop': proposals.saveSuppression({ kind: 'merchant', value: text(input.merchant, 'Merchant') }, now()); return { message: 'New proposals stopped for this merchant.' };
      case 'intake.forget': if (!input.confirmed) throw new Error('Confirm forgetting unaccepted extractions');
        { const forgotten = intake.forget(); for (const id of forgotten) deps.situations.forget(`proposal:${id}`);
          return { changed: forgotten.length, message: 'Unaccepted extractions forgotten. Emails and assets you accepted remain yours.' }; }
      case 'intake.scan': await intake.scan(); return { message: 'Local receipts checked.' };
      case 'occurrence.last_done': await lastDone(input.id, input.on); return { message: input.on ? 'Actual date recorded; next cycle updated.' : 'Left unknown. This question will not repeat.' };
      case 'occurrence.later': if (!deps.reminders) throw new Error('Reminder delivery is unavailable');
        await deps.reminders.setLater(input.id, input.until); return { message: 'Next reminder moved. The deadline and schedule stay the same.' };
      case 'occurrence.renewed': await renewed(input.id, input.on); return { message: 'New date saved. This task is done, and the next reminders follow the new date.' };
      case 'occurrence.acknowledge': acknowledge(input.id);
        return { message: 'Noted. It stays open until its new date is entered under Yours → Due, and Today shows it again at its next reminder.' };
      case 'rule.save': await saveRule(input.asset_id, input.rule, owner, input.confirm_floor_mute, input.expected_mileage_service); return { message: 'Rule saved.' };
      case 'rule.delete': {
        const current = asset(input.asset_id); const rule = current.rules.find(rule => rule.id === input.rule_id);
        if (rule?.consequence === 'floor' && !input.confirm_floor_delete) throw new Error('Confirm removing this safety, legal or travel clock');
        await update(current.id, { rules: current.rules.filter(rule => rule.id !== input.rule_id) }, owner); return { message: 'Rule removed; its open occurrence is cancelled.' };
      }
      case 'suppression.save': return { id: proposals.saveSuppression(input.suppression, now()).id, message: 'Suppression saved for all memory suggestions.' };
      case 'suppression.delete': proposals.deleteSuppression(input.id); return { message: 'Suppression removed.' };
      case 'sphere.source': { const result = spheres.setSource(input.source, input.sphere); return { message: `Source placement updated. ${result.retained} items keep the placement you pinned.` }; }
      case 'sphere.item':
        if (input.ref.collection === 'asset') {
          const prior = asset(input.ref.id); const source = deps.work.getSource(prior.source_id);
          if (prior.sync_state !== 'live' || !source?.write_capable || source.source_kind !== 'builtin') throw new Error('This asset source cannot confirm a placement change');
          const updated = deps.db.transaction(() => {
            spheres.setItem(input.ref, input.sphere);
            return deps.work.writeAsset({ id: prior.id, source_id: prior.source_id, source: { kind: 'owner', ref: `owner:${owner.user_id}` }, sphere_override: input.sphere }, now());
          })();
          deps.dispatchers.ruleAssetWritten(updated, prior);
        } else spheres.setItem(input.ref, input.sphere);
        return { message: 'Item placement updated. You can apply it to its source separately.' };
      case 'unmatched.dismiss': await notifier?.dismissUnmatchedAskReply(input.id); return { message: 'Unmatched reply dismissed; no item changed.' };
      case 'occasion.save': {
        const previous = input.occasion.id ? history.occasion(input.occasion.id) : null;
        if (previous && !input.confirm_floor_mute && previous.rules.some(rule => rule.enabled && !rule.muted && rule.consequence === 'floor' && (() => {
          const next = input.occasion.rules.find(value => value.id === rule.id);
          return input.occasion.muted || silencesClock(next);
        })())) throw new Error('Confirm stopping this safety, legal or travel clock');
        const occasion = history.saveOccasion(ownerZoned({ ...input.occasion,
          ...(previous?.source ? { source_pinned: true, ...(previous.month_day !== input.occasion.month_day ? { source_next_on: undefined } : {}) } : {}) }), now());
        await deps.reminders?.tick(); return { id: occasion.id, message: occasion.after_each === true ? 'Occasion saved: after each one, Recued asks when the next is.' : occasion.source_next_on !== undefined && !occasion.source ? 'Occasion saved with its one-time clock.' : 'Occasion saved with its annual clock.' };
      }
      // D-407 slice 5 (§4.1, Q4, Q5) — the Occasion tick on an event in the owner's calendar: an occasion wraps it, or it
      // is the next one of an occasion waiting for its date; on an event held already, its privacy. The event is never
      // written.
      case 'occasion.adopt_event': {
        if (!deps.occasionEventAdoption) throw new Error('This server does not make occasions from calendar events');
        const held = deps.occasionEventAdoption.block(input.slug, input.source_id)?.owner;
        const occasion = deps.occasionEventAdoption.adopt(input); await deps.reminders?.tick();
        const privacy = occasionIsPrivate(occasion) ? 'Private' : 'Shown by name';
        return { id: occasion.id, message: held ? `${occasion.title} is ${privacy} now.`
          : input.occasion_id !== undefined ? `This event is ${occasion.title}'s next one, ${privacy}. It stays as it is in your calendar.`
            : `Occasion made around this event, ${privacy}. It follows the event, which stays as it is in your calendar.` };
      }
      case 'occasion.release_event': {
        if (!deps.occasionEventAdoption) throw new Error('This server does not make occasions from calendar events');
        const outcome = deps.occasionEventAdoption.release(input); await deps.reminders?.tick();
        return { message: outcome === 'removed' ? 'The occasion made around this event is removed. The event stays in your calendar.'
          : outcome === 'waiting' ? 'The event is let go, and its occasion waits for its next date again. The event stays in your calendar.'
            : 'The event is not an occasion now. It stays in your calendar.' };
      }
      // D-407 slice 2 — "When is the next one?": its date sets the next one; `null` ("No next one") ends it, and it
      // stays a one-time occasion that has happened.
      case 'occasion.next': {
        const occasion = history.occasion(input.id);
        if (!occasion) throw new Error('Occasion not found');
        if (occasion.after_each !== true) throw new Error('This occasion does not ask for its next date');
        const { after_each: _after, ...rest } = occasion;
        if (input.on === null) {
          history.saveOccasion(rest, now()); await deps.reminders?.tick();
          return { id: occasion.id, message: 'No next one: it keeps its last date.' };
        }
        const today = assetDateAt(now(), goalZone());
        if (typeof input.on !== 'string' || !isAssetDate(input.on) || input.on < today) throw new Error(`Choose ${today} or a later date`);
        // Its time of day, on its own zone, else the owner's; `null` makes it a day again.
        // A day again keeps no alert either: an alert is minutes before a time.
        const { time: _time, time_zone: _zone, alert_minutes: _alert, ...untimed } = occasion;
        if (input.time !== undefined && input.time !== null && (typeof input.time !== 'string' || !OCCASION_TIME.test(input.time))) throw new Error('Choose a time as HH:mm');
        const timed = input.time === undefined ? occasion : input.time === null ? untimed : { ...occasion, time: input.time, time_zone: occasion.time_zone ?? goalZone() };
        history.saveOccasion({ ...timed, source_next_on: input.on, month_day: input.on.slice(5) }, now()); await deps.reminders?.tick();
        return { id: occasion.id, message: `Next one saved: ${input.on}${typeof input.time === 'string' ? ` at ${input.time}` : ''}.` };
      }
      case 'occasion.delete':
        if (!input.confirm_floor_delete && history.occasion(input.id)?.rules.some(rule => rule.enabled && rule.consequence === 'floor')) throw new Error('Confirm removing this safety, legal or travel clock');
        history.deleteOccasion(input.id); await deps.reminders?.tick(); return { message: 'Occasion removed; its open clocks will be withdrawn.' };
      case 'contact_interaction.save':
      case 'contact_interaction.remove':
        if (!contactInteractions) throw new Error('Contact interactions are unavailable');
        return contactInteractions.change(input);
      case 'episode.save': {
        const previous = input.episode.id ? history.episode(input.episode.id) ?? (await deps.episodeRuntime?.ownerEpisodes())?.find(row => row.id === input.episode.id) : null;
        const episode = history.saveEpisode({ ...input.episode, ...(input.episode.where ? { where: history.place(input.episode.where.name) } : {}),
          basis: 'declared', storage_reason: previous ? 'owner_correction' : 'owner_record' }, now());
        if (previous?.basis !== 'declared' && previous) {
          history.recordOwnerCorrection(episode.id, now(), previous.assembly_rule);
          deps.situations.measure('episode.correction', 1, { basis: previous.basis }, now(), `episode-correction:${episode.id}:${now()}`);
        }
        return { id: episode.id, message: 'Episode saved from your record.' };
      }
      case 'episode.delete': {
        // An assembled episode is not stored, so its evidence comes from the assembly.
        const assembled = history.episode(input.id) ? undefined : (await deps.episodeRuntime?.ownerEpisodes())?.find(row => row.id === input.id);
        history.deleteEpisode(input.id, now(), input.suppress !== false, assembled?.evidence, assembled?.title);
        return { message: 'Episode removed. It will not be suggested again.' };
      }
      case 'episode.hide': {
        const id = text(input.id, 'Episode');
        const found = history.episode(id) ?? (await deps.episodeRuntime?.ownerEpisodes())?.find(row => row.id === id);
        if (!found) throw new Error('Episode not found');
        history.suppressEpisode(id, now(), found.evidence, found.title);
        return { message: 'Hidden. Recued will not show it again or suggest anything from it. Undo it under Memory exclusions in Episodes.' };
      }
      case 'recall.class': if (!deps.episodeRuntime) throw new Error('Recall is unavailable');
        deps.episodeRuntime.setClassBar(input.class_id, input.minimum_rate); await deps.episodeRuntime.tick(); return { message: 'Your measured recall rate is saved. Surfacing still needs your separate opt-in.' };
      case 'history.forget': if (!input.confirmed) throw new Error('Confirm forgetting retained memory evidence');
        deps.episodeRuntime?.forget(); return { message: 'Retained memory evidence and dark scores forgotten. Your own records remain.' };
      // D-325 §15.7 (2026-10-24) — the household only receives; an older webclient's
      // member ids are not read.
      case 'household.telegram': {
        if (input.connection_name === null) { household.setTelegram(null); return { message: 'Household Telegram reminders stopped.' }; }
        const row = deps.connections?.().find(row => row.kind === 'notification' && row.name === input.connection_name && row.enrolled_at === input.connection_enrolled_at);
        if (!row) throw new Error('Choose the currently enrolled Telegram group');
        household.setTelegram(row, now());
        return { message: 'Shared assets’ reminders will be posted in this group, to read. You mark them done in Recued.' };
      }
      case 'household.home_assistant': {
        if (!deps.homeAssistant) throw new Error('Home Assistant household delivery is unavailable');
        await deps.homeAssistant.configure(input); return { message: input.connection_name === null ? 'Home Assistant projection stopped.'
          : 'Home Assistant list saved. Shared assets’ open tasks will show there; you mark them done in Recued.' };
      }
      case 'trip.save': trips.save(input.trip); return { message: 'Trip details saved. Each traveller’s own passport is checked.' };
      case 'binding.save': {
        const { id } = enrolWriter(input.asset_id, input.recipe_id, input.fields, input.expected_recipe_hash);
        return { id, message: 'This recipe version can write only the selected readings and conditions. Copy its binding id into the recipe settings.' };
      }
      // D-339 slice 20 — "Set up the sync check" on a Wearable's page, the owner's own act.
      case 'wearable.check.setup': {
        const current = asset(input.asset_id);
        if (current.class_id !== WEARABLE_CLASS_ID) throw new Error('Only a Wearable has a sync check to set up');
        if (!current.belongs_to || deps.work.readAsset(current.belongs_to)?.class_id !== BODY_CLASS_ID) throw new Error('Choose the Body this Wearable belongs to first: its check reads that Body’s readings');
        const setup = wearableCheck();
        const done = setup?.ensure(current);
        if (!done) throw new Error('The sync check can’t be set up here: install Body signals first');
        return { id: done.binding_id, message: wearableCheckWords(done) };
      }
      // D-339 slice 19 — "Set up the summary": a Body added before its summary set itself up, or one whose
      // summary was enrolled for an older version, the owner's own act as enrolling it by hand was.
      case 'body.summary.setup': {
        const current = asset(input.asset_id);
        if (current.class_id !== BODY_CLASS_ID) throw new Error('Only a Body has a summary to set up');
        const setup = bodySummary();
        if (!setup) throw new Error('The summary can’t be set up here: install Body signals first');
        const done = setup.ensure(current);
        if (!done) throw new Error('The summary can’t be set up here: install Body signals first');
        return { id: done.binding_id, message: bodySummaryWords(done) };
      }
      case 'binding.disable': {
        const old = deps.work.listAssetObservationBindings(input.asset_id).find(row => row.id === input.id); if (!old) throw new Error('Binding not found');
        deps.work.bindAssetObservations({ ...old, enabled: false }); return { message: 'Observation writer disabled.' };
      }
      case 'file.attach': {
        asset(input.asset_id); if (!deps.annotations) throw new Error('File links are unavailable');
        const id = text(input.record_id, 'File');
        if (!id.startsWith('file:')) throw new Error('Choose a file from the file browser');
        const old = (await deps.annotations.listLinks({ from_collection: 'asset', from_id: input.asset_id, role: 'attachment', to_collection: 'file', to_id: id })).find(row => row.to_collection === 'file' && row.to_id === id);
        const link = old ?? await deps.annotations.link({ from_collection: 'asset', from_id: input.asset_id, to_collection: 'file', to_id: id,
          role: 'attachment', authored_by_recipe_id: 'owner', origin_actor: 'user_self', origin_surface: 'client_rpc' });
        return { id: link._id, message: 'File attached by reference.' };
      }
      case 'file.detach': {
        const current = asset(input.asset_id); if (!deps.annotations) throw new Error('File links are unavailable');
        const links = await deps.annotations.listLinks({ from_collection: 'asset', from_id: input.asset_id, role: 'attachment', to_collection: 'file', to_id: text(input.record_id, 'File') });
        const link = links.find(row => row._id === input.link_id);
        if (!link) throw new Error('Attachment not found');
        const documents = { ...record(current.attributes[ASSET_DOCUMENT_DETAILS_ATTRIBUTE]) };
        if (links.length === 1 && Object.hasOwn(documents, link.to_id)) {
          delete documents[link.to_id];
          await update(current.id, { attributes: { [ASSET_DOCUMENT_DETAILS_ATTRIBUTE]: documents } }, owner);
        }
        await deps.annotations.deleteLink(link._id); return { message: 'Attachment removed.' };
      }
      case 'file.details': {
        const current = asset(input.asset_id); if (!deps.annotations) throw new Error('File links are unavailable');
        const details = normalizeAssetDocumentDetails(input.details);
        const link = (await deps.annotations.listLinks({ from_collection: 'asset', from_id: current.id, role: 'attachment', to_collection: 'file', to_id: text(input.record_id, 'File') })).find(row => row._id === input.link_id);
        if (!link) throw new Error('Attachment not found');
        const documents = { ...record(current.attributes[ASSET_DOCUMENT_DETAILS_ATTRIBUTE]) };
        if (Object.keys(details).length) documents[link.to_id] = details; else delete documents[link.to_id];
        await update(current.id, { attributes: { [ASSET_DOCUMENT_DETAILS_ATTRIBUTE]: documents } }, owner);
        return { message: 'Document details saved.' };
      }
      case 'place.save': {
        const known = history.place(input.name);
        return { id: history.savePlace({ ...input, ...(!input.key && !known.key.startsWith('label:') ? { key: known.key, name: known.name } : {}) }).key, message: 'Place names now refer to the same place.' };
      }
      case 'delivery.update': if (!scheduled) throw new Error('The overview service is unavailable'); streamsTookOver(); scheduled.setSettings(input.settings); return { message: 'Overview schedule saved.' };
      case 'delivery.send_now': if (!scheduled) throw new Error('The overview service is unavailable'); streamsTookOver(); await scheduled.sendNow(); return { message: 'Overview checked. It sends only when something changed.' };
      case 'agenda.update': {
        if (!scheduled) throw new Error('The overview service is unavailable');
        streamsTookOver();
        scheduled.setAgenda(input.settings);
        // D-338 slice 3 — the AI suggestions' schedule follows the save; the settings stay saved
        // whether or not it could be set up, and the next save tries again.
        try { await scheduled.syncAgendaSuggestions(); }
        catch (error) { throw new Error(`Agenda saved, but its AI suggestions could not be set up: ${error instanceof Error ? error.message : String(error)}`); }
        return { message: 'Agenda saved.' };
      }
      case 'agenda.send_now': if (!scheduled) throw new Error('The overview service is unavailable'); streamsTookOver(); await scheduled.sendAgendaNow(); return { message: 'Agenda checked. It is sent only when something is on.' };
      // D-340 slice 2 — a stream's settings, its Send now and the preview of its next message (§3.7).
      // A save keeps its AI suggestions in step, as the Agenda's did.
      case 'stream.update': {
        if (!scheduled) throw new Error('The overview service is unavailable');
        // D-410 slice 10 (§8) — and whether its message holds what the AI automations did, from Today.
        scheduled.setStream(input.stream, input.settings, input.automations);
        const name = input.stream === 'weekly' ? 'Weekly stream' : 'Daily stream';
        try { await scheduled.syncStreamSuggestions(input.stream); }
        catch (error) { throw new Error(`${name} saved, but its AI suggestions could not be set up: ${error instanceof Error ? error.message : String(error)}`); }
        return { message: `${name} saved.` };
      }
      case 'stream.send_now': {
        if (!scheduled || !scheduled.streamsActive()) throw new Error('This server has no streams yet');
        await scheduled.sendStreamNow(input.stream);
        return { message: `${input.stream === 'weekly' ? 'Your week' : 'Your day'} checked. It is sent only when something is on.` };
      }
      case 'stream.preview': {
        if (!scheduled || !scheduled.streamsActive()) throw new Error('This server has no streams yet');
        return { message: '', preview: await scheduled.streamPreview(input.stream) };
      }
      // D-343 slice 4 — Close the day: its settings, Send now, and Today's "Close the day", which opens a
      // conversation holding today's evening notice for the app's reply to quote (ruling 20).
      case 'close_day.update': if (!scheduled) throw new Error('The overview service is unavailable'); scheduled.setCloseDay(input.settings); return { message: 'Close the day saved.' };
      case 'close_day.send_now': if (!scheduled) throw new Error('The overview service is unavailable'); await scheduled.sendCloseDayNow(); return { message: 'Sent. Reply to it with what you did.' };
      case 'close_day.open': {
        if (!scheduled || !deps.openNoticeConversation) throw new Error('Close the day is unavailable on this server');
        const notice = await scheduled.closeDayNoticeToday();
        const opened = await deps.openNoticeConversation(notice);
        return { message: 'Your day is ready to close.', conversation: { ...opened, title: notice.title, text: notice.text } };
      }
      case 'close_day.retry_reply': {
        if (!emailCloseDay) throw new Error('Email reply recovery is unavailable on this server');
        const outcome = await emailCloseDay.retry(text(input.id, 'Email reply'));
        if (outcome === 'unavailable') throw new Error('This email reply is no longer waiting. It will not be repeated.');
        return { message: outcome === 'pending' ? 'Your reply is saved and waiting to open in Chat. Recued will try again.' : 'Your reply has been handed to Chat.' };
      }
      case 'close_day.review_reply': {
        if (!emailCloseDay) throw new Error('Email reply recovery is unavailable on this server');
        emailCloseDay.markReviewed(text(input.id, 'Email reply'));
        return { message: 'Earlier email reply marked reviewed.' };
      }
      case 'subscriber.reconciled': {
        const receipt = deps.situations.subscriberRun(input.subscriber_id, input.revision);
        if (!receipt || receipt.run_id !== input.run_id || receipt.state === 'completed') throw new Error('This subscriber receipt changed. Refresh before reconciling it.');
        deps.situations.finishSubscriberRun(input.subscriber_id, input.revision, 'completed', now());
        return { message: 'The reconciled revision will be acknowledged. Its run will not be repeated.' };
      }
      case 'subscriber.contract': {
        if (!subscribers || !subscribers.store.get(input.trigger_id)) throw new Error('Subscriber not found');
        if (input.contract_id !== null) {
          const contract = subscribers.contracts.get(input.contract_id);
          if (!contract || (contract.grant_kind ?? 'standing') !== 'standing' || contract.revoked_at != null || (contract.expiry_at != null && contract.expiry_at <= now())) throw new Error('Select a live standing contract');
        }
        subscribers.store.update(input.trigger_id, { read_contract_id: input.contract_id }); subscribers.changed();
        return { message: 'Subscriber contract saved. Its reads and event values use that contract; changing it invalidates an earlier execution review.' };
      }
      case 'settings.update':
        if (input.digest !== undefined) { if (!['daily', 'weekly', 'off'].includes(input.digest)) throw new Error('Invalid delivery schedule'); streamsTookOver(); deps.situations.writeSetting('digest.frequency', input.digest); }
        if (input.last_time !== undefined) { if (!['on', 'off'].includes(input.last_time)) throw new Error('Invalid last-time choice');
          deps.situations.writeSetting('last_time.choice', input.last_time); await deps.episodeRuntime?.settleChoice(); }
        if (input.measures !== undefined) { if (typeof input.measures !== 'boolean') throw new Error('Invalid measures choice');
          if (input.measures && !deps.situations.readSetting('metrics.opt_in', false)) deps.situations.writeSetting('metrics.enabled_at', now());
          deps.situations.writeSetting('metrics.opt_in', input.measures); }
        // D-407 slice 4 (Q3) — the calendar occasions put their events in, chosen once by the owner; null for none.
        if (input.occasion_calendar !== undefined) {
          const choice = input.occasion_calendar;
          const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
          if (!deps.occasionEvents) throw new Error('This server does not write occasions into a calendar');
          if (choice !== null && (typeof choice !== 'object' || !text(choice.slug, 256) || !text(choice.calendar_id, 4096) || !text(choice.name, 512))) {
            throw new Error('Choose a calendar for occasions');
          }
          deps.situations.writeSetting('occasion_calendar', choice === null ? null : { slug: choice.slug, calendar_id: choice.calendar_id, name: choice.name });
          await deps.reminders?.tick();
        }
        return { message: 'Proactive settings saved.' };
      case 'navigation.open': {
        if (!input.ref || !['asset', 'booking', 'calendar', 'mail_fact'].includes(input.ref.collection) || typeof input.ref.id !== 'string' || !input.ref.id || input.ref.id.length > 2000)
          throw new Error('Choose a record to open');
        if (owner.channel === 'user' && owner.actor === 'user_self') {
          deps.learning?.recordOpened(input.ref, learningDigest(owner.client_token_id ?? owner.user_id));
          // Option A — a bill or a delivery opened from Today counts as acting on its kind (§8).
          const kind = input.from === 'today' && input.ref.collection === 'mail_fact' ? deps.mailFacts?.getThing(input.ref.id)?.type : undefined;
          if (kind) deps.learning?.recordKindSignal({ id: `opened:${input.ref.id}`, kind, ref: input.ref, outcome: 'opened' });
        }
        return { message: 'Context recorded.' };
      }
      case 'situation.dismiss': {
        const ref = input.ref as SituationRef | undefined;
        if (!ref || typeof ref.collection !== 'string' || !ref.collection || typeof ref.id !== 'string' || !ref.id || ref.id.length > 2000
          || (ref.field !== undefined && (typeof ref.field !== 'string' || ref.field.length > 2000)) || typeof input.kind !== 'string'
          || !/^[a-z][a-z0-9_]{0,63}$/u.test(input.kind) || !['not_now', 'not_this_one', 'never_this_kind', 'wrong'].includes(input.code)) throw new Error('Choose an item and an answer');
        const label = text(input.label, 'Item').slice(0, 200); const at = now();
        if (deps.situations.readSetting('metrics.opt_in', false)) {
          deps.situations.measure('situation.dismissal', 1, { code: input.code, kind: input.kind }, at);
          recordDigestResponse(deps.situations, [ref], at);
        }
        // "That's wrong" corrects the record itself; the item then follows the record.
        if (input.code === 'wrong') return { message: 'Correct it on its page; this item follows the record.' };
        const zone = deps.timeZone?.() ?? 'UTC'; const scope = input.code === 'never_this_kind' ? 'kind' as const : 'item' as const;
        const key = scope === 'kind' ? situationKindKey(input.kind) : situationItemKey(ref);
        dismissals.dismiss({ key, scope, code: input.code, label, kind: input.kind, at,
          ref: scope === 'item' ? { collection: ref.collection, id: ref.id, ...(ref.field ? { field: ref.field } : {}) } : null,
          until: input.code === 'not_now' ? zonedWallClockToEpochMs(shiftAssetDate(assetDateAt(at, zone), { amount: 1, unit: 'days' }), zone) : null });
        // Option A — setting a bill or a delivery aside teaches the learner; "Not now" is only
        // timing (§8). Its kind is the item's own, read here, not the one the page sent.
        const itemKind = input.code !== 'not_now' && ref.collection === 'mail_fact' ? deps.mailFacts?.getThing(ref.id)?.type : undefined;
        if (itemKind) deps.learning?.recordKindSignal({ id: `dismissal:${key}`, kind: itemKind, ref, outcome: 'dismissed', at });
        return { id: key, message: input.code === 'not_now' ? `Hidden until tomorrow: ${label}.` : input.code === 'not_this_one' ? `Won't show this again: ${label}.`
          : `Won't show ${DISMISSED_KINDS[input.kind] ?? kindWords(input.kind, deps.mailFacts?.getCustomType(input.kind)?.name)} again.` };
      }
      case 'situation.restore':
        if (typeof input.key !== 'string' || !input.key || input.key.length > 4200) throw new Error('Choose what to show again');
        deps.learning?.forgetKindSignal(`dismissal:${input.key}`);
        return { message: dismissals.restore(input.key) ? 'Shown again.' : 'That was already showing.' };
      default: throw new Error('Unknown Yours change');
    }
  };
  const sphereSources = () => {
    const sources = new Map<string, NonNullable<YoursSnapshot['sphere_sources']>[number]>();
    for (const row of deps.sphereSources?.() ?? []) sources.set(row.source, { ...row });
    // Stored sources keep their label precedence and the descriptor's position.
    for (const { source, sphere } of spheres.sources()) sources.set(source, { source, name: source, ...(sphere ? { sphere } : {}) });
    return [...sources.values()];
  };
  const snapshot = async (input: YoursReadRequest = {}): Promise<YoursSnapshot> => {
    // D-339 slice 15 — goals refresh only on a read that shows them (the Pursuits tab, an asset's own page), so
    // every other read, an attention read above all (D-325), pays for no pursuit scan; the minute's tick does the rest.
    requireOpen(); deps.episodeRuntime?.refreshSuppressed(); deps.learning?.refreshPending(); refreshQuestions(); refreshClassUpdates();
    if (input.pursuits === 'only' || input.asset_id) refreshGoals(); refreshTrips(); await refreshEvidence(); mailProof.scan();
    publishProposalEvents(proposals, deps.situations, spheres);
    const limit = input.limit ?? 50; const offset = input.offset ?? 0;
    if (input.contact_id !== undefined && (typeof input.contact_id !== 'string' || !input.contact_id || input.contact_id.length > 2000)) throw new Error('Choose the contact for this history');
    if (input.proposal_kind !== undefined && !PROACTIVE_PROPOSAL_KINDS.includes(input.proposal_kind)) throw new Error('Unknown proposal kind');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid Yours page');
    if (input.episode_anchor !== undefined && (typeof input.episode_anchor !== 'string' || !input.episode_anchor.trim() || input.episode_anchor.length > 2000
      || input.asset_id || input.occasion_id || input.episode_id || input.contact_id || input.trace_id || input.include_derived)) throw new Error('An episode anchor applies to the Episodes list');
    if (input.asset_filter !== undefined && !['missing_facts', 'overdue', 'on_loan'].includes(input.asset_filter)) throw new Error('Unknown asset filter');
    if (input.asset_sphere !== undefined && !['personal', 'professional', 'unsorted'].includes(input.asset_sphere)) throw new Error('Unknown asset sphere');
    if (input.pursuits !== undefined && input.pursuits !== 'only' && input.pursuits !== 'exclude') throw new Error('Unknown pursuits filter');
    if (input.asset_id && (input.asset_filter || input.asset_sphere || input.pursuits)) throw new Error('Asset filters apply to the asset list');
    // D-342 §7 — the Pursuits tab reads pursuits alone, and the Assets tab every asset but them.
    // Every read path below takes this query, so the page, its count and its filters agree.
    const searchQuery = { ...(input.search ? { search: input.search } : {}),
      ...(input.pursuits ? { asset_class: { id: PURSUIT_CLASS_ID, match: input.pursuits === 'only' ? 'only' as const : 'except' as const } } : {}) };
    const summaryAt = now(); const summaryZone = deps.timeZone?.() ?? 'UTC';
    const lendingToday = assetDateAt(summaryAt, summaryZone);
    const lendingDates = input.asset_lending_dates;
    if (lendingDates !== undefined) {
      if (input.asset_filter || input.asset_id || input.occasion_id || input.episode_id || input.contact_id || input.trace_id || input.pursuits === 'only')
        throw new Error('Check lending dates from the Assets list.');
      validateAssetReservationDates(lendingDates, lendingToday);
    }
    let lendingSearch: YoursAssetLendingSearch | undefined;
    const onLoan = input.asset_filter === 'on_loan';
    let assets: Asset[]; let total_assets: number; let unavailable = 0;
    const asset_summaries: YoursAssetSummary[] | undefined = input.include_asset_summaries === true ? [] : undefined;
    const assetPlacements = new Map<string, ReturnType<typeof spheres.resolve>>();
    let occurrenceRows: AssetOccurrence[] | undefined;
    let occurrencesByAsset: Map<string, AssetOccurrence[]> | undefined;
    if ((input.asset_filter && !onLoan) || asset_summaries) {
      try {
        const all = rows.all(); const grouped = new Map<string, AssetOccurrence[]>();
        // Reuse the list needed below in this synchronous phase. Reversing its
        // SQL order preserves byAsset's created_at DESC,id DESC tie break.
        for (let index = all.length - 1; index >= 0; index--) {
          const row = all[index]!; if (row.subject_kind === 'occasion') continue;
          const group = grouped.get(row.asset_id);
          if (group) group.push(row); else grouped.set(row.asset_id, [row]);
        }
        occurrenceRows = all; occurrencesByAsset = grouped;
      } catch { /* Retain bounded summary reads and the later list read if prefetch fails. */ }
    }
    const summarize = (asset: Asset, occurrences?: readonly AssetOccurrence[], summaryWork?: Pick<WorkEntityStore, 'readCommitment' | 'assetReadingHistory'>): YoursAssetSummary | undefined => {
      try {
        const receipts = occurrences ?? (occurrencesByAsset ? occurrencesByAsset.get(asset.id) ?? [] : rows.byAsset(asset.id));
        return summarizeYoursAsset(asset, { work: summaryWork ?? deps.work, occurrences: receipts, now: summaryAt, timeZone: summaryZone });
      }
      catch (error) { console.warn('[yours] Asset summary unavailable', asset.id, error); return undefined; }
    };
    const summaryWorkFor = (summaryAssets: readonly Asset[]): Pick<WorkEntityStore, 'readCommitment' | 'assetReadingHistory'> | undefined => {
      if (!summaryAssets.length) return undefined;
      try {
        const histories = deps.work.assetReadingHistories(summaryAssets.flatMap(asset =>
          assetSummaryHistoryFields(asset).map(field => ({ asset_id: asset.id, field }))));
        return { readCommitment: deps.work.readCommitment, assetReadingHistory: (id, field, limit) =>
          (limit === undefined || limit === 100 ? histories.get(id)?.get(field) : undefined) ?? deps.work.assetReadingHistory(id, field, limit) };
      } catch { return undefined; /* Preserve individual history errors within the guarded summary. */ }
    };
    const projectAssets = (ids: readonly string[]) => {
      if (!ids.length) return undefined;
      try { return deps.work.readAssetsEffective(ids); }
      catch { return undefined; /* Preserve individual projection and its error behavior if the batch fails. */ }
    };
    const spherePage = input.asset_sphere && !input.asset_filter && !lendingDates ? (() => {
      let page: ReturnType<typeof spheres.assetPage>;
      try { page = spheres.assetPage(input.asset_sphere!, { ...searchQuery, limit, offset }); }
      catch { return undefined; /* Keep the original scan and its error behavior if selection fails. */ }
      if (!page) return undefined;
      const projected = projectAssets(page.ids);
      const assets = page.ids.map(id => projected?.get(id) ?? deps.work.readAssetEffective(id));
      // A missing projection must still let the scan backfill the selected page.
      if (assets.some(asset => !asset)) return undefined;
      return { ...page, assets: assets as Asset[] };
    })() : undefined;
    if (lendingDates) {
      const ranked = deps.work.readSnapshot(() => {
        const buckets: Record<YoursAssetLendingAvailability['status'], YoursAssetLendingAvailability[]> =
          { available: [], due_back: [], blocked: [] };
        const batchSize = 200;
        for (let scanOffset = 0; ; scanOffset += batchSize) {
          const batch = deps.work.listAssets({ ...searchQuery, limit: batchSize, offset: scanOffset });
          const placements = input.asset_sphere ? spheres.resolveAssets(batch.map(asset => asset.id), batch) : undefined;
          for (const asset of batch) {
            if (placements && (placements.get(asset.id)?.sphere ?? 'unsorted') !== input.asset_sphere) continue;
            const entry = loans.reservationAvailability(asset, lendingDates, lendingToday);
            if (entry) buckets[entry.status].push(entry);
          }
          if (batch.length < batchSize) break;
        }
        const counts = { available: buckets.available.length, due_back: buckets.due_back.length, blocked: buckets.blocked.length };
        const matches = [...buckets.available, ...buckets.due_back, ...buckets.blocked];
        const entries = matches.slice(offset, offset + limit);
        const projected = projectAssets(entries.map(entry => entry.asset_id));
        const assets = entries.map(({ asset_id }) => {
          const asset = projected?.get(asset_id) ?? deps.work.readAssetEffective(asset_id);
          if (!asset) throw new Error('An asset changed. Refresh to check lending dates again.');
          return asset;
        });
        const dates = { pickup_on: lendingDates.pickup_on, due_on: lendingDates.due_on };
        return { assets, total: matches.length, search: { dates, entries, counts } };
      });
      assets = ranked.assets;
      total_assets = ranked.total;
      lendingSearch = ranked.search;
    } else if (onLoan) {
      const ids = deps.work.listAssetIdsOnLoan(searchQuery);
      const placements = input.asset_sphere ? spheres.resolveAssets(ids) : undefined;
      const matches = placements ? ids.filter(id => (placements.get(id)?.sphere ?? 'unsorted') === input.asset_sphere) : ids;
      const page = matches.slice(offset, offset + limit);
      const projected = projectAssets(page);
      assets = page.flatMap(id => {
        const asset = projected?.get(id) ?? deps.work.readAssetEffective(id);
        if (!asset) { unavailable++; return []; }
        const placement = placements?.get(id);
        if (placement) assetPlacements.set(id, placement);
        return [asset];
      });
      total_assets = matches.length;
    } else if (spherePage) {
      assets = spherePage.assets; total_assets = spherePage.total;
      for (const [id, placement] of spherePage.placements) assetPlacements.set(id, placement);
    } else if (input.asset_filter || input.asset_sphere) {
      assets = []; total_assets = 0;
      // Only a filtered read scans beyond the requested page. Keep the ordinary
      // list's ordering and search, and retain at most one page of projections.
      type Candidate = { asset: Asset; placement?: ReturnType<typeof spheres.resolve> };
      const pending: Candidate[] = [];
      const consumeCandidates = (candidates: readonly Candidate[]) => {
        if (!candidates.length) return;
        let occurrenceBatch: ReturnType<typeof rows.byAssets> | undefined;
        let summaryWork: Pick<WorkEntityStore, 'readCommitment' | 'assetReadingHistory'> | undefined;
        if (input.asset_filter) {
          const indexed = occurrencesByAsset;
          try { occurrenceBatch = indexed
            ? new Map(candidates.map(({ asset }) => [asset.id, indexed.get(asset.id) ?? []]))
            : rows.byAssets(candidates.map(({ asset }) => asset.id)); }
          catch { /* Keep the guarded individual reads and per-asset unavailable counts. */ }
          summaryWork = summaryWorkFor(candidates.map(({ asset }) => asset));
        }
        const selected: Array<{ asset: Asset; placement?: ReturnType<typeof spheres.resolve>; summary?: YoursAssetSummary }> = [];
        const appendSelected = () => {
          if (!selected.length) return;
          const projected = projectAssets(selected.map(row => row.asset.id));
          for (const { asset, placement, summary } of selected) {
            const effective = projected?.get(asset.id) ?? deps.work.readAssetEffective(asset.id);
            if (effective) {
              assets.push(effective);
              if (placement) assetPlacements.set(asset.id, placement);
              if (asset_summaries && summary) asset_summaries.push(summary);
            }
          }
          selected.length = 0;
        };
        // No await between candidate selection, receipt/history reads and projections.
        for (const { asset, placement } of candidates) {
          let summary: YoursAssetSummary | undefined;
          if (input.asset_filter) {
            summary = summarize(asset, occurrenceBatch?.get(asset.id), summaryWork);
            if (!summary) { unavailable++; continue; }
            if (!(input.asset_filter === 'missing_facts' ? summary.missing.length > 0 : summary.next_due?.state === 'overdue')) continue;
          }
          const index = total_assets++;
          if (index >= offset && assets.length < limit) {
            selected.push({ asset, placement, summary });
            // Flush when full so a missing projection can be backfilled by the next match.
            if (assets.length + selected.length === limit) appendSelected();
          }
        }
        appendSelected();
      };
      let nativeComplete = false;
      const readNativeCandidates = () => {
        assets = []; total_assets = 0; unavailable = 0; assetPlacements.clear();
        if (asset_summaries) asset_summaries.length = 0;
        nativeComplete = false;
        let candidateBatches: Generator<{ assets: readonly Asset[];
          placements?: ReadonlyMap<string, ReturnType<typeof spheres.resolve>> }, boolean, void> | undefined;
        try {
          if (input.asset_filter) candidateBatches = input.asset_sphere
            ? spheres.assetCandidates(input.asset_sphere, searchQuery) : deps.work.assetCandidates(searchQuery);
        } catch { /* Selection failure retains the original scan. */ }
        if (!candidateBatches) return;
        const cursor = candidateBatches;
        try {
          for (;;) {
            let next: ReturnType<typeof cursor.next>;
            try { next = cursor.next(); } catch { break; /* Only selector errors fall back; projection errors still propagate. */ }
            if (next.done) { nativeComplete = next.value; break; }
            const batch = next.value;
            consumeCandidates(batch.assets.map(asset => ({ asset, placement: batch.placements?.get(asset.id) })));
          }
        } finally {
          try { cursor.return(false); }
          catch { nativeComplete = false; /* Closing also falls back, without masking a pending projection error. */ }
        }
      };
      if (input.asset_filter && input.asset_sphere && typeof spheres.withAssetReadingHistories === 'function')
        spheres.withAssetReadingHistories(input.asset_sphere, searchQuery, readNativeCandidates);
      else if (input.asset_filter && !input.asset_sphere && typeof deps.work.withAssetReadingHistories === 'function')
        deps.work.withAssetReadingHistories(searchQuery, readNativeCandidates);
      else readNativeCandidates();
      if (!nativeComplete) {
        // A later cursor failure must not retain counts or page rows from its prefix.
        assets = []; total_assets = 0; unavailable = 0; assetPlacements.clear();
        if (asset_summaries) asset_summaries.length = 0;
        for (let scanOffset = 0; ; scanOffset += 200) {
          const batch = deps.work.listByKind('asset', { ...searchQuery, limit: 200, offset: scanOffset });
          const scanned = batch.flatMap(asset => {
            if (asset._kind !== 'asset') return [];
            const { _kind, ...raw } = asset;
            return [raw];
          });
          const placements = input.asset_sphere ? spheres.resolveAssets(scanned.map(asset => asset.id), scanned) : undefined;
          for (const asset of scanned) {
            if (input.asset_sphere && (placements?.get(asset.id)?.sphere ?? 'unsorted') !== input.asset_sphere) continue;
            pending.push({ asset, placement: placements?.get(asset.id) });
            if (pending.length === 200) { consumeCandidates(pending); pending.length = 0; }
          }
          // Attention lookups fill from sphere-selected candidates across scan pages.
          // Optional page summaries run on the returned projections after the scan.
          if (!input.asset_filter) { consumeCandidates(pending); pending.length = 0; }
          if (batch.length < 200) break;
        }
        consumeCandidates(pending);
      }
    } else {
      if (input.asset_id) assets = [deps.work.readAssetEffective(input.asset_id)].filter((row): row is Asset => !!row && row.deleted_at == null);
      else {
        const page = deps.work.listByKind('asset', { limit, offset, ...searchQuery }).filter((row): row is Asset & { _kind: 'asset' } => row._kind === 'asset');
        const projected = projectAssets(page.map(row => row.id));
        assets = page.map(row => projected?.get(row.id) ?? deps.work.readAssetEffective(row.id)!);
      }
      total_assets = deps.work.countByKind('asset', searchQuery);
    }
    const opened = input.asset_id ? assets.find(row => row.id === input.asset_id) : undefined;
    const assetLoans = opened ? loans.snapshot(opened, lendingToday) : undefined;
    const assetRepairs = opened ? loans.repairSnapshot(opened, lendingToday, input.repair_offset ?? 0) : undefined;
    const assetOpenLoans = onLoan ? loans.openForAssets(assets.map(asset => asset.id), lendingToday) : undefined;
    const assetServiceVisits = opened ? deps.occurrences.serviceVisits(opened, input.service_visit_offset ?? 0,
      deps.fileEvidence?.configured() === true) : undefined;
    const assetReplacement = opened ? replacements.status(opened) : undefined;
    const assetContentsChecks = opened ? contentsChecks.snapshot(opened.id, input.contents_check_offset ?? 0) : undefined;
    const assetContentsCheck = opened && input.contents_check_id ? contentsChecks.get(opened, input.contents_check_id) : undefined;
    if (asset_summaries && (!input.asset_filter || onLoan)) {
      const summaryWork = summaryWorkFor(assets);
      for (const asset of assets) { const summary = summarize(asset, undefined, summaryWork); if (summary) asset_summaries.push(summary); }
    }
    if (input.proposal_offset !== undefined && (!Number.isSafeInteger(input.proposal_offset) || input.proposal_offset < 0)) throw new Error('Invalid proposal page');
    // §15.2 — a suggestion also shows on the asset or occasion it would change (P42).
    const subject = input.asset_id ? { collection: 'asset', id: input.asset_id } : input.occasion_id ? { collection: 'occasion', id: input.occasion_id } : undefined;
    const shown = proposals.list({ state: 'proposed', ...(subject ? { subject } : {}), ...(input.proposal_kind ? { kind: input.proposal_kind } : {}), limit, offset: input.proposal_offset ?? 0 });
    if (input.mark_shown === true) for (const proposal of shown) proposals.markShown(proposal.id, now());
    const today = assetDateAt(now(), deps.timeZone?.() ?? 'UTC');
    // A notice has no commitment to close, so it stays listed only while its
    // clock still stands at that cycle; a past birthday or renewed date drops out.
    const notice = (row: AssetOccurrence): { title: string; due_on: string | null } | null => {
      if (row.subject_kind === 'occasion') {
        const occasion = history.occasion(row.asset_id); const rule = occasion?.rules.find(rule => rule.id === row.rule_id);
        return occasion && (input.include_closed || occasionNextDate(occasion, today) === row.cycle) ? { title: ruleNotice(occasion.title, rule), due_on: row.cycle } : null;
      }
      const asset = deps.work.readAssetEffective(row.asset_id); const rule = asset?.rules.find(rule => rule.id === row.rule_id);
      if (!asset || asset.deleted_at != null || !rule) return null;
      const title = `${asset.name}: ${rule.title}`;
      try {
        const clock = assetOccurrenceClock({ asset, rule, row, now: now(), timeZone: deps.timeZone?.() ?? 'UTC',
          ...(rule.when.kind === 'objective' ? { readings: deps.work.assetReadingHistory(asset.id, rule.when.field) } : {}) });
        return clock || input.include_closed ? { title, due_on: clock?.due_on ?? null } : null;
      } catch (error) {
        console.warn('[yours] Asset notice clock unavailable', row.id, error);
        return input.include_closed ? { title, due_on: null } : null;
      }
    };
    const occurrences = (occurrenceRows ?? rows.all()).filter(row => (!input.asset_id || row.subject_kind !== 'occasion' && row.asset_id === input.asset_id)
      && (!input.occasion_id || row.subject_kind === 'occasion' && row.asset_id === input.occasion_id)).flatMap(row => {
      const commitment = row.commitment_id ? deps.work.readCommitment(row.commitment_id) : null;
      if (!input.include_closed && commitment && commitment.lifecycle_state !== 'pending') return [];
      const label = commitment ? { title: commitment.statement, due_on: commitment.promised_for_at === undefined ? null : new Date(commitment.promised_for_at).toISOString().slice(0, 10) } : notice(row);
      if (!label) return [];
      // §15.7 (2026-10-24) — the one stored read a proof's target makes also says whether
      // this is a renewal still waiting for its new date: its asset holds the task's own
      // date. Once another is saved, the task's reconcile closes it.
      const target = commitment?.lifecycle_state === 'pending' ? proofTarget(row, id => deps.work.readAsset(id)) : null;
      const renewal = target ? assetRenewal(target.asset, target.rule) : null;
      const control = points.control(row.id); return [{ id: row.id, asset_id: row.asset_id, ...(row.subject_kind ? { subject_kind: row.subject_kind } : {}), rule_id: row.rule_id,
        ...label, question: row.question, commitment, current_ask_id: control.current_ask_id, later_until: control.later_until,
        ...(target ? { closes_by_proof: true as const } : {}), ...(renewal?.current === row.cycle ? { renewal } : {}) }];
    }).sort((a, b) => (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999'));
    const destinations = await notifier?.getReminderDestinations();
    const children = input.asset_id ? deps.work.listAssetChildren(input.asset_id) : [];
    const descendants: Asset[] = []; const seen = new Set<string>(input.asset_id ? [input.asset_id] : []);
    const queue = [...children];
    while (queue.length) {
      const row = queue.shift()!; if (seen.has(row.id)) continue; seen.add(row.id); descendants.push(row);
      if (row.retirement === 'part') queue.push(...deps.work.listAssetChildren(row.id));
    }
    const retiring = new Set([...(input.asset_id ? [input.asset_id] : []), ...descendants.filter(row => row.retirement === 'part').map(row => row.id)]);
    // Only asset details need retirement impact. Keep the read after destinations
    // load so counts include receipt changes made during that await.
    const affectedOpen = retiring.size ? rows.all().filter(row => retiring.has(row.asset_id) && row.commitment_id && deps.work.readCommitment(row.commitment_id)?.lifecycle_state === 'pending').length : 0;
    const parent = input.asset_id && assets[0]?.belongs_to ? deps.work.readAssetEffective(assets[0].belongs_to) : null;
    const linked = input.asset_id ? (deps.db.prepare('SELECT left_id,right_id FROM asset_identity_links WHERE left_id=? OR right_id=?').all(input.asset_id, input.asset_id) as { left_id: string; right_id: string }[])
      .flatMap(row => { const linked = deps.work.readAssetEffective(row.left_id === input.asset_id ? row.right_id : row.left_id); return linked ? [linked] : []; }) : [];
    // P44 — an occasion's page lists its own history, and no list shows an episode the
    // owner hid; at its own address it still opens. D-343 slice 5 — an asset's page lists the
    // episodes that cite it: a pursuit's history.
    const excludeContactInteractions = !!input.contact_id && input.exclude_contact_interactions === true;
    let episodes = input.episode_id ? [history.episode(input.episode_id)].filter((value): value is NonNullable<typeof value> => !!value)
      : history.listedEpisodes({ ...(input.contact_id ? { person: input.contact_id } : {}), ...(input.occasion_id ? { occasion: input.occasion_id } : {}),
        ...(input.asset_id ? { subject: { collection: 'asset', id: input.asset_id } } : {}), excludeContactInteractions }, limit, offset);
    let episodePageOffset = offset;
    if (input.episode_anchor && !episodes.some(episode => episode.id === input.episode_anchor)) {
      const position = history.listedEpisodeOffset(input.episode_anchor);
      if (position !== null) {
        episodePageOffset = Math.floor(position / limit) * limit;
        episodes = history.listedEpisodes({}, limit, episodePageOffset);
      }
    }
    // D-343 slice 5 (D-342 §7) — a pursuit's activity, from the owner's closing records: the day they
    // last did it, and on how many of the last 30 days, on the server's clock. For the Pursuits tab
    // and a pursuit's own page.
    // 2026-12-05 (the owner: "go ahead with 1 and 2") — with the days of the parts counted in it (`pursuitPartsCounted`):
    // work on "Debate club" is work on "Become a lawyer", which before never had a Last worked on.
    const pursuitRows = input.pursuits === 'only' ? assets
      : input.asset_id && assets[0]?.class_id === PURSUIT_CLASS_ID ? [assets[0]] : undefined;
    let pursuit_activity: YoursSnapshot['pursuit_activity'];
    if (pursuitRows) {
      const zone = deps.timeZone?.() ?? 'UTC'; const first = shiftAssetDate(assetDateAt(now(), zone), { amount: 29, unit: 'days' }, -1);
      const counted = new Map(pursuitRows.map(row => [row.id, pursuitPartsCounted(row, id => deps.work.listAssetChildren(id)).map(part => part.id)]));
      const days = new Map<string, Set<string>>();
      const ids = [...new Set([...counted.keys(), ...[...counted.values()].flat()])];
      for (const row of history.doneFor('asset', ids)) {
        const seen = days.get(row.id) ?? new Set<string>(); seen.add(assetDateAt(row.from, zone)); days.set(row.id, seen);
      }
      // 2026-12-06 (D-342 §35) — and the days a task for it, or for a part counted in it, was marked done.
      for (const task of deps.work.listPursuitTasks(ids)) {
        if (!task.done || task.completed_at === undefined) continue;
        // 2026-12-06 (D-342 §37) — a day for each of its pursuits this read counts.
        for (const id of task.pursuit_ids ?? []) {
          if (!ids.includes(id)) continue;
          const seen = days.get(id) ?? new Set<string>(); seen.add(assetDateAt(task.completed_at, zone)); days.set(id, seen);
        }
      }
      pursuit_activity = Object.fromEntries([...counted].flatMap(([id, parts]) => {
        const sorted = [...new Set([id, ...parts].flatMap(each => [...days.get(each) ?? []]))].sort();
        return sorted.length > 0 ? [[id, { last_on: sorted.at(-1)!, days_30: sorted.filter(day => day >= first).length }]] : [];
      }));
    }
    // 2026-11-30 (the owner: "it is a better way for user to see what to expect from model") — on a pursuit's own page,
    // when it next comes up, by the rules the morning suggestions and Close the day go by. One that cannot be worked out
    // leaves the page saying How often alone.
    let pursuit_schedule: YoursSnapshot['pursuit_schedule'];
    let pursuit_tasks: YoursSnapshot['pursuit_tasks'];
    let pursuit_history: YoursSnapshot['pursuit_history']; let pursuit_history_more = false;
    let pursuit_outline: YoursSnapshot['pursuit_outline'];
    let pursuit_path: YoursSnapshot['pursuit_path'];
    if (input.asset_id && assets[0]?.class_id === PURSUIT_CLASS_ID) {
      try { pursuit_schedule = scheduled?.pursuitSchedule(assets[0]); } catch (error) { console.warn('[yours] Pursuit schedule unavailable', error); }
      // 2026-12-06 (D-342 §35) — its tasks: the open ones first, the soonest due first; then the done ones, the latest first.
      const tasks = deps.work.listPursuitTasks([assets[0].id]);
      const open = tasks.filter(task => !task.done)
        .sort((a, b) => (a.due_at ?? Infinity) - (b.due_at ?? Infinity) || b.updated_at - a.updated_at);
      const done = tasks.filter(task => task.done).sort((a, b) => (b.completed_at ?? b.updated_at) - (a.completed_at ?? a.updated_at));
      pursuit_tasks = [...open, ...done].slice(0, YOURS_PURSUIT_TASKS_MAX);
      // 2026-12-06 (the owner: "or pursuits if benefit more than one), and the history shows that?"; D-342 §37) — its
      // History: what Close the day recorded of it or of a part counted in it, and the tasks for any of them that were
      // done, newest first, each once, with the part it came through. The parts are those whose work counts in it (§34).
      const own = assets[0];
      const limit = Math.min(Math.max(1, Math.floor(Number(input.history_limit ?? YOURS_PURSUIT_HISTORY_DEFAULT)) || YOURS_PURSUIT_HISTORY_DEFAULT), YOURS_PURSUIT_HISTORY_MAX);
      const counted = [own, ...pursuitPartsCounted(own, id => deps.work.listAssetChildren(id))];
      const names = new Map(counted.map(row => [row.id, row.name]));
      const through = (ids: readonly string[]): { id: string; name: string } | undefined => {
        if (ids.includes(own.id)) return undefined;
        const id = ids.find(each => names.has(each));
        return id === undefined ? undefined : { id, name: names.get(id)! };
      };
      const lines: NonNullable<YoursSnapshot['pursuit_history']> = []; const seen = new Set<string>();
      for (const row of counted) {
        for (const episode of history.listedEpisodes({ subject: { collection: 'asset', id: row.id } }, limit + 1)) {
          if (seen.has(episode.id)) continue; seen.add(episode.id);
          const via = through(episode.subjects.filter(ref => ref.collection === 'asset').map(ref => ref.id));
          lines.push({ kind: 'record', at: episode.when.from, episode, ...(via ? { through: via } : {}) });
        }
      }
      for (const task of deps.work.listPursuitTasks(counted.map(row => row.id))) {
        if (!task.done || task.completed_at === undefined) continue;
        const via = through(task.pursuit_ids ?? []);
        lines.push({ kind: 'task', at: task.completed_at, task, ...(via ? { through: via } : {}) });
      }
      lines.sort((a, b) => b.at - a.at);
      pursuit_history = lines.slice(0, limit); pursuit_history_more = lines.length > limit;
      // 2026-12-07 (D-342 §43; the owner: "go") — how it has gone so far, for this page alone: counted from all the History
      //   is made of, not only the lines this read gives.
      const everything: Episode[] = []; const counted_ids = new Set<string>();
      for (const row of counted) {
        for (const episode of history.listedEpisodes({ subject: { collection: 'asset', id: row.id } }, PURSUIT_OUTLINE_READ)) {
          if (!counted_ids.has(episode.id)) { counted_ids.add(episode.id); everything.push(episode); }
        }
      }
      pursuit_outline = pursuitOutline({ pursuit_id: own.id, episodes: everything, tasks: deps.work.listPursuitTasks(counted.map(row => row.id)), now: now(), timeZone: goalZone() });
      // 2026-12-06 (the owner: "yes go ahead", to milestones as dated parts; D-342 §39) — its path: the milestones under
      // it at any depth, each once, by date (undated last), reached, let go or ahead; the nearest ahead is next.
      const path: NonNullable<YoursSnapshot['pursuit_path']> = []; const walk = [own]; const visited = new Set([own.id]);
      while (walk.length > 0) {
        const parent = walk.shift()!;
        for (const child of deps.work.listAssetChildren(parent.id)) {
          if (child.class_id !== PURSUIT_CLASS_ID || child.deleted_at != null || visited.has(child.id)) continue;
          visited.add(child.id); walk.push(child);
          if (!pursuitIsMilestone(child)) continue;
          const on = typeof child.dates.target_on === 'string' && isAssetDate(child.dates.target_on) ? child.dates.target_on : undefined;
          const status = child.status === 'active' || child.status === 'lent' ? 'ahead' as const
            : child.attributes.ended_as === 'reached' ? 'reached' as const : 'let_go' as const;
          path.push({ id: child.id, name: child.name, ...(on ? { on } : {}), status, ...(parent.id !== own.id ? { through: { id: parent.id, name: parent.name } } : {}) });
        }
      }
      path.sort((a, b) => (a.on ?? '9999-12-31').localeCompare(b.on ?? '9999-12-31') || a.name.localeCompare(b.name));
      const next = path.find(milestone => milestone.status === 'ahead');
      if (next) next.next = true;
      if (path.length > 0) pursuit_path = path;
    }
    // D-339 slice 15 — the body goals this read shows, each worked out from its Body: the Pursuits tab, a goal's
    // own page, and a Body's page (the goals on it). A Body that cannot be read leaves them out, not the read.
    let goal_progress: YoursSnapshot['goal_progress'];
    try {
      const shown = (pursuitRows ?? []).flatMap(pursuit => {
        const goal = ['active', 'lent'].includes(pursuit.status) ? readBodyGoal(pursuit.settings) : undefined;
        return goal ? [{ pursuit, goal }] : [];
      });
      const onBody = input.asset_id && assets[0]?.class_id === BODY_CLASS_ID ? goalPursuits().filter(row => row.goal.asset_id === assets[0]!.id) : [];
      const goals = [...shown, ...onBody];
      if (goals.length) goal_progress = goals.map(({ pursuit, goal }) => goalProgress(pursuit, goal));
    } catch (error) { console.warn('[yours] Goal progress unavailable', error); }
    let derived: import('@recued/contracts').EpisodeInput[] | undefined;
    if (input.include_derived && deps.episodeRuntime) {
      const computed = await deps.episodeRuntime.ownerEpisodes(); const kept = new Map<string, import('@recued/contracts').Episode>();
      if (input.episode_id) { const value = history.episode(input.episode_id); if (value) kept.set(value.id, value); }
      else for (let skip = 0; ;) { const page = history.episodes(500, skip); if (!page.length) break; for (const row of page) kept.set(row.id, row); skip += page.length; }
      const combined = new Map(computed.filter(row => row.id && (!input.episode_id || row.id === input.episode_id)).map(row => [row.id!, row]));
      for (const [id, row] of kept) if (!excludeContactInteractions || !row.contact_interaction) combined.set(id, row);
      const page = [...combined.values()].sort((a, b) => b.when.from - a.when.from || a.id!.localeCompare(b.id!)).slice(offset, offset + limit);
      episodes = page.flatMap(row => kept.has(row.id!) ? [kept.get(row.id!)!] : []); derived = page.filter(row => !kept.has(row.id!));
    }
    if (input.contact_id) { episodes = episodes.filter(row => row.people.includes(input.contact_id!)); derived = derived?.filter(row => row.people.includes(input.contact_id!)); }
    for (const episode of derived ?? []) history.recordShown(episode, now());
    const occasions = (input.occasion_id ? [history.occasion(input.occasion_id)].filter((value): value is NonNullable<typeof value> => !!value)
      : input.contact_id ? history.forPerson('occasion', input.contact_id, limit, offset) : history.occasions(limit, offset)).filter(row => !input.contact_id || row.people.includes(input.contact_id));
    const placementRefs: SituationRef[] = [...assets.map(row => ({ collection: 'asset', id: row.id })),
      ...occurrences.map(row => row.commitment ? { collection: 'commitment', id: row.commitment.id } : { collection: row.subject_kind === 'occasion' ? 'occasion' : 'asset', id: row.asset_id }),
      ...occasions.map(row => ({ collection: 'occasion', id: row.id })), ...episodes.map(row => ({ collection: 'episode', id: row.id })),
      ...(derived ?? []).flatMap(row => row.id ? [{ collection: 'episode', id: row.id }] : []),
      ...shown.flatMap(row => row.subject ?? row.sources[0] ? [row.subject ?? row.sources[0]!] : [])];
    // Delivery reads above can yield to an owner placement change. Keep the
    // displayed asset's placement from the same selection that counted it.
    const uniquePlacementRefs = [...new Map(placementRefs.map(ref => [JSON.stringify(ref), ref])).values()];
    const remainingAssetIds = uniquePlacementRefs.flatMap(ref => ref.collection === 'asset' && !assetPlacements.has(ref.id) ? [ref.id] : []);
    if (remainingAssetIds.length) {
      try {
        const current = spheres.resolveAssets(remainingAssetIds);
        for (const [id, placement] of current) assetPlacements.set(id, placement);
      } catch { /* Keep ordinary resolution and its error behavior if the batch fails. */ }
    }
    const placements = uniquePlacementRefs.map(ref => ({ ref,
      ...((ref.collection === 'asset' ? assetPlacements.get(ref.id) : undefined) ?? spheres.resolve(ref, undefined,
        ref.collection === 'episode' ? derived?.find(row => row.id === ref.id)?.sphere : undefined)) }));
    // Called below after reply delivery can yield to binding or recipe changes.
    const observationBindings = () => {
      if (!assets.length) return [];
      let bindings: ReturnType<WorkEntityStore['listAssetObservationBindingsForAssets']> | undefined;
      try { bindings = deps.work.listAssetObservationBindingsForAssets(assets.map(current => current.id)); }
      catch { /* Preserve individual reads and their error behavior if the batch fails. */ }
      return assets.flatMap(current => (bindings?.get(current.id) ?? deps.work.listAssetObservationBindings(current.id)).map(binding => {
        const row = recipes?.getStored(binding.actor_ref.slice('recipe:'.length));
        return { ...binding, available: ['active', 'lent'].includes(current.status) && (!binding.recipe_hash || !!row && definitionDigest(JSON.parse(row.recipe_json)) === binding.recipe_hash) };
      }));
    };
    const preferences = (): YoursSnapshot['settings'] => {
      const values = deps.situations.readSettings?.({
        'digest.frequency': 'weekly' as YoursSnapshot['settings']['digest'],
        'last_time.choice': 'unasked' as YoursSnapshot['settings']['last_time'],
        'metrics.opt_in': false,
      }) ?? {
        'digest.frequency': deps.situations.readSetting('digest.frequency', 'weekly'),
        'last_time.choice': deps.situations.readSetting('last_time.choice', 'unasked'),
        'metrics.opt_in': deps.situations.readSetting('metrics.opt_in', false),
      };
      return { digest: values['digest.frequency'], last_time: values['last_time.choice'], measures: values['metrics.opt_in'],
        // D-407 slice 4 — the calendar occasions put their events in, when this server writes them.
        ...(deps.occasionEvents ? { occasion_calendar: deps.situations.readSetting<YoursSnapshot['settings']['occasion_calendar']>('occasion_calendar', null) } : {}) };
    };
    // Settings names what reaches the household. A list it cannot read leaves the
    // card without names rather than failing the whole read.
    let sharedAssets: ReturnType<NonNullable<WorkEntityStore['listHouseholdAssets']>> | undefined;
    try { sharedAssets = deps.work.listHouseholdAssets?.(HOUSEHOLD_ASSETS_SHOWN); } catch { sharedAssets = undefined; }
    // D-325 — derive only the open item's comparisons from values already read.
    // No graph walk, model call, maintained result or extra source query.
    const reading_comparisons = input.asset_id && assets[0] ? { asset_id: assets[0].id, rules: assets[0].rules.flatMap(rule =>
      rule.when.kind === 'objective' ? [{ rule_id: rule.id, comparison: compareSavedAssetReading(assets[0]!.readings[rule.when.field], rule.when, now()) }] : []) } : undefined;
    // D-339 slice 7b — the open asset's readings over 30 days, for its page's sparklines. A history
    // that cannot be read leaves the page without them rather than failing the read.
    let reading_trends: YoursSnapshot['reading_trends'];
    if (input.include_reading_trends === true && input.asset_id && assets[0]) {
      const open = assets[0];
      try {
        const readings = assetReadingTrends(open, (field, limit, since) => deps.readingDays?.(open, field, limit, since)
          ?? deps.work.assetReadingHistory(open.id, field, limit, since), now(), deps.timeZone?.() ?? 'UTC');
        if (readings.length) reading_trends = { asset_id: open.id, readings };
      } catch (error) { console.warn('[yours] Reading trends unavailable', open.id, error); }
    }
    // D-339 slice 12a — on a Body's page, the owner's chats' switch for every Body's numbers. A switch
    // that cannot be read leaves the page without it rather than failing the read.
    const bodyNumbersOnPage = (): Pick<YoursSnapshot, 'body_numbers'> => {
      if (deps.bodyNumbers === undefined) return {};
      try { return { body_numbers: { chats: deps.bodyNumbers() } }; } catch (error) {
        console.warn('[yours] Body numbers switch unavailable', error); return {};
      }
    };
    // D-339 slice 14 — on a Body, the readings that have probably changed since they were measured.
    let reading_staleness: YoursSnapshot['reading_staleness'];
    if (input.include_reading_trends === true && input.asset_id && assets[0]?.settings.values_on_request === true) {
      const open = assets[0];
      try {
        const readings = assetReadingStaleness(open, (field, limit, since) => deps.readingDays?.(open, field, limit, since)
          ?? deps.work.assetReadingHistory(open.id, field, limit, since), now(), deps.timeZone?.() ?? 'UTC');
        if (readings.length) reading_staleness = { asset_id: open.id, readings };
      } catch (error) { console.warn('[yours] Reading staleness unavailable', open.id, error); }
    }
    // D-404 slice E — on a thing's page, the installed recipes that work on things of its type.
    const thingRecipes = opened?.class_id && recipes ? (() => {
      const all = classes.list(); const named = new Set(typeIdsNamedLike(opened.class_id!, all));
      return recipes!.listStored().flatMap(row => { const recipe = recipes!.get(row.recipe_id);
        return recipe && typesARecipeActsOn(recipe, all).some(type => named.has(type.id)) ? [{ id: row.recipe_id, name: recipe.metadata.name }] : []; })
        .sort((a, b) => a.name.localeCompare(b.name));
    })() : undefined;
    return { assets, ...(reading_comparisons?.rules.length ? { reading_comparisons } : {}),
      ...(reading_trends ? { reading_trends } : {}),
      ...(reading_staleness ? { reading_staleness } : {}),
      ...(input.asset_id && assets[0]?.class_id === BODY_CLASS_ID ? bodyNumbersOnPage() : {}),
      ...(input.asset_id && assets[0]?.holder_contact ? { holder: holderOf(assets[0].holder_contact) } : {}),
      ...(assetLoans ? { asset_loans: assetLoans } : {}),
      ...(assetRepairs ? { asset_repairs: assetRepairs } : {}),
      ...(assetOpenLoans ? { asset_open_loans: assetOpenLoans } : {}),
      asset_lending_availability: { today: lendingToday, ...(lendingSearch ? { search: lendingSearch } : {}) },
      ...(assetServiceVisits ? { asset_service_visits: assetServiceVisits } : {}),
      ...(assetReplacement ? { asset_replacement: assetReplacement } : {}),
      ...(assetContentsChecks ? { asset_contents_checks: assetContentsChecks } : {}),
      ...(assetContentsCheck ? { asset_contents_check: assetContentsCheck } : {}),
      related_assets: [...new Map([...(parent ? [parent] : []), ...descendants, ...linked].map(asset => [asset.id, asset])).values()], total_assets,
      ...(input.asset_filter ? { asset_filter: { kind: input.asset_filter, unavailable } } : {}), classes: classes.list(), proposals: shown,
      ...(input.asset_sphere ? { asset_sphere: input.asset_sphere } : {}), ...(input.pursuits ? { pursuits: input.pursuits } : {}),
      ...(pursuit_activity ? { pursuit_activity } : {}),
      ...(goal_progress ? { goal_progress } : {}),
      ...(asset_summaries ? { asset_summaries } : {}), total_proposals: proposals.count(), matching_proposals: proposals.count(input.proposal_kind), occurrences,
      household: { telegram: household.telegram(), ...(deps.homeAssistant ? { home_assistant: deps.homeAssistant.read() } : {}),
        ...(sharedAssets ? { shared_assets: sharedAssets } : {}),
        telegram_connections: (deps.connections?.() ?? []).flatMap(row => {
        const route = telegramHouseholdRoute(row); return route ? [{ name: row.name, enrolled_at: row.enrolled_at, recipient: route.recipient,
          ...(row.display_name ? { display_name: row.display_name } : {}) }] : [];
      }) },
      ...(deps.mailboxes ? { proof_addresses: proofAddresses(deps.mailboxes(), source => proposals.sourceEnabled(source)) } : {}),
      occasions,
      // D-407 slice 3 — said so an app offers the Private choice only to a server that reads it.
      occasion_privacy: true,
      // D-407 slice 2 — and an occasion that comes back whenever the last one says, with its "When is the next one?".
      occasion_next: true,
      // D-407 — and its alert before its time, sent by the occasion's own engine.
      occasion_alert: true,
      // D-407 slice 4 — and an occasion's own calendar event, in the calendar chosen once.
      ...(deps.occasionEvents ? { occasion_calendar_events: true as const, occasion_events: deps.occasionEvents() } : {}),
      episodes,
      ...(pursuit_schedule ? { pursuit_schedule } : {}),
      ...(pursuit_tasks ? { pursuit_tasks } : {}),
      ...(pursuit_history ? { pursuit_history } : {}), ...(pursuit_history_more ? { pursuit_history_more: true as const } : {}),
      ...(pursuit_outline ? { pursuit_outline } : {}),
      ...(pursuit_path ? { pursuit_path } : {}),
      // 2026-12-06 (D-342 §39) — said so an app offers milestones only to a server that keeps them as dates.
      pursuit_milestones: true,
      // 2026-12-05 — said so an app offers a pursuit's Days of week only to a server that goes by them.
      pursuit_days: true,
      // 2026-12-08 (D-342 §47) — said so an app offers How often's Off and Milestone ideas only to a server that reads them.
      pursuit_off: true,
      // 2026-12-11 (D-342 §56) — said so an app offers a target's total or best only to a server that reads it.
      pursuit_target_kinds: true,
      ...(episodePageOffset !== offset ? { episode_page_offset: episodePageOffset } : {}),
      ...(deps.episodeRuntime ? { recall_rates: deps.episodeRuntime.rates(), history_receipts: deps.episodeRuntime.receipts(),
        history_evidence: input.trace_id ? [deps.episodeRuntime.trace(input.trace_id)].filter((value): value is NonNullable<typeof value> => !!value) : [],
        ...(derived ? { derived_episodes: derived } : {}) } : {}),
      sources: intake.sources(), situation_dismissals: dismissals.list(now()).map(({ ref: _ref, ...row }) => row), suppressions: proposals.suppressions(), intake: intake.progress(),
      sphere_sources: sphereSources(),
      unmatched_replies: (await notifier?.listUnmatchedAskReplies() ?? []).map(({ id, text, reason, created_at }) => ({ id, text, reason, created_at })),
      subscriber_issues: deps.db.prepare("SELECT subscriber_id,revision,run_id,state,at FROM situation_subscriber_runs WHERE state IN ('started','in_doubt') ORDER BY at,subscriber_id LIMIT 200").all() as NonNullable<YoursSnapshot['subscriber_issues']>,
      ...(subscribers ? {
        subscribers: subscribers.store.list().map(row => ({ trigger_id: row.trigger_id, recipe_id: row.recipe_id, pattern: row.pattern, ...(row.read_contract_id ? { contract_id: row.read_contract_id } : {}) })),
        subscriber_contracts: subscribers.contracts.list().filter(row => (row.grant_kind ?? 'standing') === 'standing' && row.revoked_at == null && (row.expiry_at == null || row.expiry_at > now())).map(row => ({ id: row.contract_id, name: row.display_name })),
      } : {}),
      observation_recipes: recipes?.listStored().flatMap(row => { const recipe = recipes!.get(row.recipe_id);
        return recipe && definitionDigest(recipe) === definitionDigest(JSON.parse(row.recipe_json)) && observationRecipe(recipe)
          ? [{ id: row.recipe_id, name: recipe.metadata.name, publisher: row.publisher_id, hash: definitionDigest(recipe) }] : []; }) ?? [],
      ...(thingRecipes ? { thing_recipes: thingRecipes } : {}),
      observation_bindings: observationBindings(),
      observation_handoffs: input.asset_id && assets.length ? deps.work.assetObservationHandoffs(input.asset_id) : [],
      phone_ready: reachesPhone(destinations?.destinations),
      ...(scheduled ? { delivery: scheduled.status() } : {}),
      settings: preferences(),
      sphere_placements: placements,
      ...(input.asset_id ? { retirement_impact: { parts: descendants.filter(row => row.retirement === 'part').length,
        contracts: descendants.filter(row => row.retirement === 'cancel_or_transfer').length, open_occurrences: affectedOpen } } : {}),
    };
  };
  return {
    proposals, classes, spheres, history, intake, command: (input: YoursCommand, owner: ExecutionSource) => runOne('yours-command', async () => {
      const result = await command(input, owner); deps.learning?.refreshPending(); publishProposalEvents(proposals, deps.situations, spheres); return result;
    }), snapshot,
    replacementReview(input: import('@recued/contracts').AssetReplacementReviewRequest) {
      requireOpen();
      return replacements.review(input);
    },
    readingHistory(input: AssetReadingHistoryRequest) {
      requireOpen();
      return deps.db.transaction(() => deps.work.readingCorrections.list(input))();
    },
    readingCorrectionReview(input: AssetReadingCorrectionReviewRequest) {
      requireOpen();
      return deps.db.transaction(() => deps.work.readingCorrections.review(input))();
    },
    serviceCorrectionReview(input: import('@recued/contracts').YoursAssetServiceCorrectionInput) {
      requireOpen();
      return deps.occurrences.reviewServiceCorrection(input);
    },
    lendingBlockReview(input: import('@recued/contracts').YoursAssetLendingBlockReviewRequest) {
      requireOpen();
      return loans.reviewBlock(input, now());
    },
    lendingPauseReview(input: import('@recued/contracts').YoursAssetLendingPauseReviewRequest) {
      requireOpen();
      return loans.reviewPause(input, now());
    },
    loanTransferReview(input: import('@recued/contracts').YoursAssetLoanTransferReviewRequest) {
      requireOpen();
      return loans.reviewTransfer(input, now());
    },
    kitReservationReview(input: import('@recued/contracts').YoursKitReservationReviewRequest) {
      requireOpen();
      return loans.reviewKitReservation(input, now());
    },
    listInventory(offset?: number) { requireOpen(); return inventory.list(offset); },
    readInventory(id: string) { requireOpen(); return inventory.read(id); },
    startInventory(input: import('@recued/contracts').AssetInventoryStart) { requireOpen(); return inventory.start(input, now()); },
    markInventory(input: import('@recued/contracts').AssetInventoryMark) { requireOpen(); return inventory.mark(input, now()); },
    finishInventory(input: import('@recued/contracts').AssetInventoryFinish) {
      requireOpen();
      const { count, tasks } = inventory.finish(input, now());
      for (const task of tasks) deps.dispatchers.ownerTaskWritten(task);
      return count;
    },
    serviceAppointmentChoices(query: string) {
      requireOpen();
      return deps.occurrences.serviceAppointmentChoices(query);
    },
    context(input: import('@recued/contracts').AssetFactContextRequest) {
      requireOpen();
      return createAssetFactContextReader({ work: deps.work, now, snapshot: read => deps.db.transaction(read)(), referenceSphere: ref => spheres.resolve(ref).sphere,
        writers: assetContextWriters(deps.db, actor => recipes?.get(actor.replace(/^recipe:/u, ''))?.metadata.name ?? actor),
      })(input, { owner: true, all_spheres: true, grants: { isVerbOpGranted: () => true, isCollectionReadGranted: () => true, isTopicReadGranted: () => true } });
    },
    contactInteractions(id: string, page: ContactInteractionPage) {
      return deps.isVaultUnlocked?.() === false ? undefined : contactInteractions?.read(id, page);
    },
    placement(ref: SituationRef) {
      requireOpen();
      if (!ref || !['asset', 'task', 'note', 'commitment', 'project', 'booking', 'contact', 'calendar', 'mail', 'mail_fact', 'occasion', 'episode', 'reminder'].includes(ref.collection)
        || typeof ref.id !== 'string' || !ref.id.trim() || ref.id.length > 2000) throw new Error('Choose a record to place');
      return spheres.resolve(ref);
    },
    deliveryStatus() { requireOpen(); if (!scheduled) throw new Error('Overview service unavailable'); return scheduled.status(); },
    agendaStatus() {
      requireOpen(); if (!scheduled) throw new Error('Overview service unavailable');
      const status = scheduled.agendaStatus();
      if (status.close_day && emailCloseDay) status.close_day.email_replies = emailCloseDay.pending();
      return status;
    },
    async learningStatus(): Promise<import('@recued/contracts').YoursLearningStatus> {
      requireOpen(); if (!deps.episodeRuntime) throw new Error('Last time is unavailable');
      return { last_time: deps.situations.readSetting('last_time.choice', 'unasked'), asked: await deps.episodeRuntime.optInOpen(), classes: deps.episodeRuntime.rates() };
    },
    bindScheduled(service: import('./scheduled-situations.js').ScheduledSituations) { scheduled = service; },
    bindEmailCloseDay(service: import('../email-close-day.js').EmailCloseDay) { emailCloseDay = service; },
    bindSubscribers(value: NonNullable<typeof subscribers>) { subscribers = value; },
    bindRecipes(value: import('../recipe-store.js').RecipeStore) { recipes = value; },
    bindWriters(runtime: AssetWriterRuntime) {
      writerDishes = runtime.dishes; writerSchedules = runtime.schedules;
      if (recipes && deps.homeAssistant) writers = createAssetWriterSetup({ ...runtime, db: deps.db, work: deps.work,
        recipes, source: deps.homeAssistant,
        ...(deps.isVaultUnlocked ? { isVaultUnlocked: deps.isVaultUnlocked } : {}), now });
    },
    writerRead(input: Parameters<AssetWriterSetup['read']>[0]) { requireOpen(); if (!writers) throw new Error('Automatic source setup is unavailable'); return writers.read(input); },
    writerPreview(input: Parameters<AssetWriterSetup['preview']>[0]) { requireOpen(); if (!writers) throw new Error('Automatic source setup is unavailable'); return writers.preview(input); },
    writerChange(input: Parameters<AssetWriterSetup['change']>[0], owner: ExecutionSource) { requireOpen(); if (!writers) throw new Error('Automatic source setup is unavailable'); return writers.change(input, owner); },
    prepareWriterRun(input: import('../types.js').ExecuteRequest) { return writers?.prepareRun(input) ?? input; },
    /** §15.7 amendment — the to-do lists a Home Assistant connection offers, for Settings. */
    async householdLists(input: { connection_name: string; connection_enrolled_at: number }) {
      if (!deps.homeAssistant) throw new Error('Home Assistant household delivery is unavailable');
      return deps.homeAssistant.lists(input);
    },
    isHouseholdConnection(name: string): boolean { const row = deps.connections?.().find(row => row.name === name); return !!row && household.isHousehold(row); },
    async today(input: { now: number; before: number }) { requireOpen(); refreshQuestions(); refreshClassUpdates(); refreshGoals(); refreshTrips(); await refreshEvidence(); mailProof.scan(); if (!scheduled) throw new Error('Today situations unavailable'); return scheduled.today(input); },
    async overview(): Promise<Omit<import('@recued/contracts').ProactiveToday, 'situations' | 'occurrences'>> {
      requireOpen();
      deps.episodeRuntime?.refreshSuppressed();
      const newest = proposals.list({ state: 'proposed', limit: 1 })[0];
      const destinations = await notifier?.getReminderDestinations();
      return { proposal_count: proposals.count(), newest_proposal: newest ? { id: newest.id, title: newest.title } : null,
        phone_ready: reachesPhone(destinations?.destinations),
        unmatched_replies: (await notifier?.listUnmatchedAskReplies() ?? []).map(({ id, text, reason, created_at }) => ({ id, text, reason, created_at })),
        // D-343 slice 4 — Today offers "Close the day" only where it can open the conversation.
        ...(deps.openNoticeConversation ? { close_day: true as const } : {}),
        // D-340 slice 2 — and "Daily stream" once the streams took over.
        ...(scheduled?.streamsActive() ? { stream: true as const } : {}),
        // D-340 slice 4 — and today's AI suggestions, at the top of Today.
        ...await (async () => { const suggestions = await scheduled?.todaySuggestions(); return suggestions ? { suggestions } : {}; })() };
    },
    bind(block: NotificationBlock) { notifier = block; },
    async tick() { if (deps.isVaultUnlocked?.() === false) return; await intake.scan(); deps.learning?.refreshPending(); refreshQuestions(); refreshClassUpdates(); refreshGoals(); refreshTrips(); await refreshEvidence(); mailProof.scan(); publishProposalEvents(proposals, deps.situations, spheres); },
    async stop() { await intake.drain(); await writers?.stop(); await Promise.allSettled([...mutations.values()]); },
  };
};
export type YoursService = ReturnType<typeof createYoursService>;
