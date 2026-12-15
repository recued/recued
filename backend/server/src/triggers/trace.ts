import {
  automationTraceDealRule,
  composeConnectionTargetIdPrefix,
  composeVendorEntityScope,
  parsePlatformRecordTargetId,
  rehearsalBytes,
  regressionJson,
  RpcError,
  type AutomationTraceDeal,
  type AutomationTraceDecision,
  type AutomationTraceSkip,
  type AutomationTraceStart,
  type AutomationTraceView,
  type ConnectionRow,
  type EventTrigger,
  type RehearsalCase,
} from '@recued/contracts';
import { eventPath, matchesPattern, type WarehouseEvent, type WarehouseEventBus } from '@recued/warehouse-events';
import { selectTriggerEvent } from '../automation-start-decisions.js';
import { resolveConnectionVendor, type ConnectionStoreSqlite } from '../storage/connection-store.js';
import type { CrmRecordMirrorRow, CrmRecordMirrorStore } from '../storage/crm-record-mirror-store.js';
import type { EventTriggersStore } from './store.js';

const OBSERVE_MS = { '30m': 30 * 60_000, '8h': 8 * 60 * 60_000 } as const;
const QUEUE_MS = 3 * 60_000;
const RESULT_GRACE_MS = 15 * 60_000;
const DEAL_LIMIT = 20;
const SCENARIO_BYTES = 64_000;

export type TraceProgress = (decision: AutomationTraceDecision) => void;
type PlainSkip = Exclude<AutomationTraceSkip['reason'], 'changed_fields' | 'payload_filter'>;
export const traceSkip = (reason: PlainSkip): AutomationTraceDecision => ({ state: 'skipped', reason });

export const reportTrace = (progress: TraceProgress | undefined, decision: AutomationTraceDecision): void => {
  try { progress?.(decision); } catch { /* observation cannot affect dispatch */ }
};

interface Selection {
  platform: ReturnType<typeof composeVendorEntityScope>;
  slug: string;
  entity: string;
  vendor: string;
  enrolledAt: number;
}

interface Session {
  marker: symbol;
  actor: string;
  selection: Selection;
  nativeId: string;
  window: keyof typeof OBSERVE_MS;
  view: AutomationTraceView;
  unsubscribe: () => void;
  timer?: ReturnType<typeof setTimeout>;
  liveEvent?: WarehouseEvent;
}

const dealChoice = (
  row: CrmRecordMirrorRow,
  connection: ConnectionRow,
): AutomationTraceDeal => ({
  id: row.target_id,
  title: typeof row.meta.name === 'string' && row.meta.name.trim() ? row.meta.name : row.target_id,
  source: connection.display_name || connection.name,
});

/** The trace subscribes for a single deal, even if its rule is switched off.
 * The actual dispatcher supplies the decision whenever its subscription sees
 * that same event. The trace has no execution or mutation entry point. */
