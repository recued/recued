import { createHash } from 'node:crypto';
import {
  AUTOMATION_REPORT_LIMIT, AUTOMATION_SELECTION_LIMIT, RECUED_BUILTIN_SOURCE_ID,
  canonicalJSONStringify, zoneOffsetMsAt, zonedWallClockToEpochMs,
  type AutomationCapability, type AutomationCapabilityRequest, type AutomationObstacle,
  type AutomationReadProof, type AutomationRefusal, type AutomationTaskScope, type RecipeDefinition,
  type SourceRegistration, type Task, type TaskListFilter,
} from '@recued/contracts';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import type { WorkEntitySourceSyncStateStore } from '../storage/work-entity-source-mirror.js';
import { prepareWorkEntitySourceTargetedRead, type WorkEntityTargetedReadDeps } from '../work-entity-write-executor.js';
import { workEntitySourceContractHash } from '../work-entity-source-boot.js';
import { deriveRecipeCapability } from '../derive-recipe-capability.js';

export const automationRevision = (facts: unknown): string =>
  createHash('sha256').update(canonicalJSONStringify(facts)).digest('hex');
export const unavailable = (reason: AutomationObstacle, message: string): AutomationRefusal =>
  ({ verdict: 'unavailable', reason, message });
export const choice = (reason: AutomationObstacle, message: string): AutomationRefusal =>
  ({ verdict: 'needs_choice', reason, message });

export interface AutomationDiscovery {
  work: Pick<WorkEntityStore, 'getSource' | 'readTask' | 'listTasks'> & Partial<Pick<WorkEntityStore,'listSources'>>;
  /** Server admission, evaluated again on each read. */
  mayRead: () => boolean;
  zone: () => string;
  recipe?: (id: string) => RecipeDefinition | null | undefined;
  recipeTimers?: Pick<import('../auto-run-scheduler.js').AutoRunSettingsStore,'list'|'ownerEnabled'>;
  connected?: {
    reads: () => WorkEntityTargetedReadDeps | undefined;
    account: (name: string, vendor: string) => string | undefined;
    sync: Pick<WorkEntitySourceSyncStateStore, 'get'>;
  };
}

const local = RECUED_BUILTIN_SOURCE_ID('task');
export const localDay = (at: number, zone: string): string =>
  new Date(at + zoneOffsetMsAt(at, zone)).toISOString().slice(0, 10);
