import {
  assetFactBasis, assetFactDestinations, isAssetIdentifier, isFactKey, isScalarFact,
  ASSET_CHAT_CONVERSATION, ASSET_EXPECTED_PATTERNS, BODY_RANGES_SETTING, type AssetFactField,
} from '@recued/contracts';
import { PURSUIT_CLASS_ID, RpcError, yoursParentSettings as settings, assetDateAt, calendarDayMs, isAssetDate, type Asset, type AssetPatch, type YoursAssetEditRequest,
  type YoursAssetEditReview, type YoursAssetEditResult, type YoursCommand, type YoursParentAsset, type YoursParentReview,
  type YoursParentSettings } from '@recued/contracts';
import type { AssetOccurrenceStore } from '../storage/asset-occurrence-store.js';
import type { HouseholdDeliveryStore } from '../storage/household-delivery-store.js';
import type { SphereStore } from '../storage/sphere-store.js';
import { assetRuleTimings, replacedTaskOutcome } from './asset-rule-timing.js';
import { learningDigest } from './learning.js';
import type { YoursServiceDeps } from './yours-service.js';

type Edit = Extract<YoursCommand, { action: 'asset.edit' }>;
type Task = YoursAssetEditReview['tasks'][number];
const live = (asset: Asset) => asset.status === 'active' || asset.status === 'lent';
const changed = (message: string) => new RpcError('resource_changed', message, 409);
const fields = new Set(['name', 'class_id', 'status', 'holder_contact', 'belongs_to', 'audience', 'sphere_override',
  'document_number', 'serial_number', 'exact_address', 'dates', 'values', 'anchors', 'attributes', 'settings']);
const maps = new Set(['dates', 'attributes', 'settings']);
const validate = (input: YoursAssetEditRequest) => {
  if (!input || typeof input.id !== 'string' || !input.patch || typeof input.patch !== 'object'
    || Array.isArray(input.patch) || Object.keys(input.patch).some(key => !fields.has(key))
    || JSON.stringify(input).length > 256000) throw new Error('Invalid asset edit.');
  if (input.request_id !== undefined && (typeof input.request_id !== 'string' || !/^[a-zA-Z0-9:_-]{16,160}$/u.test(input.request_id))) throw new Error('Invalid save identifier.');
};
const factScope = (id: string, created: number) => `fact:${learningDigest([id, created])}:`;
const factBasis = (asset: Asset, field: AssetFactField, patch: AssetPatch) => {
  const { group, name, create } = field;
  if (field.created_at !== asset.created_at || typeof name !== 'string' || !isFactKey(name)
    || typeof create !== 'boolean' || (group !== 'attributes' && group !== 'settings' && group !== 'identity')
    || Object.keys(patch).length !== 1) throw changed('Reopen the asset to review this fact.');
  const basis = assetFactBasis(asset, group, name);
  if (group === 'identity') {
    if (create || !isAssetIdentifier(name) || typeof patch[name] !== 'string' || !patch[name]?.trim())
      throw new Error('Choose one identifying field and enter its value.');
  } else {
    const entries = patch[group];
    if (!entries || Array.isArray(entries) || typeof entries !== 'object' || Object.keys(entries).length !== 1 || !Object.hasOwn(entries, name)
      || (group === 'settings' && ['nationality', 'valid_for', ASSET_CHAT_CONVERSATION, ASSET_EXPECTED_PATTERNS, BODY_RANGES_SETTING].includes(name)))
      throw new Error('Choose one editable fact.');
    if (create ? group !== 'attributes' || assetFactDestinations(asset, name).length : !basis.exists || !isScalarFact(basis.value))
      throw changed('This field changed. Review its saved value before continuing.');
    const value = entries[name];
    if (!isScalarFact(value) || value === null || (typeof value === 'number'
      && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))))
      throw new Error('Enter text, a safe number or a true or false value.');
  }
  return basis;
};
const additions = <T>(original: Record<string, T>, next: Record<string, T>) =>
  Object.fromEntries(Object.entries(next).filter(([key]) => !Object.hasOwn(original, key)));

const identity = ({ id, created_at, name, serial_number }: Asset): YoursParentAsset => ({ id, created_at, name, serial_number });