export const createAutomationTrace = (options: {
  bus: WarehouseEventBus;
  triggers: Pick<EventTriggersStore, 'get'>;
  connections: Pick<ConnectionStoreSqlite, 'get' | 'list'>;
  mirror: Pick<CrmRecordMirrorStore, 'list'>;
  sourceReady(event: WarehouseEvent): boolean;
  isPaused(): boolean;
  isVaultUnlocked?(): boolean;
  isDealPaused?(triggerId: string, event: WarehouseEvent): boolean;
  now?: () => number;
}) => {
  const now = options.now ?? Date.now;
  let current: Session | undefined;

  const clear = (session: Session): void => {
    if (current !== session) return;
    current = undefined;
    session.unsubscribe();
    clearTimeout(session.timer);
    delete session.liveEvent;
  };

  const schedule = (session: Session, delay: number, action: () => void): void => {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => { if (current === session) action(); }, delay);
    session.timer.unref();
  };

  const report = (session: Session, decision: AutomationTraceDecision): void => {
    if (current !== session || !['waiting', 'queued'].includes(session.view.decision.state)) return;
    session.view.decision = decision;
    if (decision.state !== 'waiting' && decision.state !== 'queued') {
      session.unsubscribe();
      const remainingWindow = Math.max(0, session.view.observe_until - now());
      schedule(session, remainingWindow + RESULT_GRACE_MS, () => clear(session));
    }
  };

  const sourceMatches = (trigger: EventTrigger, selection: Selection): boolean =>
    (['updated', 'created'] as const).some(kind =>
      matchesPattern(trigger.pattern, eventPath(selection.platform, selection.slug, selection.entity, kind)));

  const selectSource = (connection: ConnectionRow, vendor: string, entity: string): Selection => ({
    platform: composeVendorEntityScope(vendor, entity),
    slug: connection.name,
    entity,
    vendor,
    enrolledAt: connection.enrolled_at,
  });

  const readRule = (id: string) => {
    const trigger = options.triggers.get(id);
    if (!trigger) throw new RpcError('not_found', 'This automation rule is unavailable.', 404);
    const provider = automationTraceDealRule(trigger.pattern);
    if (!provider) throw new RpcError('bad_request', 'Choose a CRM deal event rule to trace a change.', 400);
    return { trigger, provider };
  };

  const resolveDeal = (triggerId: string, dealId: string) => {
    const { trigger, provider } = readRule(triggerId);
    const address = parsePlatformRecordTargetId(dealId);
    const connection = address && options.connections.get('api', address.connection_name);
    if (!address || !connection || address.vendor !== provider.vendor || address.entity !== provider.entity
      || resolveConnectionVendor(connection) !== address.vendor) throw new RpcError('not_found', 'Choose a synced deal for this rule.', 404);
    const selection = selectSource(connection, address.vendor, address.entity);
    const row = sourceMatches(trigger, selection)
      && options.mirror.list(selection.platform, { target_id: dealId, limit: 1 })[0];
    if (!row) throw new RpcError('not_found', 'Choose a synced deal for this rule.', 404);
    return { deal: dealChoice(row, connection), selection, nativeId: address.native_id };
  };

  const skip = (session: Session, reason: PlainSkip): void => report(session, traceSkip(reason));

  const writeScenario = (session: Session, trigger: EventTrigger, event: WarehouseEvent, source_ready: boolean): void => {
    if (session.view.scenario || options.isVaultUnlocked?.() === false) return;
    try {
      const input = {
        kind: 'event', source_ready, chat_mail: false,
        event: {
          platform: event.platform, slug: event.slug, entity_type: event.entity_type,
          event_kind: event.event_kind, record_id: event.record_id, at: event.at,
          ...(event.record === undefined ? {} : { record: event.record }),
          ...(event.prev === undefined ? {} : { prev: event.prev }),
          ...(event.changed_fields === undefined ? {} : { changed_fields: event.changed_fields }),
          ...(event.in_drain === true ? { in_drain: true } : {}),
        },
      };
      if (rehearsalBytes(input) > SCENARIO_BYTES) return;
      session.view.scenario = {
        id: session.view.id,
        name: `Captured change · ${session.view.deal.title.slice(0, 120)}`,
        expected: trigger.enabled && source_ready && selectTriggerEvent(trigger, event) ? 'start' : 'skip',
        input: regressionJson(JSON.parse(JSON.stringify(input))) as RehearsalCase['input'],
      };
    } catch {
      // The dispatch receipt still explains the outcome if the snapshot cannot be rehearsed.
    }
  };

  const sameSource = (selection: Pick<Selection, 'slug' | 'enrolledAt' | 'vendor'>): boolean => {
    const connection = options.connections.get('api', selection.slug);
    return !!connection && connection.enrolled_at === selection.enrolledAt
      && resolveConnectionVendor(connection) === selection.vendor;
  };

  const fallback = (session: Session, event: WarehouseEvent): void => {
    if (current !== session || session.view.decision.state !== 'waiting') return;
    const trigger = options.triggers.get(session.view.trigger_id);
    if (!trigger) return skip(session, 'rule_removed');
    const sourceReady = options.sourceReady(event);
    writeScenario(session, trigger, event, sourceReady);
    if (options.isPaused()) return skip(session, 'paused');
    if (!matchesPattern(trigger.pattern, eventPath(event.platform, event.slug, event.entity_type, event.event_kind))) {
      return skip(session, 'event_pattern');
    }
    if (!trigger.enabled) return skip(session, 'rule_off');
    if (selectTriggerEvent(trigger, event) && options.isDealPaused?.(trigger.trigger_id, event)) return skip(session, 'deal_paused');
    return skip(session, 'dispatch_unconfirmed');
  };

  const claim = (session: Session, event: WarehouseEvent): boolean => {
    if (session.liveEvent === event) return true;
    if (session.view.event || session.view.decision.state !== 'waiting') return false;
    const { selection, view } = session;
    // Reconciliation emits the mirror's qualified id. Direct connection
    // polls emit the provider id, within the exact scope and connection.
    const sameDeal = view.deal.id === event.record_id
      || (session.nativeId === event.record_id && parsePlatformRecordTargetId(event.record_id) === null);
    if (selection.platform !== event.platform || selection.slug !== event.slug || selection.entity !== event.entity_type
      || !sameDeal || (event.event_kind !== 'created' && event.event_kind !== 'updated')) return false;
    if (now() >= view.observe_until) {
      report(session, { state: 'expired' });
      return false;
    }
    if (!sameSource(session.selection)) {
      skip(session, 'source_changed');
      return false;
    }
    session.liveEvent = event;
    view.event = { at: event.at, kind: event.event_kind,
      ...(event.changed_fields === undefined ? {} : { changed_fields: event.changed_fields.slice(0, 50) }) };
    session.unsubscribe();
    schedule(session, QUEUE_MS, () => report(session, { state: 'unresolved' }));
    // Bus listeners are synchronous. A rebuild can reorder our passive listener
    // and the dispatcher, so defer the fallback until both had their turn.
    queueMicrotask(() => {
      delete session.liveEvent;
      try { fallback(session, event); } catch { skip(session, 'dispatch_unconfirmed'); }
    });
    return true;
  };

  const copyView = (session: Session): AutomationTraceView => {
    const { scenario, ...view } = session.view;
    const includeScenario = scenario && view.decision.state !== 'queued' && options.isVaultUnlocked?.() !== false;
    return structuredClone(includeScenario ? { ...view, scenario } : view);
  };

  return {
    resolveDeal,
    sameSource,
    search(triggerId: string, query: string): { deals: AutomationTraceDeal[] } {
      const { trigger, provider } = readRule(triggerId);
      const deals: AutomationTraceDeal[] = [];
      for (const connection of options.connections.list({ kind: 'api' })) {
        if (resolveConnectionVendor(connection) !== provider.vendor) continue;
        const selection = selectSource(connection, provider.vendor, provider.entity);
        if (!sourceMatches(trigger, selection)) continue;
        const rows = options.mirror.list(selection.platform, {
          target_prefix: composeConnectionTargetIdPrefix(provider.vendor, provider.entity, connection.name),
          name_contains: query, limit: DEAL_LIMIT - deals.length,
        });
        for (const row of rows) deals.push(dealChoice(row, connection));
        if (deals.length >= DEAL_LIMIT) break;
      }
      return { deals };
    },

    start(actor: string, input: AutomationTraceStart): AutomationTraceView {
      const window = input.window ?? '30m';
      if (current?.actor === actor && current.view.id === input.request_id) {
        if (current.view.trigger_id !== input.trigger_id || current.view.deal.id !== input.deal_id || current.window !== window) {
          throw new RpcError('resource_changed', 'This trace request already has a different deal, rule or observation window.', 409);
        }
        return copyView(current);
      }
      if (current && ['waiting', 'queued'].includes(current.view.decision.state)) {
        throw new RpcError('conflict', 'A trace is already in progress. Finish or clear it before starting another.', 409);
      }
      const { deal, selection, nativeId } = resolveDeal(input.trigger_id, input.deal_id);
      if (current) clear(current);
      const session: Session = {
        marker: Symbol(), actor, selection, nativeId, window, unsubscribe: () => {},
        view: {
          id: input.request_id, trigger_id: input.trigger_id,
          deal,
          observe_until: now() + OBSERVE_MS[window], decision: { state: 'waiting' },
        },
      };
      session.unsubscribe = options.bus.subscribe(eventPath(selection.platform, selection.slug, selection.entity, '*'),
        event => { claim(session, event); });
      current = session;
      schedule(session, OBSERVE_MS[window], () => report(session, { state: 'expired' }));
      return copyView(session);
    },

    get(actor: string, triggerId: string): AutomationTraceView | null {
      if (current?.actor !== actor || current.view.trigger_id !== triggerId) return null;
      if (!current.view.event && current.view.decision.state === 'waiting' && now() >= current.view.observe_until) {
        report(current, { state: 'expired' });
      }
      return copyView(current);
    },

    clear(actor: string, triggerId: string, traceId: string): { cleared: true } {
      if (current?.actor === actor && current.view.trigger_id === triggerId && current.view.id === traceId) clear(current);
      return { cleared: true };
    },

    observe(trigger: EventTrigger, incoming: WarehouseEvent, event: WarehouseEvent, sourceReady: () => boolean): TraceProgress | undefined {
      const session = current;
      if (session?.view.trigger_id !== trigger.trigger_id) return undefined;
      try {
        if (!claim(session, incoming)) return undefined;
        writeScenario(session, trigger, event, sourceReady());
        const marker = session.marker;
        return decision => { if (current?.marker === marker) report(current, decision); };
      } catch {
        return undefined;
      }
    },
  };
};

export type AutomationTrace = ReturnType<typeof createAutomationTrace>;
