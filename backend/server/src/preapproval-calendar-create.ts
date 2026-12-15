import type Database from 'better-sqlite3';
import { isValidIanaZone, parsePreapprovalJson, RpcError, type CalendarCollectionCaps } from '@recued/contracts';
import type { CalendarCollection } from './collections/calendar/calendar-collection.js';
import type { ReviewedCalendarCreateProof } from './collections/calendar/provider.js';
import { collectionInstancePreapprovalMaterial, type CollectionInstanceStore } from './collections/instance-store.js';
import type { CollectionRegistry } from './collections/registry.js';
import type { PreapprovalCall, PreapprovalRuntimeIdentity } from './preapproval-dispatch-description.js';
import { preapprovalHash, preapprovalPathKey } from './preapproval-invocations.js';
import type { PreapprovalDomainContext } from './preapproval-mail.js';
import type { PreapprovalDependency, PreapprovalMemberClaim } from './preapproval-model.js';
import { synchronizePreapprovalIdentity } from './storage/preapproval-lifecycle.js';

export const REVIEWED_GOOGLE_CALENDAR_CREATE = 'reviewed-google-calendar-create-v1';

interface ReviewedCalendarCreateSnapshot {
  kind: 'google_calendar_create';
  version: 1;
  instance: string;
  account: string;
  calendar_id: string;
}

export const readReviewedCalendarCreate = (value: unknown): ReviewedCalendarCreateSnapshot | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return;
  const snapshot = value as Partial<ReviewedCalendarCreateSnapshot>;
  if (snapshot.kind === 'google_calendar_create' && snapshot.version === 1
    && typeof snapshot.instance === 'string' && !!snapshot.instance
    && typeof snapshot.account === 'string' && !!snapshot.account
    && typeof snapshot.calendar_id === 'string' && !!snapshot.calendar_id) return snapshot as ReviewedCalendarCreateSnapshot;
};

/** The claim precedes provider IO and survives a lost response. Two different
 * attempts get different IDs and markers, even with identical event contents. */
export const reviewedCalendarCreateProof = (claim: Pick<PreapprovalMemberClaim,
  'future_execution_ref' | 'member_id' | 'attempt_id' | 'action_ref'>): ReviewedCalendarCreateProof => {
  const identity = [claim.future_execution_ref, claim.member_id, claim.attempt_id, claim.action_ref];
  return {
    event_id: 'rcd' + preapprovalHash(['calendar-event', ...identity]).slice('sha256:'.length),
    marker: preapprovalHash(['calendar-create-attempt', ...identity]),
  };
};

const createInput = (input: Record<string, unknown>) => {
  const { slug, calendar_id, event } = input;
  if (typeof slug !== 'string' || !slug || typeof calendar_id !== 'string' || !calendar_id || calendar_id.length > 1_024
    || !event || typeof event !== 'object' || Array.isArray(event)
    || Object.keys(input).some(key => !['slug', 'calendar_id', 'event'].includes(key))) return;
  const value = event as Record<string, unknown>;
  // The proof is about one new event. Imports, series and guest delivery
  // have extra effects that need their own verified outcome.
  if (value.recurrence_rule || value.recurring_event_id || value.is_recurring || value.ical_uid || value.send_invitations
    || (value.attendees !== undefined && (!Array.isArray(value.attendees) || value.attendees.length > 0))
    || (value.status !== undefined && value.status !== 'confirmed' && value.status !== 'tentative')
    || typeof value.summary !== 'string' || !value.summary.trim()
    || typeof value.is_all_day !== 'boolean'
    || typeof value.timezone !== 'string' || !isValidIanaZone(value.timezone)
    || typeof value.start_at !== 'number' || !Number.isSafeInteger(value.start_at)
    || typeof value.end_at !== 'number' || !Number.isSafeInteger(value.end_at)
    || !Number.isFinite(new Date(value.start_at).getTime()) || !Number.isFinite(new Date(value.end_at).getTime())
    || value.end_at <= value.start_at) return;
  return { slug, calendar_id, summary: value.summary };
};

export const createPreapprovalCalendar = (deps: {
  db: Database.Database;
  registry: CollectionRegistry;
  instances: CollectionInstanceStore;
  isPaused?(): boolean;
}) => {
  const target = (instance: string) => {
    const row = deps.instances.get('calendar', instance);
    const collection = deps.registry.get('calendar', instance) as CalendarCollection | undefined;
    const provider = collection?.provider;
    const account = provider?.accountEmail?.trim();
    if (!row || row.adapter_type !== 'gcal' || row.auth_state !== 'healthy' || (row.caps as CalendarCollectionCaps).create_event !== 'yes'
      || provider?.kind !== 'gcal' || !provider.createReviewedEvent || !provider.readReviewedCreatedEvent || !account) return;
    return { row, provider, account, read: provider.readReviewedCreatedEvent };
  };
  return {
    describe(call: PreapprovalCall, context: PreapprovalDomainContext): PreapprovalRuntimeIdentity | null {
      if (call.catalog || call.slug !== 'calendar-create') return null;
      if (context.plan && !readReviewedCalendarCreate(context.plan.members.find(member =>
        preapprovalPathKey(member.invocation_path) === preapprovalPathKey(call.path))?.dispatch_snapshot)) return null;
      const selected = createInput(call.input);
      const live = selected && target(selected.slug);
      if (!selected || !live) return null;
      const identity = synchronizePreapprovalIdentity(deps.db, 'collection_instance', `calendar:${selected.slug}`,
        collectionInstancePreapprovalMaterial(live.row))!;
      const pin: PreapprovalDependency = { kind: identity.kind, key: identity.key, incarnation: identity.incarnation,
        revision: identity.revision, content_hash: identity.content_hash, until_phase: 'terminal' };
      const snapshot: ReviewedCalendarCreateSnapshot = { kind: 'google_calendar_create', version: 1,
        instance: selected.slug, account: live.account,
        calendar_id: selected.calendar_id === 'primary' ? live.account : selected.calendar_id };
      return {
        family: 'kernel', binding: parsePreapprovalJson({ snapshot, instance: pin }), dispatch_snapshot: parsePreapprovalJson(snapshot),
        connection_id: pin.incarnation, account_id: live.account, resources: [pin], dependencies: [pin],
        children: [], child_inventory: { complete: true }, nested_recipe: null,
        label: `Create event: ${selected.summary}`, detail: `Google Calendar · ${live.account} · Calendar ${snapshot.calendar_id}`,
      };
    },
    openVerification(snapshot: ReviewedCalendarCreateSnapshot) {
      const original = target(snapshot.instance);
      if (!original || original.account !== snapshot.account) {
        throw new RpcError('preapproval_stale', 'The original Google calendar is unavailable.', 409);
      }
      return {
        assertCurrent() {
          const current = target(snapshot.instance);
          if (deps.isPaused?.() || current?.provider !== original.provider || current.account !== snapshot.account) {
            throw new RpcError('preapproval_stale', 'The original Google calendar changed or is paused.', 409);
          }
        },
        read(proof: ReviewedCalendarCreateProof, guard: () => void, signal: AbortSignal) {
          return original.read.call(original.provider, snapshot.calendar_id, proof, guard, signal);
        },
      };
    },
  };
};