/** Capture the effective settings on each side of the very same write used by
 * the preview. An explicit place or reminder audience cuts off inheritance. */
const parentContext = (work: YoursServiceDeps['work'], prior: Asset, target: string | null) => {
  const read = (id: string | null | undefined) => {
    if (id == null) return null;
    const asset = work.readAsset(id);
    if (!asset || asset.deleted_at != null) throw changed('This parent is no longer available. Choose another asset.');
    return asset;
  };
  const from = read(prior.belongs_to);
  const to = read(target);
  const seen = new Set([prior.id]);
  for (let item = to; item; item = read(item.belongs_to)) {
    if (seen.has(item.id)) throw changed('Choose a parent outside this asset and its parts.');
    seen.add(item.id);
  }
  const descendants = new Map<string, YoursParentSettings>();
  const parents = [prior.id];
  for (const id of parents) {
    for (const child of work.listAssetChildren(id)) {
      if (descendants.has(child.id)) continue;
      descendants.set(child.id, settings(work.readAssetEffective(child.id)!));
      parents.push(child.id);
    }
  }
  return (next: Asset, kit_holds: YoursParentReview['kit_holds']): YoursParentReview => {
    const affected: YoursParentReview['affected'] = [];
    for (const [id, before] of descendants) {
      const child = work.readAssetEffective(id)!;
      const after = settings(child);
      const audience_changed = before.audience !== after.audience;
      const place_changed = JSON.stringify(before.places) !== JSON.stringify(after.places);
      if (audience_changed || place_changed) affected.push({ asset: identity(child), audience_changed, place_changed });
    }
    return { asset: identity(prior), from: from && identity(from), to: to && identity(to),
      before: settings(prior), after: settings(next), affected, kit_holds };
  };
};

/** An editor has one write authority. Compute the preview with the same validation,
 * class defaults and read-time inheritance as the real write, inside a rollback. */