export const shiftDay = (date: string, days: number): string =>
  new Date(Date.parse(date + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);

const reportFilter = (kind: 'open' | 'due_week', at: number, zone: string): TaskListFilter => {
  if (kind === 'open') return { completion: 'open', due: { kind: 'all' }, sort: 'due_asc' };
  const date = localDay(at, zone);
  const monday = shiftDay(date, -((new Date(date).getUTCDay() + 6) % 7));
  const from = zonedWallClockToEpochMs(monday + 'T00:00', zone);
  const before = zonedWallClockToEpochMs(shiftDay(monday, 7) + 'T00:00', zone);
  if (from === null || before === null) throw new Error('Invalid week boundary.');
  return { completion: 'open', due: { kind: 'range', from, before }, sort: 'due_asc' };
};

type Binding = {
  label: string;
  version: string;
  provider: AutomationReadProof['completion'];
  revision: string;
  verify: (row: Task) => AutomationRefusal | null;
};

const unknown = () => unavailable('completion', 'I can’t verify whether every selected task is open or done.');
const stale = () => unavailable('stale', 'This list has old or incomplete information. Refresh it and check again.');
const withheld = () => unavailable('permission', 'I can’t read this list with its current permissions.');
const missing = () => unavailable('selection', 'A selected task is unavailable. Check the selection before continuing.');
const mixed = () => choice('account', 'Choose tasks from one account and list.');
const inconsistent = (row: Task) => typeof row.done !== 'boolean' || (!row.done && row.completed_at != null);

/** No gateway calls. Even a successful recent poll covers only the rows it actually
 * saw. A filtered list can omit completed items and never proves an empty account. */
const bindingFor = (deps: AutomationDiscovery, source: SourceRegistration, now: number): Binding | AutomationRefusal => {
  if (source.top_tier_kind !== 'task' || source.sync_posture === 'read_through') return withheld();
  const label = source.source_label;
  const identity = [source.id, source.registered_at, label];
  if (source.id === local && source.source_kind === 'builtin') return {
    provider: 'recued', label, version: 'local-1', revision: automationRevision(identity),
    verify: (task) => task.connection_id || inconsistent(task) ? unknown() : null,
  };
  const connected = deps.connected;
  const reads = connected?.reads();
  if (source.source_kind !== 'connection' || !connected || !reads) return withheld();
  const read = prepareWorkEntitySourceTargetedRead(reads, { source_id: source.id });
  if (!read.ok) return withheld();
  const { catalogSlug: provider, connection_name: name, declaration, readOp, manifest } = read.prepared;
  const canonical = declaration.projection.canonical;
  const status = canonical.done;
  const google = provider === 'google-tasks' && declaration.contract_source?.sha256 ===
    '817b523db9410d477f2a53cbe54edd5df00558b79ccb620f3532ab67692f04b7'
    && status && typeof status === 'object' && !Array.isArray(status) && status.kind === 'completion_status'
    && status.field === 'status' && status.done === 'completed' && status.open === 'needsAction'
    && canonical.state === 'status' && canonical.completed_at === 'completed';
  const todoist = provider === 'todoist' && declaration.contract_source?.sha256 ===
    '3cfb079ce8174b236f28146cd4caa4a87814c3a92ff4bdefa3a34f47d0306172' && status === 'checked';
  if ((provider !== 'google-tasks' && provider !== 'todoist') || (!todoist && !google)
    || declaration.kind !== 'task' || declaration.ops.read !== 'task.read'
    || declaration.ops.list !== (google ? 'task.search.all' : 'task.search')) return unknown();
  const account = connected.account(name, provider);
  const grants = reads.fetchDeps.profiles.get(name)?.allowed_operations;
  if (!account || !grants?.includes(declaration.ops.read) || !grants.includes(declaration.ops.list)) return withheld();
  const list = google ? reads.dependencyStore?.getSelected(source.id, 'tasklist') : undefined;
  if (google && (!list?.selected || !list.entity_pk)) return choice('account', 'Choose a Google Tasks list first.');
  const state = connected.sync.get(source.id);
  if (!state || state.contract_hash !== workEntitySourceContractHash(declaration)
    || state.degraded || state.last_error_code || !state.last_success_at || state.last_success_at > now
    || !(state.stale_after_ms > 0) || now - state.last_success_at >= state.stale_after_ms) return stale();
  return {
    provider, label: list?.label ? label + ' · ' + list.label : label, version: String(manifest.version),
    revision: automationRevision([identity, account, manifest, declaration, readOp.configArgs ?? null,
      list?.entity_pk ?? null, list?.label ?? null, grants]),
    verify: (task) => {
      if (task.connection_id !== name || !task.source_record_id || !task.source_record_hash) return unknown();
      if (!Number.isFinite(task.last_seen_at) || task.last_seen_at > now
        || now - task.last_seen_at >= state.stale_after_ms) return stale();
      if (google && task.state !== (task.done ? 'completed' : 'needsAction')) return unknown();
      return inconsistent(task) ? unknown() : null;
    },
  };
};

/** Only display connection names and list labels after verifying the current
 * account, installed pack, read grants and freshness. Never guess between two
 * indistinguishable names or show internal account and list keys. */
const verifiedLists = (deps:AutomationDiscovery, now:number) => {
  if (!deps.connected || !deps.mayRead()) return [];
  const lists = (deps.work.listSources?.('task') ?? []).flatMap(source => {
    if (source.source_kind !== 'connection' || !source.source_label.trim() || source.source_label === source.id) return [];
    try {
      const binding = bindingFor(deps,source,now);
      return 'verdict' in binding ? [] : [{id:source.id,label:binding.label,provider:binding.provider}];
    } catch { return []; }
  });
  const labels = lists.map(l=>l.label.normalize('NFKC').trim().toLowerCase());
  return lists.filter((_,i)=>labels.indexOf(labels[i]!) === labels.lastIndexOf(labels[i]!));
};

export const connectedTaskLists = (deps:AutomationDiscovery,now:number) =>
  verifiedLists(deps,now).map(({id,label})=>({id,label}));

// The picker gets the labels. The model may know only the verified types.
export const connectedTaskProviders = (deps:AutomationDiscovery,now:number) => {
  try { return [...new Set(verifiedLists(deps,now).map(v=>v.provider))].sort(); }
  catch { return []; } // A failed discovery read must not interrupt ordinary Chat.
};

export const taskKey = (row: Task): string =>
  automationRevision([row.id, row.created_at, row.source_id, row.source_record_id ?? null, row.connection_id ?? null]);

/** Only returned to the service. Do not put raw ids or account material into Chat. */
export interface TaskCheck {
  proof: AutomationReadProof;
  binding: string;
  identities: string[];
  /** Only the current due-week report displays deadlines. */
  deadlines?: number[];
}

export const inspectTasks = (
  deps: AutomationDiscovery, scope: AutomationTaskScope, now: number,
  expected?: { source_id: string; binding: string; identities: string[] },
): TaskCheck | AutomationRefusal => {
  if (!deps.mayRead()) return withheld();
  const selected = scope.kind === 'selected';
  if (selected && (!scope.ids.length || scope.ids.length > AUTOMATION_SELECTION_LIMIT
    || new Set(scope.ids).size !== scope.ids.length)) return choice('selection', 'Choose between 1 and 50 different tasks.');
  const rows = selected ? scope.ids.map(id => deps.work.readTask(id)) : [];
  const sourceId = selected ? expected?.source_id ?? rows[0]?.source_id : scope.source_id;
  if (!sourceId) return missing();
  if (!expected && rows.some(row => row && row.source_id !== sourceId)) return mixed();
  const source = deps.work.getSource(sourceId);
  if (!source) return withheld();
  if (!selected && source.id !== local) return unavailable('coverage',
    'This list can leave tasks out. Choose individual tasks to check, or choose the Recued list.');
  const binding = bindingFor(deps, source, now);
  if ('verdict' in binding) return binding;
  if (expected && (expected.binding !== binding.revision || expected.source_id !== sourceId)) {
    return unavailable('changed', 'The account, list or permissions changed. Review this check again.');
  }
  if (!selected) {
    const zone = deps.zone();
    rows.push(...deps.work.listTasks({ source_id: sourceId, time_zone: zone,
      task_filter: reportFilter(scope.kind, now, zone), limit: AUTOMATION_REPORT_LIMIT + 1 }));
    if (rows.length > AUTOMATION_REPORT_LIMIT) return unavailable('coverage',
      'More than 500 tasks match. Choose a smaller list for a complete report.');
  }
  const tasks: AutomationReadProof['tasks'] = [];
  const identities: string[] = [];
  const deadlines = scope.kind === 'due_week' ? [] as number[] : undefined;
  for (const [index, row] of rows.entries()) {
    const problem = !row || row.deleted_at != null || row.sync_state === 'tombstoned' || row.sync_state === 'orphaned'
      || row.source_id !== sourceId || (selected && (row.id !== scope.ids[index]
        || (expected && expected.identities[index] !== taskKey(row)))) ? missing()
      : row.sync_state !== 'live' || row.pending_write ? stale() : binding.verify(row);
    if (problem || !row) {
      if (!expected || !selected) return problem ?? missing();
      tasks.push({ title: 'Task ' + (index + 1), status: 'unknown', checked_at: now });
      continue;
    }
    if (deadlines) {
      if (row.due_at == null || !Number.isFinite(row.due_at)) return stale();
      deadlines.push(row.due_at);
    }
    identities.push(taskKey(row));
    tasks.push({ title: row.title, status: row.done ? 'done' : 'open',
      checked_at: binding.provider === 'recued' ? now : row.last_seen_at });
  }
  return {
    binding: binding.revision, identities, ...(deadlines && { deadlines }),
    proof: {
      verdict: 'ready_for_review', coverage: selected ? 'selected' : 'whole_list', source: binding.label,
      completion: binding.provider, source_version: binding.version, destination: 'today',
      effects: ['read_tasks', 'private_result'], tasks, checked_at: now,
      revision: automationRevision([binding.revision, scope, identities, tasks.map(t => [t.title, t.status]), ...(deadlines ? [deadlines] : [])]),
    },
  };
};

/** A recipe must never inherit the private reader's proof. The static walk
 * includes trigger and preparation steps, even behind a condition. */
const checkRecipe = (recipe: RecipeDefinition | null | undefined): AutomationRefusal => {
  if (!recipe) return unavailable('unavailable', 'This recipe is unavailable here. Check installed recipes in Automation.');
  const result = deriveRecipeCapability(recipe, { kernelStepOps: true });
  if (!result.ok) return unavailable('effects', 'I can’t verify everything this recipe could do.');
  if (result.capability.operation_ids.includes('core.notification.send')) {
    return unavailable('destination', 'This recipe can notify other people. Choose a private task check instead.');
  }
  if (recipe.chat_exposed !== true) return unavailable('permission', 'Review this recipe in Automation.');
  return unavailable('effects', 'I can’t guarantee a private report from this recipe. Choose a private task check.');
};

// Use a name match only to offer a caution. It must never pick a recipe,
// establish the user's intent, or turn a private check into a recipe run.
// Inspect the installed definition locally, including disabled timers. No
// metadata strings, timer state or recipe identifiers enter the model input.
export const mentionsNotifyingRecipe = (deps: AutomationDiscovery, words: string): boolean => {
  if (!deps.recipeTimers || !deps.recipe || !words.trim() || words.length > 2000) return false;
  const tokens = (s:string) => s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms = new Set(tokens(words));
  if (terms.size < 2) return false;
  try {
    const inspected = new Set<string>();
    for (const timer of deps.recipeTimers.list()) {
      const id = timer.recipe_id;
      if (inspected.has(id) || !tokens(id).some(t => terms.has(t))) continue;
      if (inspected.size >= 32) break;
      inspected.add(id);
      const recipe = deps.recipe(id);
      if (!recipe?.auto_run || recipe.recipe_id !== id) continue;
      const title = new Set(tokens(recipe.metadata.name));
      const matches = [...title].filter(t => terms.has(t));
      if (matches.length < 2 || (matches.length < title.size &&
        !recipe.metadata.supported_platforms?.some(p => tokens(p).some(t => terms.has(t))))) continue;
      if (checkRecipe(recipe).reason === 'destination') return true;
    }
  } catch { /* Optional context is unavailable. Keep the normal private checks. */ }
  return false;
};

export const checkCapability = (
  deps: AutomationDiscovery, request: AutomationCapabilityRequest, now: number,
): AutomationCapability => {
  if (!deps.mayRead()) return withheld();
  if (request.destination !== 'today') return unavailable('destination', 'Choose a private result in Today.');
  if (request.action === 'private_recipe') {
    const recipe = deps.recipe?.(request.recipe_id);
    if (!recipe || recipe.recipe_id !== request.recipe_id) return checkRecipe(null);
    const refusal = checkRecipe(recipe);
    if (!recipe.auto_run) return refusal;
    // A timer can be parked for preapproval. Read the owner's switch without
    // preparing another activation or creating a lifecycle record.
    const settings = deps.recipeTimers;
    const timers = settings?.list().filter(t => t.recipe_id === request.recipe_id);
    return {
      ...refusal,
      message: refusal.message + ' This recipe has its own timer. Review it in Automation.',
      recipe_timer: {
        interval_ms: recipe.auto_run.interval_ms,
        ...(settings && timers && { configured: timers.length,
          switched_on: timers.filter(t => settings.ownerEnabled(t.dish_id)).length }),
      },
    };
  }
  const result = inspectTasks(deps, request.scope, now);
  return 'proof' in result ? result.proof : result;
};