export const createAssetEdits = ({ deps, now, rows, spheres, household, classPatch, kitHolds }: {
  deps: YoursServiceDeps; now(): number; rows: AssetOccurrenceStore; spheres: SphereStore; household: HouseholdDeliveryStore;
  kitHolds(asset: Asset): YoursParentReview['kit_holds'];
  classPatch(current: Asset, id: string): ReturnType<typeof import('./asset-classes.js').assetClassPatch>;
}) => {
  const { db, work } = deps;
  // No draft or identifying fields in the receipt. The key is scoped to the owner.
  db.exec('CREATE TABLE IF NOT EXISTS yours_asset_edits (operation TEXT PRIMARY KEY, change_hash TEXT NOT NULL)');
  const receipt = (input: YoursAssetEditRequest, user: string, resolve = false) => {
    const key = learningDigest([user, input.request_id]);
    const hash = input.fact_field
      ? factScope(input.id, input.fact_field.created_at) + learningDigest([input.patch, input.fact_field])
      : learningDigest(input.date_field ? [input.id, input.patch, input.date_field] : [input.id, input.patch]);
    const prior = db.prepare('SELECT change_hash FROM yours_asset_edits WHERE operation=?').get(key) as { change_hash: string } | undefined;
    // A stopped request and a successful save are mutually exclusive, including
    // when the original command only reaches this server after the check.
    if (input.fact_field && prior?.change_hash === 'stopped:' + factScope(input.id, input.fact_field.created_at))
      throw changed('This fact request was stopped. Review the draft again.');
    const stopped = `stopped:${hash}`;
    if (prior && prior.change_hash !== hash && !(resolve && prior.change_hash === stopped))
      throw changed(prior.change_hash === stopped ? 'This parent change was stopped. Review it again.' : 'That save belongs to a different edit.');
    return { saved: prior?.change_hash === hash, record: () => {
      if (!prior) db.prepare('INSERT INTO yours_asset_edits VALUES(?,?)').run(key, resolve ? stopped : hash);
    } };
  };
  // Only the opaque request ID needs to survive a reload. The receipt binds it
  // to this owner and asset without keeping a second copy of the submitted text.
  const resolveFact = db.transaction((input: Extract<YoursCommand, { action: 'asset.fact.resolve' }>, user: string) => {
    const asset = typeof input.id === 'string' && work.readAsset(input.id);
    if (!asset || asset.deleted_at != null || asset.created_at !== input.asset_created_at || !input.request_id)
      throw changed('Reopen the original asset to check this save.');
    validate({ id: input.id, patch: {}, request_id: input.request_id });
    const key = learningDigest([user, input.request_id]);
    const scope = factScope(input.id, asset.created_at);
    const prior = db.prepare('SELECT change_hash FROM yours_asset_edits WHERE operation=?').get(key) as { change_hash: string } | undefined;
    if (prior?.change_hash.startsWith(scope)) return 'saved' as const;
    if (prior && prior.change_hash !== 'stopped:' + scope) throw changed('That save belongs to a different edit.');
    if (!prior) db.prepare('INSERT INTO yours_asset_edits VALUES(?,?)').run(key, 'stopped:' + scope);
    return 'stopped' as const;
  });
  const resolveParent = db.transaction((input: Extract<YoursCommand, { action: 'asset.parent.resolve' }>, user: string) => {
    if (!input.request_id || (input.parent_id !== null && typeof input.parent_id !== 'string')) throw new Error('Choose a parent change to check.');
    const request = { id: input.id, patch: { belongs_to: input.parent_id }, request_id: input.request_id };
    validate(request);
    const operation = receipt(request, user, true);
    if (operation.saved) return 'saved' as const;
    operation.record();
    return 'stopped' as const;
  });

  const apply = ({ id, patch, date_field: date, fact_field: fact }: YoursAssetEditRequest, user: string) => {
    const before = work.readAsset(id);
    if (!before || before.deleted_at != null) throw changed('This asset is no longer available.');
    const source = work.getSource(before.source_id);
    if (before.sync_state !== 'live' || source?.source_kind !== 'builtin' || !source.write_capable)
      throw new Error('This source cannot confirm changes to the asset.');
    if (fact && date) throw new Error('Choose a single field to edit.');
    if (date) {
      if (before.created_at !== date.created_at || before.source_id !== date.source_id || (before.class_id ?? null) !== date.class_id
        || typeof date.name !== 'string' || !Object.hasOwn(before.dates, date.name))
        throw changed('This date is no longer available. Reopen the asset to check its fields.');
      const keys = Object.keys(patch);
      if (keys.length && (keys.length !== 1 || !patch.dates || Object.keys(patch.dates).length !== 1
        || !isAssetDate(patch.dates[date.name]))) throw new Error('Record only the selected calendar date.');
    }
    const parentOnly = patch.belongs_to !== undefined && Object.keys(patch).length === 1;
    if ((before.class_id === PURSUIT_CLASS_ID && !parentOnly && !fact && (!date || date.name === 'target_on')) || patch.class_id === PURSUIT_CLASS_ID)
      throw new Error('Edit a pursuit on its own page.');
    const prior = work.readAssetEffective(id)!;
    const fact_basis = fact && factBasis(prior, fact, patch);
    const parent = patch.belongs_to === undefined ? undefined : parentContext(work, prior, patch.belongs_to);
    const at = now();
    const ref = { collection: 'asset' as const, id };
    const placement = patch.sphere_override !== undefined ? spheres.resolve(ref) : undefined;
    const current: YoursAssetEditReview['current'] = [];
    for (const [key, value] of Object.entries(patch)) {
      const stored = before[key as keyof Asset];
      if (maps.has(key)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid asset fields.');
        for (const field of Object.keys(value)) current.push({ path: [key, field], value: (stored as Record<string, unknown>)[field] ?? null });
      } else current.push({ path: [key], value: key === 'sphere_override' && placement?.pinned ? placement.sphere : stored ?? null });
    }

    if (date && !patch.dates) current.push({ path: ['dates', date.name], value: before.dates[date.name] });

    const preset = patch.class_id && patch.class_id !== before.class_id ? classPatch(before, patch.class_id) : undefined;
    // Do not re-stamp unchanged facts as owner input, or turn an inherited or
    // unset audience into the new preset's potentially wider default.
    const facts: AssetPatch = preset ? {
      retirement: preset.retirement, rules: preset.rules,
      ...(preset.sphere && !before.sphere ? { sphere: preset.sphere } : {}),
      ...patch,
      dates: { ...additions(before.dates, preset.dates), ...patch.dates },
      observations: additions(before.observations, preset.observations),
      readings: additions(before.readings, preset.readings),
      settings: { ...additions(before.settings, preset.settings), ...patch.settings,
        class_version: preset.settings.class_version, class_rule_ids: preset.settings.class_rule_ids },
    } : patch;
    if (patch.sphere_override !== undefined) spheres.setItem(ref, patch.sphere_override);
    const asset = !Object.keys(facts).length ? before : work.writeAsset({ ...facts, id, source_id: before.source_id,
      source: { kind: 'owner', ref: `owner:${user}` }, preset_application: !!preset }, at, { strict: true });
    const next = work.readAssetEffective(id)!;
    const parent_change = parent?.(next, kitHolds(next));
    const audience: YoursAssetEditReview['audience'] = next.audience ?? 'owner';
    const expanding = audience === 'household' && prior.audience !== 'household';
    const connections = audience === 'household' ? deps.connections?.() ?? [] : [];
    const routes = audience === 'household' ? household.destinations(connections) : [];
    const destinations = routes.map(route => {
      const group = connections.find(c => c.name === route.connection_name && c.enrolled_at === route.connection_enrolled_at);
      return `${group?.display_name || group?.name || 'Household'} on Telegram`;
    });
    const ha = audience === 'household' ? deps.homeAssistant?.read() : undefined;
    const list = ha?.selection;
    if (list && ha?.connections.some(c => c.name === list.connection_name && c.enrolled_at === list.connection_enrolled_at))
      destinations.push('your Home Assistant to-do list');

    const retiring = !live(asset) && before.status !== asset.status;
    const retirement = retiring ? { parts: [] as string[], contracts: [] as string[] } : undefined;
    const members = [asset], linked: unknown[] = [];
    if (retirement) {
      const seen = new Set([id]);
      for (const parent of members) {
        for (const child of work.listAssetChildren(parent.id)) {
          if (!live(child) || seen.has(child.id)) continue;
          seen.add(child.id);
          linked.push([child.id, child.created_at, child.belongs_to, child.name, child.retirement, child.status, child.dates, child.rules]);
          if (child.retirement === 'part') { retirement.parts.push(child.name); members.push(child); }
          else retirement.contracts.push(child.name);
        }
      }
    }
    const tasks: Task[] = [], taskIds: unknown[] = [];
    for (const member of members) {
      const occurrences = rows.byAsset(member.id).filter(row => !row.replaced);
      const timings = live(member) && !retiring ? assetRuleTimings(next, {
        work, occurrences, commitments: true, now: at, timeZone: deps.timeZone?.() ?? 'UTC',
      }) : [];
      const ongoing = new Set<string>();
      for (const row of occurrences) {
        const task = row.commitment_id ? work.readCommitment(row.commitment_id) : undefined;
        if (!task || task.deleted_at != null || task.lifecycle_state !== 'pending') continue;
        const timing = timings.find(t => t.rule.id === row.rule_id);
        const priorRule = (member.id === id ? before : member).rules.find(r => r.id === row.rule_id);
        const field = priorRule?.when.field;
        let effect: Task['effect'] = 'pending';
        if (retiring || !live(member) || (!timing && row.trigger_kind === 'rule')) effect = 'cancelled';
        else if (timing && row.trigger_kind === 'rule') {
          const { rule, clock } = timing;
          if (clock.recovered) effect = 'fulfilled';
          else if (clock.expected) effect = 'cancelled';
          else if (rule.when.kind !== 'condition' && !(rule.when.kind === 'objective' && rule.when.mode === 'condition')
            && (row.cycle !== clock.cycle || rule.reaction.occurrence !== 'action')) effect = replacedTaskOutcome(rule, clock, row.cycle);
        }
        if (effect === 'pending') ongoing.add(row.rule_id);
        taskIds.push([task.id, row.id, row.cycle, effect, task.promised_for_at]);
        const due_on = task.promised_for_at != null ? new Date(task.promised_for_at).toISOString().slice(0, 10)
          : calendarDayMs(row.cycle) !== null ? row.cycle : undefined;
        const title = priorRule?.title ?? task.statement;
        tasks.push({ title: member.id === id ? title : `${member.name} · ${title}`, due_on, effect, rule_id: row.rule_id, field });
      }
      for (const { rule, clock, settled } of timings) {
        if (ongoing.has(rule.id) || settled || clock.expected || rule.reaction.occurrence !== 'action') continue;
        if (!clock.active && !clock.question && !clock.due_on) continue;
        tasks.push({ title: rule.title, rule_id: rule.id, field: rule.when.field, due_on: clock.due_on ?? undefined,
          effect: clock.question ? 'missing' : clock.active ? 'opens' : 'scheduled' });
      }
    }
    tasks.sort((a, b) => (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999'));
    const effects = { tasks, retirement, audience, expands_audience: expanding, destinations };
    // A name-only write does not own another tab's newer schedule. Only bind
    // the task set for edits which affect it or explicitly approve closing it.
    const reviewsTasks = !!(patch.dates || patch.settings || patch.status || patch.class_id !== undefined
      || tasks.some(task => task.effect === 'fulfilled' || task.effect === 'cancelled'));
    const revision = learningDigest([id, before.created_at, before.source_id, before.status, before.class_id, before.belongs_to,
      patch, ...(date ? [date] : []), ...(fact ? [fact, fact_basis] : []), current, placement, current.map(x => before.field_sources[x.path.join('.')]), linked, ...(reviewsTasks ? [effects, taskIds] : [audience, expanding]),
      ...(parent_change ? [parent_change, before.retirement, destinations] : []),
      ...(expanding ? [routes, list] : []), ...(preset ? [asset.rules, preset.settings.class_version] : [])]);
    const review: YoursAssetEditReview = { revision, current, ...effects, ...(fact_basis ? { fact_basis } : {}), ...(parent_change ? { parent_change } : {}),
      ...(date ? { today: assetDateAt(at, deps.timeZone?.() ?? 'UTC') } : {}) };
    return { before, asset, review, classChanged: !!preset };
  };

  const review = (input: YoursAssetEditRequest, user: string): YoursAssetEditResult => {
    validate(input);
    if (input.request_id && receipt(input, user).saved) return { saved: true };
    return { saved: false, review: work.dryRun(() => apply(input, user).review) };
  };
  const save = async (input: Edit, user: string) => {
    validate(input);
    if (!input.request_id || !input.expected_revision || (input.date_field && !input.patch.dates)) throw changed('Review this edit before saving.');
    const written = db.transaction(() => {
      const operation = receipt(input, user);
      if (operation.saved) return;
      const result = apply(input, user);
      const plan = result.review;
      if (input.expected_revision !== plan.revision) throw changed('The saved values or affected tasks changed. Review this edit again.');
      if (plan.retirement && !input.confirm_retirement) throw changed('Review the parts, contracts and tasks before continuing.');
      if (plan.expands_audience && !input.confirm_household) throw changed('Review who will receive these reminders.');
      if (plan.tasks.some(t => t.effect === 'cancelled' || t.effect === 'fulfilled') && input.confirm_tasks !== true)
        throw changed('Review the tasks that will close.');
      operation.record();
      return result;
    }).immediate();
    if (!written) return { replayed: true, classChanged: false, asset: undefined, pending: false };
    const { asset, before, classChanged } = written;
    // Publish once, after commit. The normal minute pass also retries clock and retirement work.
    if (JSON.stringify(asset) !== JSON.stringify(before)) deps.dispatchers.ruleAssetWritten(asset, before);
    try {
      if (live(asset)) await deps.occurrences.reconcileAsset(asset.id);
      else await deps.occurrences.retireAsset(asset.id);
    } catch (error) {
      console.warn('[assets] saved edit awaits clock reconciliation', error);
      return { replayed: false, asset, classChanged, pending: true };
    }
    return { replayed: false, asset, classChanged, pending: false };
  };
  return { review, save, resolveFact: resolveFact.immediate, resolveParent: resolveParent.immediate };
};
