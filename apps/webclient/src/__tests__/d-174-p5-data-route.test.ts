import { describe, expect, it, vi } from 'vitest';

// D-410 part 5d, step 4a — the file preview a deep link opens, observed: every export as it is, the opener calling
// through (its dialog needs more of a DOM than this file's fake one has, so the test that needs it stubs one call).
vi.mock('../files/file-preview.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../files/file-preview.js')>();
  return { ...original, openFilePreview: vi.fn(original.openFilePreview) };
});
import type {
  CloudFileListRequest,
  CloudFileListResult,
  CloudFileSelection,
  CollectionInstanceRow,
  ContactImportFilePlan,
  ContactMergeCandidate,
  ContactRecord,
  ContactSourceCycleCounts,
  ContactSourceHealth,
  FormResponse,
  FormResponseListItem,
  MailFactRow,
  RecipeDefinition,
  ServerExecuteResponse,
  ServerRecipeListEntry,
  SourceRegistration,
  TimelineResponse,
  WorkEntity,
  WorkEntityKind,
} from '@recued/contracts';
import { FILE_VENDOR_DECLARATIONS, WORK_ENTITY_KINDS } from '@recued/contracts';
import * as mailMessageSurface from '../data/mail-message-surface.js';
import { bootstrapSavedDataRoute } from '../data/saved-data-route.js';
import { openFilePreview } from '../files/file-preview.js';
import { MAIL_FACTS_FILTER_ATTR } from '../data/mail-facts-surface.js';
import { REMINDERS_FIELD_ATTR } from '../data/reminders-surface.js';
import type { MemoryClaimsEntry, ReminderView } from '@recued/contracts';
import { MAIL_FACTS_FIELD_ATTR } from '../data/mail-fact-templates.js';
import { reconcileRecoveryContext } from '../shell/recovery-return-reconciliation.js';
import {
  SEARCH_DID_YOU_MEAN_ACTION,
  SEARCH_DID_YOU_MEAN_QUERY_ATTR,
  SEARCH_INPUT_ATTR,
  SEARCH_OPEN_RECORD_ACTION,
  SEARCH_GROUP_SLUG_ATTR,
  SEARCH_GROUP_PLATFORM_ATTR,
  SEARCH_RECORD_ID_ATTR,
} from '../data/universal-search.js';

import {
  DATA_ROUTE_CONTACT_DETAIL_ATTR,
  DATA_ROUTE_CONTACT_DISCARD_GUARD_ATTR,
  DATA_ROUTE_CONTACT_DIALOG_ATTR,
  DATA_ROUTE_CONTACT_MERGE_ACTION,
  DATA_ROUTE_CONTACT_MERGE_NAME_ACTION,
  DATA_ROUTE_CONTACT_MERGE_FIELD_ACTION,
  DATA_ROUTE_CONTACT_MERGE_FIELD_ATTR,
  DATA_ROUTE_CONTACT_MERGE_VALUE_ATTR,
  DATA_ROUTE_CONTACT_MERGE_NAME_ATTR,
  DATA_ROUTE_CONTACT_MERGE_OFFER_ATTR,
  DATA_ROUTE_CONTACT_LINKS_ATTR,
  DATA_ROUTE_CONTACT_LOAD_MORE_ATTR,
  DATA_ROUTE_CONTACT_IMPORT_RESULT_ATTR,
  DATA_ROUTE_CONTACT_IMPORT_DATES_ATTR,
  DATA_ROUTE_CONTACT_ROLLUP_ATTR,
  DATA_ROUTE_CONTACT_PROVENANCE_ATTR,
  DATA_ROUTE_CONTACT_SCAN_ATTR,
  DATA_ROUTE_CONTACT_SOURCES_ATTR,
  DATA_ROUTE_CHAT_RETURN_ATTR,
  DATA_ROUTE_SCAN_PROGRESS_ATTR,
  DATA_ROUTE_DOWNLOAD_FILE_ATTR,
  DATA_ROUTE_FILE_SOURCES_ATTR,
  DATA_ROUTE_FILE_SOURCE_LINK_ATTR,
  DATA_ROUTE_FORM_RESPONSE_AUTOMATE_ATTR,
  DATA_ROUTE_FORM_RESPONSE_DETAIL_ATTR,
  DATA_ROUTE_FORM_RESPONSE_DISCARD_GUARD_ATTR,
  DATA_ROUTE_FORM_RESPONSE_EMAIL_ATTR,
  DATA_ROUTE_FORM_RESPONSE_LOAD_MORE_ATTR,
  DATA_ROUTE_FORM_RESPONSE_RUN_ATTR,
  DATA_ROUTE_FORM_RESPONSE_RUN_PICKER_ATTR,
  DATA_ROUTE_FORM_RESPONSE_RUN_RECIPE_ATTR,
  DATA_ROUTE_FORM_RESPONSE_ROW_ATTR,
  DATA_ROUTE_FORM_RESPONSE_STATE_ATTR,
  DATA_ROUTE_FORM_RESPONSE_VALUES_ATTR,
  DATA_ROUTE_HEADING_ATTR,
  DATA_ROUTE_HOST_ATTR,
  DATA_ROUTE_LOGS_RETURN_ATTR,
  DATA_ROUTE_MIRROR_ATTR,
  DATA_ROUTE_STYLES_MARKER,
  DATA_ROUTE_TAB_ATTR,
  DATA_ROUTE_TABLIST_ATTR,
  DATA_ROUTE_TAB_PANEL_ATTR,
  DATA_ROUTE_VERIFICATION_ACTION_ATTR,
  DATA_ROUTE_VERIFICATION_NEXT_ATTR,
  DATA_ROUTE_WORK_ENTITY_LOAD_MORE_ATTR,
  MEMORY_SAVES_WAIT_MS,
  CONTACT_ADD_EMAIL_UPDATE,
  CONTACT_CHANGE_EMAIL_UPDATE,
  CONTACT_NAME_ALONE_HINT,
  CONTACT_NAME_ALONE_UPDATE,
  bootstrapDataRoute,
  type DataCollectionSearchAllCaller,
  type BootstrapDataRouteOptions,
  type DataContactDeleteCaller,
  type DataContactContributionsCaller,
  type DataContactGetCaller,
  type DataContactMergeConfirmCaller,
  type DataContactMergeListCaller,
  type DataContactMergeRejectCaller,
  type DataContactMergeScanNowCaller,
  type DataContactSourceListCaller,
  type DataContactImportCandidatesCaller,
  type DataContactImportPromoteCaller,
  type DataContactImportFilePreviewCaller,
  type DataContactImportFileApplyCaller,
  type DataContactListCaller,
  type DataContactUpsertCaller,
  type DataFileReadCaller,
  type DataFormResponseGetCaller,
  type DataFormResponseExportCaller,
  type DataFormResponseListCaller,
  type DataFormResponseSetStateCaller,
  type DataFormResponseUpdateCaller,
  type DataManageRescheduleLinkCaller,
  type DataMirrorSearchCaller,
  type DataRecipeListCaller,
  type DataTimelineCaller,
  type DataWorkEntityDeleteCaller,
  type DataWorkEntityGetCaller,
  type DataWorkEntityListCaller,
  type DataWorkEntityUpsertCaller,
  type WorkEntitySourceListCaller,
  contactRefOption,
} from '../data/bootstrap-data-route.js';
import {
  COLLECTION_DETAIL_CLOSE_ACTION,
  COLLECTION_DETAIL_HEADING_ATTR,
  COLLECTION_DETAIL_RETRY_ACTION,
  COLLECTION_INSTANCE_SLUG_ATTR,
  COLLECTION_OPEN_RECORD_ACTION,
  COLLECTION_RECORD_ID_ATTR,
  COLLECTION_SELECT_INSTANCE_ACTION,
} from '../data/collection-explorer.js';
import {
  MEMORY_ADD_ACTION,
  MEMORY_CLAIM_COUNTS_ATTR,
  MEMORY_COMPOSE_CANCEL_ACTION,
  MEMORY_COMPOSE_DISCARD_COMMIT_ACTION,
  MEMORY_COMPOSE_DISCARD_GUARD_ATTR,
  MEMORY_COMPOSE_DISCARD_KEEP_ACTION,
  MEMORY_COMPOSE_SUBMIT_ACTION,
  MEMORY_DELETE_ACTION,
  MEMORY_DELETE_CANCEL_ACTION,
  MEMORY_DELETE_CONFIRM_ACTION,
  MEMORY_REPLACE_ACTION,
  MEMORY_RESTORE_ACTION,
  MEMORY_REVOKE_ACTION,
  MEMORY_UNREVOKE_ACTION,
  MEMORY_DETAIL_CLOSE_ACTION,
  MEMORY_EDIT_ACTION,
  MEMORY_EXPORT_ACTION,
  MEMORY_CLAIM_ADD_ACTION,
  MEMORY_CLAIM_ADD_CONTACT_ACTION,
  MEMORY_CLAIM_ADD_THING_ACTION,
  MEMORY_CLAIM_ADD_CONTACT_UPDATE,
  MEMORY_CLAIM_LINK_ACTION,
  MEMORY_CLAIM_PICK_ACTION,
  MEMORY_CLAIM_REMOVE_ACTION,
  MEMORY_CLAIM_YOU_ACTION,
  MEMORY_FIELD_ATTR,
  MEMORY_IMPORT_ACTION,
  MEMORY_IMPORT_CANCEL_ACTION,
  MEMORY_IMPORT_DISCARD_COMMIT_ACTION,
  MEMORY_IMPORT_DISCARD_GUARD_ATTR,
  MEMORY_IMPORT_DISCARD_KEEP_ACTION,
  MEMORY_IMPORT_SUBMIT_ACTION,
  MEMORY_LENS_SELECT_ACTION,
  MEMORY_LENS_VALUE_ATTR,
  MEMORY_OPEN_ACTION,
} from '../data/memory-lens.js';

interface FakeEl {
  tagName: string;
  textContent: string;
  innerHTML: string;
  attrs: Map<string, string>;
  children: FakeEl[];
  parent: FakeEl | null;
  listeners: Map<string, Array<(ev: Event) => void>>;
  readonly firstChild: FakeEl | null;
  querySelector(selector: string): FakeEl | null;
  querySelectorAll(selector: string): FakeEl[];
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  appendChild(c: FakeEl): FakeEl;
  removeChild(c: FakeEl): FakeEl;
  addEventListener(type: string, fn: (ev: Event) => void): void;
  removeEventListener(type: string, fn: (ev: Event) => void): void;
  remove(): void;
}

interface FakeDoc {
  styleElements: FakeEl[];
  head: {
    querySelector(sel: string): FakeEl | null;
    appendChild(el: FakeEl): FakeEl;
  };
  createElement(tag: string): FakeEl;
  addEventListener(type: string, fn: (ev: Event) => void): void;
  removeEventListener(type: string, fn: (ev: Event) => void): void;
}

const makeFakeEl = (tag: string): FakeEl => {
  const el: FakeEl = {
    tagName: tag.toUpperCase(),
    textContent: '',
    innerHTML: '',
    attrs: new Map(),
    children: [],
    parent: null,
    listeners: new Map(),
    get firstChild() {
      return el.children[0] ?? null;
    },
    querySelector: () => null,
    querySelectorAll(selector) {
      // Rendered innerHTML stays opaque in this lightweight fixture. Query
      // explicit child nodes; real rendered rows and focus are browser-tested.
      const attribute = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
      if (!attribute) return [];
      return el.children.flatMap(child => [child, ...child.querySelectorAll(selector)])
        .filter(child => attribute[2] === undefined
          ? child.hasAttribute(attribute[1]!)
          : child.getAttribute(attribute[1]!) === attribute[2]);
    },
    setAttribute(k, v) {
      el.attrs.set(k, v);
    },
    getAttribute(k) {
      return el.attrs.get(k) ?? null;
    },
    hasAttribute(k) {
      return el.attrs.has(k);
    },
    appendChild(c) {
      c.parent = el;
      el.children.push(c);
      return c;
    },
    removeChild(c) {
      const idx = el.children.indexOf(c);
      if (idx < 0) throw new Error('removeChild: not a child');
      el.children.splice(idx, 1);
      c.parent = null;
      return c;
    },
    addEventListener(type, fn) {
      const arr = el.listeners.get(type) ?? [];
      arr.push(fn);
      el.listeners.set(type, arr);
    },
    removeEventListener(type, fn) {
      const arr = el.listeners.get(type);
      if (arr === undefined) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    remove() {
      if (el.parent !== null) el.parent.removeChild(el);
    },
  };
  return el;
};

const makeFakeDocument = (): FakeDoc => {
  const styleElements: FakeEl[] = [];
  const listeners = new Map<string, Array<(ev: Event) => void>>();
  const attrFromStyleSelector = (sel: string): string | null => {
    const match = sel.match(/^style\[([\w-]+)\]$/);
    return match?.[1] ?? null;
  };
  return {
    styleElements,
    head: {
      querySelector(sel) {
        const attr = attrFromStyleSelector(sel);
        if (attr === null) return null;
        return styleElements.find((style) => style.attrs.has(attr)) ?? null;
      },
      appendChild(el) {
        styleElements.push(el);
        return el;
      },
    },
    createElement: (tag) => makeFakeEl(tag),
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (list === undefined) return;
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
  };
};

const sourceRegistration = (kind: WorkEntityKind): SourceRegistration => ({
  id: `recued.${kind}`,
  top_tier_kind: kind,
  source_kind: 'builtin',
  source_label: `Recued ${kind}`,
  write_capable: true,
  registered_at: 1,
});

const emitInput = (
  routeRoot: FakeEl,
  target: {
    value: string;
    hasAttribute(k: string): boolean;
    getAttribute(k: string): string | null;
  },
): void => {
  for (const listener of routeRoot.listeners.get('input') ?? []) {
    listener({ target } as unknown as Event);
  }
};

const emitChange = (
  routeRoot: FakeEl,
  target: { value: string; getAttribute(k: string): string | null },
): void => {
  const control = { ...target, hasAttribute: (name: string) => target.getAttribute(name) !== null };
  for (const listener of routeRoot.listeners.get('change') ?? []) {
    listener({ target: control } as unknown as Event);
  }
};

// Drive the route's delegated click handler as the DOM would: a synthetic
// target whose `closest('[data-recued-data-action]')` resolves an element
// carrying the action (the innerHTML is a string, so there are no real nodes to
// click). `extraAttrs` lets the same element also serve sibling data-attrs the
// dispatch reads off the action element (e.g. `data-collection-record` for the
// explorer record-open). Mirrors `emitInput`.
const emitClick = (
  routeRoot: FakeEl,
  action: string,
  extraAttrs: Record<string, string> = {},
): void => {
  const actionEl = {
    getAttribute: (k: string) =>
      k === 'data-recued-data-action' ? action : (extraAttrs[k] ?? null),
    // This string-DOM rig models the click target's API; activeElement and
    // focus restoration are checked by the real inbox browser tests.
    focus() {},
  };
  const target = {
    closest: (sel: string) =>
      sel === '[data-recued-data-action]' ? actionEl : null,
  };
  for (const listener of routeRoot.listeners.get('click') ?? []) {
    listener({ target } as unknown as Event);
  }
};

const emitMemoryInput = (
  routeRoot: FakeEl,
  field: 'kind' | 'summary' | 'body' | 'import' | 'claim-subject' | 'claim-relation' | 'claim-object',
  value: string,
): void => {
  emitInput(routeRoot, {
    value,
    hasAttribute: () => false,
    getAttribute: (key) => key === MEMORY_FIELD_ATTR ? field : null,
  });
};

const taskEntity = (
  overrides: Partial<Extract<WorkEntity, { _kind: 'task' }>> = {},
): WorkEntity => ({
  _kind: 'task',
  id: 'task-1',
  title: 'Call Sam',
  done: false,
  source_id: 'recued.task',
  last_seen_at: 1,
  sync_state: 'live',
  conflict_policy: 'recued_wins',
  created_at: 1,
  updated_at: 2,
  blocks_task_ids: [],
  ...overrides,
});

const bookingEntity = (
  overrides: Partial<Extract<WorkEntity, { _kind: 'booking' }>> = {},
): Extract<WorkEntity, { _kind: 'booking' }> => ({
  _kind: 'booking',
  id: 'booking-1',
  title: 'Discovery call',
  lifecycle_state: 'confirmed',
  state_changed_at: 1,
  slot_start_at: NOW + 3_600_000,
  slot_end_at: NOW + 5_400_000,
  counterparty_contact_id: 'contact-opaque',
  source_id: 'recued.booking',
  last_seen_at: 1,
  sync_state: 'live',
  conflict_policy: 'recued_wins',
  created_at: 1,
  updated_at: 2,
  ...overrides,
});

const installFormResponseControls = (
  routeRoot: FakeEl,
  input: { values: string; email: string; lifecycle: string },
): void => {
  (routeRoot as unknown as { querySelector(selector: string): { value: string } | null })
    .querySelector = (selector) => {
      if (selector === `[${DATA_ROUTE_FORM_RESPONSE_VALUES_ATTR}]`) {
        return { value: input.values };
      }
      if (selector === `[${DATA_ROUTE_FORM_RESPONSE_EMAIL_ATTR}]`) {
        return { value: input.email };
      }
      if (selector === `[${DATA_ROUTE_FORM_RESPONSE_STATE_ATTR}]`) {
        return { value: input.lifecycle };
      }
      return null;
    };
};

const contactRecord = (
  overrides: Partial<ContactRecord> = {},
): ContactRecord => ({
  _id: 'sam@example.com',
  _collection: 'contact',
  email: 'sam@example.com',
  name: 'Sam Rivera',
  first_seen: 1,
  last_interaction: 2,
  interaction_count: 3,
  source: 'manual',
  created_at: 1,
  updated_at: 2,
  ...overrides,
});

/** D-205 #2c — a fixed "now" so the strip's relative sync times are deterministic. */
const NOW = 1_700_000_000_000;

const cycleCounts = (
  over: Partial<ContactSourceCycleCounts> = {},
): ContactSourceCycleCounts => ({
  hydrated: 0,
  unchanged: 0,
  skipped: 0, created: 0, promoted: 0,
  disconnected: 0,
  failed_rows: 0,
  unkeyable: 0,
  ambiguous: 0,
  conflicted: 0,
  repointed: 0,
  mirror_failed: 0,
  linked: 0,
  complete: true,
  ...over,
});

const sourceHealth = (
  over: Partial<ContactSourceHealth> & { source_id: string; source_label: string },
): ContactSourceHealth => ({
  last_success_at: NOW,
  degraded: false,
  stale: false,
  last_error_code: null,
  last_error_message: null,
  last_cycle: null,
  ...over,
});

const mergeCandidate = (
  overrides: Partial<ContactMergeCandidate> & { id: string; email_a: string; email_b: string },
): ContactMergeCandidate => ({
  pair_key: `${overrides.email_a}|${overrides.email_b}`,
  matched_fields: ['name', 'company'],
  detected_at: 1,
  detected_by: 'housekeeping',
  status: 'pending',
  ...overrides,
});

const formResponse = (
  overrides: Partial<FormResponse> = {},
): FormResponse => ({
  _id: 'submission-1',
  _collection: 'form_response',
  submission_id: 'submission-1',
  endpoint_id: 'endpoint-1',
  form_definition_id: 'project-intake',
  definition_snapshot: {
    form_definition_id: 'project-intake',
    fields: [
      { name: 'project', label: 'Tell us about your project', type: 'textarea' },
      { name: 'budget', label: 'Budget', type: 'number' },
    ],
  },
  values: { project: 'Launch a new site', budget: 2500 },
  visitor: { email: 'visitor@example.test' },
  submitted_at: 1_700_000_000_000,
  accepted_at: 1_700_000_005_000,
  updated_at: 1_700_000_005_000,
  origin_actor: 'anonymous',
  origin_surface: 'system',
  lifecycle_state: 'received',
  state_changed_at: 0,
  metadata: { template_ref: 'foundation:intake/project-brief' },
  ...overrides,
});

const formResponseListItem = (
  overrides: Partial<FormResponseListItem> = {},
): FormResponseListItem => ({
  submission_id: 'submission-1',
  endpoint_id: 'endpoint-1',
  form_definition_id: 'project-intake',
  visitor: { email: 'visitor@example.test' },
  submitted_at: 1_700_000_000_000,
  accepted_at: 1_700_000_005_000,
  updated_at: 1_700_000_005_000,
  lifecycle_state: 'received',
  state_changed_at: 0,
  template_ref: 'foundation:intake/project-brief',
  ...overrides,
});

const formResponseAutomationEntry = (
  recipe_id = 'handle-project-intake',
  where: Record<string, string> = { form_definition_id: 'project-intake' },
): ServerRecipeListEntry => {
  const recipe: RecipeDefinition = {
    recipe_id,
    version: 1,
    ttl: 300,
    metadata: {
      name: 'Handle project intake',
      description: '',
      author: 'local',
      supported_platforms: [],
    },
    variables: {},
    event_triggers: [{
      on: 'form_response.accepted',
      ...(Object.keys(where).length > 0 ? { where } : {}),
    }],
    prefetch_steps: [{
      id: 'form_response',
      op: 'core.data.form-response.get',
      args: { submission_id: '{{context.event.payload.record_id}}' },
    }],
    steps: [],
    output: { render: [] },
  };
  return {
    recipe_id,
    publisher_id: 'kitchen',
    version: 1,
    recipe_hash: `hash-${recipe_id}`,
    recipe,
    source: 'pair-sync',
    installed_at: 1,
  };
};

const executeResponse = (recipe_id: string): ServerExecuteResponse => ({
  recipe_id,
  recipe_hash: `hash-${recipe_id}`,
  success: true,
  output: { render: [], sidebar: [] },
  steps: [],
  errors: [],
  duration_ms: 5,
});

const timelineResponse = (): TimelineResponse => ({
  entries: [
    {
      ts: 1_700_000_000_000,
      source: 'mail',
      kind: 'message',
      payload: { record_id: 'msg-1', subject: 'Launch', run_id: 'run-1' },
    },
  ],
});

/** A fake broadcast bus. Hoisted to module scope (it was inside the live-update
 *  describe) so the D-205 #2b scan tests can drive `merge_scan_progress` too. */
const makeSubscribe = () => {
  const listeners = new Map<string, (event: unknown) => void>();
  const subscribe = ((kind: string, listener: (event: unknown) => void) => {
    listeners.set(kind, listener);
    return () => listeners.delete(kind);
  }) as unknown as NonNullable<BootstrapDataRouteOptions['subscribe']>;
  return { subscribe, listeners };
};

const mountRoute = (overrides: {
  savedView?: BootstrapDataRouteOptions['savedView'];
  /** Universal search — opt-in, so the bare rig exercises the unwired notice. */
  collectionSearchAllCaller?: DataCollectionSearchAllCaller;
  universalSearchDebounceMs?: number;
  marketplacePackSearchCaller?: (query: string) => Promise<{
    packs: ReadonlyArray<{ slug: string; name: string; description?: string }>;
  }>;
  sourceListCaller?: WorkEntitySourceListCaller;
  workEntityListCaller?: DataWorkEntityListCaller;
  workEntityGetCaller?: DataWorkEntityGetCaller;
  workEntityUpsertCaller?: DataWorkEntityUpsertCaller;
  taskMarkDoneCaller?: BootstrapDataRouteOptions['taskMarkDoneCaller'];
  workEntityDeleteCaller?: DataWorkEntityDeleteCaller;
  manageRescheduleLinkCaller?: DataManageRescheduleLinkCaller;
  contactListCaller?: DataContactListCaller;
  contactGetCaller?: DataContactGetCaller;
  contactClaimsCaller?: BootstrapDataRouteOptions['contactClaimsCaller'];
  mailCompose?: BootstrapDataRouteOptions['mailCompose'];
  /** D-205 item 3 — the per-source view. Opt-in, so the bare rig renders the detail
   *  page exactly as it did before and "unwired ⇒ no other-sources block" is the
   *  default state under test. */
  contactContributionsCaller?: DataContactContributionsCaller;
  // D-205 #2b — the merge callers are opt-in per test: unwired by DEFAULT so the
  // "no entry point when unwired" invariant is what the bare rig exercises.
  contactMergeListCaller?: DataContactMergeListCaller;
  contactMergeConfirmCaller?: DataContactMergeConfirmCaller;
  contactMergeRejectCaller?: DataContactMergeRejectCaller;
  contactMergeScanNowCaller?: DataContactMergeScanNowCaller;
  // D-205 #2c — opt-in, so the bare rig has NO strip and the no-caller-no-strip
  // invariant is the default state under test.
  contactSourceListCaller?: DataContactSourceListCaller;
  contactImportCandidatesCaller?: DataContactImportCandidatesCaller;
  contactImportPromoteCaller?: DataContactImportPromoteCaller;
  contactImportFilePreviewCaller?: DataContactImportFilePreviewCaller;
  contactImportFileApplyCaller?: DataContactImportFileApplyCaller;
  /** Opt-in clock. Only the #2c strip tests pin it (their copy is relative-time);
   *  leaving the rest on the real clock keeps the existing timeline assertions
   *  exactly as they were. */
  now?: () => number;
  contactUpsertCaller?: DataContactUpsertCaller;
  contactDeleteCaller?: DataContactDeleteCaller;
  /** D-336 slice H — the picker's add; absent, the route offers none. */
  contactCreateByNameCaller?: NonNullable<BootstrapDataRouteOptions['contactCreateByNameCaller']>;
  contactAddEmailCaller?: NonNullable<BootstrapDataRouteOptions['contactAddEmailCaller']>;
  /** D-336 slice R — the Edit form's change of a saved address. */
  contactChangeEmailCaller?: NonNullable<BootstrapDataRouteOptions['contactChangeEmailCaller']>;
  /** D-336 slice R — the contact an address with no row of its own names. */
  contactResolveCaller?: NonNullable<BootstrapDataRouteOptions['contactResolveCaller']>;
  /** D-336 slice P — the Edit form's merge into the contact that has the address. */
  contactMergePairCaller?: NonNullable<BootstrapDataRouteOptions['contactMergePairCaller']>;
  formResponseListCaller?: DataFormResponseListCaller;
  formResponseGetCaller?: DataFormResponseGetCaller;
  formResponseUpdateCaller?: DataFormResponseUpdateCaller;
  formResponseSetStateCaller?: DataFormResponseSetStateCaller;
  formResponseExportCaller?: DataFormResponseExportCaller;
  formResponseDownload?: NonNullable<BootstrapDataRouteOptions['formResponseDownload']>;
  recipeListCaller?: DataRecipeListCaller;
  recipeExecuteCaller?: NonNullable<BootstrapDataRouteOptions['recipeExecuteCaller']>;
  omitRecipeCallers?: boolean;
  timelineCaller?: DataTimelineCaller;
  mirrorSearchCaller?: DataMirrorSearchCaller;
  fileReadCaller?: DataFileReadCaller;
  memoryListCaller?: NonNullable<BootstrapDataRouteOptions['memoryListCaller']>;
  memoryClaimCountsCaller?: NonNullable<BootstrapDataRouteOptions['memoryClaimCountsCaller']>;
  assetAddCaller?: NonNullable<BootstrapDataRouteOptions['assetAddCaller']>;
  memoryGetCaller?: NonNullable<BootstrapDataRouteOptions['memoryGetCaller']>;
  memoryCreateCaller?: NonNullable<BootstrapDataRouteOptions['memoryCreateCaller']>;
  memoryUpdateCaller?: NonNullable<BootstrapDataRouteOptions['memoryUpdateCaller']>;
  memoryDeleteCaller?: NonNullable<BootstrapDataRouteOptions['memoryDeleteCaller']>;
  memoryImportCaller?: NonNullable<BootstrapDataRouteOptions['memoryImportCaller']>;
  memoryRestoreCaller?: NonNullable<BootstrapDataRouteOptions['memoryRestoreCaller']>;
  memoryReplaceCaller?: NonNullable<BootstrapDataRouteOptions['memoryReplaceCaller']>;
  memoryRevokeCaller?: NonNullable<BootstrapDataRouteOptions['memoryRevokeCaller']>;
  memoryUnrevokeCaller?: NonNullable<BootstrapDataRouteOptions['memoryUnrevokeCaller']>;
  memorySavesCaller?: NonNullable<BootstrapDataRouteOptions['memorySavesCaller']>;
  collectionListInstancesCaller?: BootstrapDataRouteOptions['collectionListInstancesCaller'];
  collectionListCaller?: BootstrapDataRouteOptions['collectionListCaller'];
  collectionGetCaller?: BootstrapDataRouteOptions['collectionGetCaller'];
  fileChatCallers?: BootstrapDataRouteOptions['fileChatCallers'];
  filePreviewCallers?: BootstrapDataRouteOptions['filePreviewCallers'];
  initialFilePreview?: true;
  onUseFileInChat?: BootstrapDataRouteOptions['onUseFileInChat'];
  onAskContact?: BootstrapDataRouteOptions['onAskContact'];
  onAskBooking?: BootstrapDataRouteOptions['onAskBooking'];
  onAskCommitment?: BootstrapDataRouteOptions['onAskCommitment'];
  onAskProject?: BootstrapDataRouteOptions['onAskProject'];
  recordChatStatus?: BootstrapDataRouteOptions['recordChatStatus'];
  annotationListCaller?: BootstrapDataRouteOptions['annotationListCaller'];
  linkListCaller?: BootstrapDataRouteOptions['linkListCaller'];
  sharedListCaller?: BootstrapDataRouteOptions['sharedListCaller'];
  /** `null` sends NO `initialTab` at all — the tabless mount the drawer's Data
   *  seat performs. Anything else (including omitting it) pins Contacts; see the
   *  note at the call site. */
  initialTab?: string | null;
  /** D-267 — Today's zero-state capture button. */
  openCreateOverlay?: () => void;
  initialCollectionSlug?: string;
  initialEntityId?: string;
  initialDetailId?: string;
  mailFactCallers?: BootstrapDataRouteOptions['mailFactCallers'];
  onOwnerRecordOpened?: BootstrapDataRouteOptions['onOwnerRecordOpened'];
  reminderCallers?: BootstrapDataRouteOptions['reminderCallers'];
  chatReturn?: BootstrapDataRouteOptions['chatReturn'];
  logsReturn?: BootstrapDataRouteOptions['logsReturn'];
  verificationRelationship?:
    BootstrapDataRouteOptions['verificationRelationship'];
  verifyInitialSourceRecord?: boolean;
  replaceState?: (
    data: unknown,
    unused: string,
    url?: string | URL | null,
  ) => void;
  /** Supplied alongside `replaceState` when a test needs to tell a list→detail PUSH
   *  from an in-page REPLACE. Omitted by default so every existing rig keeps a history
   *  object with no `pushState` — which the route treats as replace-only, exactly as a
   *  sandboxed embedding would. */
  pushState?: (
    data: unknown,
    unused: string,
    url?: string | URL | null,
  ) => void;
  onHashSync?: BootstrapDataRouteOptions['onHashSync'];
  subscribe?: BootstrapDataRouteOptions['subscribe'];
  liveRefreshDebounceMs?: number;
  contactSearchDebounceMs?: number;
  bookingSearchDebounceMs?: number;
  taskSearchDebounceMs?: number;
} = {}) => {
  const doc = makeFakeDocument();
  if (overrides.replaceState !== undefined) {
    (doc as unknown as { defaultView: unknown }).defaultView = {
      history: {
        replaceState: overrides.replaceState,
        ...(overrides.pushState !== undefined
          ? { pushState: overrides.pushState }
          : {}),
      },
    };
  }
  const root = doc.createElement('div');
  const sources = WORK_ENTITY_KINDS.map(sourceRegistration);
  const sourceListCaller =
    overrides.sourceListCaller
    ?? vi.fn<WorkEntitySourceListCaller>(async () => ({
      sources,
      defaults_by_kind: { task: 'recued.task' },
    }));
  const workEntityListCaller =
    overrides.workEntityListCaller
    ?? vi.fn<DataWorkEntityListCaller>(async () => ({
      entities: [taskEntity()],
      total: 1,
    }));
  const workEntityGetCaller =
    overrides.workEntityGetCaller
    ?? vi.fn<DataWorkEntityGetCaller>(async () => ({
      entity: taskEntity(),
    }));
  const workEntityUpsertCaller =
    overrides.workEntityUpsertCaller
    ?? vi.fn<DataWorkEntityUpsertCaller>(async (args) => {
      if (args.kind === 'task') {
        const { kind: _kind, ...input } = args;
        const clearDue = 'clear_due_at' in input && input.clear_due_at === true;
        if ('clear_due_at' in input) delete input.clear_due_at;
        if (!('id' in input)) {
          // A new task's event deadline is only a request: the saved task's carries the
          // server's status, which this echo does not invent.
          const { event_deadline: _eventDeadline, ...fields } = input;
          return { entity: taskEntity(fields) };
        }
        return { entity: taskEntity({ ...input, ...(clearDue ? { due_at: undefined } : {}) }) };
      }
      return { entity: taskEntity() };
    });
  const workEntityDeleteCaller =
    overrides.workEntityDeleteCaller
    ?? vi.fn<DataWorkEntityDeleteCaller>(async (args) => ({
      ok: true,
      id: args.id,
      tombstoned: true,
    }));
  const contactListCaller =
    overrides.contactListCaller
    ?? vi.fn<DataContactListCaller>(async ({ query }) => {
      const contact = contactRecord();
      const contacts = !query || [contact.name, contact.email, contact.phone, contact.company]
        .some(value => value?.toLowerCase().includes(query.toLowerCase())) ? [contact] : [];
      return { contacts, total: contacts.length };
    });
  const contactGetCaller =
    overrides.contactGetCaller
    ?? vi.fn<DataContactGetCaller>(async () => ({
      contact: contactRecord(),
    }));
  const contactUpsertCaller =
    overrides.contactUpsertCaller
    ?? vi.fn<DataContactUpsertCaller>(async (args) => ({
      contact: contactRecord({
        email: args.email,
        name: args.name,
        phone: args.phone,
        company: args.company,
      }),
    }));
  const contactDeleteCaller =
    overrides.contactDeleteCaller
    ?? vi.fn<DataContactDeleteCaller>(async () => ({
      ok: true,
      deleted: true,
    }));
  const formResponseListCaller =
    overrides.formResponseListCaller
    ?? vi.fn<DataFormResponseListCaller>(async () => ({
      responses: [formResponseListItem()],
    }));
  const formResponseGetCaller =
    overrides.formResponseGetCaller
    ?? vi.fn<DataFormResponseGetCaller>(async (args) => ({
      response: args.submission_id === 'missing' ? null : formResponse({
        _id: args.submission_id,
        submission_id: args.submission_id,
      }),
    }));
  const formResponseUpdateCaller =
    overrides.formResponseUpdateCaller
    ?? vi.fn<DataFormResponseUpdateCaller>(async (args) => ({
      response: formResponse({
        _id: args.submission_id,
        submission_id: args.submission_id,
        values: args.values,
        visitor: args.visitor,
        updated_at: NOW + 1,
      }),
    }));
  const formResponseSetStateCaller =
    overrides.formResponseSetStateCaller
    ?? vi.fn<DataFormResponseSetStateCaller>(async (args) => ({
      response: formResponse({
        _id: args.submission_id,
        submission_id: args.submission_id,
        lifecycle_state: args.lifecycle_state,
        state_changed_at: NOW + 2,
      }),
    }));
  const formResponseExportCaller =
    overrides.formResponseExportCaller
    ?? vi.fn<DataFormResponseExportCaller>(async (args) => ({
      filename: `form-responses.${args.format}`,
      mime_type: args.format === 'json' ? 'application/json' : 'text/csv',
      content: args.format === 'json' ? '[]' : '"submission_id"',
      record_count: 0,
    }));
  const formResponseDownload =
    overrides.formResponseDownload ?? vi.fn();
  const recipeListCaller =
    overrides.recipeListCaller
    ?? vi.fn<DataRecipeListCaller>(async () => ({
      recipes: [formResponseAutomationEntry()],
    }));
  const recipeExecuteCaller =
    overrides.recipeExecuteCaller
    ?? vi.fn<NonNullable<BootstrapDataRouteOptions['recipeExecuteCaller']>>(
      async (args) => executeResponse(args.recipe_id),
    );
  const timelineCaller =
    overrides.timelineCaller
    ?? vi.fn<DataTimelineCaller>(async () => timelineResponse());
  const mirrorSearchCaller =
    overrides.mirrorSearchCaller
    ?? vi.fn<DataMirrorSearchCaller>(async () => ({
      results: [
        { entity_id: 'mail:mail:abc', label: 'Q3 proposal', sublabel: 'sam@acme.test' },
      ],
    }));

  const route = bootstrapDataRoute({
    root: root as unknown as HTMLElement,
    document: doc as unknown as Document,
    workEntitySourceListCaller: sourceListCaller,
    workEntityListCaller,
    workEntityGetCaller,
    workEntityUpsertCaller,
    ...(overrides.taskMarkDoneCaller !== undefined
      ? { taskMarkDoneCaller: overrides.taskMarkDoneCaller } : {}),
    workEntityDeleteCaller,
    ...(overrides.manageRescheduleLinkCaller !== undefined
      ? { manageRescheduleLinkCaller: overrides.manageRescheduleLinkCaller }
      : {}),
    contactListCaller,
    contactGetCaller,
    ...(overrides.contactContributionsCaller !== undefined
      ? { contactContributionsCaller: overrides.contactContributionsCaller }
      : {}),
    ...(overrides.contactClaimsCaller !== undefined
      ? { contactClaimsCaller: overrides.contactClaimsCaller }
      : {}),
    contactUpsertCaller,
    contactDeleteCaller,
    ...(overrides.mailCompose !== undefined ? { mailCompose: overrides.mailCompose } : {}),
    formResponseListCaller,
    formResponseGetCaller,
    formResponseUpdateCaller,
    formResponseSetStateCaller,
    formResponseExportCaller,
    formResponseDownload,
    ...(overrides.omitRecipeCallers === true
      ? {}
      : { recipeListCaller, recipeExecuteCaller }),
    timelineCaller,
    // `mirrorSearchCaller` still backs the run-modal file_ref picker
    // (`fileRefSearch`) + the recipe file-ref picker; the mirror-TAB timeline
    // picker it once fed was retired once mail/calendar/files moved to the
    // collection explorer.
    mirrorSearchCaller,
    ...(overrides.contactCreateByNameCaller !== undefined
      ? { contactCreateByNameCaller: overrides.contactCreateByNameCaller }
      : {}),
    ...(overrides.contactAddEmailCaller !== undefined
      ? { contactAddEmailCaller: overrides.contactAddEmailCaller }
      : {}),
    ...(overrides.contactChangeEmailCaller !== undefined
      ? { contactChangeEmailCaller: overrides.contactChangeEmailCaller }
      : {}),
    ...(overrides.contactResolveCaller !== undefined
      ? { contactResolveCaller: overrides.contactResolveCaller }
      : {}),
    ...(overrides.contactMergePairCaller !== undefined
      ? { contactMergePairCaller: overrides.contactMergePairCaller }
      : {}),
    ...(overrides.memoryListCaller !== undefined
      ? { memoryListCaller: overrides.memoryListCaller }
      : {}),
    ...(overrides.memoryClaimCountsCaller !== undefined
      ? { memoryClaimCountsCaller: overrides.memoryClaimCountsCaller }
      : {}),
    ...(overrides.assetAddCaller !== undefined
      ? { assetAddCaller: overrides.assetAddCaller }
      : {}),
    ...(overrides.memoryGetCaller !== undefined
      ? { memoryGetCaller: overrides.memoryGetCaller }
      : {}),
    ...(overrides.memoryCreateCaller !== undefined
      ? { memoryCreateCaller: overrides.memoryCreateCaller }
      : {}),
    ...(overrides.memoryUpdateCaller !== undefined
      ? { memoryUpdateCaller: overrides.memoryUpdateCaller }
      : {}),
    ...(overrides.memoryDeleteCaller !== undefined
      ? { memoryDeleteCaller: overrides.memoryDeleteCaller }
      : {}),
    ...(overrides.memoryImportCaller !== undefined
      ? { memoryImportCaller: overrides.memoryImportCaller }
      : {}),
    ...(overrides.memoryRestoreCaller !== undefined
      ? { memoryRestoreCaller: overrides.memoryRestoreCaller }
      : {}),
    ...(overrides.memoryReplaceCaller !== undefined
      ? { memoryReplaceCaller: overrides.memoryReplaceCaller }
      : {}),
    ...(overrides.memoryRevokeCaller !== undefined
      ? { memoryRevokeCaller: overrides.memoryRevokeCaller }
      : {}),
    ...(overrides.memorySavesCaller !== undefined
      ? { memorySavesCaller: overrides.memorySavesCaller }
      : {}),
    ...(overrides.memoryUnrevokeCaller !== undefined
      ? { memoryUnrevokeCaller: overrides.memoryUnrevokeCaller }
      : {}),
    ...(overrides.collectionListInstancesCaller !== undefined
      ? { collectionListInstancesCaller: overrides.collectionListInstancesCaller }
      : {}),
    ...(overrides.collectionListCaller !== undefined
      ? { collectionListCaller: overrides.collectionListCaller }
      : {}),
    ...(overrides.collectionGetCaller !== undefined
      ? { collectionGetCaller: overrides.collectionGetCaller }
      : {}),
    ...(overrides.filePreviewCallers !== undefined ? { filePreviewCallers: overrides.filePreviewCallers } : {}),
    ...(overrides.initialFilePreview !== undefined ? { initialFilePreview: overrides.initialFilePreview } : {}),
    ...(overrides.annotationListCaller !== undefined
      ? { annotationListCaller: overrides.annotationListCaller }
      : {}),
    ...(overrides.linkListCaller !== undefined
      ? { linkListCaller: overrides.linkListCaller }
      : {}),
    ...(overrides.sharedListCaller !== undefined
      ? { sharedListCaller: overrides.sharedListCaller }
      : {}),
    ...(overrides.fileReadCaller !== undefined ? { fileReadCaller: overrides.fileReadCaller } : {}),
    ...(overrides.fileChatCallers !== undefined ? { fileChatCallers: overrides.fileChatCallers } : {}),
    ...(overrides.onUseFileInChat !== undefined ? { onUseFileInChat: overrides.onUseFileInChat } : {}),
    ...(overrides.onAskContact !== undefined ? { onAskContact: overrides.onAskContact } : {}),
    ...(overrides.onAskBooking !== undefined ? { onAskBooking: overrides.onAskBooking } : {}),
    ...(overrides.onAskCommitment !== undefined ? { onAskCommitment: overrides.onAskCommitment } : {}),
    ...(overrides.onAskProject !== undefined ? { onAskProject: overrides.onAskProject } : {}),
    ...(overrides.recordChatStatus !== undefined ? { recordChatStatus: overrides.recordChatStatus } : {}),
    // ⚠ D-267 moved the ROUTE's bare-mount default from Contacts to Today. This
    // rig keeps pinning Contacts because ~44 cases below are about contacts,
    // import, and dialogs — not about which tab a tabless mount lands on. The
    // route's real default is asserted separately, by a mount that does NOT go
    // through this rig, so pinning it here cannot mask a regression in it.
    ...(overrides.initialTab === null
      ? {}
      : { initialTab: overrides.initialTab ?? 'contact' }),
    ...(overrides.savedView !== undefined ? { savedView: overrides.savedView } : {}),
    ...(overrides.openCreateOverlay !== undefined
      ? { openCreateOverlay: overrides.openCreateOverlay }
      : {}),
    ...(overrides.timelineCaller !== undefined
      ? { timelineCaller: overrides.timelineCaller }
      : {}),
    ...(overrides.initialCollectionSlug !== undefined
      ? { initialCollectionSlug: overrides.initialCollectionSlug }
      : {}),
    ...(overrides.initialEntityId !== undefined
      ? { initialEntityId: overrides.initialEntityId }
      : {}),
    ...(overrides.initialDetailId !== undefined
      ? { initialDetailId: overrides.initialDetailId }
      : {}),
    ...(overrides.mailFactCallers !== undefined
      ? { mailFactCallers: overrides.mailFactCallers }
      : {}),
    ...(overrides.onOwnerRecordOpened !== undefined
      ? { onOwnerRecordOpened: overrides.onOwnerRecordOpened }
      : {}),
    ...(overrides.reminderCallers !== undefined
      ? { reminderCallers: overrides.reminderCallers }
      : {}),
    ...(overrides.chatReturn !== undefined
      ? { chatReturn: overrides.chatReturn }
      : {}),
    ...(overrides.logsReturn !== undefined
      ? { logsReturn: overrides.logsReturn }
      : {}),
    ...(overrides.verificationRelationship !== undefined
      ? {
          verificationRelationship:
            overrides.verificationRelationship,
        }
      : {}),
    ...(overrides.verifyInitialSourceRecord === true
      ? { verifyInitialSourceRecord: true }
      : {}),
    ...(overrides.onHashSync !== undefined
      ? { onHashSync: overrides.onHashSync }
      : {}),
    ...(overrides.subscribe !== undefined ? { subscribe: overrides.subscribe } : {}),
    ...(overrides.liveRefreshDebounceMs !== undefined
      ? { liveRefreshDebounceMs: overrides.liveRefreshDebounceMs }
      : {}),
    contactSearchDebounceMs: overrides.contactSearchDebounceMs ?? 0,
    bookingSearchDebounceMs: overrides.bookingSearchDebounceMs ?? 0,
    taskSearchDebounceMs: overrides.taskSearchDebounceMs ?? 0,
    // D-205 #2b — opt-in, so the bare rig has NO merge callers and the
    // no-entry-point-when-unwired invariant is the default state under test.
    ...(overrides.contactMergeListCaller !== undefined
      ? { contactMergeListCaller: overrides.contactMergeListCaller }
      : {}),
    ...(overrides.contactMergeConfirmCaller !== undefined
      ? { contactMergeConfirmCaller: overrides.contactMergeConfirmCaller }
      : {}),
    ...(overrides.contactMergeRejectCaller !== undefined
      ? { contactMergeRejectCaller: overrides.contactMergeRejectCaller }
      : {}),
    ...(overrides.contactMergeScanNowCaller !== undefined
      ? { contactMergeScanNowCaller: overrides.contactMergeScanNowCaller }
      : {}),
    ...(overrides.contactSourceListCaller !== undefined
      ? { contactSourceListCaller: overrides.contactSourceListCaller }
      : {}),
    ...(overrides.contactImportCandidatesCaller !== undefined
      ? { contactImportCandidatesCaller: overrides.contactImportCandidatesCaller }
      : {}),
    ...(overrides.contactImportPromoteCaller !== undefined
      ? { contactImportPromoteCaller: overrides.contactImportPromoteCaller }
      : {}),
    ...(overrides.contactImportFilePreviewCaller !== undefined
      ? { contactImportFilePreviewCaller: overrides.contactImportFilePreviewCaller }
      : {}),
    ...(overrides.contactImportFileApplyCaller !== undefined
      ? { contactImportFileApplyCaller: overrides.contactImportFileApplyCaller }
      : {}),
    ...(overrides.now !== undefined ? { now: overrides.now } : {}),
    ...(overrides.collectionSearchAllCaller !== undefined
      ? { collectionSearchAllCaller: overrides.collectionSearchAllCaller }
      : {}),
    ...(overrides.universalSearchDebounceMs !== undefined
      ? { universalSearchDebounceMs: overrides.universalSearchDebounceMs }
      : {}),
    ...(overrides.marketplacePackSearchCaller !== undefined
      ? { marketplacePackSearchCaller: overrides.marketplacePackSearchCaller }
      : {}),
  });

  return {
    doc,
    root,
    route,
    sourceListCaller,
    workEntityListCaller,
    workEntityGetCaller,
    workEntityUpsertCaller,
    workEntityDeleteCaller,
    contactListCaller,
    contactGetCaller,
    ...(overrides.contactContributionsCaller !== undefined
      ? { contactContributionsCaller: overrides.contactContributionsCaller }
      : {}),
    contactUpsertCaller,
    contactDeleteCaller,
    formResponseListCaller,
    formResponseGetCaller,
    formResponseUpdateCaller,
    formResponseSetStateCaller,
    formResponseExportCaller,
    formResponseDownload,
    recipeListCaller,
    recipeExecuteCaller,
    timelineCaller,
    mirrorSearchCaller,
  };
};

// ⛔ `Today route refresh ownership` MOVED to
// `apps/webclient/src/today/__tests__/today-route.test.ts` (D-290). Today is
// its own `#today` route; the Data route no longer hosts it, so the three
// read-ownership tests now drive the surface that actually owns the read.

describe('Contact email refresh ownership', () => {
  it('retires the pending open on refresh and keeps its late answer from disturbing a newer attempt', async () => {
    type Surface = ReturnType<typeof mailMessageSurface.createMailMessageSurface>;
    type Request = Parameters<Surface['openCreate']>[0];
    type Result = Awaited<ReturnType<Surface['openCreate']>>;
    const deferred = () => {
      let resolve!: (result: Result) => void;
      const promise = new Promise<Result>(done => { resolve = done; });
      return { promise, resolve };
    };
    const older = deferred(), newer = deferred();
    const requests: Request[] = [];
    const open = vi.fn((request: Request): Promise<Result> => {
      requests.push(request);
      return requests.length === 1 ? older.promise : requests.length === 2 ? newer.promise : Promise.resolve({ opened: false });
    });
    const create = mailMessageSurface.createMailMessageSurface;
    const factory = vi.spyOn(mailMessageSurface, 'createMailMessageSurface').mockImplementation(options => ({
      ...create(options), openCreate: open,
    }));
    let rig: ReturnType<typeof mountRoute> | undefined;
    try {
      rig = mountRoute({ contactGetCaller: async ({ email }) => ({ contact: contactRecord({ email }) }),
        mailCompose: { listMailInstances: async () => ({ instances: [] }), runExecute: async () => ({ success: true }) } });
      await rig.route.whenLoaded();
      await rig.route.openContactDetail('sam@example.com');
      const click = () => emitClick(rig!.root.children[0]!, 'contact-email', { 'data-contact-email': 'sam@example.com' });
      click();
      expect(open).toHaveBeenCalledTimes(1);
      expect(requests[0]!.isCurrent()).toBe(true);
      rig.route.refresh();
      await rig.route.whenLoaded();
      expect(requests[0]!.isCurrent()).toBe(false);
      click();
      expect(open).toHaveBeenCalledTimes(2);
      expect(requests[1]!.isCurrent()).toBe(true);
      older.resolve({ opened: false, error: 'Retired mailbox failure' });
      await older.promise; await Promise.resolve();
      click();
      expect(open).toHaveBeenCalledTimes(2);
      expect(requests[1]!.isCurrent()).toBe(true);
      newer.resolve({ opened: false, error: 'Current mailbox failure' });
      await newer.promise; await Promise.resolve();
      click();
      expect(open).toHaveBeenCalledTimes(3);
    } finally {
      rig?.route.dispose(); factory.mockRestore();
    }
  });
});

describe('Task editor completion', () => {
  type OwnerTask = Extract<WorkEntity, { _kind: 'task' }>;
  const task = (overrides: Partial<OwnerTask> = {}): OwnerTask => taskEntity(overrides) as OwnerTask;
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((finish) => { resolve = finish; });
    return { promise, resolve };
  };
  const mountTask = () => {
    let current = task({ body: 'Private delivery note', source_extension_blob: { quote_signoff_id: 'accepted-1' } });
    const get = vi.fn<DataWorkEntityGetCaller>(async () => ({ entity: current }));
    const list = vi.fn<DataWorkEntityListCaller>(async () => ({ entities: [current], total: 1 }));
    const sourceListCaller = vi.fn<WorkEntitySourceListCaller>(async () => ({ sources: [sourceRegistration('task')] }));
    const markDone = vi.fn<NonNullable<BootstrapDataRouteOptions['taskMarkDoneCaller']>>(async ({ done }) => {
      if (current.done !== done) current = { ...current, done, updated_at: current.updated_at + 1,
        completed_at: done ? 1234 : undefined };
      return { entity: current };
    });
    const rig = mountRoute({ initialTab: 'task', workEntityGetCaller: get,
      workEntityListCaller: list, sourceListCaller, taskMarkDoneCaller: markDone });
    return { ...rig, get, list, markDone, sourceListCaller, current: () => current,
      replace: (value: OwnerTask) => { current = value; },
      html: () => rig.root.children[0]!.innerHTML,
      click: (action: string) => emitClick(rig.root.children[0]!, action),
      open: async (intent: 'read' | 'edit' = 'read') => { await rig.route.whenLoaded(); await rig.route.openEditWorkEntityDialog('task', current.id, intent); } };
  };

  it('completes and reopens an undated task through the lifecycle RPC without replaying its details', async () => {
    const h = mountTask(); await h.open();
    const original = structuredClone(h.current());
    expect(h.html()).toContain('Task unfinished.');
    expect(h.html()).not.toContain('id="form-renderer-done"');
    expect(h.html()).not.toContain('id="form-renderer-completed_at"');
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    expect(h.markDone).toHaveBeenLastCalledWith({ id: original.id, done: true });
    expect(h.current()).toEqual({ ...original, done: true, updated_at: original.updated_at + 1, completed_at: 1234 });
    expect(h.html()).toContain('Task completed.');
    expect(h.html()).toContain('data-action="reopen-work-entity-task"');
    expect(h.route.hasInFlightWork()).toBe(false);
    h.click('reopen-work-entity-task'); await h.route.whenLoaded();
    expect(h.markDone).toHaveBeenLastCalledWith({ id: original.id, done: false });
    expect(h.current()).toEqual({ ...original, updated_at: original.updated_at + 2, completed_at: undefined });
    expect(h.html()).toContain('Task reopened.');
    expect(h.workEntityUpsertCaller).not.toHaveBeenCalled();
    expect(h.workEntityDeleteCaller).not.toHaveBeenCalled();
    h.route.dispose();
  });

  it('keeps unsaved edits intact and refuses completion until they are saved or discarded', async () => {
    const h = mountTask(); await h.open('edit');
    const original = { ...h.route.workEntityState().dialog!.values };
    h.route.setWorkEntityDialogValues({ ...original, body: 'Unfinished draft' });
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    expect(h.markDone).not.toHaveBeenCalled();
    expect(h.html()).toContain('Save or discard your edits');
    expect(h.route.workEntityState().dialog!.values.body).toBe('Unfinished draft');
    expect(h.current().body).toBe('Private delivery note');
    h.route.setWorkEntityDialogValues(original);
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    expect(h.current().done).toBe(true);
    expect(h.current().body).toBe('Private delivery note');
    h.route.dispose();
  });

  it.each([
    ['missing', null],
    ['wrong kind', { ...task(), _kind: 'note' } as unknown as WorkEntity],
    ['wrong ID', task({ id: 'replacement' })],
    ['different source', task({ source_id: 'new-source' })],
    ['different source record', task({ source_record_id: 'replacement' })],
    ['recreated', task({ created_at: 999 })],
    ['stale', task({ sync_state: 'stale_unreachable' })],
    ['tombstoned', task({ sync_state: 'tombstoned' })],
    ['deleted', task({ deleted_at: 99 })],
  ] as const)('rereads and refuses a %s task before dispatching completion', async (_name, entity) => {
    const h = mountTask(); await h.open('edit');
    h.get.mockResolvedValueOnce({ entity });
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    expect(h.markDone).not.toHaveBeenCalled();
    expect(h.html()).toContain('This task cannot be changed here now');
    expect(h.route.workEntityState().dialog!.submitting).not.toBe(true);
    expect(h.route.hasInFlightWork()).toBe(false);
    h.route.dispose();
  });

  it.each([
    ['missing', []],
    ['read only', [{ ...sourceRegistration('task'), write_capable: false }]],
    ['read through', [{ ...sourceRegistration('task'), sync_posture: 'read_through' }]],
    ['wrong kind', [{ ...sourceRegistration('task'), top_tier_kind: 'note' }]],
  ] as const)('rereads and refuses a %s source before dispatching completion', async (_name, sources) => {
    const h = mountTask(); await h.open('edit');
    h.sourceListCaller.mockResolvedValueOnce({ sources });
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    expect(h.markDone).not.toHaveBeenCalled();
    expect(h.html()).toContain('This task cannot be changed here now');
    h.route.dispose();
  });

  it('retains the unfinished status and reports a failed write', async () => {
    const h = mountTask(); await h.open();
    h.markDone.mockRejectedValueOnce(new Error('Source unavailable'));
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    expect(h.html()).toContain('Source unavailable');
    expect(h.html()).toContain('Task unfinished.');
    expect(h.html()).not.toContain('Task completed.');
    expect(h.current().done).toBe(false);
    expect(h.route.hasInFlightWork()).toBe(false);
    h.route.dispose();
  });

  it('refuses a current task whose earlier source write is still pending', async () => {
    const h = mountTask(); await h.open();
    h.get.mockResolvedValueOnce({ entity: task({ pending_write: {
      staged_at: 1, operation: 'update', dirty_fields: ['body'], state: 'awaiting_verify',
    } }) });
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    expect(h.markDone).not.toHaveBeenCalled();
    expect(h.html()).toContain('change waiting for its source');
    expect(h.html()).not.toContain('Task completed.');
    h.route.dispose();
  });

  it('does not report a pending source acknowledgement as completed work', async () => {
    const h = mountTask(); await h.open();
    h.markDone.mockResolvedValueOnce({ entity: task({ done: true, pending_write: {
      staged_at: 1, operation: 'complete', dirty_fields: ['done', 'completed_at'], state: 'awaiting_verify',
    } }) });
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    expect(h.html()).toContain('source has not confirmed it yet');
    expect(h.html()).not.toContain('Task completed.');
    expect(h.route.hasInFlightWork()).toBe(false);
    h.route.dispose();
  });

  it('shows pending source confirmation when such a task is opened again', async () => {
    const h = mountTask();
    h.get.mockResolvedValueOnce({ entity: task({ done: true, pending_write: {
      staged_at: 1, operation: 'complete', dirty_fields: ['done'], state: 'awaiting_verify',
    } }) });
    await h.open();
    expect(h.html()).toContain('A task change is waiting for source confirmation.');
    expect(h.html()).not.toContain('Task complete.');
    expect(h.html()).not.toContain('data-action="reopen-work-entity-task"');
    h.route.dispose();
  });

  it('retries the chosen completion after a lost response without toggling the fresh completed task back', async () => {
    const h = mountTask(); await h.open();
    h.markDone.mockImplementationOnce(async () => {
      h.replace({ ...h.current(), done: true, completed_at: 1234, updated_at: 3 });
      throw new Error('Response lost');
    });
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    expect(h.html()).toContain('Response lost');
    const recorded = structuredClone(h.current());
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    expect(h.markDone).toHaveBeenCalledTimes(2);
    expect(h.markDone).toHaveBeenLastCalledWith({ id: 'task-1', done: true });
    expect(h.current()).toEqual(recorded);
    expect(h.html()).toContain('Task completed.');
    h.route.dispose();
  });

  it('reports a failed current read without dispatching any task change', async () => {
    const h = mountTask(); await h.open();
    h.get.mockRejectedValueOnce(new Error('Task read failed'));
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    expect(h.markDone).not.toHaveBeenCalled();
    expect(h.html()).toContain('Task read failed');
    expect(h.route.hasInFlightWork()).toBe(false);
    h.route.dispose();
  });

  it.each([
    ['wrong completion', task()],
    ['wrong ID', task({ id: 'replacement', done: true })],
    ['different source', task({ source_id: 'replacement', done: true })],
    ['recreated', task({ created_at: 999, done: true })],
    ['deleted', task({ done: true, deleted_at: 99 })],
  ] as const)('does not claim success for a %s response', async (_name, entity) => {
    const h = mountTask(); await h.open();
    h.markDone.mockResolvedValueOnce({ entity });
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    expect(h.html()).toContain('The server did not confirm the change');
    expect(h.html()).not.toContain('Task completed.');
    expect(h.route.hasInFlightWork()).toBe(false);
    h.route.dispose();
  });

  it('blocks duplicate completion, Save and dismissal while its write is in flight', async () => {
    const h = mountTask(); await h.open();
    const write = deferred<{ entity: OwnerTask }>();
    h.markDone.mockImplementationOnce(() => write.promise);
    h.click('complete-work-entity-task');
    const operation = h.route.whenLoaded();
    await vi.waitFor(() => expect(h.markDone).toHaveBeenCalledTimes(1));
    h.click('complete-work-entity-task'); h.click('submit-work-entity-dialog'); h.click('close-work-entity-dialog');
    expect(h.markDone).toHaveBeenCalledTimes(1);
    expect(h.workEntityUpsertCaller).not.toHaveBeenCalled();
    expect(h.route.workEntityState().dialog?.entity_id).toBe('task-1');
    expect(h.html()).toContain('Completing…');
    expect(h.route.hasInFlightWork()).toBe(true);
    write.resolve({ entity: task({ ...h.current(), done: true, completed_at: 1234 }) });
    await operation;
    expect(h.html()).toContain('Task completed.');
    expect(h.route.hasInFlightWork()).toBe(false);
    h.route.dispose();
  });

  it('drops a pending current read after another task editor replaces it', async () => {
    const h = mountTask(); await h.open();
    const read = deferred<{ entity: WorkEntity | null }>();
    h.get.mockImplementationOnce(() => read.promise);
    h.click('complete-work-entity-task'); const operation = h.route.whenLoaded();
    h.replace(task({ id: 'task-2', title: 'Different work' }));
    await h.route.openEditWorkEntityDialog('task', 'task-2');
    read.resolve({ entity: task() }); await operation;
    expect(h.markDone).not.toHaveBeenCalled();
    expect(h.route.workEntityState().dialog?.entity_id).toBe('task-2');
    expect(h.html()).not.toContain('Task completed.');
    expect(h.route.hasInFlightWork()).toBe(false);
    h.route.dispose();
  });

  it('cannot apply a delayed write result to a different task editor', async () => {
    const h = mountTask(); await h.open();
    const write = deferred<{ entity: OwnerTask }>();
    h.markDone.mockImplementationOnce(() => write.promise);
    h.click('complete-work-entity-task'); const operation = h.route.whenLoaded();
    await vi.waitFor(() => expect(h.markDone).toHaveBeenCalledTimes(1));
    h.replace(task({ id: 'task-2', title: 'Different work' }));
    await h.route.openEditWorkEntityDialog('task', 'task-2');
    write.resolve({ entity: task({ done: true }) }); await operation;
    expect(h.route.workEntityState().dialog?.entity_id).toBe('task-2');
    expect(h.html()).toContain('Task unfinished.');
    expect(h.html()).not.toContain('Task completed.');
    expect(h.route.hasInFlightWork()).toBe(false);
    h.route.dispose();
  });

  it('drops a pending read after disposal without starting a write', async () => {
    const h = mountTask(); await h.open();
    const read = deferred<{ entity: WorkEntity | null }>();
    h.get.mockImplementationOnce(() => read.promise);
    h.click('complete-work-entity-task'); const operation = h.route.whenLoaded();
    h.route.dispose(); read.resolve({ entity: task() }); await operation;
    expect(h.markDone).not.toHaveBeenCalled();
  });

  it('retires an older list read so it cannot restore the unfinished row', async () => {
    const h = mountTask(); await h.open();
    const old = deferred<Awaited<ReturnType<DataWorkEntityListCaller>>>();
    h.list.mockImplementationOnce(() => old.promise);
    h.route.refresh(); const older = h.route.whenLoaded();
    await vi.waitFor(() => expect(h.list).toHaveBeenCalledTimes(2));
    h.click('complete-work-entity-task'); await h.route.whenLoaded();
    old.resolve({ entities: [task()], total: 1 }); await older;
    expect(h.route.workEntities()[0]).toMatchObject({ done: true });
    expect(h.html()).toContain('Task completed.');
    h.route.dispose();
  });

  it('keeps create-mode completion fields and hides lifecycle actions when unwired', async () => {
    const rig = mountRoute({ initialTab: 'task' }); await rig.route.whenLoaded();
    await rig.route.openEditWorkEntityDialog('task', 'task-1');
    expect(rig.root.children[0]!.innerHTML).toContain('Task unfinished.');
    expect(rig.root.children[0]!.innerHTML).not.toContain('data-action="complete-work-entity-task"');
    rig.route.openCreateWorkEntityDialog();
    expect(rig.root.children[0]!.innerHTML).toContain('id="form-renderer-done"');
    expect(rig.root.children[0]!.innerHTML).toContain('id="form-renderer-completed_at"');
    expect(rig.root.children[0]!.innerHTML).not.toContain('data-task-completion-status');
    rig.route.dispose();
  });
});

describe('saved Data view hydration', () => {
  const saved = (definition: NonNullable<BootstrapDataRouteOptions['savedView']>['definition']) => ({
    id: 'view_00000000-0000-4000-8000-000000000001', name: 'My view', definition,
    revision: 1, created_at: 1, updated_at: 1,
  });

  it('keeps recovery pending until the refreshed Data read settles and reports its result', async () => {
    const doc = makeFakeDocument();
    let finish!: () => void;
    const contactListCaller = vi.fn<DataContactListCaller>()
      .mockResolvedValueOnce({ contacts: [], total: 0 })
      .mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ contacts: [], total: 0 }); }))
      .mockRejectedValueOnce(new Error('Contacts unavailable'));
    const route = bootstrapSavedDataRoute({
      root: makeFakeEl('div') as unknown as HTMLElement, document: doc as unknown as Document,
      initialTab: 'contact', contactListCaller,
      savedViews: {
        list: async () => ({ views: [] }), get: async () => ({ view: null }),
        create: async () => { throw new Error('Unexpected write'); },
        update: async () => { throw new Error('Unexpected write'); },
        rename: async () => { throw new Error('Unexpected write'); },
        delete: async () => { throw new Error('Unexpected write'); },
      },
    });
    await route.whenLoaded();
    route.refresh();
    let settled = false;
    const check = reconcileRecoveryContext(route).then((result) => { settled = true; return result; });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(contactListCaller).toHaveBeenCalledTimes(2);
    expect(settled).toBe(false);
    finish();
    expect(await check).toBe('current');
    route.refresh();
    expect(await reconcileRecoveryContext(route)).toBe('unavailable');
    route.dispose();
  });

  it('applies a saved contact query to the first read and fetches current rows again on refresh', async () => {
    const rig = mountRoute({ initialTab: 'contact', savedView: saved({ tab: 'contact', query: 'Sam' }) });
    await rig.route.whenLoaded();
    expect(rig.contactListCaller).toHaveBeenCalledWith({ limit: 100, query: 'Sam', with_rollups: true });
    expect(rig.route.currentView()).toEqual({ tab: 'contact', query: 'Sam' });
    rig.route.refresh();
    await rig.route.whenLoaded();
    expect(rig.contactListCaller).toHaveBeenCalledTimes(2);
    expect(rig.contactListCaller).toHaveBeenLastCalledWith({ limit: 100, query: 'Sam', with_rollups: true });
    rig.route.dispose();
  });

  it('runs a saved universal search without requiring another keystroke', async () => {
    const search = vi.fn<DataCollectionSearchAllCaller>(async () => ({ groups: [] }));
    const rig = mountRoute({ initialTab: 'search', savedView: saved({ tab: 'search', query: 'Acme' }), collectionSearchAllCaller: search });
    await rig.route.whenLoaded();
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ query: 'Acme' }));
    expect(rig.route.currentView()).toEqual({ tab: 'search', query: 'Acme' });
    rig.route.dispose();
  });

  it('restores booking Source, text, and lifecycle together before pagination', async () => {
    const definition = { tab: 'booking', query: 'Acme', source_id: 'recued.booking', booking_lifecycle: 'confirmed' } as const;
    const rig = mountRoute({ initialTab: 'booking', savedView: saved(definition) });
    await rig.route.whenLoaded();
    expect(rig.workEntityListCaller).toHaveBeenCalledWith({ kind: 'booking', limit: 100,
      source_id: 'recued.booking', search: 'Acme', booking_lifecycle_states: ['confirmed'] });
    expect(rig.route.currentView()).toEqual(definition);
    rig.route.dispose();
  });

  it('does not broaden a disconnected work Source into All Sources', async () => {
    const definition = { tab: 'task', query: 'Call', source_id: 'disconnected', booking_lifecycle: 'all' } as const;
    const rig = mountRoute({ initialTab: 'task', savedView: saved(definition) });
    await rig.route.whenLoaded();
    expect(rig.workEntityListCaller).not.toHaveBeenCalled();
    expect(rig.route.getLoadErrors().work_entities).toContain('is gone');
    expect(rig.route.currentView()).toEqual(definition);
    rig.route.dispose();
  });

  it('keeps a saved task date window across pages and recalculates it on tomorrow’s refresh', async () => {
    const definition = { tab: 'task', query: 'invoice', source_id: 'recued.task', booking_lifecycle: 'all',
      task_filters: { completion: 'open', due: 'today', sort: 'due_asc' } } as const;
    let now = new Date(2026, 8, 7, 23, 59).getTime();
    const start = new Date(2026, 8, 7).getTime();
    const tomorrow = new Date(2026, 8, 8).getTime();
    const workEntityListCaller = vi.fn<DataWorkEntityListCaller>(async (args) => ({
      entities: [taskEntity({ id: `page-${args.offset ?? 0}` })], total: 3,
    }));
    const rig = mountRoute({ initialTab: 'task', savedView: saved(definition), workEntityListCaller, now: () => now });
    await rig.route.whenLoaded();
    const expected = { kind: 'task', source_id: 'recued.task', search: 'invoice', limit: 100,
      task_filter: { completion: 'open', sort: 'due_asc', due: { kind: 'range', from: start, before: tomorrow } } };
    expect(workEntityListCaller).toHaveBeenLastCalledWith(expected);
    expect(rig.route.currentView()).toEqual(definition);
    now = new Date(2026, 8, 8, 0, 1).getTime();
    emitClick(rig.root.children[0]!, 'load-more-work-entities');
    await rig.route.whenLoaded();
    expect(workEntityListCaller).toHaveBeenLastCalledWith({ ...expected, offset: 1 });
    rig.route.refresh();
    await rig.route.whenLoaded();
    expect(workEntityListCaller).toHaveBeenLastCalledWith({ ...expected,
      task_filter: { completion: 'open', sort: 'due_asc', due: {
        kind: 'range', from: tomorrow, before: new Date(2026, 8, 9).getTime(),
      } } });
    rig.route.detachSavedView();
    expect(rig.route.currentView()).toEqual(definition);
    rig.route.dispose();
  });

  it('captures changed task filters without changing the stored view or accepting an unsupported value', async () => {
    const definition = { tab: 'task', query: '', source_id: null, booking_lifecycle: 'all' } as const;
    const rig = mountRoute({ initialTab: 'task', savedView: saved(definition), now: () => 1000 });
    await rig.route.whenLoaded();
    for (const [field, value] of [['completion', 'open'], ['due', 'overdue'], ['sort', 'due_asc']]) {
      emitChange(rig.root.children[0]!, { value: value!,
        getAttribute: (attr) => attr === 'data-action' ? `filter-task-${field}` : null });
      await rig.route.whenLoaded();
    }
    const current = { ...definition, task_filters: { completion: 'open', due: 'overdue', sort: 'due_asc' } };
    expect(rig.route.currentView()).toEqual(current);
    expect(rig.workEntityListCaller).toHaveBeenLastCalledWith({ kind: 'task', limit: 100,
      task_filter: { completion: 'open', sort: 'due_asc', due: { kind: 'overdue', before: 1000 } },
      collapse_task_duplicates: true });
    emitChange(rig.root.children[0]!, { value: 'future',
      getAttribute: (attr) => attr === 'data-action' ? 'filter-task-due' : null });
    expect(rig.route.currentView()).toEqual(current);
    expect(definition).not.toHaveProperty('task_filters');
    rig.route.dispose();
  });

  it('keeps a missing saved mail account pinned through refresh even when another account is the only one', async () => {
    const list = vi.fn<NonNullable<BootstrapDataRouteOptions['collectionListCaller']>>(async () => ({ records: [] }));
    const rig = mountRoute({ initialTab: 'mail', savedView: saved({ tab: 'mail', collection_slug: 'missing' }),
      collectionListInstancesCaller: async () => ({ instances: [{ platform: 'mail', slug: 'other', count: 1,
        adapter_type: 'imap', caps: { read: 'yes', write: 'no', delete: 'no', watch: 'poll', mirror: 'required', auth: 'none', path_style: 'uri' },
        auth_state: 'healthy', last_synced_at: null }] }),
      collectionListCaller: list });
    await rig.route.whenLoaded();
    rig.route.refresh(); await rig.route.whenLoaded();
    expect(list).not.toHaveBeenCalled();
    expect(rig.root.children[0]!.innerHTML).toContain('is gone');
    rig.route.dispose();
  });

  it('retains a changed mail source after it disappears, without restoring the original saved source', async () => {
    const instance = (slug: string) => ({ platform: 'mail' as const, slug, adapter_type: 'imap',
      caps: { read: 'yes', write: 'no', delete: 'no', watch: 'poll', mirror: 'required', auth: 'none', path_style: 'uri' } as const,
      auth_state: 'healthy' as const, last_synced_at: null });
    let instances = [instance('original'), instance('changed')];
    const list = vi.fn<NonNullable<BootstrapDataRouteOptions['collectionListCaller']>>(async () => ({ records: [] }));
    const rig = mountRoute({ initialTab: 'mail', savedView: saved({ tab: 'mail', collection_slug: 'original' }),
      collectionListInstancesCaller: async () => ({ instances }), collectionListCaller: list });
    await rig.route.whenLoaded();
    emitClick(rig.root.children[0]!, COLLECTION_SELECT_INSTANCE_ACTION, { [COLLECTION_INSTANCE_SLUG_ATTR]: 'changed' });
    // Mail fetches 30 messages plus one lookahead row for the next-page check.
    await vi.waitFor(() => expect(list).toHaveBeenLastCalledWith({ platform: 'mail', slug: 'changed', filters: {}, limit: 31 }));
    instances = [instance('original')];
    list.mockClear();
    for (let i = 0; i < 2; i++) {
      rig.route.refresh(); await rig.route.whenLoaded();
      expect(list).not.toHaveBeenCalled();
      expect(rig.route.currentView()).toEqual({ tab: 'mail', collection_slug: 'changed' });
      expect(rig.route.getRecoveryContextFreshness()).toBe('unavailable');
    }
    rig.route.dispose();
  });
});

describe('Data → Files lists the files saved in Recued', () => {
  // ⛔ Seen live 2026-09-27: an upload said "Uploaded ✓", then the tab said
  // "Nothing connected for file yet" — `file/received` has no instance row.
  const savedFile = { record_id: 'file:abc', source_id: 'up-1', received_at: 1, modified_at: 1, size_bytes: 12,
    hot_fields: { filename: 'minutes.md', mime_type: 'text/markdown' } };
  const folder = { platform: 'file' as const, slug: 'docs', adapter_type: 'fs',
    caps: { read: 'yes', write: 'no', delete: 'no', watch: 'poll', mirror: 'disabled', auth: 'none', path_style: 'posix' } as const,
    auth_state: 'healthy' as const, last_synced_at: null };

  it('shows them with nothing connected', async () => {
    const list = vi.fn<NonNullable<BootstrapDataRouteOptions['collectionListCaller']>>(async (args) =>
      (args.slug === 'received' ? { records: [savedFile] } : { records: [] }));
    const rig = mountRoute({ initialTab: 'files', collectionListInstancesCaller: async () => ({ instances: [] }), collectionListCaller: list });
    await rig.route.whenLoaded();
    const html = rig.root.children[0]!.innerHTML;
    expect(html).not.toContain('Nothing connected for file yet');
    // The only source, so it opens straight on its files.
    expect(html).toContain('minutes.md');
    expect(list).toHaveBeenCalledWith({ platform: 'file', slug: 'received', limit: 100 });
    rig.route.dispose();
  });

  it('lists them beside a connected folder, which still opens first', async () => {
    const list = vi.fn<NonNullable<BootstrapDataRouteOptions['collectionListCaller']>>(async (args) =>
      (args.slug === 'received' ? { records: [savedFile] } : { records: [] }));
    const rig = mountRoute({ initialTab: 'files', collectionListInstancesCaller: async () => ({ instances: [folder] }), collectionListCaller: list });
    await rig.route.whenLoaded();
    // One connected source opens as it always did…
    expect(list).toHaveBeenLastCalledWith({ platform: 'file', slug: 'docs', limit: 100 });
    // …and the saved files are one choice away.
    expect(rig.root.children[0]!.innerHTML).toContain('Saved files');
    emitClick(rig.root.children[0]!, COLLECTION_SELECT_INSTANCE_ACTION, { [COLLECTION_INSTANCE_SLUG_ATTR]: 'received' });
    await vi.waitFor(() => expect(list).toHaveBeenLastCalledWith({ platform: 'file', slug: 'received', limit: 100 }));
    await vi.waitFor(() => expect(rig.root.children[0]!.innerHTML).toContain('minutes.md'));
    rig.route.dispose();
  });

  it('reads a server with no saved-files collection as nothing saved, not as a failure', async () => {
    const list = vi.fn<NonNullable<BootstrapDataRouteOptions['collectionListCaller']>>(async () => {
      throw Object.assign(new Error('collection not found'), { code: 'COLLECTION_NOT_FOUND' });
    });
    const rig = mountRoute({ initialTab: 'files', collectionListInstancesCaller: async () => ({ instances: [] }), collectionListCaller: list });
    await rig.route.whenLoaded();
    const html = rig.root.children[0]!.innerHTML;
    expect(html).not.toContain('collection not found');
    expect(html).not.toContain('Nothing connected for file yet');
    rig.route.dispose();
  });
});

describe('D-174 P5 Data route', () => {
  it('mounts #data as one back-office surface with own-it and mirror tabs', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();

    expect(rig.doc.styleElements[0]?.attrs.has(DATA_ROUTE_STYLES_MARKER)).toBe(true);
    expect(rig.doc.styleElements[0]?.textContent).toMatch(
      /\.data-tab\s*\{[^}]*min-height:\s*36px/s,
    );
    const shell = rig.root.children[0]!;
    expect(shell.attrs.has(DATA_ROUTE_HOST_ATTR)).toBe(true);
    expect(shell.innerHTML).toContain(DATA_ROUTE_HEADING_ATTR);
    expect(shell.innerHTML).toContain(`${DATA_ROUTE_TAB_ATTR}="contact"`);
    expect(shell.innerHTML).toContain(`${DATA_ROUTE_TAB_ATTR}="task"`);
    expect(shell.innerHTML).toContain(`${DATA_ROUTE_TAB_ATTR}="form_response"`);
    expect(shell.innerHTML).toContain(`${DATA_ROUTE_TAB_ATTR}="mail"`);
    expect(shell.innerHTML).toContain(DATA_ROUTE_TABLIST_ATTR);
    expect(shell.innerHTML).toContain('aria-label="Data collections"');
    expect(shell.innerHTML).toContain(DATA_ROUTE_TAB_PANEL_ATTR);
    expect(shell.innerHTML).toContain(
      'aria-labelledby="recued-data-tab-contact"',
    );
    expect(shell.innerHTML).toMatch(
      new RegExp(
        `${DATA_ROUTE_TAB_ATTR}="contact"[\\s\\S]*?`
          + 'aria-controls="recued-data-collection-panel"[\\s\\S]*?'
          + 'aria-selected="true"[\\s\\S]*?tabindex="0"',
      ),
    );
    // Accepted visitor input has its own Received group between owner-authored
    // and connected mirror data.
    expect(shell.innerHTML).toContain('data-tab-group-label');
    expect(shell.innerHTML).toContain('Owned');
    expect(shell.innerHTML).toContain('Received');
    expect(shell.innerHTML).toContain('Connected');
    expect(shell.innerHTML).toContain('Sam Rivera');
    expect(rig.sourceListCaller).not.toHaveBeenCalled();
    expect(rig.contactListCaller).toHaveBeenCalledWith({ limit: 100, with_rollups: true });

    rig.route.dispose();
    expect(rig.root.children).toHaveLength(0);
  });

  it('D-198 §10 — Restore brings back an entry an agent forgot, then refreshes the feed', async () => {
    let restored = false;
    const memoryListCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryListCaller']>>(
      async () => ({
        entries: [restored
          ? { memory_id: 'umem_7', origin_actor: 'contracted_user', kind: 'chat_memory', summary: 'Back again', ts: NOW }
          : { memory_id: 'umem_7', origin_actor: 'contracted_user', kind: 'chat_memory', ts: NOW, redacted: true, forgotten_by: 'your chat' }],
      }),
    );
    const memoryRestoreCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryRestoreCaller']>>(
      async ({ memory_id }) => {
        restored = true;
        return { memory_id, restored: 1 };
      },
    );
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller,
      memoryGetCaller: vi.fn(async ({ memory_id }) => ({ memory_id, origin_actor: 'contracted_user' as const, kind: 'chat_memory', ts: NOW })),
      memoryCreateCaller: vi.fn(async () => ({ memory_id: 'x', provenance_edges_written: 0 })),
      memoryUpdateCaller: vi.fn(async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 })),
      memoryDeleteCaller: vi.fn(async ({ memory_id }) => ({ memory_id, deleted: false, redacted: true })),
      memoryRestoreCaller,
    });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;
    expect(routeRoot.innerHTML).toContain('Forgotten by your chat');

    emitClick(routeRoot, MEMORY_RESTORE_ACTION, { 'data-memory-id': 'umem_7' });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    await rig.route.whenLoaded();

    expect(memoryRestoreCaller).toHaveBeenCalledWith({ memory_id: 'umem_7' });
    expect(routeRoot.innerHTML).toContain('Back again');
    expect(routeRoot.innerHTML).not.toContain('Forgotten by your chat');
    rig.route.dispose();
  });

  it('D-336 slice E — a new note with a relationship: the summary follows it, a name links to a contact, and the save carries both', async () => {
    const memoryCreateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryCreateCaller']>>(
      async () => ({ memory_id: 'umem_new', provenance_edges_written: 0 }),
    );
    const contactListCaller = vi.fn<DataContactListCaller>(async () => ({
      contacts: [contactRecord({ email: 'dana@example.com', name: 'Dana Whitfield', contact_id: 'ct-dana' })], total: 1,
    }));
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller: vi.fn(async () => ({ entries: [] })),
      memoryCreateCaller,
      contactListCaller,
    });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;
    emitClick(routeRoot, MEMORY_ADD_ACTION);
    emitMemoryInput(routeRoot, 'kind', 'fact');
    emitClick(routeRoot, MEMORY_CLAIM_ADD_ACTION);
    expect(routeRoot.innerHTML).toContain('<legend class="memory-field-label">Relationship</legend>');
    emitMemoryInput(routeRoot, 'claim-subject', 'Mia');
    emitMemoryInput(routeRoot, 'claim-relation', 'daughter of');
    emitMemoryInput(routeRoot, 'claim-object', 'Dana');
    // Link the second part: the contacts matching its words are offered.
    emitClick(routeRoot, MEMORY_CLAIM_LINK_ACTION, { 'data-memory-claim-end': 'object', 'data-memory-claim-link': 'contact' });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(contactListCaller).toHaveBeenCalledWith({ query: 'Dana', limit: 8 });
    expect(routeRoot.innerHTML).toContain('data-memory-claim-pick-id="ct-dana"');
    emitClick(routeRoot, MEMORY_CLAIM_PICK_ACTION, {
      'data-memory-claim-end': 'object', 'data-memory-claim-pick-id': 'ct-dana', 'data-memory-claim-pick-name': 'Dana Whitfield',
    });
    expect(routeRoot.innerHTML).toContain('data-memory-claim-linked="object"');
    // The new note's summary was built from the relationship, never typed.
    emitClick(routeRoot, MEMORY_COMPOSE_SUBMIT_ACTION);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(memoryCreateCaller).toHaveBeenCalledWith({
      kind: 'fact',
      summary: "Mia is Dana Whitfield's daughter.",
      body: '',
      claim: { subject: { text: 'Mia' }, relation: 'daughter of', object: { contact_id: 'ct-dana', name: 'Dana Whitfield' } },
    });
    rig.route.dispose();
  });

  /** D-336 slice H — the picker makes the contact when the search finds nobody (§3.6). */
  const startLinkingDana = async (overrides: Partial<Parameters<typeof mountRoute>[0]> = {}) => {
    const memoryCreateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryCreateCaller']>>(
      async () => ({ memory_id: 'umem_new', provenance_edges_written: 1 }),
    );
    const contactListCaller = vi.fn<DataContactListCaller>(async () => ({ contacts: [], total: 0 }));
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller: vi.fn(async () => ({ entries: [] })),
      memoryCreateCaller,
      contactListCaller,
      ...overrides,
    });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;
    emitClick(routeRoot, MEMORY_ADD_ACTION);
    emitMemoryInput(routeRoot, 'kind', 'fact');
    emitClick(routeRoot, MEMORY_CLAIM_ADD_ACTION);
    emitMemoryInput(routeRoot, 'claim-subject', 'Mia');
    emitMemoryInput(routeRoot, 'claim-relation', 'daughter of');
    emitMemoryInput(routeRoot, 'claim-object', 'Dana');
    emitClick(routeRoot, MEMORY_CLAIM_LINK_ACTION, { 'data-memory-claim-end': 'object', 'data-memory-claim-link': 'contact' });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    return { rig, routeRoot, memoryCreateCaller };
  };

  it('D-336 slice H — nobody by that name: the picker adds the contact, links it, and the save carries it', async () => {
    const contactCreateByNameCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactCreateByNameCaller']>>(
      async ({ name }) => ({ contact: contactRecord({
        email: 'mention-only-ct-new@_recued.invalid', name, contact_id: 'ct-new', identity_status: 'mention_only',
      }) }),
    );
    const { rig, routeRoot, memoryCreateCaller } = await startLinkingDana({ contactCreateByNameCaller });
    expect(routeRoot.innerHTML).toContain('No contact matches “Dana”.');
    expect(routeRoot.innerHTML).toContain('>Add “Dana” as a contact</button>');
    emitClick(routeRoot, MEMORY_CLAIM_ADD_CONTACT_ACTION, { 'data-memory-claim-end': 'object' });
    expect(routeRoot.innerHTML).toContain('Adding “Dana”…');
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(contactCreateByNameCaller).toHaveBeenCalledTimes(1);
    expect(contactCreateByNameCaller).toHaveBeenCalledWith({ name: 'Dana' });
    expect(routeRoot.innerHTML).toContain('data-memory-claim-linked="object"');
    expect(routeRoot.innerHTML).toContain('Dana<span class="memory-field-hint"> · a contact</span>');
    expect(routeRoot.innerHTML).not.toContain('_recued.invalid');
    emitClick(routeRoot, MEMORY_COMPOSE_SUBMIT_ACTION);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(memoryCreateCaller).toHaveBeenCalledWith({
      kind: 'fact',
      summary: "Mia is Dana's daughter.",
      body: '',
      claim: { subject: { text: 'Mia' }, relation: 'daughter of', object: { contact_id: 'ct-new', name: 'Dana' } },
    });
    rig.route.dispose();
  });

  /** Audit 2026-11-01 (second) — the guards asked which end was adding, not which add: Dana's
   *  answer, back after the owner wrote Sam and added him, linked Dana and dropped Sam's. */
  it('D-336 — an older add\'s answer never lands on a newer one: the newest choice is linked', async () => {
    const pending: Array<{ name: string; finish: (contact: ContactRecord) => void }> = [];
    const contactCreateByNameCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactCreateByNameCaller']>>(
      ({ name }) => new Promise((resolve) => { pending.push({ name, finish: (contact) => resolve({ contact }) }); }),
    );
    const { rig, routeRoot, memoryCreateCaller } = await startLinkingDana({ contactCreateByNameCaller });
    emitClick(routeRoot, MEMORY_CLAIM_ADD_CONTACT_ACTION, { 'data-memory-claim-end': 'object' });
    emitMemoryInput(routeRoot, 'claim-object', 'Sam');
    emitClick(routeRoot, MEMORY_CLAIM_LINK_ACTION, { 'data-memory-claim-end': 'object', 'data-memory-claim-link': 'contact' });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(routeRoot.innerHTML).toContain('>Add “Sam” as a contact</button>');
    emitClick(routeRoot, MEMORY_CLAIM_ADD_CONTACT_ACTION, { 'data-memory-claim-end': 'object' });
    expect(pending.map((p) => p.name)).toEqual(['Dana', 'Sam']);
    // Dana's answer comes back first, and lands on nothing.
    pending[0]!.finish(contactRecord({ email: 'mention-only-ct-dana@_recued.invalid', name: 'Dana', contact_id: 'ct-dana', identity_status: 'mention_only' }));
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(routeRoot.innerHTML).not.toContain('data-memory-claim-linked="object"');
    expect(routeRoot.innerHTML).toContain('Adding “Sam”…');
    pending[1]!.finish(contactRecord({ email: 'mention-only-ct-sam@_recued.invalid', name: 'Sam', contact_id: 'ct-sam', identity_status: 'mention_only' }));
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(routeRoot.innerHTML).toContain('data-memory-claim-linked="object"');
    emitClick(routeRoot, MEMORY_COMPOSE_SUBMIT_ACTION);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(memoryCreateCaller).toHaveBeenCalledWith(expect.objectContaining({
      claim: { subject: { text: 'Mia' }, relation: 'daughter of', object: { contact_id: 'ct-sam', name: 'Sam' } },
    }));
    rig.route.dispose();
  });

  it('D-336 — an older lookup\'s answer never lands on a newer one: Sam is not offered Dana', async () => {
    const answers: Array<{ query: string; finish: (contacts: ContactRecord[]) => void }> = [];
    const contactListCaller = vi.fn<DataContactListCaller>((args) => new Promise((resolve) => {
      answers.push({ query: String((args as { query?: unknown }).query ?? ''), finish: (contacts) => resolve({ contacts, total: contacts.length }) });
    }));
    const { rig, routeRoot } = await startLinkingDana({ contactListCaller, contactCreateByNameCaller: vi.fn() });
    emitMemoryInput(routeRoot, 'claim-object', 'Sam');
    emitClick(routeRoot, MEMORY_CLAIM_LINK_ACTION, { 'data-memory-claim-end': 'object', 'data-memory-claim-link': 'contact' });
    expect(answers.map((a) => a.query)).toEqual(['Dana', 'Sam']);
    // Dana's search comes back while Sam's is still out, and lands on nothing.
    answers[0]!.finish([contactRecord({ email: 'dana@example.test', name: 'Dana Whitfield', contact_id: 'ct-dana' })]);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(routeRoot.innerHTML).not.toContain('data-memory-claim-pick-id="ct-dana"');
    expect(routeRoot.innerHTML).toContain('Looking…');
    answers[1]!.finish([]);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(routeRoot.innerHTML).toContain('No contact matches “Sam”.');
    expect(routeRoot.innerHTML).toContain('>Add “Sam” as a contact</button>');
    rig.route.dispose();
  });

  it('D-336 slice H — an older server, or none wired, offers no add that cannot work', async () => {
    const refused = vi.fn<NonNullable<BootstrapDataRouteOptions['contactCreateByNameCaller']>>(async () => {
      throw Object.assign(new Error('unknown method contact.create_by_name'), { code: 'unknown_method' });
    });
    const older = await startLinkingDana({ contactCreateByNameCaller: refused });
    emitClick(older.routeRoot, MEMORY_CLAIM_ADD_CONTACT_ACTION, { 'data-memory-claim-end': 'object' });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(older.routeRoot.innerHTML).toContain(MEMORY_CLAIM_ADD_CONTACT_UPDATE);
    expect(older.routeRoot.innerHTML).not.toContain('as a contact</button>');
    expect(older.routeRoot.innerHTML).not.toContain('data-memory-claim-linked="object"');
    older.rig.route.dispose();
    // A failure of another kind keeps the offer, to try again.
    const busy = await startLinkingDana({ contactCreateByNameCaller: vi.fn(async () => { throw new Error('The server is busy.'); }) });
    emitClick(busy.routeRoot, MEMORY_CLAIM_ADD_CONTACT_ACTION, { 'data-memory-claim-end': 'object' });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(busy.routeRoot.innerHTML).toContain('The server is busy.');
    expect(busy.routeRoot.innerHTML).toContain('>Add “Dana” as a contact</button>');
    busy.rig.route.dispose();
    const unwired = await startLinkingDana();
    expect(unwired.routeRoot.innerHTML).toContain('No contact matches “Dana”.');
    expect(unwired.routeRoot.innerHTML).not.toContain('as a contact</button>');
    unwired.rig.route.dispose();
  });

  it('D-336 slice H — a contact with no address shows none: never its placeholder, in the list, its page or the picker', async () => {
    const mia = contactRecord({ email: 'mention-only-ct-mia@_recued.invalid', _id: 'mention-only-ct-mia@_recued.invalid', name: 'Mia', contact_id: 'ct-mia', identity_status: 'mention_only' });
    const rig = mountRoute({
      contactListCaller: vi.fn<DataContactListCaller>(async () => ({ contacts: [mia], total: 1 })),
      contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({ contact: mia })),
    });
    await rig.route.whenLoaded();
    const listHtml = rig.root.children[0]?.innerHTML ?? '';
    expect(listHtml).toMatch(/<span class="data-row-meta"[^>]*>No email address<\/span>/u);
    expect(listHtml).not.toMatch(/<span class="data-(?:row-title|row-meta)"[^>]*>mention-only-/u);
    await rig.route.openContactDetail(mia.email);
    const pageHtml = rig.root.children[0]?.innerHTML ?? '';
    expect(pageHtml).toMatch(/<h2 class="data-section-title"[^>]*>Mia<\/h2>\s*<span class="data-contact-primary-email"><span class="data-row-meta">No email address<\/span>/u);
    rig.route.dispose();
    // The relationship's picker lists her by her name alone.
    const picker = await startLinkingDana({
      contactListCaller: vi.fn<DataContactListCaller>(async () => ({ contacts: [{ ...mia, name: 'Dana' }], total: 1 })),
    });
    expect(picker.routeRoot.innerHTML).toContain('data-memory-claim-pick-id="ct-mia"');
    expect(picker.routeRoot.innerHTML).not.toContain('_recued.invalid</span>');
    picker.rig.route.dispose();
    // So does a reference field's picker; the id it stores is still her key.
    expect(contactRefOption(mia)).toEqual({ id: mia.email, label: 'Mia' });
    expect(contactRefOption(contactRecord())).toEqual({ id: 'sam@example.com', label: 'Sam Rivera', sublabel: 'sam@example.com' });
  });

  /** D-336 slice I — Mia, added from a name, and a server that gives her an address. */
  const mountMia = (overrides: Parameters<typeof mountRoute>[0] = {}) => {
    const mia = contactRecord({ email: 'mention-only-ct-mia@_recued.invalid', _id: 'mention-only-ct-mia@_recued.invalid', name: 'Mia', contact_id: 'ct-mia', identity_status: 'mention_only' });
    let current = mia;
    // The server reads her by her new address, and by the placeholder she had.
    const contactGetCaller = vi.fn<DataContactGetCaller>(async ({ email }) => ({ contact: email === mia.email || email === current.email ? current : null }));
    const contactAddEmailCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactAddEmailCaller']>>(async ({ email }) => {
      current = { ...mia, email, _id: email, identity_status: 'verified' };
      return { contact: current };
    });
    const contactUpsertCaller = vi.fn<DataContactUpsertCaller>(async (args) => ({ contact: { ...current, ...args } as ContactRecord }));
    const replaceState = vi.fn();
    const pushState = vi.fn();
    const rig = mountRoute({
      contactListCaller: vi.fn<DataContactListCaller>(async () => ({ contacts: [current], total: 1 })),
      contactGetCaller, contactAddEmailCaller, contactUpsertCaller, replaceState, pushState, ...overrides,
    });
    const html = (): string => rig.root.children[0]?.innerHTML ?? '';
    const dialogHtml = (): string => html().slice(html().indexOf(DATA_ROUTE_CONTACT_DIALOG_ATTR));
    const emailInput = (): string => dialogHtml().match(/<input[^>]*data-recued-data-contact-field="email"[^>]*>/su)?.[0] ?? '';
    return { rig, mia, contactGetCaller, contactAddEmailCaller, contactUpsertCaller, replaceState, pushState, html, dialogHtml, emailInput };
  };

  it('D-336 slice I — a contact with no address takes its email on its Edit form, and its page moves to it', async () => {
    const m = mountMia();
    await m.rig.route.whenLoaded();
    await m.rig.route.openContactDetail(m.mia.email);
    // Its Activity panel goes by its name, never its placeholder.
    expect(m.html()).toContain('<h4 class="memory-entity-detail-title">About Mia</h4>');
    await m.rig.route.openEditContactDialog(m.mia.email);
    expect(m.emailInput()).toContain('value=""');
    expect(m.emailInput()).not.toContain('readonly');
    // D-336 slice R — a saved one can be changed now, so the hint no longer says it cannot.
    expect(m.dialogHtml()).toContain('<p class="data-row-subtle" data-contact-email-hint>No email address yet.</p>');
    expect(m.dialogHtml()).not.toContain('_recued.invalid');
    m.rig.route.setContactDialogValues({ email: 'mia@example.test' });
    await m.rig.route.confirmContactDialog();
    expect(m.contactAddEmailCaller).toHaveBeenCalledWith({ contact_id: 'ct-mia', email: 'mia@example.test' });
    // Only the address changed, so nothing else is sent.
    expect(m.contactUpsertCaller).not.toHaveBeenCalled();
    expect(m.html()).not.toContain(DATA_ROUTE_CONTACT_DIALOG_ATTR);
    expect(m.html()).toContain(`${DATA_ROUTE_CONTACT_DETAIL_ATTR}="mia@example.test"`);
    expect(m.html()).toMatch(/<h2 class="data-section-title"[^>]*>Mia<\/h2>\s*<span class="data-contact-primary-email"><span class="data-row-meta">mia@example\.test<\/span>/u);
    // The address the page had is replaced, so Back does not return to it.
    expect(m.replaceState).toHaveBeenLastCalledWith(null, '', '#data/contact/mia%40example.test');
    expect(m.pushState.mock.calls.map((call) => call[2])).not.toContain('#data/contact/mia%40example.test');
    // A contact with an address keeps its Activity title as it was.
    expect(m.html()).toContain('<h4 class="memory-entity-detail-title">About <code>mia@example.test</code></h4>');
    m.rig.route.dispose();
  });

  it('D-336 slice I — with other changes, the address goes first and the rest is saved under it; without one, under the placeholder', async () => {
    const m = mountMia();
    await m.rig.route.whenLoaded();
    await m.rig.route.openEditContactDialog(m.mia.email);
    m.rig.route.setContactDialogValues({ email: 'mia@example.test', phone: '+15555550123' });
    await m.rig.route.confirmContactDialog();
    expect(m.contactAddEmailCaller).toHaveBeenCalledTimes(1);
    expect(m.contactUpsertCaller).toHaveBeenCalledWith({ email: 'mia@example.test', name: 'Mia', phone: '+15555550123' });
    expect(m.contactAddEmailCaller.mock.invocationCallOrder[0]!).toBeLessThan(m.contactUpsertCaller.mock.invocationCallOrder[0]!);
    m.rig.route.dispose();

    const kept = mountMia();
    await kept.rig.route.whenLoaded();
    await kept.rig.route.openEditContactDialog(kept.mia.email);
    kept.rig.route.setContactDialogValues({ phone: '+15555550123' });
    await kept.rig.route.confirmContactDialog();
    expect(kept.contactAddEmailCaller).not.toHaveBeenCalled();
    expect(kept.contactUpsertCaller).toHaveBeenCalledWith({ email: kept.mia.email, name: 'Mia', phone: '+15555550123' });
    expect(kept.html()).not.toContain(DATA_ROUTE_CONTACT_DIALOG_ATTR);
    kept.rig.route.dispose();
  });

  /** D-336 slice P — the server refuses Mia an address that is Mia Whitfield's, and says whose. */
  const taken = () => vi.fn<NonNullable<BootstrapDataRouteOptions['contactAddEmailCaller']>>(async () => {
    throw Object.assign(new Error('“mia@example.test” is already Mia Whitfield\'s address.'), {
      code: 'conflict', details: { reason: 'address_taken', contact_email: 'mia@example.test', contact_name: 'Mia Whitfield' },
    });
  });
  const whitfield = contactRecord({ email: 'mia@example.test', _id: 'mia@example.test', name: 'Mia Whitfield', contact_id: 'ct-whit' });

  it('D-336 slice P — an address another contact has offers to merge into it, and the merge opens that contact', async () => {
    const contactMergePairCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactMergePairCaller']>>(async () => ({
      survivor: whitfield, losers: [],
    }));
    const m = mountMia({ contactAddEmailCaller: taken(), contactMergePairCaller });
    m.contactGetCaller.mockImplementation(async ({ email }) => ({ contact: email === whitfield.email ? whitfield : m.mia }));
    await m.rig.route.whenLoaded();
    await m.rig.route.openContactDetail(m.mia.email);
    await m.rig.route.openEditContactDialog(m.mia.email);
    m.rig.route.setContactDialogValues({ email: 'mia@example.test' });
    await m.rig.route.confirmContactDialog();
    expect(m.dialogHtml()).toContain('“mia@example.test” is already Mia Whitfield&#39;s address.');
    expect(m.dialogHtml()).toContain(DATA_ROUTE_CONTACT_MERGE_OFFER_ATTR);
    expect(m.dialogHtml()).toContain('This contact\'s notes and details join Mia Whitfield\'s.');
    // The two names differ, so the owner says which to keep: the kept contact's, to start.
    expect(m.dialogHtml()).toContain('<legend>Name to keep</legend>');
    expect(m.dialogHtml()).toMatch(/data-recued-data-contact-merge-name="Mia Whitfield"\s*checked>Mia Whitfield/u);
    expect(m.dialogHtml()).toMatch(/data-recued-data-contact-merge-name="Mia"\s*>Mia</u);
    expect(m.dialogHtml()).toContain('>Merge into Mia Whitfield</button>');
    emitClick(m.rig.root.children[0]!, DATA_ROUTE_CONTACT_MERGE_ACTION);
    await vi.waitFor(() => expect(m.html()).not.toContain(DATA_ROUTE_CONTACT_DIALOG_ATTR));
    expect(contactMergePairCaller).toHaveBeenCalledWith({ survivor_email: 'mia@example.test', other_email: m.mia.email, name: 'Mia Whitfield' });
    await vi.waitFor(() => expect(m.html()).toContain(`${DATA_ROUTE_CONTACT_DETAIL_ATTR}="mia@example.test"`));
    expect(m.contactUpsertCaller).not.toHaveBeenCalled();
    m.rig.route.dispose();
  });

  it('D-336 slice P\'s open item — the offer asks about each field the two hold differently, the kept contact\'s picked, and sends the picks', async () => {
    const mia = contactRecord({
      email: 'mention-only-ct-mia@_recued.invalid', _id: 'mention-only-ct-mia@_recued.invalid', name: 'Mia', contact_id: 'ct-mia',
      identity_status: 'mention_only', phone: '+15550002222', birthday: '2015-06-02', anniversary: '--05-01',
    });
    const whit = { ...whitfield, phone: '+15550001111', birthday: '2015-06-02', company: 'Acme' };
    const contactGetCaller = vi.fn<DataContactGetCaller>(async ({ email }) => ({ contact: email === mia.email ? mia : email === whit.email ? whit : null }));
    const contactMergePairCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactMergePairCaller']>>(async () => ({ survivor: whit, losers: [] }));
    const rig = mountRoute({
      contactListCaller: vi.fn<DataContactListCaller>(async () => ({ contacts: [mia], total: 1 })),
      contactGetCaller, contactAddEmailCaller: taken(), contactMergePairCaller,
    });
    const html = (): string => rig.root.children[0]?.innerHTML ?? '';
    await rig.route.whenLoaded();
    await rig.route.openEditContactDialog(mia.email);
    rig.route.setContactDialogValues({ email: 'mia@example.test' });
    await rig.route.confirmContactDialog();
    // The kept contact is read, and the offer then asks about the fields the two hold differently.
    await vi.waitFor(() => expect(html()).toContain('Phone to keep'));
    expect(contactGetCaller).toHaveBeenCalledWith({ email: 'mia@example.test' });
    expect(html()).toContain('Name to keep');
    for (const same of ['Birthday to keep', 'Company to keep', 'Anniversary to keep']) expect(html()).not.toContain(same);
    expect(html()).toMatch(/data-recued-data-contact-merge-value="\+15550001111"\s*checked>/u);
    emitClick(rig.root.children[0]!, DATA_ROUTE_CONTACT_MERGE_FIELD_ACTION,
      { [DATA_ROUTE_CONTACT_MERGE_FIELD_ATTR]: 'phone', [DATA_ROUTE_CONTACT_MERGE_VALUE_ATTR]: '+15550002222' });
    // A value neither holds, or a field not asked about, changes nothing.
    emitClick(rig.root.children[0]!, DATA_ROUTE_CONTACT_MERGE_FIELD_ACTION,
      { [DATA_ROUTE_CONTACT_MERGE_FIELD_ATTR]: 'phone', [DATA_ROUTE_CONTACT_MERGE_VALUE_ATTR]: '+19990000000' });
    emitClick(rig.root.children[0]!, DATA_ROUTE_CONTACT_MERGE_FIELD_ACTION,
      { [DATA_ROUTE_CONTACT_MERGE_FIELD_ATTR]: 'company', [DATA_ROUTE_CONTACT_MERGE_VALUE_ATTR]: 'Acme' });
    expect(html()).toMatch(/data-recued-data-contact-merge-value="\+15550002222"\s*checked>/u);
    emitClick(rig.root.children[0]!, DATA_ROUTE_CONTACT_MERGE_ACTION);
    await vi.waitFor(() => expect(contactMergePairCaller).toHaveBeenCalledWith({
      survivor_email: 'mia@example.test', other_email: mia.email, name: 'Mia Whitfield', phone: '+15550002222',
    }));
    rig.route.dispose();
  });

  it('D-336 slice P — the owner may keep the other name, and two contacts of one name are asked nothing', async () => {
    const contactMergePairCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactMergePairCaller']>>(async () => ({
      survivor: { ...whitfield, name: 'Mia' }, losers: [],
    }));
    const m = mountMia({ contactAddEmailCaller: taken(), contactMergePairCaller });
    await m.rig.route.whenLoaded();
    await m.rig.route.openEditContactDialog(m.mia.email);
    m.rig.route.setContactDialogValues({ email: 'mia@example.test' });
    await m.rig.route.confirmContactDialog();
    emitClick(m.rig.root.children[0]!, DATA_ROUTE_CONTACT_MERGE_NAME_ACTION, { [DATA_ROUTE_CONTACT_MERGE_NAME_ATTR]: 'Mia' });
    expect(m.dialogHtml()).toMatch(/data-recued-data-contact-merge-name="Mia"\s*checked>Mia</u);
    // A name that is neither changes nothing.
    emitClick(m.rig.root.children[0]!, DATA_ROUTE_CONTACT_MERGE_NAME_ACTION, { [DATA_ROUTE_CONTACT_MERGE_NAME_ATTR]: 'Someone else' });
    emitClick(m.rig.root.children[0]!, DATA_ROUTE_CONTACT_MERGE_ACTION);
    await vi.waitFor(() => expect(contactMergePairCaller).toHaveBeenCalledWith({
      survivor_email: 'mia@example.test', other_email: m.mia.email, name: 'Mia',
    }));
    m.rig.route.dispose();

    const sameName = vi.fn<NonNullable<BootstrapDataRouteOptions['contactMergePairCaller']>>(async () => ({ survivor: whitfield, losers: [] }));
    const same = mountMia({
      contactAddEmailCaller: vi.fn(async () => {
        throw Object.assign(new Error('“mia@example.test” is already Mia\'s address.'), {
          code: 'conflict', details: { reason: 'address_taken', contact_email: 'mia@example.test', contact_name: 'Mia' },
        });
      }),
      contactMergePairCaller: sameName,
    });
    await same.rig.route.whenLoaded();
    await same.rig.route.openEditContactDialog(same.mia.email);
    same.rig.route.setContactDialogValues({ email: 'mia@example.test' });
    await same.rig.route.confirmContactDialog();
    expect(same.dialogHtml()).toContain(DATA_ROUTE_CONTACT_MERGE_OFFER_ATTR);
    expect(same.dialogHtml()).not.toContain('Name to keep');
    emitClick(same.rig.root.children[0]!, DATA_ROUTE_CONTACT_MERGE_ACTION);
    await vi.waitFor(() => expect(sameName).toHaveBeenCalledWith({ survivor_email: 'mia@example.test', other_email: same.mia.email }));
    same.rig.route.dispose();
  });

  it('D-336 slice P — no merge is offered by an older server\'s refusal, or with no merge to call; a failed one keeps the offer', async () => {
    const older = mountMia({
      contactAddEmailCaller: vi.fn(async () => { throw Object.assign(new Error('“mia@example.test” is already Mia Whitfield\'s address.'), { code: 'conflict' }); }),
      contactMergePairCaller: vi.fn(),
    });
    await older.rig.route.whenLoaded();
    await older.rig.route.openEditContactDialog(older.mia.email);
    older.rig.route.setContactDialogValues({ email: 'mia@example.test' });
    await older.rig.route.confirmContactDialog();
    expect(older.dialogHtml()).not.toContain(DATA_ROUTE_CONTACT_MERGE_OFFER_ATTR);
    older.rig.route.dispose();

    // A refusal for another reason offers no merge, whatever contact it names.
    const otherReason = mountMia({
      contactAddEmailCaller: vi.fn(async () => {
        throw Object.assign(new Error('This contact already has an email address.'), {
          code: 'conflict', details: { reason: 'has_address', contact_email: 'mia@example.test' },
        });
      }),
      contactMergePairCaller: vi.fn(),
    });
    await otherReason.rig.route.whenLoaded();
    await otherReason.rig.route.openEditContactDialog(otherReason.mia.email);
    otherReason.rig.route.setContactDialogValues({ email: 'mia@example.test' });
    await otherReason.rig.route.confirmContactDialog();
    expect(otherReason.dialogHtml()).not.toContain(DATA_ROUTE_CONTACT_MERGE_OFFER_ATTR);
    otherReason.rig.route.dispose();

    const unwired = mountMia({ contactAddEmailCaller: taken() });
    await unwired.rig.route.whenLoaded();
    await unwired.rig.route.openEditContactDialog(unwired.mia.email);
    unwired.rig.route.setContactDialogValues({ email: 'mia@example.test' });
    await unwired.rig.route.confirmContactDialog();
    expect(unwired.dialogHtml()).not.toContain(DATA_ROUTE_CONTACT_MERGE_OFFER_ATTR);
    unwired.rig.route.dispose();

    const failing = mountMia({
      contactAddEmailCaller: taken(),
      contactMergePairCaller: vi.fn(async () => { throw Object.assign(new Error('This contact was merged into another already.'), { code: 'conflict' }); }),
    });
    await failing.rig.route.whenLoaded();
    await failing.rig.route.openEditContactDialog(failing.mia.email);
    failing.rig.route.setContactDialogValues({ email: 'mia@example.test' });
    await failing.rig.route.confirmContactDialog();
    emitClick(failing.rig.root.children[0]!, DATA_ROUTE_CONTACT_MERGE_ACTION);
    await vi.waitFor(() => expect(failing.dialogHtml()).toContain('This contact was merged into another already.'));
    expect(failing.dialogHtml()).toContain('>Merge into Mia Whitfield</button>');
    // Typing again drops the offer: it answered the address refused.
    failing.rig.route.setContactDialogValues({ email: 'mia.w@example.test' });
    expect(failing.dialogHtml()).not.toContain(DATA_ROUTE_CONTACT_MERGE_OFFER_ATTR);
    failing.rig.route.dispose();
  });

  it('D-336 slice I — a refused address saves nothing and keeps the owner\'s typing; an older server is told apart', async () => {
    const refused = mountMia({
      contactAddEmailCaller: vi.fn(async () => { throw Object.assign(new Error('“mia@example.test” is already Mia Whitfield\'s address.'), { code: 'conflict' }); }),
    });
    await refused.rig.route.whenLoaded();
    await refused.rig.route.openEditContactDialog(refused.mia.email);
    refused.rig.route.setContactDialogValues({ email: 'mia@example.test', phone: '+15555550123' });
    await refused.rig.route.confirmContactDialog();
    expect(refused.contactUpsertCaller).not.toHaveBeenCalled();
    expect(refused.dialogHtml()).toContain('“mia@example.test” is already Mia Whitfield&#39;s address.');
    expect(refused.emailInput()).toContain('value="mia@example.test"');
    expect(refused.emailInput()).not.toContain('readonly');
    refused.rig.route.dispose();

    const olderCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactAddEmailCaller']>>(async () => {
      throw Object.assign(new Error('unknown method contact.add_email'), { code: 'unknown_method' });
    });
    const older = mountMia({ contactAddEmailCaller: olderCaller });
    await older.rig.route.whenLoaded();
    await older.rig.route.openEditContactDialog(older.mia.email);
    older.rig.route.setContactDialogValues({ email: 'mia@example.test', phone: '+15555550123' });
    await older.rig.route.confirmContactDialog();
    expect(older.dialogHtml()).toContain(CONTACT_ADD_EMAIL_UPDATE);
    // The field empties and locks, so Save keeps the rest.
    expect(older.emailInput()).toContain('value=""');
    expect(older.emailInput()).toContain('readonly');
    expect(older.dialogHtml()).not.toContain('No email address yet.');
    expect(older.contactUpsertCaller).not.toHaveBeenCalled();
    await older.rig.route.confirmContactDialog();
    expect(olderCaller).toHaveBeenCalledTimes(1);
    expect(older.contactUpsertCaller).toHaveBeenCalledWith({ email: older.mia.email, name: 'Mia', phone: '+15555550123' });
    older.rig.route.dispose();
  });

  /** Audit 2026-11-01 — `Mia<mia@example.test>` was given to a contact, which then had no
   *  way to put it right. */
  it('D-336 slice I — an address with a name or brackets around it is stopped on the form, and nothing is sent', async () => {
    const m = mountMia();
    await m.rig.route.whenLoaded();
    await m.rig.route.openEditContactDialog(m.mia.email);
    for (const typed of ['Mia<mia@example.test>', 'Mia <mia@example.test>', 'mia@example']) {
      m.rig.route.setContactDialogValues({ email: typed });
      await m.rig.route.confirmContactDialog();
      expect(m.dialogHtml(), typed).toContain('Write the email address alone, like dana@example.com.');
    }
    expect(m.contactAddEmailCaller).not.toHaveBeenCalled();
    expect(m.contactUpsertCaller).not.toHaveBeenCalled();
    m.rig.route.dispose();
  });

  it('D-336 slice I — when the rest fails after the address was saved, the form shows the address and saves the rest under it', async () => {
    let busy = true;
    const contactUpsertCaller = vi.fn<DataContactUpsertCaller>(async (args) => {
      if (busy) { busy = false; throw new Error('The server is busy.'); }
      return { contact: contactRecord({ email: args.email }) };
    });
    const m = mountMia({ contactUpsertCaller });
    await m.rig.route.whenLoaded();
    await m.rig.route.openContactDetail(m.mia.email);
    await m.rig.route.openEditContactDialog(m.mia.email);
    m.rig.route.setContactDialogValues({ email: 'mia@example.test', phone: '+15555550123' });
    await m.rig.route.confirmContactDialog();
    expect(m.dialogHtml()).toContain('The server is busy.');
    expect(m.emailInput()).toContain('value="mia@example.test"');
    expect(m.emailInput()).toContain('readonly');
    await m.rig.route.confirmContactDialog();
    expect(m.contactAddEmailCaller).toHaveBeenCalledTimes(1);
    expect(contactUpsertCaller).toHaveBeenLastCalledWith({ email: 'mia@example.test', name: 'Mia', phone: '+15555550123' });
    expect(m.html()).not.toContain(DATA_ROUTE_CONTACT_DIALOG_ATTR);
    // Audit 2026-11-01 — the retry moves her page to the address, as one save would have.
    expect(m.html()).toContain(`${DATA_ROUTE_CONTACT_DETAIL_ATTR}="mia@example.test"`);
    expect(m.replaceState).toHaveBeenLastCalledWith(null, '', '#data/contact/mia%40example.test');
    m.rig.route.dispose();
  });

  it('D-336 slice I — an address stays locked: a contact that has one, and a host that cannot add one', async () => {
    const unwired = mountMia({ contactAddEmailCaller: undefined });
    await unwired.rig.route.whenLoaded();
    // `mountMia` passes the caller through `overrides`; undefined leaves it unwired.
    await unwired.rig.route.openEditContactDialog(unwired.mia.email);
    expect(unwired.emailInput()).toContain('value=""');
    expect(unwired.emailInput()).toContain('readonly');
    expect(unwired.dialogHtml()).not.toContain('No email address yet.');
    unwired.rig.route.dispose();

    const rig = mountRoute();
    await rig.route.whenLoaded();
    await rig.route.openEditContactDialog('sam@example.com');
    const html = rig.root.children[0]?.innerHTML ?? '';
    const input = html.slice(html.indexOf(DATA_ROUTE_CONTACT_DIALOG_ATTR)).match(/<input[^>]*data-recued-data-contact-field="email"[^>]*>/su)?.[0] ?? '';
    expect(input).toContain('value="sam@example.com"');
    expect(input).toContain('readonly');
    expect(html).not.toContain('No email address yet.');
    rig.route.dispose();
  });

  /** D-336 slice R — Dana, who has an address, and a server that changes it. */
  const mountDana = (overrides: Parameters<typeof mountRoute>[0] = {}) => {
    const dana = contactRecord({ email: 'dana@work.example.test', _id: 'dana@work.example.test', name: 'Dana Whitfield', contact_id: 'ct-dana' });
    let current = dana;
    const contactGetCaller = vi.fn<DataContactGetCaller>(async ({ email }) => ({ contact: email === current.email ? current : null }));
    const contactChangeEmailCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactChangeEmailCaller']>>(async ({ email }) => {
      current = { ...dana, email, _id: email };
      return { contact: current };
    });
    const contactUpsertCaller = vi.fn<DataContactUpsertCaller>(async (args) => ({ contact: { ...current, ...args } as ContactRecord }));
    const replaceState = vi.fn();
    const rig = mountRoute({
      contactListCaller: vi.fn<DataContactListCaller>(async () => ({ contacts: [current], total: 1 })),
      contactGetCaller, contactChangeEmailCaller, contactUpsertCaller, replaceState, ...overrides,
    });
    const html = (): string => rig.root.children[0]?.innerHTML ?? '';
    const dialogHtml = (): string => html().slice(html().indexOf(DATA_ROUTE_CONTACT_DIALOG_ATTR));
    const emailInput = (): string => dialogHtml().match(/<input[^>]*data-recued-data-contact-field="email"[^>]*>/su)?.[0] ?? '';
    return { rig, dana, contactGetCaller, contactChangeEmailCaller, contactUpsertCaller, replaceState, html, dialogHtml, emailInput };
  };
  const CHANGE_HINT = 'If you change it, the old address stays with this contact as a second one.';

  it('D-336 slice R — a contact\'s saved address can be changed on its Edit form, and its page moves to the new one', async () => {
    const m = mountDana();
    await m.rig.route.whenLoaded();
    await m.rig.route.openContactDetail(m.dana.email);
    await m.rig.route.openEditContactDialog(m.dana.email);
    expect(m.emailInput()).toContain('value="dana@work.example.test"');
    expect(m.emailInput()).not.toContain('readonly');
    expect(m.dialogHtml()).toContain(CHANGE_HINT);
    m.rig.route.setContactDialogValues({ email: 'dana@home.example.test' });
    await m.rig.route.confirmContactDialog();
    expect(m.contactChangeEmailCaller).toHaveBeenCalledWith({ contact_id: 'ct-dana', email: 'dana@home.example.test' });
    // Only the address changed, so nothing else is sent.
    expect(m.contactUpsertCaller).not.toHaveBeenCalled();
    expect(m.html()).not.toContain(DATA_ROUTE_CONTACT_DIALOG_ATTR);
    expect(m.html()).toContain(`${DATA_ROUTE_CONTACT_DETAIL_ATTR}="dana@home.example.test"`);
    expect(m.replaceState).toHaveBeenLastCalledWith(null, '', '#data/contact/dana%40home.example.test');
    m.rig.route.dispose();
  });

  it('D-336 slice R — with other changes the address goes first; one left as it is, in any case, is not changed', async () => {
    const m = mountDana();
    await m.rig.route.whenLoaded();
    await m.rig.route.openEditContactDialog(m.dana.email);
    m.rig.route.setContactDialogValues({ email: 'dana@home.example.test', phone: '+15555550123' });
    await m.rig.route.confirmContactDialog();
    expect(m.contactUpsertCaller).toHaveBeenCalledWith({ email: 'dana@home.example.test', name: 'Dana Whitfield', phone: '+15555550123' });
    expect(m.contactChangeEmailCaller.mock.invocationCallOrder[0]!).toBeLessThan(m.contactUpsertCaller.mock.invocationCallOrder[0]!);
    m.rig.route.dispose();

    for (const typed of ['dana@work.example.test', ' Dana@Work.Example.TEST ']) {
      const kept = mountDana();
      await kept.rig.route.whenLoaded();
      await kept.rig.route.openEditContactDialog(kept.dana.email);
      kept.rig.route.setContactDialogValues({ email: typed, phone: '+15555550123' });
      await kept.rig.route.confirmContactDialog();
      expect(kept.contactChangeEmailCaller, typed).not.toHaveBeenCalled();
      // Saved under the address it is keyed on, whatever case was typed.
      expect(kept.contactUpsertCaller, typed).toHaveBeenCalledWith({ email: 'dana@work.example.test', name: 'Dana Whitfield', phone: '+15555550123' });
      kept.rig.route.dispose();
    }
  });

  it('D-336 slice R — a refused address saves nothing, and one another contact has offers the merge; an older server is told apart', async () => {
    const contactMergePairCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactMergePairCaller']>>(async () => ({ survivor: whitfield, losers: [] }));
    const refused = mountDana({
      contactChangeEmailCaller: vi.fn(async () => {
        throw Object.assign(new Error('“mia@example.test” is already Mia Whitfield\'s address.'), {
          code: 'conflict', details: { reason: 'address_taken', contact_email: 'mia@example.test', contact_name: 'Mia Whitfield' },
        });
      }),
      contactMergePairCaller,
    });
    await refused.rig.route.whenLoaded();
    await refused.rig.route.openEditContactDialog(refused.dana.email);
    refused.rig.route.setContactDialogValues({ email: 'mia@example.test', phone: '+15555550123' });
    await refused.rig.route.confirmContactDialog();
    expect(refused.contactUpsertCaller).not.toHaveBeenCalled();
    expect(refused.dialogHtml()).toContain('“mia@example.test” is already Mia Whitfield&#39;s address.');
    expect(refused.dialogHtml()).toContain(DATA_ROUTE_CONTACT_MERGE_OFFER_ATTR);
    expect(refused.emailInput()).toContain('value="mia@example.test"');
    refused.rig.route.dispose();

    const olderCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactChangeEmailCaller']>>(async () => {
      throw Object.assign(new Error('unknown method contact.change_email'), { code: 'unknown_method' });
    });
    const older = mountDana({ contactChangeEmailCaller: olderCaller });
    await older.rig.route.whenLoaded();
    await older.rig.route.openEditContactDialog(older.dana.email);
    older.rig.route.setContactDialogValues({ email: 'dana@home.example.test', phone: '+15555550123' });
    await older.rig.route.confirmContactDialog();
    expect(older.dialogHtml()).toContain(CONTACT_CHANGE_EMAIL_UPDATE);
    // The field goes back to the address it has and locks, so Save keeps the rest.
    expect(older.emailInput()).toContain('value="dana@work.example.test"');
    expect(older.emailInput()).toContain('readonly');
    expect(older.dialogHtml()).not.toContain(CHANGE_HINT);
    expect(older.contactUpsertCaller).not.toHaveBeenCalled();
    await older.rig.route.confirmContactDialog();
    expect(olderCaller).toHaveBeenCalledTimes(1);
    expect(older.contactUpsertCaller).toHaveBeenCalledWith({ email: 'dana@work.example.test', name: 'Dana Whitfield', phone: '+15555550123' });
    older.rig.route.dispose();
  });

  it('D-336 slice R — an emptied address, or one with a name around it, is stopped on the form; unwired, it stays locked', async () => {
    const m = mountDana();
    await m.rig.route.whenLoaded();
    await m.rig.route.openEditContactDialog(m.dana.email);
    for (const [typed, said] of [['', 'Email is required.'], ['Dana <dana@home.example.test>', 'Write the email address alone, like dana@example.com.']] as const) {
      m.rig.route.setContactDialogValues({ email: typed });
      await m.rig.route.confirmContactDialog();
      expect(m.dialogHtml(), typed).toContain(said);
    }
    expect(m.contactChangeEmailCaller).not.toHaveBeenCalled();
    expect(m.contactUpsertCaller).not.toHaveBeenCalled();
    m.rig.route.dispose();

    const unwired = mountDana({ contactChangeEmailCaller: undefined });
    await unwired.rig.route.whenLoaded();
    await unwired.rig.route.openEditContactDialog(unwired.dana.email);
    expect(unwired.emailInput()).toContain('readonly');
    expect(unwired.dialogHtml()).not.toContain(CHANGE_HINT);
    unwired.rig.route.dispose();
  });

  /** D-336 (the owner, 2026-11-17: *"it is okay to create a contact with just a name because it can
   *  be beneficial to PII feature"*) — New contact takes a name alone, as the Memory form's picker
   *  already could (slice H): a name in the address book is one the privacy shield masks before a
   *  cloud model sees it. Before, New contact refused an empty email ("Email is required."). */
  const mountNew = (overrides: Parameters<typeof mountRoute>[0] = {}) => {
    const added = contactRecord({ email: 'mention-only-ct-ada@_recued.invalid', _id: 'mention-only-ct-ada@_recued.invalid',
      name: 'Ada Okonkwo', contact_id: 'ct-ada', identity_status: 'mention_only' });
    const contactCreateByNameCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactCreateByNameCaller']>>(
      async ({ name }) => ({ contact: { ...added, name } }));
    const contactUpsertCaller = vi.fn<DataContactUpsertCaller>(async (args) => ({ contact: { ...added, ...args } as ContactRecord }));
    const rig = mountRoute({ contactCreateByNameCaller, contactUpsertCaller, contactAddEmailCaller: vi.fn(), ...overrides });
    const html = (): string => rig.root.children[0]?.innerHTML ?? '';
    const dialogHtml = (): string => (html().includes(DATA_ROUTE_CONTACT_DIALOG_ATTR)
      ? html().slice(html().indexOf(DATA_ROUTE_CONTACT_DIALOG_ATTR)) : '');
    return { rig, added, contactCreateByNameCaller, contactUpsertCaller, html, dialogHtml };
  };

  it('D-336 — New contact takes a name alone: added from the name, and nothing more sent when nothing more was written', async () => {
    const m = mountNew();
    await m.rig.route.whenLoaded();
    m.rig.route.openCreateContactDialog();
    expect(m.dialogHtml()).toContain(CONTACT_NAME_ALONE_HINT);
    m.rig.route.setContactDialogValues({ name: '  Ada Okonkwo ' });
    await m.rig.route.confirmContactDialog();
    expect(m.contactCreateByNameCaller).toHaveBeenCalledTimes(1);
    expect(m.contactCreateByNameCaller).toHaveBeenCalledWith({ name: 'Ada Okonkwo' });
    expect(m.contactUpsertCaller).not.toHaveBeenCalled();
    expect(m.dialogHtml()).toBe('');
    m.rig.route.dispose();
  });

  it('D-336 — a name with more: the contact is added from the name first, the rest saved under it', async () => {
    const m = mountNew();
    await m.rig.route.whenLoaded();
    m.rig.route.openCreateContactDialog();
    m.rig.route.setContactDialogValues({ name: 'Ada Okonkwo', phone: '+15555550123', company: 'Northwind' });
    await m.rig.route.confirmContactDialog();
    expect(m.contactCreateByNameCaller).toHaveBeenCalledWith({ name: 'Ada Okonkwo' });
    expect(m.contactUpsertCaller).toHaveBeenCalledWith({ email: m.added.email, name: 'Ada Okonkwo', phone: '+15555550123',
      company: 'Northwind' });
    expect(m.contactCreateByNameCaller.mock.invocationCallOrder[0]!).toBeLessThan(m.contactUpsertCaller.mock.invocationCallOrder[0]!);
    expect(m.dialogHtml()).toBe('');
    m.rig.route.dispose();
  });

  it('D-336 — neither an email nor a name is stopped on the form; an email still makes the contact keyed on it', async () => {
    const m = mountNew();
    await m.rig.route.whenLoaded();
    m.rig.route.openCreateContactDialog();
    await m.rig.route.confirmContactDialog();
    expect(m.dialogHtml()).toContain('Write an email address or a name.');
    m.rig.route.setContactDialogValues({ email: 'ada@example.test', name: 'Ada Okonkwo' });
    await m.rig.route.confirmContactDialog();
    expect(m.contactCreateByNameCaller).not.toHaveBeenCalled();
    expect(m.contactUpsertCaller).toHaveBeenCalledWith({ email: 'ada@example.test', name: 'Ada Okonkwo' });
    m.rig.route.dispose();
  });

  it('D-336 — when the rest fails after the add, Save again edits the contact added, and adds no second one', async () => {
    let busy = true;
    const contactUpsertCaller = vi.fn<DataContactUpsertCaller>(async (args) => {
      if (busy) { busy = false; throw new Error('The server is busy.'); }
      return { contact: { ...args } as ContactRecord };
    });
    const m = mountNew({ contactUpsertCaller });
    await m.rig.route.whenLoaded();
    m.rig.route.openCreateContactDialog();
    m.rig.route.setContactDialogValues({ name: 'Ada Okonkwo', phone: '+15555550123' });
    await m.rig.route.confirmContactDialog();
    expect(m.dialogHtml()).toContain('The server is busy.');
    expect(m.dialogHtml()).toContain('Edit contact');
    await m.rig.route.confirmContactDialog();
    expect(m.contactCreateByNameCaller).toHaveBeenCalledTimes(1);
    expect(contactUpsertCaller).toHaveBeenCalledTimes(2);
    expect(contactUpsertCaller).toHaveBeenLastCalledWith({ email: m.added.email, name: 'Ada Okonkwo', phone: '+15555550123' });
    expect(m.dialogHtml()).toBe('');
    m.rig.route.dispose();
  });

  it('D-336 — an older server says so and asks for an email again; a host that cannot add one by name asks for it as before', async () => {
    const older = mountNew({ contactCreateByNameCaller: vi.fn(async () => {
      throw Object.assign(new Error('unknown method contact.create_by_name'), { code: 'unknown_method' });
    }) });
    await older.rig.route.whenLoaded();
    older.rig.route.openCreateContactDialog();
    older.rig.route.setContactDialogValues({ name: 'Ada Okonkwo' });
    await older.rig.route.confirmContactDialog();
    expect(older.dialogHtml()).toContain(CONTACT_NAME_ALONE_UPDATE);
    expect(older.dialogHtml()).not.toContain(CONTACT_NAME_ALONE_HINT);
    await older.rig.route.confirmContactDialog();
    expect(older.dialogHtml()).toContain('Email is required.');
    expect(older.contactUpsertCaller).not.toHaveBeenCalled();
    older.rig.route.dispose();

    const unwired = mountRoute({ contactUpsertCaller: vi.fn<DataContactUpsertCaller>() });
    await unwired.route.whenLoaded();
    unwired.route.openCreateContactDialog();
    unwired.route.setContactDialogValues({ name: 'Ada Okonkwo' });
    await unwired.route.confirmContactDialog();
    const html = unwired.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Email is required.');
    expect(html).not.toContain(CONTACT_NAME_ALONE_HINT);
    unwired.route.dispose();
  });

  it('D-336 slice R — a page opened at the address a contact was changed from goes to the contact; a stranger\'s stays', async () => {
    const dana = contactRecord({ email: 'dana@home.example.test', _id: 'dana@home.example.test', name: 'Dana Whitfield', contact_id: 'ct-dana' });
    // As the server: the old address is no contact's own row, but it names Dana.
    const contactGetCaller = vi.fn<DataContactGetCaller>(async ({ email }) => ({ contact: email === dana.email ? dana : null }));
    const contactResolveCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactResolveCaller']>>(async ({ email }) =>
      email === 'dana@work.example.test' ? { contact_id: 'ct-dana', contact: dana } : { contact_id: null });
    const replaceState = vi.fn();
    const pushState = vi.fn();
    const rig = mountRoute({ contactGetCaller, contactResolveCaller, replaceState, pushState });
    const html = (): string => rig.root.children[0]?.innerHTML ?? '';
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('dana@work.example.test');
    await vi.waitFor(() => expect(html()).toContain(`${DATA_ROUTE_CONTACT_DETAIL_ATTR}="dana@home.example.test"`));
    expect(contactResolveCaller).toHaveBeenCalledWith({ email: 'dana@work.example.test' });
    // The address it went to replaces the old one, so Back does not return to it.
    expect(pushState.mock.calls.map((call) => call[2])).not.toContain('#data/contact/dana%40home.example.test');

    // A stranger's address is no one's: the page stays, and says so.
    await rig.route.openContactDetail('nobody@example.test');
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(html()).toContain(`${DATA_ROUTE_CONTACT_DETAIL_ATTR}="nobody@example.test"`);
    // A contact's own address is never asked about.
    expect(contactResolveCaller.mock.calls.map(([args]) => args.email)).toEqual(['dana@work.example.test', 'nobody@example.test']);
    await rig.route.openContactDetail('dana@home.example.test');
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(contactResolveCaller).toHaveBeenCalledTimes(2);
    rig.route.dispose();

    // A failed lookup, or a host that cannot make one, leaves the page where it was.
    for (const resolve of [vi.fn(async () => { throw new Error('offline'); }), undefined]) {
      const quiet = mountRoute({ contactGetCaller, ...(resolve !== undefined ? { contactResolveCaller: resolve } : {}) });
      await quiet.route.whenLoaded();
      await quiet.route.openContactDetail('dana@work.example.test');
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
      expect(quiet.root.children[0]?.innerHTML).toContain(`${DATA_ROUTE_CONTACT_DETAIL_ATTR}="dana@work.example.test"`);
      quiet.route.dispose();
    }
  });

  it('D-336 slice I — a page opened by the placeholder a contact had goes to its address; a real address stays put', async () => {
    const m = mountMia();
    await m.rig.route.whenLoaded();
    await m.contactAddEmailCaller({ contact_id: 'ct-mia', email: 'mia@example.test' });
    await m.rig.route.openContactDetail(m.mia.email);
    await vi.waitFor(() => expect(m.html()).toContain(`${DATA_ROUTE_CONTACT_DETAIL_ATTR}="mia@example.test"`));
    m.rig.route.dispose();

    const rig = mountRoute({ contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({ contact: contactRecord({ email: 'samuel@example.com', _id: 'samuel@example.com' }) })) });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('sam@example.com');
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(rig.root.children[0]?.innerHTML).toContain(`${DATA_ROUTE_CONTACT_DETAIL_ATTR}="sam@example.com"`);
    rig.route.dispose();
  });

  it('D-336 slice E — a summary the owner writes stays theirs, and a part left out is asked for', async () => {
    const memoryCreateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryCreateCaller']>>(
      async () => ({ memory_id: 'umem_new', provenance_edges_written: 0 }),
    );
    const rig = mountRoute({ initialTab: 'memory', memoryListCaller: vi.fn(async () => ({ entries: [] })), memoryCreateCaller });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;
    emitClick(routeRoot, MEMORY_ADD_ACTION);
    emitMemoryInput(routeRoot, 'kind', 'fact');
    emitMemoryInput(routeRoot, 'summary', 'Mia, Dana’s eldest');
    emitClick(routeRoot, MEMORY_CLAIM_ADD_ACTION);
    emitMemoryInput(routeRoot, 'claim-subject', 'Mia');
    emitMemoryInput(routeRoot, 'claim-relation', 'daughter of');
    emitClick(routeRoot, MEMORY_COMPOSE_SUBMIT_ACTION);
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    expect(memoryCreateCaller).not.toHaveBeenCalled();
    expect(routeRoot.innerHTML).toContain('A relationship needs a first part, a relation and a second part.');
    emitClick(routeRoot, MEMORY_CLAIM_YOU_ACTION, { 'data-memory-claim-end': 'object' });
    emitClick(routeRoot, MEMORY_COMPOSE_SUBMIT_ACTION);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(memoryCreateCaller).toHaveBeenCalledWith({
      kind: 'fact', summary: 'Mia, Dana’s eldest', body: '',
      claim: { subject: { text: 'Mia' }, relation: 'daughter of', object: { owner: true } },
    });
    rig.route.dispose();
  });

  it('D-336 slice E — a relationship alone is a change Cancel asks about', async () => {
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller: vi.fn(async () => ({ entries: [] })),
      memoryCreateCaller: vi.fn(async () => ({ memory_id: 'x', provenance_edges_written: 0 })),
    });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;
    emitClick(routeRoot, MEMORY_ADD_ACTION);
    emitClick(routeRoot, MEMORY_COMPOSE_CANCEL_ACTION);
    expect(routeRoot.innerHTML, 'an untouched form closes').not.toContain(MEMORY_COMPOSE_DISCARD_GUARD_ATTR);
    emitClick(routeRoot, MEMORY_ADD_ACTION);
    emitClick(routeRoot, MEMORY_CLAIM_ADD_ACTION);
    emitMemoryInput(routeRoot, 'claim-subject', 'Mia');
    emitClick(routeRoot, MEMORY_COMPOSE_CANCEL_ACTION);
    expect(routeRoot.innerHTML).toContain(MEMORY_COMPOSE_DISCARD_GUARD_ATTR);
    rig.route.dispose();
  });

  it("D-336 slice E — editing a note shows its relationship, and removing it drops it from the note", async () => {
    const claim = { subject: { text: 'Mia' }, relation: 'daughter of', object: { text: 'Dana' } };
    const memoryGetCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryGetCaller']>>(async ({ memory_id }) => ({
      memory_id, origin_actor: 'user_self' as const, kind: 'fact', ts: NOW, summary: "Mia is Dana's daughter", claim,
    }));
    const memoryUpdateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryUpdateCaller']>>(
      async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 }),
    );
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller: vi.fn(async () => ({ entries: [{ memory_id: 'umem_1', origin_actor: 'user_self' as const, kind: 'fact', ts: NOW, summary: "Mia is Dana's daughter", claim }] })),
      memoryGetCaller,
      memoryCreateCaller: vi.fn(async () => ({ memory_id: 'x', provenance_edges_written: 0 })),
      memoryUpdateCaller,
    });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;
    emitClick(routeRoot, MEMORY_EDIT_ACTION, { 'data-memory-id': 'umem_1' });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(routeRoot.innerHTML).toContain('value="daughter of"');
    emitClick(routeRoot, MEMORY_CLAIM_REMOVE_ACTION);
    expect(routeRoot.innerHTML).toContain('Add a relationship');
    emitClick(routeRoot, MEMORY_COMPOSE_SUBMIT_ACTION);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(memoryUpdateCaller).toHaveBeenCalledWith({
      memory_id: 'umem_1', kind: 'fact', summary: "Mia is Dana's daughter", body: '', claim: null,
    });
    rig.route.dispose();
  });

  it("D-336 slice D — a contact's page lists what memory says they are to others, each sentence opening its note", async () => {
    const claimsCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactClaimsCaller']>>(async () => ({
      claims: [
        { memory_id: 'umem_2', origin_actor: 'contracted_user' as const, ts: NOW, by: 'record' as const,
          claim: { subject: { text: 'Mia' }, relation: 'daughter of', object: { contact_id: 'ct-sam', name: 'Sam Rivera' } } },
        { memory_id: 'umem_1', origin_actor: 'user_self' as const, ts: NOW - 1, by: 'name' as const,
          claim: { subject: { text: 'Sam Rivera' }, relation: 'lives in', object: { text: 'Cork' } } },
      ],
    }));
    const rig = mountRoute({ initialTab: 'contact', contactClaimsCaller: claimsCaller });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('sam@example.com');
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    const html = rig.root.children[0]!.innerHTML;
    expect(claimsCaller).toHaveBeenCalledWith('sam@example.com');
    expect(html).toContain('>Relationships</h3>');
    // Escaped as the page writes text: the apostrophe is `&#39;`.
    expect(html).toContain(`<a href="#data/memory/umem_2">Mia is Sam Rivera&#39;s daughter.</a>`);
    expect(html).toContain(`<a href="#data/memory/umem_1">Sam Rivera lives in Cork.</a> <span class="data-row-subtle data-contact-relationship-match">matched by name</span>`);
    // The section sits above the timeline.
    expect(html.indexOf('>Relationships</h3>')).toBeLessThan(html.indexOf('>Activity</h3>'));
    rig.route.dispose();
  });

  it('D-336 slice D — no section when no note names the contact, a status when the read fails, none on an older server', async () => {
    const page = async (caller: NonNullable<BootstrapDataRouteOptions['contactClaimsCaller']>) => {
      const rig = mountRoute({ initialTab: 'contact', contactClaimsCaller: caller });
      await rig.route.whenLoaded();
      await rig.route.openContactDetail('sam@example.com');
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      const html = rig.root.children[0]!.innerHTML;
      rig.route.dispose();
      return html;
    };
    expect(await page(async () => ({ claims: [] }))).not.toContain('Relationships');
    expect(await page(async () => { throw new Error('boom'); })).toContain('Relationships could not be read. Reopen the contact to retry.');
    const old = Object.assign(new Error('unknown method memory.claims'), { code: 'unknown_method' });
    expect(await page(async () => { throw old; })).not.toContain('Relationships');
  });

  describe('D-336 — a "matched by name" relationship offers to link the name to this contact', () => {
    const own = { memory_id: 'umem_1', origin_actor: 'user_self' as const, ts: NOW - 1, by: 'name' as const,
      claim: { subject: { text: 'Sam Rivera' }, relation: 'lives in', object: { text: 'Cork' } } };
    const agent = { memory_id: 'umem_2', origin_actor: 'contracted_user' as const, ts: NOW, by: 'name' as const,
      claim: { subject: { text: 'Mia' }, relation: 'daughter of', object: { text: 'sam  RIVERA' } } };
    const SAM = { contact_id: 'ct-sam', name: 'Sam Rivera' };
    const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
    const open = async (claims: MemoryClaimsEntry[][], over: Partial<Parameters<typeof mountRoute>[0]> = {}) => {
      const answers = [...claims];
      const claimsCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['contactClaimsCaller']>>(async () => ({ claims: answers.length > 1 ? answers.shift()! : answers[0]! }));
      const rig = mountRoute({
        initialTab: 'contact', contactClaimsCaller: claimsCaller,
        contactGetCaller: vi.fn(async () => ({ contact: contactRecord({ contact_id: 'ct-sam' }) })),
        ...over,
      });
      await rig.route.whenLoaded();
      await rig.route.openContactDetail('sam@example.com');
      await flush();
      return { rig, claimsCaller, routeRoot: rig.root.children[0]! };
    };
    const LINK = (id: string, sentence: string) => `<button type="button" class="data-button" data-recued-data-action="link-contact-relationship" data-relationship-id="${id}" `
      + `aria-label="Link to this contact: ${sentence}">Link to this contact</button>`;

    it("links the owner's own note in place, and the list read again shows it linked", async () => {
      const memoryGetCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryGetCaller']>>(async () => ({ ...own, kind: 'note', body: 'b' }));
      const memoryUpdateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryUpdateCaller']>>(async () => ({ memory_id: 'umem_1', provenance_edges_written: 0 }));
      const linked = { ...own, by: 'record' as const, claim: { ...own.claim, subject: SAM } };
      const { rig, claimsCaller, routeRoot } = await open([[own], [linked]], { memoryGetCaller, memoryUpdateCaller, memoryReplaceCaller: vi.fn() });
      expect(claimsCaller).toHaveBeenCalledWith('ct-sam');
      expect(routeRoot.innerHTML).toContain(`<span class="data-row-subtle data-contact-relationship-match">matched by name</span> ${LINK('umem_1', 'Sam Rivera lives in Cork.')}`);
      emitClick(routeRoot, 'link-contact-relationship', { 'data-relationship-id': 'umem_1' });
      expect(routeRoot.innerHTML).toContain('aria-disabled="true" aria-busy="true">Linking…</button>');
      await flush();
      expect(memoryGetCaller).toHaveBeenCalledWith({ memory_id: 'umem_1' });
      // Only the claim is sent, the matching end linked; the note's words stay as they are.
      expect(memoryUpdateCaller).toHaveBeenCalledWith({ memory_id: 'umem_1', claim: { ...own.claim, subject: SAM } });
      expect(claimsCaller).toHaveBeenCalledTimes(2);
      const html = routeRoot.innerHTML;
      expect(html).toContain('<p role="status">Linked.</p>');
      expect(html).not.toContain('matched by name');
      expect(html).not.toContain('link-contact-relationship');
      rig.route.dispose();
    });

    it("replaces an AI's note with the owner's version, its words and date kept, and says the note is now theirs", async () => {
      const memoryGetCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryGetCaller']>>(async () => ({
        ...agent, kind: 'chat_memory', summary: "Mia is Sam's daughter.", body: 'From the chat.', event_at: 5,
      }));
      const memoryReplaceCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryReplaceCaller']>>(async () => ({ memory_id: 'umem_3', provenance_edges_written: 1 }));
      const memoryUpdateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryUpdateCaller']>>();
      const { rig, routeRoot } = await open([[agent], []], { memoryGetCaller, memoryReplaceCaller, memoryUpdateCaller });
      // The name matches as a key does, whatever its spacing and case.
      expect(routeRoot.innerHTML).toContain(LINK('umem_2', 'Mia is sam  RIVERA&#39;s daughter.'));
      emitClick(routeRoot, 'link-contact-relationship', { 'data-relationship-id': 'umem_2' });
      await flush();
      expect(memoryReplaceCaller).toHaveBeenCalledWith({
        memory_id: 'umem_2', kind: 'chat_memory', summary: "Mia is Sam's daughter.", body: 'From the chat.', event_at: 5,
        claim: { ...agent.claim, object: SAM },
      });
      expect(memoryUpdateCaller).not.toHaveBeenCalled();
      expect(routeRoot.innerHTML).toContain('<p role="status">Linked. The note is now yours, in place of the AI’s.</p>');
      rig.route.dispose();
    });

    it('offers no link where it could be wrong or cannot be made', async () => {
      const callers = { memoryGetCaller: vi.fn(), memoryUpdateCaller: vi.fn(), memoryReplaceCaller: vi.fn() };
      const rows: MemoryClaimsEntry[] = [
        // Linked already, at one end or at the other with their name in words too.
        { ...own, memory_id: 'umem_a', by: 'record', claim: { ...own.claim, subject: SAM } },
        { ...own, memory_id: 'umem_e', by: 'record', claim: { subject: { text: 'Sam Rivera' }, relation: 'friend of', object: SAM } },
        // The name is a place here: "lives in" takes a place as its second part.
        { ...own, memory_id: 'umem_b', claim: { subject: { text: 'Mia' }, relation: 'lives in', object: { text: 'Sam Rivera' } } },
        // Both parts name them, so neither is known to be them.
        { ...own, memory_id: 'umem_c', claim: { subject: { text: 'Sam Rivera' }, relation: 'friend of', object: { text: 'Sam Rivera' } } },
        // A run's record is no note to change.
        { ...own, memory_id: 'umem_d', origin_actor: 'system' as never },
      ];
      const { rig, routeRoot } = await open([rows], callers);
      expect(routeRoot.innerHTML).toContain('data-contact-relationship="umem_d"');
      expect(routeRoot.innerHTML).not.toContain('link-contact-relationship');
      rig.route.dispose();
      // Without the callers to change a note, or a contact id to link to, there is no button.
      const noWrite = await open([[own, agent]], { memoryGetCaller: vi.fn() });
      expect(noWrite.routeRoot.innerHTML).toContain('matched by name');
      expect(noWrite.routeRoot.innerHTML).not.toContain('link-contact-relationship');
      noWrite.rig.route.dispose();
      const noId = await open([[own, agent]], { ...callers, contactGetCaller: vi.fn(async () => ({ contact: contactRecord() })) });
      expect(noId.routeRoot.innerHTML).toContain('matched by name');
      expect(noId.routeRoot.innerHTML).not.toContain('link-contact-relationship');
      noId.rig.route.dispose();
    });

    it('says why a link failed on its line, and a note that changed since is not linked blind', async () => {
      const memoryUpdateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryUpdateCaller']>>(async () => { throw new Error('The server <said> no'); });
      const memoryGetCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryGetCaller']>>(async () => ({ ...own, kind: 'note' }));
      const { rig, claimsCaller, routeRoot } = await open([[own]], { memoryGetCaller, memoryUpdateCaller });
      emitClick(routeRoot, 'link-contact-relationship', { 'data-relationship-id': 'umem_1' });
      await flush();
      expect(routeRoot.innerHTML).toContain(`${LINK('umem_1', 'Sam Rivera lives in Cork.')}<span class="data-contact-mail-error" role="alert"> The server &lt;said&gt; no</span>`);
      expect(claimsCaller).toHaveBeenCalledTimes(1);
      // The note no longer names them in words (linked elsewhere since): nothing is written.
      memoryGetCaller.mockResolvedValueOnce({ ...own, kind: 'note', claim: { ...own.claim, subject: { contact_id: 'ct-other', name: 'Sam Rivera' } } });
      memoryUpdateCaller.mockClear();
      emitClick(routeRoot, 'link-contact-relationship', { 'data-relationship-id': 'umem_1' });
      await flush();
      expect(memoryUpdateCaller).not.toHaveBeenCalled();
      expect(routeRoot.innerHTML).toContain('This note no longer names this contact in words. Reopen the contact to see it.');
      rig.route.dispose();
    });

    it('an older server with no memory.replace says it needs an update', async () => {
      const old = Object.assign(new Error('unknown method memory.replace'), { code: 'unknown_method' });
      const { rig, routeRoot } = await open([[agent]], {
        memoryGetCaller: vi.fn(async () => ({ ...agent, kind: 'chat_memory' })),
        memoryReplaceCaller: vi.fn(async () => { throw old; }),
      });
      emitClick(routeRoot, 'link-contact-relationship', { 'data-relationship-id': 'umem_2' });
      await flush();
      expect(routeRoot.innerHTML).toContain('Your Recued server needs an update to link an AI’s note.');
      rig.route.dispose();
    });
  });

  it("D-336 slice D — #data/memory/<id> opens that note in the Memory lens", async () => {
    const memoryGetCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryGetCaller']>>(async ({ memory_id }) => ({
      memory_id, origin_actor: 'contracted_user' as const, kind: 'chat_memory', ts: NOW, summary: "Mia is Sam Rivera's daughter",
    }));
    const rig = mountRoute({
      initialTab: 'memory',
      initialEntityId: 'umem_2',
      memoryListCaller: vi.fn(async () => ({ entries: [] })),
      memoryGetCaller,
    });
    await rig.route.whenLoaded();
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(memoryGetCaller).toHaveBeenCalledWith({ memory_id: 'umem_2' });
    expect(rig.root.children[0]!.innerHTML).toMatch(/<h3[^>]*data-recued-memory-detail-heading[^>]*>Mia is Sam Rivera&#39;s daughter<\/h3>/);
    rig.route.dispose();
  });

  it('D-336 — exports a note with its claim, a linked end as its name and id, as memory.import reads it', async () => {
    const claim = {
      subject: { text: 'Mia' },
      relation: 'daughter of',
      object: { contact_id: 'ct-dana', name: 'Dana Whitfield' },
    } as const;
    const memoryListCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryListCaller']>>(
      async () => ({
        entries: [{
          memory_id: 'umem_1',
          origin_actor: 'contracted_user',
          kind: 'chat_memory',
          summary: "Mia is Dana Whitfield's daughter",
          ts: NOW,
          claim,
        }],
      }),
    );
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller,
      memoryGetCaller: vi.fn(async ({ memory_id }) => ({ memory_id, origin_actor: 'contracted_user' as const, kind: 'chat_memory', ts: NOW })),
      memoryCreateCaller: vi.fn(async () => ({ memory_id: 'x', provenance_edges_written: 0 })),
      memoryImportCaller: vi.fn(async () => ({ merged: 0, inserted: 0, deduped: 0, skipped: 0 })),
    });
    // The download: a Blob of the JSON, and an anchor the route clicks.
    const files: string[] = [];
    const doc = rig.doc as unknown as Record<string, unknown>;
    doc.body = makeFakeEl('body');
    const createElement = rig.doc.createElement;
    doc.createElement = (tag: string) => Object.assign(createElement(tag), { click: () => undefined });
    doc.defaultView = {
      Blob: class { constructor(readonly parts: string[]) {} },
      URL: {
        createObjectURL: (blob: { parts: string[] }) => { files.push(blob.parts.join('')); return 'blob:memory'; },
        revokeObjectURL: () => undefined,
      },
    };
    await rig.route.whenLoaded();
    emitClick(rig.root.children[0]!, MEMORY_EXPORT_ACTION);
    for (let i = 0; i < 12; i += 1) await Promise.resolve();

    expect(files).toHaveLength(1);
    const exported = JSON.parse(files[0]!) as { entries: Array<Record<string, unknown>> };
    expect(exported.entries).toEqual([{
      memory_id: 'umem_1', origin_actor: 'contracted_user', kind: 'chat_memory', ts: NOW,
      summary: "Mia is Dana Whitfield's daughter", claim,
    }]);
    rig.route.dispose();
  });

  it('reviews an unfinished Memory compose before Cancel discards it', async () => {
    const memoryListCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryListCaller']>>(
      async () => ({
        entries: [{
          memory_id: 'memory-1',
          origin_actor: 'user_self',
          kind: 'note',
          summary: 'Saved memory',
          body_preview: 'Saved body',
          has_body: true,
          ts: NOW,
        }],
      }),
    );
    const memoryGetCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryGetCaller']>>(
      async ({ memory_id }) => ({
        memory_id,
        origin_actor: 'user_self',
        kind: 'note',
        body: 'Saved body',
        ts: NOW,
      }),
    );
    const memoryCreateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryCreateCaller']>>(
      async () => ({ memory_id: 'memory-new', provenance_edges_written: 0 }),
    );
    const memoryUpdateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryUpdateCaller']>>(
      async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 }),
    );
    const memoryDeleteCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryDeleteCaller']>>(
      async ({ memory_id }) => ({ memory_id, deleted: true, redacted: false }),
    );
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller,
      memoryGetCaller,
      memoryCreateCaller,
      memoryUpdateCaller,
      memoryDeleteCaller,
    });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;

    emitClick(routeRoot, MEMORY_ADD_ACTION);
    emitMemoryInput(routeRoot, 'kind', 'preference');
    emitMemoryInput(routeRoot, 'body', 'Keep answers concise');
    emitClick(routeRoot, MEMORY_COMPOSE_CANCEL_ACTION);

    expect(routeRoot.innerHTML).toContain(MEMORY_COMPOSE_DISCARD_GUARD_ATTR);
    expect(routeRoot.innerHTML).toContain('Keep answers concise');
    expect(routeRoot.innerHTML).toContain(
      'class="memory-compose-editor" inert aria-hidden="true"',
    );

    emitClick(routeRoot, MEMORY_COMPOSE_DISCARD_KEEP_ACTION);
    expect(routeRoot.innerHTML).not.toContain(MEMORY_COMPOSE_DISCARD_GUARD_ATTR);
    expect(routeRoot.innerHTML).toContain('Keep answers concise');

    emitClick(routeRoot, MEMORY_COMPOSE_CANCEL_ACTION);
    emitClick(routeRoot, MEMORY_COMPOSE_DISCARD_COMMIT_ACTION);
    expect(routeRoot.innerHTML).not.toContain('New memory');
    expect(routeRoot.innerHTML).toContain(MEMORY_ADD_ACTION);
    expect(memoryCreateCaller).not.toHaveBeenCalled();

    emitClick(routeRoot, MEMORY_EDIT_ACTION, {
      'data-memory-id': 'memory-1',
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(routeRoot.innerHTML).toContain(
      'role="form" aria-label="Edit memory"',
    );
    expect(routeRoot.innerHTML).toContain('Saved body');

    emitMemoryInput(routeRoot, 'body', 'Edited but unfinished');
    emitClick(routeRoot, MEMORY_COMPOSE_CANCEL_ACTION);
    expect(routeRoot.innerHTML).toContain(MEMORY_COMPOSE_DISCARD_GUARD_ATTR);
    expect(routeRoot.innerHTML).toContain('Edited but unfinished');
    emitClick(routeRoot, MEMORY_COMPOSE_DISCARD_COMMIT_ACTION);
    expect(routeRoot.innerHTML).not.toContain(
      'role="form" aria-label="Edit memory"',
    );
    expect(routeRoot.innerHTML).toContain('Saved memory');
    expect(memoryUpdateCaller).not.toHaveBeenCalled();
    rig.route.dispose();
  });

  describe("replacing an agent's note with your own version (D-198 §12)", () => {
    const agentNote = {
      memory_id: 'umem_agent', origin_actor: 'contracted_user' as const, kind: 'chat_memory',
      summary: 'Dana prefers phone calls', body_preview: 'Dana prefers phone calls', has_body: true, ts: NOW,
    };
    const mountReplace = (memoryReplaceCaller: NonNullable<BootstrapDataRouteOptions['memoryReplaceCaller']>) => {
      const memoryCreateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryCreateCaller']>>(
        async () => ({ memory_id: 'umem_unlinked', provenance_edges_written: 0 }),
      );
      const rig = mountRoute({
        initialTab: 'memory',
        memoryListCaller: vi.fn(async () => ({ entries: [agentNote] })),
        memoryGetCaller: vi.fn(async ({ memory_id }) => ({
          memory_id, origin_actor: 'contracted_user' as const, kind: 'chat_memory',
          summary: 'Dana prefers phone calls', body: 'Dana prefers phone calls, not texts', ts: NOW,
        })),
        memoryCreateCaller,
        memoryUpdateCaller: vi.fn(async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 })),
        memoryDeleteCaller: vi.fn(async ({ memory_id }) => ({ memory_id, deleted: false, redacted: true })),
        memoryReplaceCaller,
      });
      return { rig, memoryCreateCaller };
    };
    const openAndSave = async (routeRoot: FakeEl): Promise<void> => {
      emitClick(routeRoot, MEMORY_REPLACE_ACTION, { 'data-memory-id': 'umem_agent' });
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
      expect(routeRoot.innerHTML).toContain('role="form" aria-label="Replace with your version"');
      // prefilled from the FULL entry (`memory.get`), not the feed's preview
      expect(routeRoot.innerHTML).toContain('Dana prefers phone calls, not texts');
      emitMemoryInput(routeRoot, 'summary', 'Dana prefers email');
      emitMemoryInput(routeRoot, 'body', 'Dana prefers email, never calls');
      emitClick(routeRoot, MEMORY_COMPOSE_SUBMIT_ACTION);
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    };

    it('opens the form prefilled from the agent note and saves through memory.replace, never memory.create', async () => {
      const memoryReplaceCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryReplaceCaller']>>(
        async () => ({ memory_id: 'umem_mine', provenance_edges_written: 0 }),
      );
      const { rig, memoryCreateCaller } = mountReplace(memoryReplaceCaller);
      await rig.route.whenLoaded();
      const routeRoot = rig.root.children[0]!;
      await openAndSave(routeRoot);
      await rig.route.whenLoaded();

      expect(memoryReplaceCaller).toHaveBeenCalledWith({
        memory_id: 'umem_agent', kind: 'chat_memory',
        summary: 'Dana prefers email', body: 'Dana prefers email, never calls',
      });
      expect(memoryCreateCaller).not.toHaveBeenCalled();
      expect(routeRoot.innerHTML).not.toContain('aria-label="Replace with your version"');
      rig.route.dispose();
    });

    it('⛔ an older server without memory.replace: says it needs an update and saves nothing in its place', async () => {
      const memoryReplaceCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryReplaceCaller']>>(async () => {
        throw Object.assign(new Error('unknown method memory.replace'), { code: 'unknown_method' });
      });
      const { rig, memoryCreateCaller } = mountReplace(memoryReplaceCaller);
      await rig.route.whenLoaded();
      const routeRoot = rig.root.children[0]!;
      await openAndSave(routeRoot);

      expect(memoryReplaceCaller).toHaveBeenCalledTimes(1);
      expect(routeRoot.innerHTML).toContain('needs an update to replace an agent’s note');
      expect(routeRoot.innerHTML).toContain('aria-label="Replace with your version"');
      expect(memoryCreateCaller).not.toHaveBeenCalled();
      rig.route.dispose();
    });
  });

  describe("revoking an agent's note (D-198 §13)", () => {
    it('Revoke and Un-revoke call their own methods and the feed is read again after each', async () => {
      let revokedAt: number | undefined;
      const memoryListCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryListCaller']>>(async () => ({
        entries: [{
          memory_id: 'umem_agent', origin_actor: 'contracted_user', kind: 'chat_memory',
          summary: 'Dana prefers phone calls', ts: NOW,
          ...(revokedAt !== undefined ? { revoked_at: revokedAt } : {}),
        }],
      }));
      const memoryRevokeCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryRevokeCaller']>>(async ({ memory_id }) => {
        revokedAt = NOW;
        return { memory_id, versions: 1 };
      });
      const memoryUnrevokeCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryUnrevokeCaller']>>(async ({ memory_id }) => {
        revokedAt = undefined;
        return { memory_id, versions: 1 };
      });
      const rig = mountRoute({
        initialTab: 'memory',
        memoryListCaller,
        memoryGetCaller: vi.fn(async ({ memory_id }) => ({
          memory_id, origin_actor: 'contracted_user' as const, kind: 'chat_memory', ts: NOW,
          ...(revokedAt !== undefined ? { revoked_at: revokedAt } : {}),
        })),
        memoryCreateCaller: vi.fn(async () => ({ memory_id: 'x', provenance_edges_written: 0 })),
        memoryUpdateCaller: vi.fn(async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 })),
        memoryDeleteCaller: vi.fn(async ({ memory_id }) => ({ memory_id, deleted: true, redacted: false })),
        memoryRevokeCaller,
        memoryUnrevokeCaller,
      });
      await rig.route.whenLoaded();
      const routeRoot = rig.root.children[0]!;
      emitClick(routeRoot, MEMORY_OPEN_ACTION, { 'data-memory-id': 'umem_agent' });
      await vi.waitFor(() => expect(routeRoot.innerHTML).toContain('>Revoke<'));

      emitClick(routeRoot, MEMORY_REVOKE_ACTION, { 'data-memory-id': 'umem_agent' });
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      await rig.route.whenLoaded();
      expect(memoryRevokeCaller).toHaveBeenCalledWith({ memory_id: 'umem_agent' });
      expect(routeRoot.innerHTML).toContain('You revoked this');
      expect(routeRoot.innerHTML).toContain('>Un-revoke<');

      emitClick(routeRoot, MEMORY_UNREVOKE_ACTION, { 'data-memory-id': 'umem_agent' });
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      await rig.route.whenLoaded();
      expect(memoryUnrevokeCaller).toHaveBeenCalledWith({ memory_id: 'umem_agent' });
      expect(routeRoot.innerHTML).not.toContain('You revoked this');
      expect(routeRoot.innerHTML).toContain('>Revoke<');
      rig.route.dispose();
    });

    it('⛔ an older server without memory.revoke: says it needs an update, in the reader', async () => {
      const memoryRevokeCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryRevokeCaller']>>(async () => {
        throw Object.assign(new Error('unknown method memory.revoke'), { code: 'unknown_method' });
      });
      const rig = mountRoute({
        initialTab: 'memory',
        memoryListCaller: vi.fn(async () => ({
          entries: [{ memory_id: 'umem_agent', origin_actor: 'contracted_user' as const, kind: 'chat_memory', summary: 'Dana prefers phone calls', ts: NOW }],
        })),
        memoryGetCaller: vi.fn(async ({ memory_id }) => ({ memory_id, origin_actor: 'contracted_user' as const, kind: 'chat_memory', ts: NOW })),
        memoryCreateCaller: vi.fn(async () => ({ memory_id: 'x', provenance_edges_written: 0 })),
        memoryUpdateCaller: vi.fn(async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 })),
        memoryDeleteCaller: vi.fn(async ({ memory_id }) => ({ memory_id, deleted: true, redacted: false })),
        memoryRevokeCaller,
      });
      await rig.route.whenLoaded();
      const routeRoot = rig.root.children[0]!;
      emitClick(routeRoot, MEMORY_OPEN_ACTION, { 'data-memory-id': 'umem_agent' });
      await vi.waitFor(() => expect(routeRoot.innerHTML).toContain('>Revoke<'));
      emitClick(routeRoot, MEMORY_REVOKE_ACTION, { 'data-memory-id': 'umem_agent' });
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      expect(memoryRevokeCaller).toHaveBeenCalledTimes(1);
      expect(routeRoot.innerHTML).toContain('Your Recued server needs an update to revoke a memory.');
      expect(routeRoot.innerHTML).toContain('>Revoke<');
      rig.route.dispose();
    });
  });

  describe("the Delete confirm's count (D-198 §13)", () => {
    const COUNTED = 'An agent has saved this 3 times. Mark it wrong so it asks you first?';
    const PLAIN = 'Delete this memory? Its text leaves your server; the chat it came from keeps a copy.';
    const row = { 'data-memory-id': 'umem_agent' };
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    };
    const mountCount = (
      memorySavesCaller: BootstrapDataRouteOptions['memorySavesCaller'],
      entry: Record<string, unknown> = {},
    ) => {
      let revokedAt: number | undefined;
      const memoryRevokeCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryRevokeCaller']>>(async ({ memory_id }) => {
        revokedAt = NOW;
        return { memory_id, versions: 1 };
      });
      const memoryDeleteCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryDeleteCaller']>>(
        async ({ memory_id }) => ({ memory_id, deleted: true, redacted: false }),
      );
      const rig = mountRoute({
        initialTab: 'memory',
        memoryListCaller: vi.fn(async () => ({
          entries: [{
            memory_id: 'umem_agent', origin_actor: 'contracted_user' as const, kind: 'chat_memory',
            summary: "Dana Whitfield's daughter is called Mia", ts: NOW,
            ...(revokedAt !== undefined ? { revoked_at: revokedAt } : {}),
            ...entry,
          }],
        })),
        memoryGetCaller: vi.fn(async ({ memory_id }) => ({
          memory_id, origin_actor: 'contracted_user' as const, kind: 'chat_memory', ts: NOW,
          summary: "Dana Whitfield's daughter is called Mia",
          ...(revokedAt !== undefined ? { revoked_at: revokedAt } : {}),
          ...entry,
        })),
        memoryCreateCaller: vi.fn(async () => ({ memory_id: 'x', provenance_edges_written: 0 })),
        memoryUpdateCaller: vi.fn(async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 })),
        memoryDeleteCaller,
        memoryRevokeCaller,
        ...(memorySavesCaller !== undefined ? { memorySavesCaller } : {}),
      });
      return { rig, memoryRevokeCaller, memoryDeleteCaller };
    };

    it("on an agent's note, Delete asks how often it was saved, and offers to mark it wrong", async () => {
      let answer!: (result: { memory_id: string; saves: number; agents: number }) => void;
      const memorySavesCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memorySavesCaller']>>(
        () => new Promise((resolve) => { answer = resolve; }),
      );
      const { rig, memoryRevokeCaller, memoryDeleteCaller } = mountCount(memorySavesCaller);
      await rig.route.whenLoaded();
      const routeRoot = rig.root.children[0]!;
      emitClick(routeRoot, MEMORY_OPEN_ACTION, row);
      await flush();

      emitClick(routeRoot, MEMORY_DELETE_ACTION, row);
      expect(memorySavesCaller).toHaveBeenCalledWith({ memory_id: 'umem_agent' });
      expect(routeRoot.innerHTML).toMatch(new RegExp(`"${MEMORY_DELETE_ACTION}"[^>]*aria-busy="true"[^>]*>Checking…<`));
      expect(routeRoot.innerHTML).not.toContain(MEMORY_DELETE_CONFIRM_ACTION);
      // Pressed again while it asks: one question.
      emitClick(routeRoot, MEMORY_DELETE_ACTION, row);
      expect(memorySavesCaller).toHaveBeenCalledTimes(1);

      answer({ memory_id: 'umem_agent', saves: 3, agents: 1 });
      await flush();
      expect(routeRoot.innerHTML).toContain(COUNTED);
      expect(routeRoot.innerHTML).toMatch(new RegExp(`"${MEMORY_REVOKE_ACTION}"[^>]*>Mark it wrong<`));
      expect(routeRoot.innerHTML).toMatch(new RegExp(`"${MEMORY_DELETE_CONFIRM_ACTION}"[^>]*>Delete<`));

      emitClick(routeRoot, MEMORY_REVOKE_ACTION, row);
      await flush();
      await rig.route.whenLoaded();
      expect(memoryRevokeCaller).toHaveBeenCalledWith({ memory_id: 'umem_agent' });
      expect(memoryDeleteCaller).not.toHaveBeenCalled();
      expect(routeRoot.innerHTML).not.toContain(MEMORY_DELETE_CONFIRM_ACTION);
      expect(routeRoot.innerHTML).toContain('You revoked this');
      rig.route.dispose();
    });

    it("a late answer never opens a confirm the owner has moved on from", async () => {
      const answers: Array<(result: { memory_id: string; saves: number; agents: number }) => void> = [];
      const memorySavesCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memorySavesCaller']>>(
        () => new Promise((resolve) => { answers.push(resolve); }),
      );
      const rig = mountRoute({
        initialTab: 'memory',
        memoryListCaller: vi.fn(async () => ({
          entries: [
            { memory_id: 'umem_agent', origin_actor: 'contracted_user' as const, kind: 'chat_memory', summary: 'Mia', ts: NOW },
            { memory_id: 'umem_mine', origin_actor: 'user_self' as const, kind: 'note', summary: 'mine', ts: NOW - 1 },
          ],
        })),
        memoryGetCaller: vi.fn(async ({ memory_id }) => ({
          memory_id,
          origin_actor: memory_id === 'umem_mine' ? 'user_self' as const : 'contracted_user' as const,
          kind: 'chat_memory', summary: memory_id === 'umem_mine' ? 'mine' : 'Mia', ts: NOW, body: 'full',
        })),
        memoryCreateCaller: vi.fn(async () => ({ memory_id: 'x', provenance_edges_written: 0 })),
        memoryUpdateCaller: vi.fn(async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 })),
        memoryDeleteCaller: vi.fn(async ({ memory_id }) => ({ memory_id, deleted: true, redacted: false })),
        memorySavesCaller,
      });
      await rig.route.whenLoaded();
      const routeRoot = rig.root.children[0]!;
      emitClick(routeRoot, MEMORY_OPEN_ACTION, row);
      await flush();
      // Move from the agent's pending review to your own entry.
      emitClick(routeRoot, MEMORY_DELETE_ACTION, row);
      emitClick(routeRoot, MEMORY_OPEN_ACTION, { 'data-memory-id': 'umem_mine' });
      await flush();
      emitClick(routeRoot, MEMORY_DELETE_ACTION, { 'data-memory-id': 'umem_mine' });
      answers[0]!({ memory_id: 'umem_agent', saves: 3, agents: 1 });
      await flush();
      expect(routeRoot.innerHTML).not.toContain(COUNTED);
      expect(routeRoot.innerHTML).toMatch(new RegExp(`"${MEMORY_DELETE_CONFIRM_ACTION}"[^>]*data-memory-id="umem_mine"`));
      expect(routeRoot.innerHTML).not.toMatch(new RegExp(`"${MEMORY_DELETE_CONFIRM_ACTION}"[^>]*data-memory-id="umem_agent"`));
      emitClick(routeRoot, MEMORY_DELETE_CANCEL_ACTION, { 'data-memory-id': 'umem_mine' });

      // Delete in the detail view, then Back before the answer comes.
      emitClick(routeRoot, MEMORY_OPEN_ACTION, row);
      await flush();
      emitClick(routeRoot, MEMORY_DELETE_ACTION, row);
      emitClick(routeRoot, MEMORY_DETAIL_CLOSE_ACTION, {});
      answers[1]!({ memory_id: 'umem_agent', saves: 3, agents: 1 });
      await flush();
      expect(memorySavesCaller).toHaveBeenCalledTimes(2);
      expect(routeRoot.innerHTML).not.toContain(MEMORY_DELETE_CONFIRM_ACTION);
      expect(routeRoot.innerHTML).toMatch(new RegExp(`"${MEMORY_OPEN_ACTION}"[^>]*data-memory-id="umem_agent"`));
      rig.route.dispose();
    });

    it('Delete from that confirm deletes, and Cancel closes it', async () => {
      const { rig, memoryDeleteCaller, memoryRevokeCaller } = mountCount(
        vi.fn(async ({ memory_id }) => ({ memory_id, saves: 3, agents: 2 })),
      );
      await rig.route.whenLoaded();
      const routeRoot = rig.root.children[0]!;
      emitClick(routeRoot, MEMORY_OPEN_ACTION, row);
      await flush();
      emitClick(routeRoot, MEMORY_DELETE_ACTION, row);
      await flush();
      expect(routeRoot.innerHTML).toContain('Agents have saved this 3 times. Mark it wrong so they ask you first?');
      emitClick(routeRoot, MEMORY_DELETE_CANCEL_ACTION, row);
      expect(routeRoot.innerHTML).not.toContain('have saved this');

      emitClick(routeRoot, MEMORY_DELETE_ACTION, row);
      await flush();
      emitClick(routeRoot, MEMORY_DELETE_CONFIRM_ACTION, row);
      expect(memoryDeleteCaller).toHaveBeenCalledWith({ memory_id: 'umem_agent' });
      // While it deletes, marking it wrong instead does nothing.
      emitClick(routeRoot, MEMORY_REVOKE_ACTION, row);
      expect(memoryRevokeCaller).not.toHaveBeenCalled();
      rig.route.dispose();
    });

    it('saved once, or an older server, or a failure: the confirm it always had', async () => {
      for (const memorySavesCaller of [
        vi.fn(async ({ memory_id }: { memory_id: string }) => ({ memory_id, saves: 1, agents: 1 })),
        vi.fn(async () => { throw Object.assign(new Error('unknown method memory.saves'), { code: 'unknown_method' }); }),
        undefined,
      ]) {
        const { rig } = mountCount(memorySavesCaller);
        await rig.route.whenLoaded();
        const routeRoot = rig.root.children[0]!;
        emitClick(routeRoot, MEMORY_OPEN_ACTION, row);
        await flush();
        emitClick(routeRoot, MEMORY_DELETE_ACTION, row);
        await flush();
        expect(routeRoot.innerHTML).toContain(PLAIN);
        expect(routeRoot.innerHTML).toMatch(new RegExp(`"${MEMORY_DELETE_CONFIRM_ACTION}"[^>]*>Confirm<`));
        expect(routeRoot.innerHTML).not.toContain('Mark it wrong');
        rig.route.dispose();
      }
    });

    it('a slow answer: the confirm it always had, once the wait is up', async () => {
      const memorySavesCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memorySavesCaller']>>(() => new Promise(() => {}));
      const { rig } = mountCount(memorySavesCaller);
      await rig.route.whenLoaded();
      const routeRoot = rig.root.children[0]!;
      emitClick(routeRoot, MEMORY_OPEN_ACTION, row);
      await flush();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        emitClick(routeRoot, MEMORY_DELETE_ACTION, row);
        await vi.advanceTimersByTimeAsync(MEMORY_SAVES_WAIT_MS - 1);
        expect(routeRoot.innerHTML).toContain('>Checking…<');
        await vi.advanceTimersByTimeAsync(1);
        expect(routeRoot.innerHTML).toContain(PLAIN);
      } finally {
        vi.useRealTimers();
      }
      rig.route.dispose();
    });

    it('is not asked on a note it could not mark wrong: yours, one revoked already, or a run', async () => {
      for (const entry of [
        { origin_actor: 'user_self' },
        { revoked_at: NOW - 1 },
        { run_id: 'run-1' },
      ]) {
        const memorySavesCaller = vi.fn(async ({ memory_id }: { memory_id: string }) => ({ memory_id, saves: 3, agents: 1 }));
        const { rig } = mountCount(memorySavesCaller, entry);
        await rig.route.whenLoaded();
        const routeRoot = rig.root.children[0]!;
        emitClick(routeRoot, MEMORY_OPEN_ACTION, row);
        await flush();
        emitClick(routeRoot, MEMORY_DELETE_ACTION, row);
        await flush();
        expect(memorySavesCaller).not.toHaveBeenCalled();
        expect(routeRoot.innerHTML).toContain(MEMORY_DELETE_CONFIRM_ACTION);
        expect(routeRoot.innerHTML).not.toContain('Mark it wrong');
        rig.route.dispose();
      }
    });
  });

  it('serializes Memory compose writes and keeps its owner visible while saving', async () => {
    let finishCreate!: (result: {
      memory_id: string;
      provenance_edges_written: number;
    }) => void;
    const createPending = new Promise<{
      memory_id: string;
      provenance_edges_written: number;
    }>((resolve) => {
      finishCreate = resolve;
    });
    const memoryListCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryListCaller']>>(
      async () => ({ entries: [] }),
    );
    const memoryGetCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryGetCaller']>>(
      async ({ memory_id }) => ({
        memory_id,
        origin_actor: 'user_self',
        kind: 'note',
        body: 'Saved body',
        ts: NOW,
      }),
    );
    const memoryCreateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryCreateCaller']>>(
      () => createPending,
    );
    const memoryUpdateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryUpdateCaller']>>(
      async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 }),
    );
    const memoryDeleteCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryDeleteCaller']>>(
      async ({ memory_id }) => ({ memory_id, deleted: true, redacted: false }),
    );
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller,
      memoryGetCaller,
      memoryCreateCaller,
      memoryUpdateCaller,
      memoryDeleteCaller,
    });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;

    emitClick(routeRoot, MEMORY_ADD_ACTION);
    emitMemoryInput(routeRoot, 'kind', 'preference');
    emitMemoryInput(routeRoot, 'body', 'Keep answers concise');
    emitClick(routeRoot, MEMORY_COMPOSE_SUBMIT_ACTION);

    expect(memoryCreateCaller).toHaveBeenCalledTimes(1);
    expect(memoryCreateCaller).toHaveBeenCalledWith({
      kind: 'preference',
      body: 'Keep answers concise',
    });
    expect(routeRoot.innerHTML).toContain('Saving…');
    expect(routeRoot.innerHTML).toMatch(
      new RegExp(`${MEMORY_COMPOSE_SUBMIT_ACTION}[^>]*aria-disabled="true"[^>]*aria-busy="true"`),
    );

    emitClick(routeRoot, MEMORY_COMPOSE_SUBMIT_ACTION);
    emitClick(routeRoot, MEMORY_COMPOSE_CANCEL_ACTION);
    emitClick(routeRoot, MEMORY_LENS_SELECT_ACTION, {
      [MEMORY_LENS_VALUE_ATTR]: 'data',
    });
    expect(memoryCreateCaller).toHaveBeenCalledTimes(1);
    expect(rig.route.activeLens()).toBe('memory');
    expect(routeRoot.innerHTML).toContain('Saving…');

    finishCreate({ memory_id: 'memory-new', provenance_edges_written: 0 });
    await Promise.resolve();
    await Promise.resolve();
    await rig.route.whenLoaded();
    expect(routeRoot.innerHTML).not.toContain('New memory');
    expect(routeRoot.innerHTML).toContain(MEMORY_ADD_ACTION);
    rig.route.dispose();
  });

  it('reviews pasted Memory import JSON before Close discards it', async () => {
    const memoryListCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryListCaller']>>(
      async () => ({ entries: [] }),
    );
    const memoryGetCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryGetCaller']>>(
      async ({ memory_id }) => ({
        memory_id,
        origin_actor: 'user_self',
        kind: 'note',
        ts: NOW,
      }),
    );
    const memoryCreateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryCreateCaller']>>(
      async () => ({ memory_id: 'memory-new', provenance_edges_written: 0 }),
    );
    const memoryUpdateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryUpdateCaller']>>(
      async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 }),
    );
    const memoryDeleteCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryDeleteCaller']>>(
      async ({ memory_id }) => ({ memory_id, deleted: true, redacted: false }),
    );
    const memoryImportCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryImportCaller']>>(
      async () => ({ merged: 0, inserted: 1, deduped: 0, skipped: 0 }),
    );
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller,
      memoryGetCaller,
      memoryCreateCaller,
      memoryUpdateCaller,
      memoryDeleteCaller,
      memoryImportCaller,
    });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;

    emitClick(routeRoot, MEMORY_IMPORT_ACTION);
    emitMemoryInput(
      routeRoot,
      'import',
      '{"entries":[{"origin_actor":"user_self","kind":"note"}]}',
    );
    emitClick(routeRoot, MEMORY_IMPORT_CANCEL_ACTION);

    expect(routeRoot.innerHTML).toContain(MEMORY_IMPORT_DISCARD_GUARD_ATTR);
    expect(routeRoot.innerHTML).toContain('&quot;origin_actor&quot;');
    expect(routeRoot.innerHTML).toContain(
      'class="memory-import-editor" inert aria-hidden="true"',
    );

    emitClick(routeRoot, MEMORY_IMPORT_DISCARD_KEEP_ACTION);
    expect(routeRoot.innerHTML).not.toContain(MEMORY_IMPORT_DISCARD_GUARD_ATTR);
    expect(routeRoot.innerHTML).toContain('&quot;origin_actor&quot;');

    emitClick(routeRoot, MEMORY_IMPORT_CANCEL_ACTION);
    emitClick(routeRoot, MEMORY_IMPORT_DISCARD_COMMIT_ACTION);
    expect(routeRoot.innerHTML).not.toContain('Import memory');
    expect(routeRoot.innerHTML).toContain(MEMORY_IMPORT_ACTION);
    expect(memoryImportCaller).not.toHaveBeenCalled();
    rig.route.dispose();
  });

  it('serializes Memory imports and keeps the panel owned until completion', async () => {
    let finishImport!: (result: {
      merged: number;
      inserted: number;
      deduped: number;
      skipped: number;
    }) => void;
    const importPending = new Promise<{
      merged: number;
      inserted: number;
      deduped: number;
      skipped: number;
    }>((resolve) => {
      finishImport = resolve;
    });
    const memoryListCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryListCaller']>>(
      async () => ({ entries: [] }),
    );
    const memoryGetCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryGetCaller']>>(
      async ({ memory_id }) => ({
        memory_id,
        origin_actor: 'user_self',
        kind: 'note',
        ts: NOW,
      }),
    );
    const memoryCreateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryCreateCaller']>>(
      async () => ({ memory_id: 'memory-new', provenance_edges_written: 0 }),
    );
    const memoryUpdateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryUpdateCaller']>>(
      async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 }),
    );
    const memoryDeleteCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryDeleteCaller']>>(
      async ({ memory_id }) => ({ memory_id, deleted: true, redacted: false }),
    );
    const memoryImportCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryImportCaller']>>(
      () => importPending,
    );
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller,
      memoryGetCaller,
      memoryCreateCaller,
      memoryUpdateCaller,
      memoryDeleteCaller,
      memoryImportCaller,
    });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;

    emitClick(routeRoot, MEMORY_IMPORT_ACTION);
    emitMemoryInput(
      routeRoot,
      'import',
      '{"entries":[{"origin_actor":"user_self","kind":"note"}]}',
    );
    emitClick(routeRoot, MEMORY_IMPORT_SUBMIT_ACTION);

    expect(memoryImportCaller).toHaveBeenCalledTimes(1);
    expect(memoryImportCaller).toHaveBeenCalledWith({
      entries: [{ origin_actor: 'user_self', kind: 'note' }],
    });
    expect(routeRoot.innerHTML).toContain('Importing…');
    expect(routeRoot.innerHTML).toMatch(
      new RegExp(`${MEMORY_IMPORT_SUBMIT_ACTION}[^>]*aria-disabled="true"[^>]*aria-busy="true"`),
    );

    emitClick(routeRoot, MEMORY_IMPORT_SUBMIT_ACTION);
    emitClick(routeRoot, MEMORY_IMPORT_CANCEL_ACTION);
    emitClick(routeRoot, MEMORY_LENS_SELECT_ACTION, {
      [MEMORY_LENS_VALUE_ATTR]: 'data',
    });
    expect(memoryImportCaller).toHaveBeenCalledTimes(1);
    expect(rig.route.activeLens()).toBe('memory');
    expect(routeRoot.innerHTML).toContain('Importing…');

    finishImport({ merged: 0, inserted: 1, deduped: 0, skipped: 0 });
    await Promise.resolve();
    await Promise.resolve();
    await rig.route.whenLoaded();
    expect(routeRoot.innerHTML).toContain('Imported — merged 0, inserted 1');

    emitClick(routeRoot, MEMORY_IMPORT_CANCEL_ACTION);
    expect(routeRoot.innerHTML).not.toContain(MEMORY_IMPORT_DISCARD_GUARD_ATTR);
    expect(routeRoot.innerHTML).not.toContain('Import memory');
    expect(routeRoot.innerHTML).toContain(MEMORY_IMPORT_ACTION);
    rig.route.dispose();
  });

  it('owns Memory row deletion from confirmation through refreshed completion', async () => {
    let rowPresent = true;
    let finishDelete!: (result: {
      memory_id: string;
      deleted: boolean;
      redacted: boolean;
    }) => void;
    const deletePending = new Promise<{
      memory_id: string;
      deleted: boolean;
      redacted: boolean;
    }>((resolve) => {
      finishDelete = (result) => {
        rowPresent = false;
        resolve(result);
      };
    });
    const memoryListCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryListCaller']>>(
      async () => ({
        entries: rowPresent
          ? [{
              memory_id: 'memory-1',
              origin_actor: 'user_self',
              kind: 'preference',
              summary: 'Concise answers',
              ts: NOW,
            }]
          : [],
      }),
    );
    const memoryGetCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryGetCaller']>>(
      async ({ memory_id }) => ({
        memory_id,
        origin_actor: 'user_self',
        kind: 'preference',
        ts: NOW,
      }),
    );
    const memoryCreateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryCreateCaller']>>(
      async () => ({ memory_id: 'memory-new', provenance_edges_written: 0 }),
    );
    const memoryUpdateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryUpdateCaller']>>(
      async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 }),
    );
    const memoryDeleteCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryDeleteCaller']>>(
      () => deletePending,
    );
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller,
      memoryGetCaller,
      memoryCreateCaller,
      memoryUpdateCaller,
      memoryDeleteCaller,
    });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;
    const rowAttrs = { 'data-memory-id': 'memory-1' };

    emitClick(routeRoot, MEMORY_OPEN_ACTION, rowAttrs);
    await vi.waitFor(() => expect(routeRoot.innerHTML).toContain('>Delete</button>'));
    emitClick(routeRoot, MEMORY_DELETE_ACTION, rowAttrs);
    expect(routeRoot.innerHTML).toContain('Delete this memory?');
    emitClick(routeRoot, MEMORY_DELETE_CANCEL_ACTION, rowAttrs);
    expect(routeRoot.innerHTML).not.toContain('Delete this memory?');
    expect(routeRoot.innerHTML).toContain('>Delete</button>');

    emitClick(routeRoot, MEMORY_DELETE_ACTION, rowAttrs);
    emitClick(routeRoot, MEMORY_DELETE_CONFIRM_ACTION, rowAttrs);
    expect(memoryDeleteCaller).toHaveBeenCalledTimes(1);
    expect(memoryDeleteCaller).toHaveBeenCalledWith({ memory_id: 'memory-1' });
    expect(routeRoot.innerHTML).toContain('Deleting…');
    expect(routeRoot.innerHTML).toMatch(
      new RegExp(`${MEMORY_DELETE_CONFIRM_ACTION}[^>]*aria-disabled="true"[^>]*aria-busy="true"`),
    );

    emitClick(routeRoot, MEMORY_DELETE_CONFIRM_ACTION, rowAttrs);
    emitClick(routeRoot, MEMORY_DELETE_CANCEL_ACTION, rowAttrs);
    emitClick(routeRoot, MEMORY_LENS_SELECT_ACTION, {
      [MEMORY_LENS_VALUE_ATTR]: 'data',
    });
    expect(memoryDeleteCaller).toHaveBeenCalledTimes(1);
    expect(rig.route.activeLens()).toBe('memory');
    expect(routeRoot.innerHTML).toContain('Deleting…');

    finishDelete({ memory_id: 'memory-1', deleted: true, redacted: false });
    await Promise.resolve();
    await Promise.resolve();
    await rig.route.whenLoaded();
    expect(routeRoot.innerHTML).not.toContain('Concise answers');
    expect(routeRoot.innerHTML).toContain(MEMORY_ADD_ACTION);
    rig.route.dispose();
  });

  it('drops a stale Memory detail response after Back reopens the same row', async () => {
    let finishFirst!: (result: {
      memory_id: string;
      origin_actor: 'user_self';
      kind: string;
      body: string;
      ts: number;
    }) => void;
    let finishSecond!: typeof finishFirst;
    const first = new Promise<Parameters<typeof finishFirst>[0]>((resolve) => {
      finishFirst = resolve;
    });
    const second = new Promise<Parameters<typeof finishSecond>[0]>((resolve) => {
      finishSecond = resolve;
    });
    const reads = [first, second];
    const memoryListCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryListCaller']>>(
      async () => ({
        entries: [{
          memory_id: 'memory-1',
          origin_actor: 'user_self',
          kind: 'preference',
          summary: 'Concise answers',
          body_preview: 'Saved body',
          has_body: true,
          ts: NOW,
        }],
      }),
    );
    const memoryGetCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryGetCaller']>>(
      () => reads.shift()!,
    );
    const memoryCreateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryCreateCaller']>>(
      async () => ({ memory_id: 'memory-new', provenance_edges_written: 0 }),
    );
    const memoryUpdateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryUpdateCaller']>>(
      async ({ memory_id }) => ({ memory_id, provenance_edges_written: 0 }),
    );
    const memoryDeleteCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryDeleteCaller']>>(
      async ({ memory_id }) => ({ memory_id, deleted: true, redacted: false }),
    );
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller,
      memoryGetCaller,
      memoryCreateCaller,
      memoryUpdateCaller,
      memoryDeleteCaller,
    });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;
    const rowAttrs = { 'data-memory-id': 'memory-1' };

    emitClick(routeRoot, MEMORY_OPEN_ACTION, rowAttrs);
    expect(routeRoot.innerHTML).toContain('Loading memory…');
    emitClick(routeRoot, MEMORY_DETAIL_CLOSE_ACTION);
    emitClick(routeRoot, MEMORY_OPEN_ACTION, rowAttrs);
    expect(memoryGetCaller).toHaveBeenCalledTimes(2);
    expect(routeRoot.innerHTML).toContain('Loading memory…');

    finishFirst({
      memory_id: 'memory-1',
      origin_actor: 'user_self',
      kind: 'preference',
      body: 'Stale body',
      ts: NOW,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(routeRoot.innerHTML).toContain('Loading memory…');
    expect(routeRoot.innerHTML).not.toContain('Stale body');

    finishSecond({
      memory_id: 'memory-1',
      origin_actor: 'user_self',
      kind: 'preference',
      body: 'Fresh body',
      ts: NOW,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(routeRoot.innerHTML).toContain('Fresh body');
    expect(routeRoot.innerHTML).not.toContain('Stale body');
    rig.route.dispose();
  });

  it('shows a connect-a-source CTA instead of a bare empty message when the warehouse is empty', async () => {
    const rig = mountRoute({
      contactListCaller: vi.fn<DataContactListCaller>(async () => ({
        contacts: [],
        total: 0,
      })),
    });
    await rig.route.whenLoaded();
    const html = rig.root.children[0]?.innerHTML ?? '';
    // Cold-start nudge (UX-review step 6), not a dead-end "No contacts returned."
    expect(html).toContain('Connect a source');
    expect(html).toContain('href="#connections"');
    expect(html).not.toContain('No contacts returned.');
    rig.route.dispose();
  });

  it('browses accepted form responses as an owner-editable Received collection', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();

    await rig.route.selectTab('form_response');

    expect(rig.formResponseListCaller).toHaveBeenCalledWith({ limit: 100, include_form_choices: true });
    expect(rig.route.formResponses()).toHaveLength(1);
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(DATA_ROUTE_FORM_RESPONSE_ROW_ATTR);
    expect(html).toContain('visitor@example.test');
    expect(html).toContain('Project Brief');
    expect(html).toContain('received');

    rig.route.dispose();
  });

  it('keeps standalone form responses independent from work-entity Sources', async () => {
    const sourceListCaller = vi.fn<WorkEntitySourceListCaller>(async () => {
      throw new Error('work-entity Sources unavailable');
    });
    const rig = mountRoute({ sourceListCaller, initialTab: 'form_response' });
    await rig.route.whenLoaded();

    expect(sourceListCaller).not.toHaveBeenCalled();
    expect(rig.formResponseListCaller).toHaveBeenCalledWith({ limit: 100, include_form_choices: true });
    expect(rig.route.getLoadErrors()).toEqual({});
    expect(rig.root.children[0]?.innerHTML).toContain('visitor@example.test');
    rig.route.dispose();
  });

  it('opens a deep response view using frozen field labels and escapes visitor values', async () => {
    const response = formResponse({
      values: {
        project: '<script>not markup</script>',
        budget: 2500,
        extra_context: ['A', 'B'],
      },
    });
    const formResponseGetCaller = vi.fn<DataFormResponseGetCaller>(async () => ({
      response,
    }));
    const rig = mountRoute({ formResponseGetCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');
    await rig.route.openFormResponse('submission-1');

    expect(formResponseGetCaller).toHaveBeenCalledWith({
      submission_id: 'submission-1',
    });
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(DATA_ROUTE_FORM_RESPONSE_DETAIL_ATTR);
    expect(html).toContain('Tell us about your project');
    expect(html).toContain('Extra Context');
    expect(html).toContain('&lt;script&gt;not markup&lt;/script&gt;');
    expect(html).not.toContain('<script>not markup</script>');
    expect(html).toContain('<dt>Added</dt>');
    expect(html).toContain('submission-1');
    expect(html).toContain('endpoint-1');
    expect(html).toContain(
      `${DATA_ROUTE_FORM_RESPONSE_AUTOMATE_ATTR}="project-intake"`,
    );
    expect(html).toContain(
      'href="#kitchen/new/form-response/project-intake"',
    );
    expect(html).toContain('future owner-accepted responses');

    rig.route.closeFormResponse();
    expect(rig.root.children[0]?.innerHTML).toContain(DATA_ROUTE_FORM_RESPONSE_ROW_ATTR);
    rig.route.dispose();
  });

  it('reviews an unfinished form-response edit before returning to the list', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');
    await rig.route.openFormResponse('submission-1');
    installFormResponseControls(rig.root.children[0]!, {
      values: JSON.stringify({ project: 'Unfinished owner revision' }),
      email: 'visitor@example.test',
      lifecycle: 'received',
    });

    emitClick(rig.root.children[0]!, 'close-form-response');
    expect(rig.root.children[0]?.innerHTML ?? '')
      .toContain(DATA_ROUTE_FORM_RESPONSE_DISCARD_GUARD_ATTR);
    expect(rig.root.children[0]?.innerHTML ?? '')
      .toContain('data-form-response-detail-content" inert aria-hidden="true"');

    emitClick(rig.root.children[0]!, 'keep-form-response-draft');
    expect(rig.root.children[0]?.innerHTML ?? '')
      .not.toContain(DATA_ROUTE_FORM_RESPONSE_DISCARD_GUARD_ATTR);
    expect(rig.root.children[0]?.innerHTML ?? '')
      .toContain('Unfinished owner revision');

    emitClick(rig.root.children[0]!, 'close-form-response');
    emitClick(rig.root.children[0]!, 'discard-form-response-draft');
    expect(rig.root.children[0]?.innerHTML ?? '')
      .toContain(DATA_ROUTE_FORM_RESPONSE_ROW_ATTR);
    expect(rig.root.children[0]?.innerHTML ?? '')
      .not.toContain(DATA_ROUTE_FORM_RESPONSE_DETAIL_ATTR);
    rig.route.dispose();
  });

  it('reviews an unfinished form-response edit before changing Data tabs', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');
    await rig.route.openFormResponse('submission-1');
    installFormResponseControls(rig.root.children[0]!, {
      values: JSON.stringify({ project: 'Tab-owned revision' }),
      email: 'visitor@example.test',
      lifecycle: 'received',
    });

    await rig.route.selectTab('contact');
    expect(rig.route.activeTab()).toBe('form_response');
    expect(rig.root.children[0]?.innerHTML ?? '')
      .toContain(DATA_ROUTE_FORM_RESPONSE_DISCARD_GUARD_ATTR);

    emitClick(rig.root.children[0]!, 'keep-form-response-draft');
    expect(rig.route.activeTab()).toBe('form_response');
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('Tab-owned revision');

    await rig.route.selectTab('contact');
    emitClick(rig.root.children[0]!, 'discard-form-response-draft');
    await rig.route.whenLoaded();
    expect(rig.route.activeTab()).toBe('contact');
    expect(rig.root.children[0]?.innerHTML ?? '')
      .not.toContain(DATA_ROUTE_FORM_RESPONSE_DETAIL_ATTR);
    rig.route.dispose();
  });

  it('saves edited form-response content and lifecycle through the two narrow RPCs', async () => {
    const formResponseUpdateCaller = vi.fn<DataFormResponseUpdateCaller>(async (args) => ({
      response: formResponse({
        values: args.values,
        visitor: args.visitor,
        updated_at: NOW + 1,
      }),
    }));
    const formResponseSetStateCaller = vi.fn<DataFormResponseSetStateCaller>(async (args) => ({
      response: formResponse({
        values: { project: 'Owner revised', budget: 3000 },
        visitor: { email: 'corrected@example.test' },
        lifecycle_state: args.lifecycle_state,
        state_changed_at: NOW + 2,
        updated_at: NOW + 1,
      }),
    }));
    const rig = mountRoute({ formResponseUpdateCaller, formResponseSetStateCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');
    await rig.route.openFormResponse('submission-1');
    installFormResponseControls(rig.root.children[0]!, {
      values: JSON.stringify({ project: 'Owner revised', budget: 3000 }),
      email: ' corrected@example.test ',
      lifecycle: 'in_review',
    });

    await rig.route.saveFormResponse();
    expect(formResponseUpdateCaller).toHaveBeenCalledWith({
      submission_id: 'submission-1',
      values: { project: 'Owner revised', budget: 3000 },
      visitor: { email: 'corrected@example.test' },
    });
    expect(formResponseSetStateCaller).toHaveBeenCalledWith({
      submission_id: 'submission-1',
      lifecycle_state: 'in_review',
    });
    rig.route.dispose();
  });

  it('refuses malformed answer JSON in the form-response editor before either write', async () => {
    const formResponseUpdateCaller = vi.fn<DataFormResponseUpdateCaller>();
    const formResponseSetStateCaller = vi.fn<DataFormResponseSetStateCaller>();
    const rig = mountRoute({ formResponseUpdateCaller, formResponseSetStateCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');
    await rig.route.openFormResponse('submission-1');
    installFormResponseControls(rig.root.children[0]!, {
      values: '["not", "an", "object"]',
      email: 'visitor@example.test',
      lifecycle: 'received',
    });

    await rig.route.saveFormResponse();
    expect(formResponseUpdateCaller).not.toHaveBeenCalled();
    expect(formResponseSetStateCaller).not.toHaveBeenCalled();
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Answers have to be a JSON object');
    expect(html).toContain('[&quot;not&quot;, &quot;an&quot;, &quot;object&quot;]');
    rig.route.dispose();
  });

  it('keeps the form-response save action focusable and inert while writing', async () => {
    let finishUpdate!: (result: { response: FormResponse | null }) => void;
    const updatePending = new Promise<{ response: FormResponse | null }>(
      (resolve) => {
        finishUpdate = resolve;
      },
    );
    const formResponseUpdateCaller = vi.fn<DataFormResponseUpdateCaller>(
      () => updatePending,
    );
    const formResponseSetStateCaller = vi.fn<DataFormResponseSetStateCaller>();
    const rig = mountRoute({ formResponseUpdateCaller, formResponseSetStateCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');
    await rig.route.openFormResponse('submission-1');
    installFormResponseControls(rig.root.children[0]!, {
      values: JSON.stringify({ project: 'Owner revised' }),
      email: 'visitor@example.test',
      lifecycle: 'received',
    });

    const save = rig.route.saveFormResponse();
    let html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(
      'save-form-response" aria-disabled="true" aria-busy="true">Saving…',
    );
    expect(html).not.toContain('save-form-response" disabled');
    expect(html).toContain(`${DATA_ROUTE_FORM_RESPONSE_VALUES_ATTR} disabled`);

    finishUpdate({
      response: formResponse({ values: { project: 'Owner revised' } }),
    });
    await save;
    html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Save changes');
    expect(html).not.toContain('aria-busy="true"');
    expect(formResponseUpdateCaller).toHaveBeenCalledTimes(1);
    expect(formResponseSetStateCaller).not.toHaveBeenCalled();
    rig.route.dispose();
  });

  it('re-reads the authoritative form response after a rejected save', async () => {
    let getCount = 0;
    const formResponseGetCaller = vi.fn<DataFormResponseGetCaller>(async () => {
      getCount += 1;
      return {
        response: formResponse({
          values: {
            project: getCount === 1 ? 'Original' : 'Server current',
          },
        }),
      };
    });
    const formResponseUpdateCaller = vi.fn<DataFormResponseUpdateCaller>(
      async () => {
        throw new Error('write rejected');
      },
    );
    const rig = mountRoute({ formResponseGetCaller, formResponseUpdateCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');
    await rig.route.openFormResponse('submission-1');
    installFormResponseControls(rig.root.children[0]!, {
      values: JSON.stringify({ project: 'Unsaved owner draft' }),
      email: 'visitor@example.test',
      lifecycle: 'received',
    });

    await rig.route.saveFormResponse();

    expect(formResponseGetCaller).toHaveBeenCalledTimes(2);
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('write rejected');
    expect(html).toContain('Server current');
    expect(html).not.toContain('Unsaved owner draft');
    rig.route.dispose();
  });

  it('exports the received collection through the bounded server export', async () => {
    const file = {
      filename: 'form-responses-2026-07-21.csv',
      mime_type: 'text/csv' as const,
      content: '"submission_id"',
      record_count: 1,
    };
    const formResponseExportCaller = vi.fn<DataFormResponseExportCaller>(async () => file);
    const formResponseDownload = vi.fn();
    const rig = mountRoute({ formResponseExportCaller, formResponseDownload });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');

    await rig.route.exportFormResponses('csv');
    expect(formResponseExportCaller).toHaveBeenCalledWith({ format: 'csv' });
    expect(formResponseDownload).toHaveBeenCalledWith(file);
    rig.route.dispose();
  });

  it('keeps one form-response export active and recovers its controls on failure', async () => {
    let rejectExport!: (error: Error) => void;
    const exportPending = new Promise<never>((_resolve, reject) => {
      rejectExport = reject;
    });
    const formResponseExportCaller = vi.fn<DataFormResponseExportCaller>(
      () => exportPending,
    );
    const rig = mountRoute({ formResponseExportCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');

    const first = rig.route.exportFormResponses('csv');
    const duplicate = rig.route.exportFormResponses('json');
    let html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(
      'data-format="csv"\n            data-recued-data-action="export-form-responses" aria-disabled="true" aria-busy="true">Exporting CSV…',
    );
    expect(html).toContain(
      'data-format="json"\n            data-recued-data-action="export-form-responses" aria-disabled="true">Export JSON',
    );
    expect(html).not.toContain('export-form-responses" disabled');

    rejectExport(new Error('export unavailable'));
    await Promise.all([first, duplicate]);

    expect(formResponseExportCaller).toHaveBeenCalledTimes(1);
    html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('export unavailable');
    expect(html).not.toContain('Exporting CSV');
    expect(html).not.toContain('aria-disabled="true"');
    rig.route.dispose();
  });

  it('follows the export resume cursor to assemble ONE complete file', async () => {
    // ⛔ The server bounds one rpc payload and returns `next_cursor`. If the
    // client did not loop, that cursor would be an unused seam and an owner
    // past the ceiling would silently download only the first chunk — the
    // failure mode that is worse than the refusal this replaced.
    const cursor = { accepted_at: 1_700_000_000_000, submission_id: 'sub-10000' };
    const chunks = [
      {
        filename: 'form-responses-2026-07-21.csv',
        mime_type: 'text/csv' as const,
        content: '"submission_id"\r\n"a"',
        record_count: 2,
        next_cursor: cursor,
      },
      {
        filename: 'form-responses-2026-07-21.csv',
        mime_type: 'text/csv' as const,
        content: '"b"',
        record_count: 1,
      },
    ];
    let call = 0;
    const formResponseExportCaller = vi.fn<DataFormResponseExportCaller>(
      async () => chunks[call++]!,
    );
    const formResponseDownload = vi.fn();
    const rig = mountRoute({ formResponseExportCaller, formResponseDownload });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');

    await rig.route.exportFormResponses('csv');
    expect(formResponseExportCaller).toHaveBeenNthCalledWith(1, { format: 'csv' });
    // The second call MUST carry the cursor — otherwise it re-reads chunk one.
    expect(formResponseExportCaller).toHaveBeenNthCalledWith(2, {
      format: 'csv',
      before: cursor,
    });
    const downloaded = formResponseDownload.mock.calls[0]![0] as {
      content: string;
      record_count: number;
    };
    // One header, both chunks, and a count spanning them.
    expect(downloaded.content).toBe('"submission_id"\r\n"a"\r\n"b"');
    expect(downloaded.record_count).toBe(3);
    rig.route.dispose();
  });

  it('concatenates JSON export chunks into one valid document', async () => {
    const cursor = { accepted_at: 1_700_000_000_000, submission_id: 'sub-x' };
    const chunks = [
      {
        filename: 'form-responses-2026-07-21.json',
        mime_type: 'application/json' as const,
        content: JSON.stringify([{ submission_id: 'a' }]),
        record_count: 1,
        next_cursor: cursor,
      },
      {
        filename: 'form-responses-2026-07-21.json',
        mime_type: 'application/json' as const,
        content: JSON.stringify([{ submission_id: 'b' }]),
        record_count: 1,
      },
    ];
    let call = 0;
    const formResponseExportCaller = vi.fn<DataFormResponseExportCaller>(
      async () => chunks[call++]!,
    );
    const formResponseDownload = vi.fn();
    const rig = mountRoute({ formResponseExportCaller, formResponseDownload });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');

    await rig.route.exportFormResponses('json');
    const downloaded = formResponseDownload.mock.calls[0]![0] as { content: string };
    // ⚠ Text-concatenating two JSON arrays would NOT parse. Re-wrapped instead.
    expect(JSON.parse(downloaded.content)).toEqual([
      { submission_id: 'a' },
      { submission_id: 'b' },
    ]);
    rig.route.dispose();
  });

  it('deep-links automation by form definition without putting a submission id in the route', async () => {
    const response = formResponse({
      form_definition_id: 'forms/client intake',
      definition_snapshot: {
        form_definition_id: 'forms/client intake',
        fields: [],
      },
    });
    const rig = mountRoute({
      formResponseGetCaller: vi.fn<DataFormResponseGetCaller>(async () => ({
        response,
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');
    await rig.route.openFormResponse('submission-1');

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(
      'href="#kitchen/new/form-response/forms%2Fclient%20intake"',
    );
    expect(html).not.toContain(
      'href="#kitchen/new/form-response/submission-1"',
    );
    rig.route.dispose();
  });

  it('reviews and manually runs a matching automation with routing-only event context', async () => {
    const matching = formResponseAutomationEntry();
    const wrongEndpoint = formResponseAutomationEntry(
      'wrong-endpoint',
      { form_definition_id: 'project-intake', endpoint_id: 'endpoint-2' },
    );
    const recipeListCaller = vi.fn<DataRecipeListCaller>(async () => ({
      recipes: [matching, wrongEndpoint],
    }));
    const recipeExecuteCaller = vi.fn<
      NonNullable<BootstrapDataRouteOptions['recipeExecuteCaller']>
    >(async (args) => executeResponse(args.recipe_id));
    const rig = mountRoute({ recipeListCaller, recipeExecuteCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');
    await rig.route.openFormResponse('submission-1');

    let html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(DATA_ROUTE_FORM_RESPONSE_RUN_ATTR);
    expect(recipeListCaller).not.toHaveBeenCalled();

    await rig.route.discoverFormResponseAutomations();
    expect(recipeListCaller).toHaveBeenCalledTimes(1);
    html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(`${DATA_ROUTE_FORM_RESPONSE_RUN_PICKER_ATTR}="ready"`);
    expect(html).toContain(
      `${DATA_ROUTE_FORM_RESPONSE_RUN_RECIPE_ATTR}="handle-project-intake"`,
    );
    expect(html).not.toContain(
      `${DATA_ROUTE_FORM_RESPONSE_RUN_RECIPE_ATTR}="wrong-endpoint"`,
    );
    expect(html).toContain('explicit manual run');

    // A forged/stale DOM recipe id cannot bypass the matched picker state.
    rig.route.reviewFormResponseAutomation('wrong-endpoint');
    expect(rig.root.children).toHaveLength(1);
    expect(recipeExecuteCaller).not.toHaveBeenCalled();

    rig.route.reviewFormResponseAutomation('handle-project-intake');
    expect(rig.root.children).toHaveLength(2);
    const modalHtml = rig.root.children[1]?.innerHTML ?? '';
    expect(modalHtml).toContain('What it was opened with, as JSON');
    expect(modalHtml).toContain('record_id');
    expect(modalHtml).not.toContain('visitor@example.test');
    expect(modalHtml).not.toContain('Launch a new site');

    await rig.route.confirmFormResponseAutomationRun();
    expect(recipeExecuteCaller).toHaveBeenCalledWith({
      recipe_id: 'handle-project-intake',
      config: {},
      context: {
        event: {
          topic: ['data', 'form_response', 'accepted', 'response', 'created'],
          kind: 'created',
          payload: {
            record_id: 'submission-1',
            at: 1_700_000_005_000,
            platform: 'form_response',
            slug: 'accepted',
            entity_type: 'response',
            record: {
              _id: 'submission-1',
              _collection: 'form_response',
              submission_id: 'submission-1',
              endpoint_id: 'endpoint-1',
              form_definition_id: 'project-intake',
              submitted_at: 1_700_000_000_000,
              accepted_at: 1_700_000_005_000,
            },
          },
        },
      },
    });

    rig.route.closeFormResponse();
    expect(rig.root.children).toHaveLength(1);
    rig.route.dispose();
  });

  it('keeps automation discovery single-flight and exposes its pending state', async () => {
    let resolveRecipes!: (value: { recipes: ServerRecipeListEntry[] }) => void;
    const pending = new Promise<{ recipes: ServerRecipeListEntry[] }>((resolve) => {
      resolveRecipes = resolve;
    });
    const recipeListCaller = vi.fn<DataRecipeListCaller>(() => pending);
    const rig = mountRoute({ recipeListCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');
    await rig.route.openFormResponse('submission-1');

    const discovery = rig.route.discoverFormResponseAutomations();
    const duplicate = rig.route.discoverFormResponseAutomations();

    expect(recipeListCaller).toHaveBeenCalledTimes(1);
    const html = rig.root.children[0]?.innerHTML ?? '';
    const trigger = html.match(
      /<button[^>]*data-recued-data-form-response-run[^>]*>Looking for things that can run…<\/button>/,
    )?.[0] ?? '';
    expect(trigger).toContain('aria-disabled="true"');
    expect(trigger).toContain('aria-busy="true"');
    expect(trigger).not.toMatch(/\sdisabled(?:\s|=|>)/);

    resolveRecipes({ recipes: [formResponseAutomationEntry()] });
    await Promise.all([discovery, duplicate]);
    expect(rig.root.children[0]?.innerHTML).toContain(
      `${DATA_ROUTE_FORM_RESPONSE_RUN_PICKER_ATTR}="ready"`,
    );
    rig.route.dispose();
  });

  it('drops a late automation lookup and hides manual run when callers are absent', async () => {
    let resolveRecipes!: (value: { recipes: ServerRecipeListEntry[] }) => void;
    const pending = new Promise<{ recipes: ServerRecipeListEntry[] }>((resolve) => {
      resolveRecipes = resolve;
    });
    const withPending = mountRoute({
      recipeListCaller: () => pending,
    });
    await withPending.route.whenLoaded();
    await withPending.route.selectTab('form_response');
    await withPending.route.openFormResponse('submission-1');
    const discovery = withPending.route.discoverFormResponseAutomations();
    withPending.route.closeFormResponse();
    resolveRecipes({ recipes: [formResponseAutomationEntry()] });
    await discovery;
    expect(withPending.root.children[0]?.innerHTML).not.toContain(
      DATA_ROUTE_FORM_RESPONSE_RUN_PICKER_ATTR,
    );
    withPending.route.dispose();

    const absent = mountRoute({ omitRecipeCallers: true });
    await absent.route.whenLoaded();
    await absent.route.selectTab('form_response');
    await absent.route.openFormResponse('submission-1');
    expect(absent.root.children[0]?.innerHTML).not.toContain(
      DATA_ROUTE_FORM_RESPONSE_RUN_ATTR,
    );
    absent.route.dispose();
  });

  it('renders out-of-Date-range timestamps without crashing the detail view', async () => {
    const extreme = formResponse({
      submitted_at: Number.MAX_SAFE_INTEGER,
      accepted_at: Number.MAX_SAFE_INTEGER,
    });
    const rig = mountRoute({
      formResponseGetCaller: vi.fn<DataFormResponseGetCaller>(async () => ({
        response: extreme,
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');
    await expect(rig.route.openFormResponse('submission-1')).resolves.toBeUndefined();

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(DATA_ROUTE_FORM_RESPONSE_DETAIL_ATTR);
    expect(html).toContain(String(Number.MAX_SAFE_INTEGER));
    rig.route.dispose();
  });

  it('distinguishes a detail read failure from a genuinely missing response', async () => {
    const failing = mountRoute({
      formResponseGetCaller: vi.fn<DataFormResponseGetCaller>(async () => {
        throw new Error('server temporarily unavailable');
      }),
    });
    await failing.route.whenLoaded();
    await failing.route.selectTab('form_response');
    await failing.route.openFormResponse('submission-1');
    let html = failing.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('could not open this answer');
    expect(html).not.toContain('could not find this answer');
    failing.route.dispose();

    const missing = mountRoute({
      formResponseGetCaller: vi.fn<DataFormResponseGetCaller>(async () => ({
        response: null,
      })),
    });
    await missing.route.whenLoaded();
    await missing.route.selectTab('form_response');
    await missing.route.openFormResponse('missing');
    html = missing.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('could not find this answer');
    expect(html).not.toContain('could not open this answer');
    missing.route.dispose();
  });

  it('drops a stale detail fetch after a newer response opens', async () => {
    let resolveFirst!: (value: { response: FormResponse | null }) => void;
    let resolveSecond!: (value: { response: FormResponse | null }) => void;
    const first = new Promise<{ response: FormResponse | null }>((resolve) => {
      resolveFirst = resolve;
    });
    const second = new Promise<{ response: FormResponse | null }>((resolve) => {
      resolveSecond = resolve;
    });
    const get = vi.fn<DataFormResponseGetCaller>((args) =>
      args.submission_id === 'submission-a' ? first : second,
    );
    const rig = mountRoute({ formResponseGetCaller: get });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');

    const openFirst = rig.route.openFormResponse('submission-a');
    const openSecond = rig.route.openFormResponse('submission-b');
    resolveSecond({
      response: formResponse({
        _id: 'submission-b',
        submission_id: 'submission-b',
        visitor: { email: 'newer@example.test' },
      }),
    });
    await openSecond;
    resolveFirst({
      response: formResponse({
        _id: 'submission-a',
        submission_id: 'submission-a',
        visitor: { email: 'stale@example.test' },
      }),
    });
    await openFirst;

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('newer@example.test');
    expect(html).not.toContain('stale@example.test');
    expect(html).toContain(
      `${DATA_ROUTE_FORM_RESPONSE_DETAIL_ATTR}="submission-b"`,
    );
    rig.route.dispose();
  });

  it('paginates form responses with the server composite cursor', async () => {
    const cursor = {
      accepted_at: 1_700_000_005_000,
      submission_id: 'submission-1',
    };
    const formResponseListCaller = vi.fn<DataFormResponseListCaller>(async (args) =>
      args.before === undefined
        ? {
            responses: [formResponseListItem()],
            next_cursor: cursor,
          }
        : {
            responses: [formResponseListItem({
              submission_id: 'submission-0',
              visitor: {},
              accepted_at: 1_700_000_004_000,
            })],
          },
    );
    const rig = mountRoute({ formResponseListCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');

    expect(rig.root.children[0]?.innerHTML).toContain(
      DATA_ROUTE_FORM_RESPONSE_LOAD_MORE_ATTR,
    );
    emitClick(rig.root.children[0]!, 'load-more-form-responses');
    await rig.route.whenLoaded();

    expect(formResponseListCaller).toHaveBeenLastCalledWith({
      limit: 100,
      before: cursor,
    });
    expect(rig.route.formResponses().map((row) => row.submission_id)).toEqual([
      'submission-1',
      'submission-0',
    ]);
    expect(rig.root.children[0]?.innerHTML).not.toContain(
      DATA_ROUTE_FORM_RESPONSE_LOAD_MORE_ATTR,
    );
    expect(rig.root.children[0]?.innerHTML).toContain('Anonymous visitor');
    rig.route.dispose();
  });

  it('queues only one form-response page for same-tick Load more activations', async () => {
    const firstCursor = {
      accepted_at: 1_700_000_005_000,
      submission_id: 'submission-1',
    };
    const secondCursor = {
      accepted_at: 1_700_000_004_000,
      submission_id: 'submission-0',
    };
    let resolveFirstAppend!: (value: {
      responses: FormResponseListItem[];
      next_cursor: typeof secondCursor;
    }) => void;
    const firstAppend = new Promise<{
      responses: FormResponseListItem[];
      next_cursor: typeof secondCursor;
    }>((resolve) => {
      resolveFirstAppend = resolve;
    });
    const formResponseListCaller = vi.fn<DataFormResponseListCaller>(async (args) => {
      if (args.before === undefined) {
        return {
          responses: [formResponseListItem()],
          next_cursor: firstCursor,
        };
      }
      if (args.before.submission_id === firstCursor.submission_id) {
        return firstAppend;
      }
      return {
        responses: [formResponseListItem({ submission_id: 'submission--1' })],
      };
    });
    const rig = mountRoute({ formResponseListCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('form_response');

    emitClick(rig.root.children[0]!, 'load-more-form-responses');
    emitClick(rig.root.children[0]!, 'load-more-form-responses');
    await Promise.resolve();
    resolveFirstAppend({
      responses: [formResponseListItem({ submission_id: 'submission-0' })],
      next_cursor: secondCursor,
    });
    await rig.route.whenLoaded();

    expect(formResponseListCaller).toHaveBeenCalledTimes(2);
    expect(rig.route.formResponses().map((row) => row.submission_id)).toEqual([
      'submission-1',
      'submission-0',
    ]);

    rig.route.dispose();
  });

  // D-325 Option A — Today links a bill to its own facts; the address showed the whole list,
  // and no open of a mail fact was ever reported.
  it('opens one mail fact by its address and reports the open, as a booking page does', async () => {
    const opened = vi.fn(); const listFacts = vi.fn(async () => ({ rows: [] }));
    const rig = mountRoute({ initialTab: 'mail_fact', initialEntityId: 'thing', initialDetailId: 'mthing_bill',
      mailFactCallers: { listFacts }, onOwnerRecordOpened: opened });
    await rig.route.whenLoaded();
    expect(opened).toHaveBeenCalledWith({ collection: 'mail_fact', id: 'mthing_bill' });
    await vi.waitFor(() => expect(listFacts).toHaveBeenCalledWith(expect.objectContaining({ thing_id: 'mthing_bill' })));
    rig.route.dispose();
  });

  it('wires contact create/edit through contact.* callers', async () => {
    const contactUpsertCaller = vi.fn<DataContactUpsertCaller>(async (args) => ({
      contact: contactRecord({
        email: args.email,
        name: args.name,
        phone: args.phone,
        company: args.company,
      }),
    }));
    const rig = mountRoute({ contactUpsertCaller });
    await rig.route.whenLoaded();

    await rig.route.openEditContactDialog('sam@example.com');
    expect(rig.contactGetCaller).toHaveBeenCalledWith({
      email: 'sam@example.com',
    });
    expect(rig.root.children[0]?.innerHTML).toContain(DATA_ROUTE_CONTACT_DIALOG_ATTR);

    rig.route.openCreateContactDialog();
    rig.route.setContactDialogValues({
      email: 'lee@example.com',
      name: 'Lee Morgan',
      phone: '+15555550123',
      company: 'Example Co',
    });
    await rig.route.confirmContactDialog();

    expect(contactUpsertCaller).toHaveBeenCalledWith({
      email: 'lee@example.com',
      name: 'Lee Morgan',
      phone: '+15555550123',
      company: 'Example Co',
    });

    rig.route.dispose();
  });

  /** Audit 2026-11-01 (second, the owner's ask) — a new contact's address is checked whole
   *  before it is sent: the form took `Mia <mia@example.test>`, which then keyed the contact. */
  it('a new contact\'s address is one address alone; an edit keeps the address the contact has', async () => {
    const contactUpsertCaller = vi.fn<DataContactUpsertCaller>(async (args) => ({ contact: contactRecord({ email: args.email }) }));
    const rig = mountRoute({ contactUpsertCaller });
    await rig.route.whenLoaded();
    rig.route.openCreateContactDialog();
    for (const typed of ['Mia <mia@example.test>', 'Mia<mia@example.test>', 'mia@example']) {
      rig.route.setContactDialogValues({ email: typed, name: 'Mia' });
      await rig.route.confirmContactDialog();
      expect(rig.root.children[0]?.innerHTML ?? '', typed).toContain('Write the email address alone, like dana@example.com.');
    }
    expect(contactUpsertCaller).not.toHaveBeenCalled();
    rig.route.setContactDialogValues({ email: 'mia@example.test', name: 'Mia' });
    await rig.route.confirmContactDialog();
    expect(contactUpsertCaller).toHaveBeenCalledWith({ email: 'mia@example.test', name: 'Mia' });
    rig.route.dispose();

    // An edit sends the contact's own address, unchecked: the form cannot change it.
    const legacy = contactRecord({ email: 'old friend <old@example.test>', _id: 'old friend <old@example.test>', name: 'Old Friend' });
    const edits = vi.fn<DataContactUpsertCaller>(async () => ({ contact: legacy }));
    const old = mountRoute({ contactUpsertCaller: edits, contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({ contact: legacy })) });
    await old.route.whenLoaded();
    await old.route.openEditContactDialog(legacy.email);
    old.route.setContactDialogValues({ phone: '+15555550123' });
    await old.route.confirmContactDialog();
    expect(edits).toHaveBeenCalledWith(expect.objectContaining({ email: legacy.email, phone: '+15555550123' }));
    old.route.dispose();
  });

  // D-325 §15.8 — the dialog left an emptied birthday out of the save, so the
  // contact kept it (and its yearly reminder) whatever the owner did.
  it('clears a birthday the owner empties, and sends none for a contact without one', async () => {
    let onFile = contactRecord({ birthday: '--04-15', anniversary: '2010-10-20' });
    const contactUpsertCaller = vi.fn<DataContactUpsertCaller>(async (args) => ({ contact: contactRecord({ email: args.email }) }));
    const rig = mountRoute({ contactUpsertCaller, contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({ contact: onFile })) });
    await rig.route.whenLoaded();

    await rig.route.openEditContactDialog('sam@example.com');
    rig.route.setContactDialogValues({ birthday: '' });
    await rig.route.confirmContactDialog();
    expect(contactUpsertCaller).toHaveBeenLastCalledWith(expect.objectContaining({ email: 'sam@example.com', birthday: null, anniversary: '2010-10-20' }));

    onFile = contactRecord();
    await rig.route.openEditContactDialog('sam@example.com');
    rig.route.setContactDialogValues({ name: 'Sam R.' });
    await rig.route.confirmContactDialog();
    const sent = contactUpsertCaller.mock.calls.at(-1)![0];
    expect(sent).toMatchObject({ email: 'sam@example.com', name: 'Sam R.' });
    expect(sent).not.toHaveProperty('birthday');

    rig.route.dispose();
  });

  it('reviews an unfinished contact edit before dropping it', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    await rig.route.openEditContactDialog('sam@example.com');
    rig.route.setContactDialogValues({ name: 'Unfinished Sam' });

    emitClick(rig.root.children[0]!, 'close-contact-dialog');
    expect(rig.root.children[0]?.innerHTML ?? '')
      .toContain(DATA_ROUTE_CONTACT_DISCARD_GUARD_ATTR);
    expect(rig.root.children[0]?.innerHTML ?? '')
      .toContain('data-contact-dialog-editor" inert aria-hidden="true"');
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('Unfinished Sam');

    emitClick(rig.root.children[0]!, 'keep-contact-dialog');
    expect(rig.root.children[0]?.innerHTML ?? '')
      .not.toContain(DATA_ROUTE_CONTACT_DISCARD_GUARD_ATTR);
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('Unfinished Sam');

    emitClick(rig.root.children[0]!, 'close-contact-dialog');
    emitClick(rig.root.children[0]!, 'discard-contact-dialog');
    expect(rig.root.children[0]?.innerHTML ?? '')
      .not.toContain(DATA_ROUTE_CONTACT_DIALOG_ATTR);
    rig.route.dispose();
  });

  it('keeps an in-flight contact save focusable and single-flight', async () => {
    type ContactUpsertResponse = Awaited<ReturnType<DataContactUpsertCaller>>;
    let resolveUpsert!: (value: ContactUpsertResponse) => void;
    const pendingUpsert = new Promise<ContactUpsertResponse>((resolve) => {
      resolveUpsert = resolve;
    });
    const contactUpsertCaller = vi.fn<DataContactUpsertCaller>(
      () => pendingUpsert,
    );
    const rig = mountRoute({ contactUpsertCaller });
    await rig.route.whenLoaded();

    rig.route.openCreateContactDialog();
    rig.route.setContactDialogValues({
      email: 'lee@example.com',
      name: 'Lee Morgan',
    });
    const firstSave = rig.route.confirmContactDialog();
    const duplicateSave = rig.route.confirmContactDialog();
    await Promise.resolve();

    expect(contactUpsertCaller).toHaveBeenCalledTimes(1);
    expect(rig.route.hasInFlightWork()).toBe(true);
    expect(rig.route.inFlightWorkPrompt()).toBe(
      'Something is still happening. Leave Data anyway?',
    );
    expect(rig.root.children[0]?.innerHTML).toContain('Saving…');
    expect(rig.root.children[0]?.innerHTML).toContain('aria-disabled="true"');
    expect(rig.root.children[0]?.innerHTML).toContain('aria-busy="true"');
    expect(rig.root.children[0]?.innerHTML).not.toContain(
      'data-recued-data-action="submit-contact-dialog"\n            disabled',
    );
    const busyHtml = rig.root.children[0]?.innerHTML ?? '';
    for (const field of ['email', 'name', 'phone', 'company']) {
      expect(busyHtml).toContain(
        `data-recued-data-contact-field="${field}"\n      readonly`,
      );
    }

    // A late input event belongs to neither the payload already in flight nor a
    // new draft. Do not accept it only to discard it when this save succeeds.
    rig.route.setContactDialogValues({ name: 'Unsubmitted mutation' });
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain(
      'Unsubmitted mutation',
    );

    resolveUpsert({
      contact: contactRecord({
        email: 'lee@example.com',
        name: 'Lee Morgan',
      }),
    });
    await Promise.all([firstSave, duplicateSave]);
    expect(rig.route.hasInFlightWork()).toBe(false);
    expect(rig.route.inFlightWorkPrompt()).toBeNull();

    rig.route.dispose();
  });

  it('loads an editable work-entity tab and submits edits via work_entity upsert', async () => {
    const workEntityUpsertCaller = vi.fn<DataWorkEntityUpsertCaller>(async (args) => ({
      entity: taskEntity({
        title:
          typeof (args as { title?: unknown }).title === 'string'
            ? (args as { title: string }).title
            : 'Call Sam',
      }),
    }));
    const rig = mountRoute({ workEntityUpsertCaller });
    await rig.route.whenLoaded();

    await rig.route.selectTab('task');
    expect(rig.workEntityListCaller).toHaveBeenCalledWith({
      kind: 'task',
      limit: 100,
      task_filter: { completion: 'all', sort: 'default', due: { kind: 'all' } },
      collapse_task_duplicates: true,
    });
    expect(rig.root.children[0]?.innerHTML).toContain('work-entity-page');
    expect(rig.root.children[0]?.innerHTML).toContain('Call Sam');

    await rig.route.openEditWorkEntityDialog('task', 'task-1', 'edit');
    expect(rig.workEntityGetCaller).toHaveBeenCalledWith({
      kind: 'task',
      id: 'task-1',
    });
    const dialog = rig.route.workEntityState().dialog;
    expect(dialog?.mode).toBe('edit');
    rig.route.setWorkEntityDialogValues({
      ...(dialog?.values ?? {}),
      title: 'Call Sam final',
    });
    await rig.route.confirmWorkEntityDialog();

    expect(workEntityUpsertCaller).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'task',
        id: 'task-1',
        title: 'Call Sam final',
      }),
    );

    rig.route.dispose();
  });

  it.each([true, false])('clears an assigned contact explicitly and requires its removal in the receipt (confirmed=%s)', async confirmed => {
    const original = taskEntity({ assigned_contact_id: 'person@example.test', body: 'Keep these notes.\n\n' });
    if (original._kind !== 'task') throw new Error('Expected task fixture');
    const workEntityGetCaller = vi.fn<DataWorkEntityGetCaller>(async () => ({ entity: original }));
    const workEntityUpsertCaller = vi.fn<DataWorkEntityUpsertCaller>(async () => {
      const { assigned_contact_id: _removed, ...cleared } = original;
      return { entity: confirmed ? cleared : original };
    });
    const rig = mountRoute({ workEntityGetCaller, workEntityUpsertCaller });
    await rig.route.whenLoaded(); await rig.route.selectTab('task');
    await rig.route.openEditWorkEntityDialog('task', original.id, 'edit');
    rig.route.setWorkEntityDialogValues({ ...rig.route.workEntityState().dialog!.values, assigned_contact: '' });
    await rig.route.confirmWorkEntityDialog();
    expect(workEntityUpsertCaller).toHaveBeenCalledExactlyOnceWith({ kind: 'task', id: original.id, clear_assigned_contact: true });
    const html = rig.root.children[0]?.innerHTML ?? '';
    if (confirmed) expect(html).toContain('work-entity-task-reader');
    else { expect(html).toContain('The source did not confirm your edits'); expect(rig.route.workEntityState().dialog).not.toBeNull(); }
    rig.route.dispose();
  });

  describe('the due date the dialog reads back (found live: it was dropped)', () => {
    // The dialog reads a date-time field back as an ISO STRING with this
    // browser's offset; the upsert took numbers only, so every save dropped
    // the due date — an edit kept the old one, a new task got none. These pass
    // the strings the dialog produces.
    const minute = (ms: number) => new Date(Math.floor(ms / 60_000) * 60_000).toISOString();
    const editTaskWithDue = async (due_at: number) => {
      const workEntityGetCaller = vi.fn<DataWorkEntityGetCaller>(async () => ({
        entity: taskEntity({ due_at }),
      }));
      const rig = mountRoute({ workEntityGetCaller });
      await rig.route.whenLoaded();
      await rig.route.selectTab('task');
      await rig.route.openEditWorkEntityDialog('task', 'task-1', 'edit');
      return rig;
    };
    const savedDue = (rig: Awaited<ReturnType<typeof editTaskWithDue>>) =>
      (vi.mocked(rig.workEntityUpsertCaller).mock.calls.at(-1)?.[0] as { due_at?: unknown } | undefined)
        ?.due_at;

    it('a changed due date is sent', async () => {
      const rig = await editTaskWithDue(Date.parse('2026-10-02T17:30:15.000Z'));
      const picked = '2026-10-05T09:15:00.000Z';
      rig.route.setWorkEntityDialogValues({ ...rig.route.workEntityState().dialog!.values, due_at: picked });
      await rig.route.confirmWorkEntityDialog();
      expect(savedDue(rig)).toBe(Date.parse(picked));
      rig.route.dispose();
    });

    it('an untouched due date keeps its stored value exactly — seconds and all', async () => {
      const original = Date.parse('2026-10-02T17:30:15.000Z');
      const rig = await editTaskWithDue(original);
      // What the dialog reads back for the untouched field: the same minute.
      rig.route.setWorkEntityDialogValues({
        ...rig.route.workEntityState().dialog!.values, title: 'Call Sam today', due_at: minute(original),
      });
      await rig.route.confirmWorkEntityDialog();
      expect(savedDue(rig)).toBeUndefined();
      expect(rig.root.children[0]?.innerHTML).toContain('work-entity-task-reader');
      rig.route.dispose();
    });

    it('an untouched whole-DAY due stays a day, not this zone\'s midnight', async () => {
      const day = Date.UTC(2026, 9, 2);
      const rig = await editTaskWithDue(day);
      // Shown as that day at midnight here; read back as local midnight.
      const shownBack = new Date(2026, 9, 2, 0, 0).toISOString();
      rig.route.setWorkEntityDialogValues({ ...rig.route.workEntityState().dialog!.values, due_at: shownBack });
      await rig.route.confirmWorkEntityDialog();
      expect(rig.workEntityUpsertCaller).not.toHaveBeenCalled();
      expect(rig.root.children[0]?.innerHTML).toContain('work-entity-task-reader');
      rig.route.dispose();
    });

    it.each(['whole-day', 'timed'] as const)('a changed %s due retains its meaning at midnight', async (kind) => {
      const original = kind === 'whole-day' ? Date.UTC(2026, 9, 2) : new Date(2026, 9, 2, 14).getTime();
      const rig = await editTaskWithDue(original);
      const picked = new Date(2026, 9, 6, 0, 0);
      rig.route.setWorkEntityDialogValues({ ...rig.route.workEntityState().dialog!.values, due_at: picked.toISOString() });
      await rig.route.confirmWorkEntityDialog();
      const expected = picked.getTime();
      expect(savedDue(rig)).toBe(kind === 'whole-day' ? Date.UTC(2026, 9, 6) : expected + (expected % 86_400_000 === 0 ? 1 : 0));
      expect(rig.root.children[0]?.innerHTML).toContain('work-entity-task-reader');
      rig.route.dispose();
    });

    it('⛔ an emptied due date is REMOVED — it used to come back after Save', async () => {
      const rig = await editTaskWithDue(Date.parse('2026-10-02T17:30:15.000Z'));
      rig.route.setWorkEntityDialogValues({ ...rig.route.workEntityState().dialog!.values, due_at: '' });
      await rig.route.confirmWorkEntityDialog();
      const sent = vi.mocked(rig.workEntityUpsertCaller).mock.calls.at(-1)?.[0] as unknown as Record<string, unknown>;
      // A task's `null` means "not given", so its removal is a flag.
      expect(sent).toMatchObject({ kind: 'task', id: 'task-1', clear_due_at: true });
      expect('due_at' in sent).toBe(false);
      rig.route.dispose();
    });

    it('an emptied project target is sent as null — a project\'s "remove"', async () => {
      const workEntityGetCaller = vi.fn<DataWorkEntityGetCaller>(async () => ({
        entity: {
          _kind: 'project', id: 'project-1', title: 'Launch', state: 'active',
          target_completion_at: Date.UTC(2026, 9, 30), source_id: 'recued.project',
          last_seen_at: 1, sync_state: 'live', conflict_policy: 'recued_wins',
          created_at: 1, updated_at: 2, related_contact_ids: [],
        } as unknown as WorkEntity,
      }));
      const rig = mountRoute({ workEntityGetCaller });
      await rig.route.whenLoaded();
      await rig.route.selectTab('project');
      await rig.route.openEditWorkEntityDialog('project', 'project-1', 'edit');
      rig.route.setWorkEntityDialogValues({
        ...rig.route.workEntityState().dialog!.values, target_completion_at: '',
      });
      await rig.route.confirmWorkEntityDialog();
      expect(vi.mocked(rig.workEntityUpsertCaller).mock.calls.at(-1)?.[0])
        .toMatchObject({ kind: 'project', id: 'project-1', target_completion_at: null });
      rig.route.dispose();
    });

    it('a new task keeps the due date it was given', async () => {
      const rig = mountRoute({
        sourceListCaller: vi.fn<WorkEntitySourceListCaller>(async () => ({
          sources: WORK_ENTITY_KINDS.map(sourceRegistration),
          defaults_by_kind: { task: 'recued.task' },
        })),
      });
      await rig.route.whenLoaded();
      await rig.route.selectTab('task');
      rig.route.openCreateWorkEntityDialog();
      const picked = '2026-10-07T14:45:00.000Z';
      rig.route.setWorkEntityDialogValues({
        ...(rig.route.workEntityState().dialog?.values ?? {}), title: 'File the return', due_at: picked,
      });
      await rig.route.confirmWorkEntityDialog();
      expect(rig.workEntityUpsertCaller).toHaveBeenCalledWith(expect.objectContaining({
        kind: 'task', title: 'File the return', due_at: Date.parse(picked),
      }));
      rig.route.dispose();
    });
  });

  it('sends booking search and lifecycle filters to the server before pagination', async () => {
    const workEntityListCaller = vi.fn<DataWorkEntityListCaller>(async () => ({
      entities: [bookingEntity()],
      total: 1,
    }));
    const rig = mountRoute({ workEntityListCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('booking');

    emitInput(rig.root.children[0]!, {
      value: 'contact-opaque',
      hasAttribute: () => false,
      getAttribute: (attr) => attr === 'data-action'
        ? 'search-work-entities'
        : attr === 'data-kind' ? 'booking' : null,
    });
    await rig.route.whenLoaded();
    expect(workEntityListCaller).toHaveBeenLastCalledWith({
      kind: 'booking',
      search: 'contact-opaque',
      limit: 100,
    });

    emitChange(rig.root.children[0]!, {
      value: 'completed',
      getAttribute: (attr) => attr === 'data-action' ? 'filter-booking-lifecycle' : null,
    });
    await rig.route.whenLoaded();
    expect(workEntityListCaller).toHaveBeenLastCalledWith({
      kind: 'booking',
      search: 'contact-opaque',
      booking_lifecycle_states: ['completed'],
      limit: 100,
    });
    rig.route.dispose();
  });

  it('coalesces rapid booking search input into one server-filtered refresh', async () => {
    vi.useFakeTimers();
    let rig: ReturnType<typeof mountRoute> | null = null;
    try {
      const workEntityListCaller = vi.fn<DataWorkEntityListCaller>(async () => ({
        entities: [bookingEntity()],
        total: 1,
      }));
      rig = mountRoute({
        workEntityListCaller,
        bookingSearchDebounceMs: 180,
      });
      await rig.route.whenLoaded();
      await rig.route.selectTab('booking');
      const callsBefore = workEntityListCaller.mock.calls.length;

      for (const value of ['o', 'op', 'opa', 'opaq', 'opaqu', 'opaque']) {
        emitInput(rig.root.children[0]!, {
          value,
          hasAttribute: () => false,
          getAttribute: (attr) => attr === 'data-action'
            ? 'search-work-entities'
            : attr === 'data-kind' ? 'booking' : null,
        });
      }

      expect(workEntityListCaller).toHaveBeenCalledTimes(callsBefore);
      await vi.advanceTimersByTimeAsync(180);
      await rig.route.whenLoaded();
      expect(workEntityListCaller).toHaveBeenCalledTimes(callsBefore + 1);
      expect(workEntityListCaller).toHaveBeenLastCalledWith({
        kind: 'booking',
        search: 'opaque',
        limit: 100,
      });
    } finally {
      rig?.route.dispose();
      vi.useRealTimers();
    }
  });

  it('opens owner booking detail with prior terminal history and the edit affordance', async () => {
    const booking = bookingEntity();
    const workEntityListCaller = vi.fn<DataWorkEntityListCaller>(async () => ({
      entities: [booking], total: 1,
    }));
    const workEntityGetCaller = vi.fn<DataWorkEntityGetCaller>(async () => ({
      entity: booking,
      booking_history: {
        counterparty_contact_id: 'contact-opaque',
        total: 1,
        entries: [{
          id: 'booking-old',
          title: 'Earlier call',
          lifecycle_state: 'no_show',
          created_at: 1,
          state_changed_at: 2,
        }],
      },
    }));
    const rig = mountRoute({ workEntityListCaller, workEntityGetCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('booking');
    emitClick(rig.root.children[0]!, 'open-work-entity-detail', {
      'data-kind': 'booking',
      'data-entity-id': 'booking-1',
    });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();

    expect(workEntityGetCaller).toHaveBeenCalledWith({ kind: 'booking', id: 'booking-1' });
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Discovery call');
    expect(html).toContain('Previous bookings (1)');
    expect(html).toContain('Earlier call');
    expect(html).toContain('Edit / reschedule');
    expect(html).not.toContain('@');
    rig.route.dispose();
  });

  it('copies a manage link from Reception booking detail and hides the action for manual bookings', async () => {
    const manageRescheduleLinkCaller = vi.fn<DataManageRescheduleLinkCaller>(async () => ({
      url: 'https://recued.test/reception/manage/one-time-secret',
      expires_at: NOW + 86_400_000,
    }));
    const writeText = vi.fn(async (_value: string) => undefined);
    const receptionBooking = bookingEntity({ reception_record_id: 'reservation-1' });
    const rig = mountRoute({
      workEntityListCaller: vi.fn(async () => ({ entities: [receptionBooking], total: 1 })),
      workEntityGetCaller: vi.fn(async () => ({ entity: receptionBooking })),
      manageRescheduleLinkCaller,
    });
    (rig.doc as unknown as { defaultView: unknown }).defaultView = {
      navigator: { clipboard: { writeText } },
    };
    await rig.route.whenLoaded();
    await rig.route.selectTab('booking');
    emitClick(rig.root.children[0]!, 'open-work-entity-detail', {
      'data-kind': 'booking', 'data-entity-id': receptionBooking.id,
    });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(rig.root.children[0]?.innerHTML).toContain('Copy reschedule link');

    emitClick(rig.root.children[0]!, 'copy-booking-manage-link', {
      'data-entity-id': receptionBooking.id,
    });
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(manageRescheduleLinkCaller).toHaveBeenCalledWith({ booking_id: receptionBooking.id });
    expect(writeText).toHaveBeenCalledWith(
      'https://recued.test/reception/manage/one-time-secret',
    );
    expect(rig.root.children[0]?.innerHTML).toContain('works once, and only for a short while');
    expect(rig.root.children[0]?.innerHTML).not.toContain('one-time-secret');
    rig.route.dispose();

    const manual = bookingEntity({ id: 'manual-booking' });
    const manualRig = mountRoute({
      workEntityListCaller: vi.fn(async () => ({ entities: [manual], total: 1 })),
      workEntityGetCaller: vi.fn(async () => ({ entity: manual })),
      manageRescheduleLinkCaller,
    });
    await manualRig.route.whenLoaded();
    await manualRig.route.selectTab('booking');
    emitClick(manualRig.root.children[0]!, 'open-work-entity-detail', {
      'data-kind': 'booking', 'data-entity-id': manual.id,
    });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(manualRig.root.children[0]?.innerHTML).not.toContain('Copy reschedule link');
    manualRig.route.dispose();
  });

  it('shows the manage URL when clipboard is unavailable and drops a stale mint completion', async () => {
    let resolveMint!: (value: { url: string; expires_at: number }) => void;
    const mint = new Promise<{ url: string; expires_at: number }>((resolve) => {
      resolveMint = resolve;
    });
    const manageRescheduleLinkCaller = vi.fn<DataManageRescheduleLinkCaller>(() => mint);
    const workEntityGetCaller = vi.fn<DataWorkEntityGetCaller>(async ({ id }) => ({
      entity: bookingEntity({
        id,
        title: id === 'booking-2' ? 'Second booking' : 'First booking',
        reception_record_id: `reservation-${id}`,
      }),
    }));
    const rig = mountRoute({
      workEntityListCaller: vi.fn(async () => ({ entities: [], total: 0 })),
      workEntityGetCaller,
      manageRescheduleLinkCaller,
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('booking');
    emitClick(rig.root.children[0]!, 'open-work-entity-detail', {
      'data-kind': 'booking', 'data-entity-id': 'booking-1',
    });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    emitClick(rig.root.children[0]!, 'copy-booking-manage-link');
    for (let i = 0; i < 2; i += 1) await Promise.resolve();
    emitClick(rig.root.children[0]!, 'open-work-entity-detail', {
      'data-kind': 'booking', 'data-entity-id': 'booking-2',
    });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();

    resolveMint({
      url: 'https://recued.test/reception/manage/stale-secret',
      expires_at: NOW + 86_400_000,
    });
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Second booking');
    expect(html).not.toContain('stale-secret');
    expect(html).not.toContain('works once, and only for a short while');
    rig.route.dispose();

    const fallbackCaller = vi.fn<DataManageRescheduleLinkCaller>(async () => ({
      url: 'https://recued.test/reception/manage/manual-copy',
      expires_at: NOW + 86_400_000,
    }));
    const fallbackBooking = bookingEntity({ reception_record_id: 'reservation-fallback' });
    const fallbackRig = mountRoute({
      workEntityListCaller: vi.fn(async () => ({ entities: [fallbackBooking], total: 1 })),
      workEntityGetCaller: vi.fn(async () => ({ entity: fallbackBooking })),
      manageRescheduleLinkCaller: fallbackCaller,
    });
    await fallbackRig.route.whenLoaded();
    await fallbackRig.route.selectTab('booking');
    emitClick(fallbackRig.root.children[0]!, 'open-work-entity-detail', {
      'data-kind': 'booking', 'data-entity-id': fallbackBooking.id,
    });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    emitClick(fallbackRig.root.children[0]!, 'copy-booking-manage-link');
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(fallbackRig.root.children[0]?.innerHTML).toContain(
      'https://recued.test/reception/manage/manual-copy',
    );
    fallbackRig.route.dispose();
  });

  it('hydrates a booking deep link and drops a stale detail response', async () => {
    const deepGet = vi.fn<DataWorkEntityGetCaller>(async () => ({
      entity: bookingEntity({ id: 'booking-deep', title: 'Deep-linked booking' }),
      booking_history: {
        counterparty_contact_id: 'contact-opaque', total: 0, entries: [],
      },
    }));
    const deep = mountRoute({
      initialTab: 'booking',
      initialEntityId: 'booking-deep',
      workEntityListCaller: vi.fn(async () => ({ entities: [], total: 0 })),
      workEntityGetCaller: deepGet,
    });
    await deep.route.whenLoaded();
    expect(deepGet).toHaveBeenCalledWith({ kind: 'booking', id: 'booking-deep' });
    expect(deep.root.children[0]?.innerHTML).toContain('Deep-linked booking');
    deep.route.dispose();

    let resolveFirst!: (value: { entity: WorkEntity | null }) => void;
    let resolveSecond!: (value: { entity: WorkEntity | null }) => void;
    const first = new Promise<{ entity: WorkEntity | null }>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<{ entity: WorkEntity | null }>((resolve) => { resolveSecond = resolve; });
    let call = 0;
    const staleGet = vi.fn<DataWorkEntityGetCaller>(() => (++call === 1 ? first : second));
    const rig = mountRoute({
      workEntityListCaller: vi.fn(async () => ({ entities: [bookingEntity()], total: 1 })),
      workEntityGetCaller: staleGet,
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('booking');
    emitClick(rig.root.children[0]!, 'open-work-entity-detail', {
      'data-kind': 'booking', 'data-entity-id': 'booking-first',
    });
    emitClick(rig.root.children[0]!, 'open-work-entity-detail', {
      'data-kind': 'booking', 'data-entity-id': 'booking-second',
    });
    resolveSecond({ entity: bookingEntity({ id: 'booking-second', title: 'Second booking' }) });
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    resolveFirst({ entity: bookingEntity({ id: 'booking-first', title: 'Stale first booking' }) });
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(rig.root.children[0]?.innerHTML).toContain('Second booking');
    expect(rig.root.children[0]?.innerHTML).not.toContain('Stale first booking');
    rig.route.dispose();
  });

  it('coalesces task typing and refuses an older search response during the next debounce', async () => {
    vi.useFakeTimers();
    let rig: ReturnType<typeof mountRoute> | undefined;
    try {
      let finishOld!: (value: Awaited<ReturnType<DataWorkEntityListCaller>>) => void;
      const workEntityListCaller = vi.fn<DataWorkEntityListCaller>()
        .mockResolvedValueOnce({ entities: [], total: 0 })
        .mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
        .mockResolvedValueOnce({ entities: [taskEntity({ id: 'new-result', title: 'Current match' })], total: 1 });
      rig = mountRoute({ initialTab: 'task', workEntityListCaller, taskSearchDebounceMs: 180 });
      await rig.route.whenLoaded();
      const search = (value: string) => emitInput(rig!.root.children[0]!, { value, hasAttribute: () => false,
        getAttribute: (attr) => attr === 'data-action' ? 'search-work-entities' : attr === 'data-kind' ? 'task' : null });
      for (const value of ['a', 'ac', 'acme']) search(value);
      expect(workEntityListCaller).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(180);
      expect(workEntityListCaller).toHaveBeenCalledTimes(2);
      search('new');
      finishOld({ entities: [taskEntity({ id: 'old-result', title: 'Obsolete match' })], total: 1 });
      await vi.advanceTimersByTimeAsync(0);
      expect(rig.root.children[0]!.innerHTML).not.toContain('Obsolete match');
      await vi.advanceTimersByTimeAsync(180);
      await rig.route.whenLoaded();
      expect(workEntityListCaller).toHaveBeenCalledTimes(3);
      expect(workEntityListCaller.mock.lastCall?.[0].search).toBe('new');
      expect(rig.root.children[0]!.innerHTML).toContain('Current match');
      expect(rig.root.children[0]!.innerHTML).not.toContain('Obsolete match');
    } finally {
      rig?.route.dispose();
      vi.useRealTimers();
    }
  });

  it('renders the server’s filtered task result after the list search changes', async () => {
    const workEntityListCaller = vi.fn<DataWorkEntityListCaller>()
      .mockResolvedValueOnce({ entities: [taskEntity({ id: 'task-call', title: 'Call Sam' }),
        taskEntity({ id: 'task-budget', title: 'Draft budget' })], total: 2 })
      .mockResolvedValueOnce({ entities: [taskEntity({ id: 'task-budget', title: 'Draft budget' })], total: 1 });
    const rig = mountRoute({ workEntityListCaller });
    await rig.route.whenLoaded();

    await rig.route.selectTab('task');
    expect(rig.root.children[0]?.innerHTML).toContain('Call Sam');
    expect(rig.root.children[0]?.innerHTML).toContain('Draft budget');

    emitInput(rig.root.children[0]!, {
      value: 'budget',
      hasAttribute: () => false,
      getAttribute: (attr) => {
        if (attr === 'data-action') return 'search-work-entities';
        if (attr === 'data-kind') return 'task';
        return null;
      },
    });

    expect(rig.route.workEntityState().search_query).toBe('budget');
    await rig.route.whenLoaded();
    expect(workEntityListCaller).toHaveBeenLastCalledWith({ kind: 'task', limit: 100, search: 'budget',
      task_filter: { completion: 'all', sort: 'default', due: { kind: 'all' } }, collapse_task_duplicates: true });
    expect(rig.root.children[0]?.innerHTML).not.toContain('Call Sam');
    expect(rig.root.children[0]?.innerHTML).toContain('Draft budget');

    rig.route.dispose();
  });

  it('renders data.contact ref fields as live name→id picker shells (single + array)', async () => {
    // The string-only fake DOM can't ATTACH the live picker (the route
    // guards on a missing querySelector), but it DOES store the rendered
    // innerHTML — enough to prove the dialog emits picker SHELLS with the
    // hidden id mirrors `readFormValues` reads back. Live wiring + the
    // Add/Remove flow are verified in the review rig (real DOM).
    const rig = mountRoute({
      sourceListCaller: vi.fn<WorkEntitySourceListCaller>(async () => ({
        sources: WORK_ENTITY_KINDS.map(sourceRegistration),
        defaults_by_kind: { task: 'recued.task', note: 'recued.note' },
      })),
    });
    await rig.route.whenLoaded();

    // Single ref — task.assigned_contact → one picker shell + a
    // data-form-field mirror (not the old raw-id input).
    await rig.route.selectTab('task');
    rig.route.openCreateWorkEntityDialog();
    let html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('data-ref-picker="form-ref-assigned_contact"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('data-form-field="assigned_contact"');
    expect(html).toContain('data-ref-picker-value');

    // Array<ref> — note.related_contact → a per-item picker shell with an
    // array-addressed mirror, plus the live Add/Remove buttons (the
    // owner's "add form doesn't work" bug).
    await rig.route.selectTab('note');
    rig.route.openCreateWorkEntityDialog();
    rig.route.setWorkEntityDialogValues({
      ...(rig.route.workEntityState().dialog?.values ?? {}),
      related_contact: ['a@x.com'],
    });
    html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('data-ref-picker="form-ref-related_contact-0"');
    expect(html).toContain('data-form-array-item="related_contact"');
    expect(html).toContain('value="a@x.com"');
    expect(html).toContain('data-form-array-add="related_contact"');
    expect(html).toContain('data-form-array-remove="related_contact"');

    rig.route.dispose();
  });

  it('persists source-extension fields in work_entity upsert requests', async () => {
    const hubspotTaskSource: SourceRegistration = {
      ...sourceRegistration('task'),
      id: 'hubspot.conn-1.task',
      source_kind: 'connection',
      source_label: 'HubSpot tasks',
      schema_extension_blob: {
        fields: [
          { name: 'hubspot_owner_id', type: 'text' },
          {
            name: 'hubspot_priority',
            type: 'enum',
            enum_values: ['LOW', 'HIGH'],
          },
          { name: 'hubspot_billable', type: 'boolean', nullable: true },
        ],
      },
    };
    const sourceListCaller = vi.fn<WorkEntitySourceListCaller>(async () => ({
      sources: [hubspotTaskSource],
      defaults_by_kind: { task: hubspotTaskSource.id },
    }));
    const workEntityGetCaller = vi.fn<DataWorkEntityGetCaller>(async () => ({
      entity: taskEntity({
        id: 'task-hubspot',
        source_id: hubspotTaskSource.id,
        title: 'Sync HubSpot renewal',
        source_extension_blob: {
          hubspot_owner_id: 'owner-existing',
          hubspot_priority: 'LOW',
          hubspot_billable: true,
        },
      }),
    }));
    const workEntityUpsertCaller = vi.fn<DataWorkEntityUpsertCaller>(async (args) => ({
      entity: taskEntity({
        id: (args as { id?: string }).id ?? 'task-hubspot',
        source_id: hubspotTaskSource.id,
        source_extension_blob: (args as { source_extension_blob?: Record<string, unknown> }).source_extension_blob,
        title:
          typeof (args as { title?: unknown }).title === 'string'
            ? (args as { title: string }).title
            : 'Sync HubSpot renewal',
      }),
    }));
    const rig = mountRoute({
      sourceListCaller,
      workEntityGetCaller,
      workEntityUpsertCaller,
    });
    await rig.route.whenLoaded();

    await rig.route.selectTab('task');
    await rig.route.openEditWorkEntityDialog('task', 'task-hubspot', 'edit');
    const dialog = rig.route.workEntityState().dialog;
    expect(dialog?.values.hubspot_owner_id).toBe('owner-existing');
    expect(dialog?.values.hubspot_priority).toBe('LOW');

    rig.route.setWorkEntityDialogValues({
      ...(dialog?.values ?? {}),
      hubspot_owner_id: 'owner-123',
      hubspot_priority: 'HIGH',
      hubspot_billable: false,
    });
    await rig.route.confirmWorkEntityDialog();

    expect(workEntityUpsertCaller).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'task',
        id: 'task-hubspot',
        source_extension_blob: {
          hubspot_owner_id: 'owner-123',
          hubspot_priority: 'HIGH',
          hubspot_billable: false,
        },
      }),
    );

    expect(rig.root.children[0]?.innerHTML).toContain('work-entity-task-reader');

    rig.route.dispose();
  });

  it('renders the crm drill-down as a read-only data.timeline panel', async () => {
    // D-198 Slice 5 — mail/calendar (Phase 1b) + files (Phase 1c) browse via the
    // collection explorer; only `crm` remains a raw-id `data.timeline`
    // drill-down (not a CollectionPlatform). It is a native scope, so the
    // meta-section gating below matches mail's old behavior.
    const timelineCaller = vi.fn<DataTimelineCaller>(async () => timelineResponse());
    const rig = mountRoute({ timelineCaller });
    await rig.route.whenLoaded();

    await rig.route.openTimelineDrilldown('crm', 'crm-1');

    expect(timelineCaller).toHaveBeenCalledWith({
      entity_id: 'crm:crm-1',
      limit: 50,
    });
    expect(rig.route.activeTab()).toBe('crm');
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(`${DATA_ROUTE_MIRROR_ATTR}="crm"`);
    expect(html).toContain('read-only');
    // Renders the ui-shared entity-detail panel, not the old flat list.
    expect(html).toContain('memory-entity-detail-panel');
    expect(html).toContain('Launch');
    // Run-link preserved via the panel's host-supplied runHref callback.
    expect(html).toContain('memory-timeline-entry-run-link');
    expect(html).toContain('href="#logs/run-1"');
    expect(html).toContain('Open run');
    // Native scope → meta section (+ its misleading "install a pack" hint) is
    // gated off entirely.
    expect(html).not.toContain('memory-entity-detail-section--meta');
    expect(html).not.toContain('No vendor-entity registry entry');
    expect(html).not.toContain('open-create-work-entity-dialog');
    expect(html).not.toContain('open-create-contact');

    rig.route.dispose();
  });

  it('⛔⛔ opening a detail PUSHES so native Back returns to the list, not past it', async () => {
    /** `#data/<tab>` → `#data/<tab>/<id>` used `replaceState` for the whole transition,
     *  which OVERWROTE the list entry — so the browser's Back button skipped the list
     *  and landed a level above it, on the route the owner came from rather than the one
     *  they were looking at. Same defect as `#packs` and `#recipes`; the three shared one
     *  hash-sync shape, so they shared the bug.
     *  🔑 `pushState` emits no `hashchange` either, so the reason `replaceState` was
     *  chosen — in-page navigation must never remount, master-detail stays smooth — is
     *  untouched.
     *  ⚠ Asserted as the ORDERED sequence of history calls. "pushState was called" alone
     *  would pass even if it also pushed on the way back, which would trap Back in a
     *  loop bouncing the owner into the detail they just closed. */
    const calls: string[] = [];
    const rig = mountRoute({
      replaceState: (_d, _u, url) => { calls.push(`replace ${String(url)}`); },
      pushState: (_d, _u, url) => { calls.push(`push ${String(url)}`); },
    });
    await rig.route.whenLoaded();

    /** ⛔ THE MOUNT MUST NOT PUSH. The initial sync reflects the URL the browser is
     *  already on; a push there stacks a duplicate entry and the owner's FIRST Back
     *  press appears to do nothing. */
    expect(calls.filter((c) => c.startsWith('push ')),
      'the initial reflection is not a navigation').toEqual([]);

    await rig.route.openContactDetail('sam@example.com');
    expect(calls, 'entering a detail must PUSH a history entry')
      .toContain('push #data/contact/sam%40example.com');

    /** Returning to the list REPLACES — pushing here too would leave two entries. */
    await rig.route.closeContactDetail();
    expect(calls).toContain('replace #data/contact');
    expect(calls.filter((c) => c.startsWith('push ')),
      'only the detail-opening step may push').toEqual(['push #data/contact/sam%40example.com']);
    rig.route.dispose();
  });

  it('⚠ mounting straight onto a deep-linked detail does NOT push — it is already that entry', async () => {
    /** ⛔ Pushing on the initial reflection would stack a DUPLICATE over the entry the
     *  browser is already on, so the owner's FIRST Back press appears to do nothing — a
     *  worse bug than the one being fixed, because it looks like the button is broken.
     *  ⛔⛔ AND THE ASSERTION THAT ACTUALLY EARNS THE SEED IS THE SECOND ONE. Checking
     *  only that the MOUNT does not push is also satisfied by an unseeded tracker (the
     *  list path does not sync on mount at all, so nothing is recorded either way) — that
     *  mutant SURVIVED until this test drove DETAIL → DETAIL, which is the transition
     *  where a null seed wrongly reads as a fresh entry and pushes.
     *  ⚠ The pre-existing deep-link test nearby cannot catch this: its history fake has
     *  no `pushState`, so the route falls back to `replaceState` whatever it decides. */
    const calls: string[] = [];
    const rig = mountRoute({
      initialTab: 'contact',
      initialEntityId: 'sam@example.com',
      replaceState: (_d, _u, url) => { calls.push(`replace ${String(url)}`); },
      pushState: (_d, _u, url) => { calls.push(`push ${String(url)}`); },
    });
    await rig.route.whenLoaded();

    expect(calls.filter((c) => c.startsWith('push ')),
      'a deep-linked mount is not a navigation').toEqual([]);

    await rig.route.openContactDetail('alex@example.com');
    expect(calls.filter((c) => c.startsWith('push ')),
      'detail -> detail is sideways, not a level down').toEqual([]);
    expect(calls).toContain('replace #data/contact/alex%40example.com');

    /** …and a genuine list -> detail after that still pushes, so the seed has not simply
     *  disabled pushing altogether. */
    await rig.route.closeContactDetail();
    await rig.route.openContactDetail('sam@example.com');
    expect(calls.filter((c) => c.startsWith('push ')))
      .toEqual(['push #data/contact/sam%40example.com']);
    rig.route.dispose();
  });

  it('D-325: a contact referenced by id (Today, an occasion) opens on its email page', async () => {
    // ⛔ Today linked birthdays as `#data/contact/<contact_id>`, and the detail looked
    // the id up as an email: an empty page.
    const calls: string[] = [];
    const timelineCaller = vi.fn<DataTimelineCaller>(async () => timelineResponse());
    const rig = mountRoute({
      replaceState: (_d, _u, url) => { calls.push(`replace ${String(url)}`); },
      pushState: (_d, _u, url) => { calls.push(`push ${String(url)}`); },
      contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({ contact: contactRecord({ contact_id: 'contact-123' }) })),
      timelineCaller,
    });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('contact-123');
    await vi.waitFor(() => expect(calls.at(-1)).toMatch(/#data\/contact\/sam%40example\.com$/u));
    await vi.waitFor(() => expect(timelineCaller).toHaveBeenCalledWith(expect.objectContaining({ entity_id: 'contact:sam@example.com' })));
    rig.route.dispose();
  });

  it('D-205 #2: a contact row opens the detail — record + timeline — and closes back to the list', async () => {
    const timelineCaller = vi.fn<DataTimelineCaller>(async () => timelineResponse());
    const rig = mountRoute({ timelineCaller });
    await rig.route.whenLoaded();

    // The row IS the detail affordance now (the separate Timeline button is gone
    // — the timeline is a panel inside the detail).
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('open-contact-detail');

    await rig.route.openContactDetail('sam@example.com');

    // BOTH halves are fetched: the projected record (which carries the
    // provenance) and the activity feed.
    expect(rig.contactGetCaller).toHaveBeenCalledWith({ email: 'sam@example.com' });
    expect(timelineCaller).toHaveBeenCalledWith({
      entity_id: 'contact:sam@example.com',
      limit: 50,
    });
    const detailHtml = rig.root.children[0]?.innerHTML ?? '';
    expect(detailHtml).toContain(
      `${DATA_ROUTE_CONTACT_DETAIL_ATTR}="sam@example.com"`,
    );
    // Reuses the mounted ui-shared entity-detail panel for the Activity section.
    expect(detailHtml).toContain('memory-entity-detail-panel');
    expect(detailHtml).toContain(
      '<h4 class="memory-entity-detail-title">About <code>sam@example.com</code></h4>',
    );
    expect(detailHtml).toContain(
      '<h5 class="memory-entity-detail-section-title">Timeline</h5>',
    );
    expect(detailHtml).not.toContain('<h2 class="memory-entity-detail-title">');
    expect(detailHtml).toContain('Launch');
    expect(detailHtml).toContain('close-contact-detail');

    rig.route.closeContactDetail();
    const backHtml = rig.root.children[0]?.innerHTML ?? '';
    expect(backHtml).toContain('open-contact-detail');
    expect(backHtml).not.toContain('memory-entity-detail-panel');

    rig.route.dispose();
  });

  it('D-205 #2: renders per-field provenance, keyed by CONTRIBUTION KIND not column name', async () => {
    // The trap this pins: the projection_provenance map is keyed by the
    // contribution KIND, and two kinds do not match their ContactRecord column —
    // `company` is asserted as `org`, `mailing_address` as `address`. Reading the
    // map by column name yields undefined for exactly those two, so a field that
    // HAS provenance would silently render as if it had none.
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({
        contact: contactRecord({
          name: 'Sam Rivera',
          company: 'Acme',
          title: 'Head of Ops',
          phone: '+15551234567',
          mailing_address: {
            address1: '1 main street',
            city: 'austin',
            state: 'TX',
            zip: '78701',
            country: 'US',
          },
          projection_provenance: {
            name: { source: 'manual', source_id: 'manual' },
            org: { source: 'vendor_meta', source_id: 'hubspot.work.contact' },
            title: { source: 'vendor_meta', source_id: 'hubspot.work.contact' },
            phone: { source: 'contact_book', source_id: 'google.personal.contact' },
            address: { source: 'derived', source_id: 'recued.derived' },
          },
        }),
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('sam@example.com');
    const html = rig.root.children[0]?.innerHTML ?? '';

    expect(html).toContain(
      `${DATA_ROUTE_CONTACT_PROVENANCE_ATTR}="sam@example.com"`,
    );
    // The two mismatched keys are the whole point — assert them explicitly.
    expect(html).toContain('data-provenance-field="org"');
    expect(html).toContain('data-provenance-field="address"');

    // The vendor is named WITH its connection, because two HubSpot portals are
    // two Sources — collapsing them to "HubSpot" is the identity confusion the
    // (contact_id, kind, source_id) key exists to prevent.
    expect(html).toContain('from HubSpot (work)');
    expect(html).toContain('from Google (personal)');
    // Recued's own two internal writers are described by their RUNG, never named
    // as if they were a vendor.
    expect(html).toContain('you typed this');
    expect(html).toContain('worked out from your mail and calendar');
    expect(html).not.toContain('from manual');
    expect(html).not.toContain('from Recued');

    rig.route.dispose();
  });

  it('D-205 item 3: renders what the OTHER sources said, and never re-ranks them', async () => {
    // The view that makes the ladder legible in its INPUT rather than only its
    // outcome. HubSpot's `Acme Inc.` is what Recued kept; Google's `Acme Corp` is what
    // it did NOT — and until this block existed the user could not see the second one
    // at all, only that Recued had "chosen" something.
    //
    // ⛔ `winner` comes from the SERVER (stamped by the one resolver). Note the loser
    // here is the FRESHER row: a client that re-ranked by recency would flip these,
    // which is exactly the bug merge-review item 1 fixed. The rig hands the dialog a
    // winner that recency would contradict, so any client-side ladder shows up here.
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({
        contact: contactRecord({
          company: 'Acme Inc.',
          projection_provenance: {
            org: { source: 'vendor_meta', source_id: 'hubspot.work.contact' },
          },
        }),
      })),
      contactContributionsCaller: vi.fn<DataContactContributionsCaller>(async () => ({
        contributions: [
          {
            kind: 'org', value: 'Acme Inc.', source: 'vendor_meta',
            source_id: 'hubspot.work.contact', confidence: 1,
            as_of: 1_600_000_000_000, winner: true,
          },
          {
            kind: 'org', value: 'Acme Corp', source: 'contact_book',
            source_id: 'google.personal.contact', confidence: 1,
            as_of: 1_700_000_000_000, winner: false,
          },
        ],
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('sam@example.com');
    const html = rig.root.children[0]?.innerHTML ?? '';

    // The losing value is now visible, attributed to the source that asserted it.
    expect(html).toContain('data-alt-source="contact_book"');
    expect(html).toContain('Acme Corp');
    expect(html).toContain('from Google (personal)');
    // The winner is NOT repeated in the other-sources list — it is already the value.
    expect(html).not.toMatch(
      /<li class="data-contact-alt-source"[^>]*>[\s\S]*?Acme Inc\.[\s\S]*?<\/li>/,
    );

    rig.route.dispose();
  });

  it('D-205 item 3: renders NO other-sources list when only one source asserts a field', async () => {
    // An "other sources" heading over an empty list would imply Recued looked and
    // found disagreement where there is none.
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({
        contact: contactRecord({
          company: 'Acme Inc.',
          projection_provenance: {
            org: { source: 'vendor_meta', source_id: 'hubspot.work.contact' },
          },
        }),
      })),
      contactContributionsCaller: vi.fn<DataContactContributionsCaller>(async () => ({
        contributions: [
          {
            kind: 'org', value: 'Acme Inc.', source: 'vendor_meta',
            source_id: 'hubspot.work.contact', confidence: 1,
            as_of: 1_600_000_000_000, winner: true,
          },
        ],
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('sam@example.com');
    const html = rig.root.children[0]?.innerHTML ?? '';

    expect(html).toContain('data-provenance-field="org"');
    expect(html).not.toContain('data-contact-alt-sources');

    rig.route.dispose();
  });

  it('D-205 item 3: a FAILED contributions fetch says so — it must not read as "no other sources"', async () => {
    // 🔑 The whole reason this has its own error slot + flag. The other-sources list
    // is an ABSENCE-shaped surface: rendering nothing is a CLAIM — "nothing else
    // asserts this field" — and that is a claim about the user's data. A failed fetch
    // that renders the same nothing makes that claim falsely, and the user cannot
    // tell. Same class as the D-205 #3 read fences refusing into `{matches: []}`.
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({
        contact: contactRecord({
          company: 'Acme Inc.',
          projection_provenance: {
            org: { source: 'vendor_meta', source_id: 'hubspot.work.contact' },
          },
        }),
      })),
      contactContributionsCaller: vi.fn<DataContactContributionsCaller>(async () => {
        throw new Error('rpc exploded');
      }),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('sam@example.com');
    const html = rig.root.children[0]?.innerHTML ?? '';

    // The field still renders with its winner — a broken sidecar must not sink the page.
    expect(html).toContain('data-provenance-field="org"');
    expect(html).toContain('Acme Inc.');
    // But the page SAYS the evidence is missing, rather than implying there is none.
    expect(html).toContain('could not load what your other sources say');
    // And the raw failure is still reported in the route's own error slot.
    expect(rig.route.getLoadErrors().contact_contributions).toContain('rpc exploded');

    rig.route.dispose();
  });

  it('D-205 item 3: an UNWIRED caller renders the page exactly as before — no block, no error', async () => {
    // Not wiring the view is not a failure: the host simply does not offer it.
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({
        contact: contactRecord({
          company: 'Acme Inc.',
          projection_provenance: {
            org: { source: 'vendor_meta', source_id: 'hubspot.work.contact' },
          },
        }),
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('sam@example.com');
    const html = rig.root.children[0]?.innerHTML ?? '';

    expect(html).toContain('data-provenance-field="org"');
    expect(html).not.toContain('data-contact-alt-sources');
    expect(html).not.toContain('could not load what your other sources say');
    expect(rig.route.getLoadErrors().contact_contributions).toBeUndefined();

    rig.route.dispose();
  });

  it('D-205 #2: never invents a source — a rung with no source_id names no vendor', async () => {
    // ContactFieldProvenance.source_id is optional because an older row may carry
    // no recorded instance. "We don't know who" is then the truth, and a surface
    // renders provenance as FACT — so the rung alone must drive the copy.
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({
        contact: contactRecord({
          company: 'Acme',
          projection_provenance: {
            org: { source: 'vendor_meta' },
          },
        }),
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('sam@example.com');
    const html = rig.root.children[0]?.innerHTML ?? '';

    expect(html).toContain('from a connected CRM');
    expect(html).not.toContain('from undefined');
    expect(html).not.toContain('HubSpot');

    rig.route.dispose();
  });

  it('D-205 #2: renders the platform links and flags a merged tombstone', async () => {
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({
        contact: contactRecord({
          merged_into: 'samuel@example.com',
          platform_ids: [
            {
              vendor: 'hubspot',
              platform_id: 'hubspot_contact_47291',
              state: 'confirmed',
              linked_at: 5,
              linked_by: 'user:sam@example.com',
            },
          ],
        }),
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('sam@example.com');
    const html = rig.root.children[0]?.innerHTML ?? '';

    expect(html).toContain(DATA_ROUTE_CONTACT_LINKS_ATTR);
    expect(html).toContain('hubspot_contact_47291');
    expect(html).toContain('confirmed by you');
    // A tombstone must not read as a live contact — it points at its survivor.
    expect(html).toContain('was merged into');
    expect(html).toContain('samuel%40example.com');

    rig.route.dispose();
  });

  it('D-205 #2c: the Sources strip surfaces the cycle counters — the first reader they have ever had', async () => {
    const rig = mountRoute({
      now: () => NOW,
      contactSourceListCaller: vi.fn<DataContactSourceListCaller>(async () => ({
        sources: [
          sourceHealth({
            source_id: 'hubspot.work.contact',
            source_label: 'HubSpot (work)',
            last_success_at: NOW - 2 * 3_600_000,
            last_cycle: cycleCounts({ hydrated: 1240, linked: 1240, skipped: 8800 }),
          }),
        ],
      })),
    });
    await rig.route.whenLoaded();
    const html = rig.root.children[0]?.innerHTML ?? '';

    expect(html).toContain(DATA_ROUTE_CONTACT_SOURCES_ATTR);
    expect(html).toContain('HubSpot (work)');
    expect(html).toContain('synced 2h ago');
    // The counters. Before #2c these were written by the runner and read by nobody.
    expect(html).toContain('1,240 hydrated');
    expect(html).toContain('8,800 not matched');
    expect(html).toContain('1 healthy');

    rig.route.dispose();
  });

  it('D-205 #2c: a degraded Source names its failures and quotes the runner samples', async () => {
    // `degraded: true` is a shrug. The counters say WHAT broke and the message —
    // carrying the runner's failure SAMPLES — says WHY. That is the whole point of
    // #1 persisting them and #2c reading them.
    const message =
      '12 record(s) failed their supplies promise or could not be written'
      + ' — hs_1: attributes.address promised by the declaration but absent from the record';
    const rig = mountRoute({
      now: () => NOW,
      contactSourceListCaller: vi.fn<DataContactSourceListCaller>(async () => ({
        sources: [
          sourceHealth({
            source_id: 'hubspot.work.contact',
            source_label: 'HubSpot (work)',
            degraded: true,
            stale: true,
            last_error_code: 'records_failed',
            last_error_message: message,
            last_cycle: cycleCounts({ failed_rows: 12, unkeyable: 3, complete: false }),
          }),
        ],
      })),
    });
    await rig.route.whenLoaded();
    const html = rig.root.children[0]?.innerHTML ?? '';

    expect(html).toContain('Degraded');
    expect(html).toContain('1 of 1 need attention');
    // Each red counter is a DISTINCT failure with a distinct consequence — named,
    // not summed.
    expect(html).toContain('12 records could not be brought in');
    expect(html).toContain('3 records had no id Recued could use, so deleting is paused');
    // An incomplete walk is NOT degradation, but the user must see it: it means
    // nothing was disconnected this cycle (fail-closed).
    expect(html).toContain('could not be sure it saw every record');
    // The samples, verbatim — a bug report, not a lossy re-parse.
    expect(html).toContain('attributes.address promised by the declaration but absent');

    rig.route.dispose();
  });

  // D-187 Sources half — was 'a DISABLED Source reads as off, not broken'. The
  // `enabled` flag on `ContactSourceHealth` is deleted along with the toggle
  // that set it, so there is no Off state left to distinguish: a Source that
  // stopped syncing is STALE, and one whose pack was uninstalled is simply
  // unregistered and absent from the strip. The half that still holds — an
  // unwired caller renders no strip at all — is kept verbatim.
  it('D-205 #2c: a stale Source reads stale (never Off); and no caller means no strip', async () => {
    const off = mountRoute({
      now: () => NOW,
      contactSourceListCaller: vi.fn<DataContactSourceListCaller>(async () => ({
        sources: [
          sourceHealth({
            source_id: 'hubspot.work.contact',
            source_label: 'HubSpot (work)',
            stale: true,
          }),
        ],
      })),
    });
    await off.route.whenLoaded();
    const offHtml = off.root.children[0]?.innerHTML ?? '';
    expect(offHtml).toContain('Stale');
    expect(offHtml).not.toContain('Degraded');
    // The deleted state must not reappear.
    expect(offHtml).not.toContain('Off');
    expect(offHtml).not.toContain('not running');
    off.route.dispose();

    // Unwired → no strip at all. A Source list we cannot read is not one to guess at.
    const bare = mountRoute({});
    await bare.route.whenLoaded();
    expect(bare.root.children[0]?.innerHTML ?? '').not.toContain(
      DATA_ROUTE_CONTACT_SOURCES_ATTR,
    );
    bare.route.dispose();
  });

  it('D-205 #2b: groups edges into clusters, and a reject sends ONLY that cluster’s surfaced edges', async () => {
    // TWO independent clusters in one queue, deliberately:
    //   cluster 1 — a—b, b—c  (3 people, 2 detected edges: ONE cluster, not 2 pairs)
    //   cluster 2 — d—e       (unrelated)
    //
    // 🔑 Rejecting cluster 1 must send exactly ITS 2 surfaced candidate ids.
    // `reject` writes one PERMANENT rejection row per id it is handed, so any
    // extra id durably suppresses a merge the user never saw, let alone declined
    // — and it is invisible afterwards, because a rejected pair simply stops
    // being offered. Two failure modes this pins:
    //   • sending the transitive closure (a—c would be rejected: never proposed)
    //   • leaking cluster 2's edge in (d—e rejected while the user judged a/b/c)
    // A single-cluster fixture cannot tell a correct filter from a broken one —
    // with only one component, "all candidates" and "this component's edges" are
    // the same list.
    const contacts: Record<string, ContactRecord> = {
      'a@x.com': contactRecord({ email: 'a@x.com', name: 'Bob Smith', last_interaction: 10 }),
      'b@x.com': contactRecord({ email: 'b@x.com', name: 'Robert Smith', last_interaction: 30 }),
      'c@x.com': contactRecord({ email: 'c@x.com', name: 'Rob Smith', last_interaction: 20 }),
      'd@y.com': contactRecord({ email: 'd@y.com', name: 'Jane Doe', last_interaction: 5 }),
      'e@y.com': contactRecord({ email: 'e@y.com', name: 'Janet Doe', last_interaction: 7 }),
    };
    const rejectCaller = vi.fn<DataContactMergeRejectCaller>(async () => ({
      candidates: [],
      rejection_rows_written: 2,
    }));
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async ({ email }) => ({
        contact: contacts[email] ?? null,
      })),
      contactMergeListCaller: vi.fn<DataContactMergeListCaller>(async () => ({
        candidates: [
          mergeCandidate({ id: 'cand-ab', email_a: 'a@x.com', email_b: 'b@x.com' }),
          mergeCandidate({ id: 'cand-bc', email_a: 'b@x.com', email_b: 'c@x.com' }),
          mergeCandidate({ id: 'cand-de', email_a: 'd@y.com', email_b: 'e@y.com' }),
        ],
      })),
      contactMergeRejectCaller: rejectCaller,
    });
    await rig.route.whenLoaded();
    await rig.route.openContactScan();

    const scan = rig.route.contactScan();
    // TWO clusters — and the first is a cluster of 3, not two separate pairs.
    expect(scan?.dialog.items).toHaveLength(2);
    expect(scan?.dialog.items[0]?.cards.map((c) => c.email)).toEqual([
      'a@x.com', 'b@x.com', 'c@x.com',
    ]);
    expect(scan?.dialog.items[1]?.cards.map((c) => c.email)).toEqual([
      'd@y.com', 'e@y.com',
    ]);
    // Default survivor = most recent last_interaction (b, at 30).
    expect(scan?.dialog.items[0]?.default_survivor).toBe('b@x.com');

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(DATA_ROUTE_CONTACT_SCAN_ATTR);
    expect(html).toContain('merge-review-dialog');

    await rig.route.resolveMergeItem('reject');
    // 🔑 Cluster 1's 2 surfaced edges. NOT the closure (no synthetic a—c), and
    // NOT cluster 2's `cand-de`.
    expect(rejectCaller).toHaveBeenCalledWith({
      candidate_ids: ['cand-ab', 'cand-bc'],
    });

    rig.route.dispose();
  });

  it('D-205 #2b: confirm sends the chosen survivor, and the radio pick overrides the default', async () => {
    const contacts: Record<string, ContactRecord> = {
      'a@x.com': contactRecord({ email: 'a@x.com', last_interaction: 10 }),
      'b@x.com': contactRecord({ email: 'b@x.com', last_interaction: 30 }),
    };
    const confirmCaller = vi.fn<DataContactMergeConfirmCaller>(async () => ({
      survivor: contacts['a@x.com'] as ContactRecord,
      losers: [],
    }));
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async ({ email }) => ({
        contact: contacts[email] ?? null,
      })),
      contactMergeListCaller: vi.fn<DataContactMergeListCaller>(async () => ({
        candidates: [
          mergeCandidate({ id: 'cand-ab', email_a: 'a@x.com', email_b: 'b@x.com' }),
        ],
      })),
      contactMergeConfirmCaller: confirmCaller,
    });
    await rig.route.whenLoaded();
    await rig.route.openContactScan();

    // Default is b (most recent). Override to a.
    expect(rig.route.contactScan()?.dialog.items[0]?.default_survivor).toBe('b@x.com');
    rig.route.setMergeSurvivor('a@x.com');
    await rig.route.resolveMergeItem('confirm');

    expect(confirmCaller).toHaveBeenCalledWith({
      candidate_ids: ['cand-ab'],
      survivor_email: 'a@x.com',
    });

    rig.route.dispose();
  });

  it('D-205 #2b: keeps one merge decision owned through queue reconciliation', async () => {
    type RejectResult = Awaited<ReturnType<DataContactMergeRejectCaller>>;
    let finishReject!: (result: RejectResult) => void;
    const pendingReject = new Promise<RejectResult>((resolve) => {
      finishReject = resolve;
    });
    let resolved = false;
    const rejectCaller = vi.fn<DataContactMergeRejectCaller>(async () => {
      const result = await pendingReject;
      resolved = true;
      return result;
    });
    const scanCaller = vi.fn<DataContactMergeScanNowCaller>(async () => ({
      mode: 'full',
      iterated: 0,
      surfaced_count: 0,
    }));
    const contacts: Record<string, ContactRecord> = {
      'a@x.com': contactRecord({ email: 'a@x.com', name: 'Alice A' }),
      'b@x.com': contactRecord({ email: 'b@x.com', name: 'Alice B' }),
    };
    const listCaller = vi.fn<DataContactMergeListCaller>(async () => ({
      candidates: resolved
        ? []
        : [mergeCandidate({ id: 'cand-ab', email_a: 'a@x.com', email_b: 'b@x.com' })],
    }));
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async ({ email }) => ({
        contact: contacts[email] ?? null,
      })),
      contactMergeListCaller: listCaller,
      contactMergeRejectCaller: rejectCaller,
      contactMergeScanNowCaller: scanCaller,
    });
    await rig.route.whenLoaded();
    await rig.route.openContactScan();

    const rejecting = rig.route.resolveMergeItem('reject');
    const actionMarkup = (action: string): string => {
      const html = rig.root.children[0]?.innerHTML ?? '';
      return html.match(new RegExp(
        `<button[^>]+data-action="${action}"[^>]*>`,
      ))?.[0] ?? '';
    };

    expect(rig.route.hasInFlightWork()).toBe(true);
    expect(actionMarkup('contact-merge-reject')).toContain(
      'aria-disabled="true" aria-busy="true"',
    );
    expect(actionMarkup('contact-merge-reject')).not.toMatch(/\sdisabled(?:\s|>)/);
    expect(actionMarkup('contact-merge-confirm')).toMatch(/\sdisabled(?:\s|>)/);
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('Marking as different…');
    expect(rig.root.children[0]?.innerHTML ?? '').toContain(
      'close-contact-scan"\n          aria-disabled="true"',
    );

    rig.route.setMergeSurvivor('a@x.com');
    rig.route.closeContactScan();
    void rig.route.runMergeScan();
    await rig.route.resolveMergeItem('reject');
    expect(rig.route.contactScan()?.dialog.survivor_overrides).toEqual({});
    expect(rejectCaller).toHaveBeenCalledTimes(1);
    expect(scanCaller).not.toHaveBeenCalled();
    expect(rig.route.contactScan()).not.toBeNull();

    finishReject({ candidates: [], rejection_rows_written: 1 });
    await rejecting;

    expect(rejectCaller).toHaveBeenCalledWith({ candidate_ids: ['cand-ab'] });
    expect(listCaller).toHaveBeenCalledTimes(2);
    expect(rig.route.hasInFlightWork()).toBe(false);
    expect(rig.route.contactScan()).toMatchObject({
      loading: false,
      last_resolution: 'reject',
      dialog: { items: [], saving: false },
    });
    const settledHtml = rig.root.children[0]?.innerHTML ?? '';
    expect(settledHtml).toContain('data-recued-data-merge-result');
    expect(settledHtml).toContain('role="status" tabindex="-1"');
    expect(settledHtml).toContain('Marked as different');
    rig.route.dispose();
  });

  it('D-205 #2b: a re-hydrate DROPS survivor overrides — they are keyed by a cursor that re-indexes', async () => {
    // survivor_overrides is keyed by CURSOR (a position in the queue). Resolving
    // a cluster removes it, so everything after shifts up by one. Carrying the
    // old map across a re-hydrate would apply the survivor the user picked for
    // cluster N to whatever cluster now SITS at index N — committing a merge
    // against a person they never chose. The override must not survive.
    const contacts: Record<string, ContactRecord> = {
      'a@x.com': contactRecord({ email: 'a@x.com', last_interaction: 10 }),
      'b@x.com': contactRecord({ email: 'b@x.com', last_interaction: 30 }),
      'd@y.com': contactRecord({ email: 'd@y.com', last_interaction: 10 }),
      'e@y.com': contactRecord({ email: 'e@y.com', last_interaction: 30 }),
    };
    let resolved = false;
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async ({ email }) => ({
        contact: contacts[email] ?? null,
      })),
      contactMergeListCaller: vi.fn<DataContactMergeListCaller>(async () => ({
        // After the first cluster is rejected it leaves the queue, so the SECOND
        // cluster slides into index 0 — the slot the override was keyed on.
        candidates: resolved
          ? [mergeCandidate({ id: 'cand-de', email_a: 'd@y.com', email_b: 'e@y.com' })]
          : [
              mergeCandidate({ id: 'cand-ab', email_a: 'a@x.com', email_b: 'b@x.com' }),
              mergeCandidate({ id: 'cand-de', email_a: 'd@y.com', email_b: 'e@y.com' }),
            ],
      })),
      contactMergeRejectCaller: vi.fn<DataContactMergeRejectCaller>(async () => {
        resolved = true;
        return { candidates: [], rejection_rows_written: 1 };
      }),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactScan();

    // Override cluster 0's survivor to the NON-default (a, not b).
    rig.route.setMergeSurvivor('a@x.com');
    expect(rig.route.contactScan()?.dialog.survivor_overrides[0]).toBe('a@x.com');

    await rig.route.resolveMergeItem('reject');

    // The d/e cluster now sits at index 0. The stale override MUST be gone — its
    // survivor (`a@x.com`) is not even a member of this cluster.
    const scan = rig.route.contactScan();
    expect(scan?.dialog.items[0]?.cards.map((c) => c.email)).toEqual(['d@y.com', 'e@y.com']);
    expect(scan?.dialog.survivor_overrides).toEqual({});

    rig.route.dispose();
  });

  it('D-205 #2b: FAIL-CLOSED — the destructive "Also merge upstream" is never offered', async () => {
    // The host has not wired `upstream_merge.*`. The cards DO carry platform_ids
    // (post-slice-7 that is the normal case for CRM-sourced duplicates), so the
    // old coupling would have rendered a destructive button that did nothing.
    const linked = contactRecord({
      email: 'a@x.com',
      platform_ids: [{
        vendor: 'hubspot',
        platform_id: 'hubspot_contact_1',
        state: 'auto',
        linked_at: 1,
        linked_by: 'auto:email_match',
      }],
    });
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async ({ email }) => ({
        contact: email === 'a@x.com' ? linked : contactRecord({ email }),
      })),
      contactMergeListCaller: vi.fn<DataContactMergeListCaller>(async () => ({
        candidates: [
          mergeCandidate({ id: 'cand-ab', email_a: 'a@x.com', email_b: 'b@x.com' }),
        ],
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactScan();
    const html = rig.root.children[0]?.innerHTML ?? '';

    expect(html).not.toContain('contact-merge-confirm-upstream');
    expect(html).not.toContain('Also merge upstream');
    // …but the vendor link is still SHOWN. Suppressing the action must not
    // suppress the fact.
    expect(html).toContain('merge-review-platform-badge');

    rig.route.dispose();
  });

  it('D-205 #2b: no "Find duplicates" entry point when the merge callers are unwired', async () => {
    // A page that cannot act must not be advertised — that is how this arc
    // produced six "built and wired to nothing" clusters.
    const rig = mountRoute({});
    await rig.route.whenLoaded();
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain('open-contact-scan');
    rig.route.dispose();
  });

  it('D-205 #2b: the merge_scan_progress broadcast drives the live progress line', async () => {
    const { subscribe, listeners } = makeSubscribe();
    const rig = mountRoute({
      subscribe,
      liveRefreshDebounceMs: 0,
      contactMergeListCaller: vi.fn<DataContactMergeListCaller>(async () => ({
        candidates: [],
      })),
      contactMergeScanNowCaller: vi.fn<DataContactMergeScanNowCaller>(async () => ({
        mode: 'full',
        iterated: 0,
        surfaced_count: 0,
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactScan();

    const onProgress = listeners.get('merge_scan_progress');
    expect(onProgress).toBeDefined();
    onProgress?.({
      kind: 'merge_scan_progress',
      op: 'progress',
      mode: 'full',
      iterated: 120,
      total: 1000,
      surfaced_count: 3,
      cursor: 1,
    });

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(DATA_ROUTE_SCAN_PROGRESS_ATTR);
    expect(html).toContain('Compared 120 of 1,000 contacts');
    expect(html).toContain('3 possible duplicates');
    expect(html).toContain(
      'run-merge-scan"\n        aria-disabled="true" aria-busy="true"',
    );
    expect(html).not.toContain('merge-review-dialog');

    rig.route.dispose();
  });

  it('D-205 #2b: keeps one scan owned and withholds the stale review queue', async () => {
    type ScanResult = Awaited<ReturnType<DataContactMergeScanNowCaller>>;
    let finishScan!: (result: ScanResult) => void;
    const pendingScan = new Promise<ScanResult>((resolve) => {
      finishScan = resolve;
    });
    const scanCaller = vi.fn<DataContactMergeScanNowCaller>(() => pendingScan);
    const rejectCaller = vi.fn<DataContactMergeRejectCaller>(async () => ({
      candidates: [],
      rejection_rows_written: 1,
    }));
    const contacts: Record<string, ContactRecord> = {
      'a@x.com': contactRecord({ email: 'a@x.com', name: 'Alice A' }),
      'b@x.com': contactRecord({ email: 'b@x.com', name: 'Alice B' }),
    };
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async ({ email }) => ({
        contact: contacts[email] ?? null,
      })),
      contactMergeListCaller: vi.fn<DataContactMergeListCaller>(async () => ({
        candidates: [
          mergeCandidate({ id: 'cand-ab', email_a: 'a@x.com', email_b: 'b@x.com' }),
        ],
      })),
      contactMergeRejectCaller: rejectCaller,
      contactMergeScanNowCaller: scanCaller,
    });
    await rig.route.whenLoaded();
    await rig.route.openContactScan();
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('merge-review-dialog');

    const scanning = rig.route.runMergeScan();
    const actionMarkup = (action: string): string => {
      const html = rig.root.children[0]?.innerHTML ?? '';
      return html.match(new RegExp(
        `<[^>]+data-recued-data-action="${action}"[^>]*>`,
      ))?.[0] ?? '';
    };

    expect(rig.route.hasInFlightWork()).toBe(true);
    expect(actionMarkup('run-merge-scan')).toContain(
      'aria-disabled="true" aria-busy="true"',
    );
    expect(actionMarkup('run-merge-scan')).not.toMatch(/\sdisabled(?:\s|>)/);
    expect(actionMarkup('close-contact-scan')).toContain('aria-disabled="true"');
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain('merge-review-dialog');

    // Synthetic/direct calls bypass the hidden and aria-disabled controls.
    await rig.route.resolveMergeItem('reject');
    rig.route.setMergeSurvivor('a@x.com');
    rig.route.closeContactScan();
    void rig.route.runMergeScan();
    expect(rejectCaller).not.toHaveBeenCalled();
    expect(scanCaller).toHaveBeenCalledTimes(1);
    expect(rig.route.contactScan()).toMatchObject({
      scanning: true,
      dialog: { survivor_overrides: {} },
    });

    finishScan({
      mode: 'full',
      iterated: 42,
      surfaced_count: 1,
      yield_reason: 'no_work',
    });
    await scanning;

    expect(rig.route.hasInFlightWork()).toBe(false);
    expect(rig.route.contactScan()).toMatchObject({
      scanning: false,
      loading: false,
      last_scan: { iterated: 42, surfaced_count: 1 },
    });
    const settledHtml = rig.root.children[0]?.innerHTML ?? '';
    expect(settledHtml).toContain('data-recued-data-scan-result');
    expect(settledHtml).toContain('role="status" tabindex="-1"');
    expect(settledHtml).toContain('merge-review-dialog');
    rig.route.dispose();
  });

  it('D-205 #2: a detail-fetch failure does not masquerade as a list failure', async () => {
    // errors.contacts is the LIST's slot. Folding one record's contact.get
    // failure into it would show "failed to load contacts" over a list that
    // loaded perfectly well, the moment the user navigated back.
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async () => {
        throw new Error('get exploded');
      }),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('sam@example.com');

    expect(rig.route.getLoadErrors().contact_detail).toContain('get exploded');
    expect(rig.route.getLoadErrors().contacts).toBeUndefined();

    // …and closing the detail carries neither error back to the list.
    rig.route.closeContactDetail();
    expect(rig.route.getLoadErrors().contact_detail).toBeUndefined();
    expect(rig.route.getLoadErrors().timeline).toBeUndefined();

    rig.route.dispose();
  });

  it('D-205 #2: a failing timeline still leaves the provenance block on screen', async () => {
    // The two fetches are independent: the identity + provenance block is the
    // reason the page exists, and a dead activity feed must not take it down.
    const rig = mountRoute({
      timelineCaller: vi.fn<DataTimelineCaller>(async () => {
        throw new Error('timeline exploded');
      }),
      contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({
        contact: contactRecord({
          company: 'Acme',
          projection_provenance: {
            org: { source: 'vendor_meta', source_id: 'hubspot.work.contact' },
          },
        }),
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('sam@example.com');
    const html = rig.root.children[0]?.innerHTML ?? '';

    expect(html).toContain('from HubSpot (work)');
    expect(rig.route.getLoadErrors().timeline).toContain('timeline exploded');

    rig.route.dispose();
  });

  it('D-205 #2: editing from the detail re-fetches it — a manual write changes the WINNER', async () => {
    // A manual edit lands as a `manual` contribution, which sits at the TOP of
    // the C-2a ladder: it does not merely change the value, it changes which
    // source WON — and therefore every provenance line on screen. Refreshing only
    // the list behind the detail would keep rendering "from HubSpot" under a
    // value the user just typed themselves.
    let upserted = false;
    const rig = mountRoute({
      contactGetCaller: vi.fn<DataContactGetCaller>(async () => ({
        contact: contactRecord({
          company: upserted ? 'Globex' : 'Acme',
          projection_provenance: {
            org: upserted
              ? { source: 'manual', source_id: 'manual' }
              : { source: 'vendor_meta', source_id: 'hubspot.work.contact' },
          },
        }),
      })),
      contactUpsertCaller: vi.fn<DataContactUpsertCaller>(async (args) => {
        upserted = true;
        return { contact: contactRecord({ email: args.email }) };
      }),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactDetail('sam@example.com');
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('from HubSpot (work)');

    await rig.route.openEditContactDialog('sam@example.com');
    rig.route.setContactDialogValues({ company: 'Globex' });
    await rig.route.confirmContactDialog();

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Globex');
    expect(html).toContain('you typed this');
    expect(html).not.toContain('from HubSpot (work)');

    rig.route.dispose();
  });

  it('derives enrichments + vendor meta from the timeline enrichment entries', async () => {
    const timelineCaller = vi.fn<DataTimelineCaller>(async () => ({
      entries: [
        {
          ts: 1_700_000_000_000,
          source: 'enrichment',
          kind: 'deal_health_score',
          payload: {
            enrichment_id: 'e1',
            topic: 'deal_health_score',
            scope: 'connection.api.hubspot.deal',
            target_id: 'hubspot_deal_47291',
            value: { score: 78 },
            meta: { name: 'Acme Q3 Expansion', stage: 'negotiation' },
            ingredient_slug: 'ai-score',
            model_id: 'gpt-4o-mini',
            staleness_class: 'fresh',
            authored_by: 'system.housekeeping.deal_health_score',
          },
        },
      ],
    }));
    const rig = mountRoute({ timelineCaller });
    await rig.route.whenLoaded();

    await rig.route.openTimelineDrilldown('crm', 'hubspot_deal_47291');

    const html = rig.root.children[0]?.innerHTML ?? '';
    // Enrichment-source timeline entry → enrichment card.
    expect(html).toContain('data-topic="deal_health_score"');
    expect(html).toContain('score 78');
    // Platform-reference scope (from the entry payload) → vendor entity
    // resolved from CONNECTION_VENDOR_ENTITIES + meta section shown.
    expect(html).toContain('About this HubSpot Deal');
    expect(html).toContain('memory-entity-detail-section--meta');
    expect(html).toContain('Acme Q3 Expansion');

    rig.route.dispose();
  });

  it('keeps warehouse delete callers wired behind route methods', async () => {
    const workEntityDeleteCaller = vi.fn<DataWorkEntityDeleteCaller>(async (args) => ({
      ok: true,
      id: args.id,
      tombstoned: true,
    }));
    const contactDeleteCaller = vi.fn<DataContactDeleteCaller>(async () => ({
      ok: true,
      deleted: true,
    }));
    const rig = mountRoute({ workEntityDeleteCaller, contactDeleteCaller });
    await rig.route.whenLoaded();

    await rig.route.deleteWorkEntity('task', 'task-1');
    await rig.route.deleteContact('sam@example.com');

    expect(workEntityDeleteCaller).toHaveBeenCalledWith({
      kind: 'task',
      id: 'task-1',
    });
    expect(contactDeleteCaller).toHaveBeenCalledWith({
      email: 'sam@example.com',
    });

    rig.route.dispose();
  });

  // ── D-198 Slice 5 — mail/calendar → collection explorer ──────────
  it('mail renders the collection explorer without the old drill-down/picker', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    await rig.route.selectTab('mail');
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('data-recued-collection-explorer');
    expect(html).not.toContain('data-recued-data-timeline-entity');
    expect(html).not.toContain('data-ref-picker="data-mirror-search"');
    rig.route.dispose();
  });

  it('D-410 part 5d, step 4a — a stored file opened to read it: its page in Saved files, then its preview', async () => {
    const FILE = `file:${'a'.repeat(32)}`;
    const through = vi.mocked(openFilePreview).getMockImplementation()!;
    const open = async (initialFilePreview: boolean) => {
      const get = vi.fn(async () => ({ record: {
        record_id: FILE, received_at: 1, modified_at: 1, size_bytes: 2048, source_id: FILE,
        hot_fields: { filename: 'brief.pdf', mime_type: 'application/pdf', content_hash: 'b'.repeat(64), size: 2048 },
      } }));
      const preview = vi.fn(async () => ({
        record_id: FILE, filename: 'brief.pdf', mime_type: 'application/pdf', transient: false, can_download: true,
      }));
      vi.mocked(openFilePreview).mockClear();
      vi.mocked(openFilePreview).mockImplementation(async () => undefined);
      const rig = mountRoute({
        initialTab: 'files', initialCollectionSlug: 'received', initialEntityId: FILE,
        ...(initialFilePreview ? { initialFilePreview: true as const } : {}),
        // Saved files, every stored file's collection, as the server lists it.
        collectionListInstancesCaller: vi.fn(async () => ({ instances: [
          { slug: 'received', platform: 'file', adapter_type: 'received', caps: {}, auth_state: 'ok', last_synced_at: null },
        ] })) as never,
        collectionListCaller: vi.fn(async () => ({ records: [] })) as never,
        collectionGetCaller: get as never,
        filePreviewCallers: { preview, read: vi.fn() } as never,
      });
      await rig.route.whenLoaded();
      for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, 0));
      return { rig, get, preview };
    };
    try {
      const read = await open(true);
      expect(read.get).toHaveBeenCalledWith({ platform: 'file', slug: 'received', record_id: FILE });
      expect(openFilePreview).toHaveBeenCalledTimes(1);
      expect(vi.mocked(openFilePreview).mock.calls[0]![1]).toEqual({ record_id: FILE });
      read.rig.route.dispose();
      // Control: the same page, not opened to read it, opens no preview.
      const plain = await open(false);
      expect(plain.get).toHaveBeenCalled();
      expect(openFilePreview).not.toHaveBeenCalled();
      plain.rig.route.dispose();
    } finally {
      // Calling through again, for whatever runs after.
      vi.mocked(openFilePreview).mockClear();
      vi.mocked(openFilePreview).mockImplementation(through);
    }
  });

  it('opens an explicitly addressed calendar event when the calendar roster is unavailable', async () => {
    const get = vi.fn(async () => ({ record: {
      record_id: 'event-1', received_at: 1, modified_at: 1, size_bytes: 0, source_id: 'event-1',
      hot_fields: { summary: 'Addressed event', start_at: 1_700_000_000_000, end_at: 1_700_003_600_000 },
    } }));
    const rig = mountRoute({
      initialTab: 'calendar', initialCollectionSlug: 'work', initialEntityId: 'event-1',
      collectionListInstancesCaller: vi.fn(async () => { throw new Error('Calendar roster unavailable.'); }) as never,
      collectionGetCaller: get as never,
    });
    await rig.route.whenLoaded();
    expect(get).toHaveBeenCalledWith({ platform: 'calendar', slug: 'work', record_id: 'event-1' });
    expect(rig.root.children[0]?.innerHTML).toContain('Addressed event');
    rig.route.dispose();
  });

  it('the explorer auto-selects the sole instance + lists its records (collection.list)', async () => {
    const listInstances = vi.fn(async () => ({
      instances: [
        { slug: 'gmail', platform: 'mail', adapter_type: 'gmail', caps: {}, auth_state: 'ok', last_synced_at: null },
      ],
    }));
    const list = vi.fn(async () => ({
      records: [
        { record_id: 'msg-1', received_at: 1, modified_at: 1, hot_fields: { subject: 'Renewal', from: 'sam@acme.com' }, size_bytes: 0, source_id: 'msg-1' },
      ],
    }));
    const rig = mountRoute({
      collectionListInstancesCaller: listInstances as never,
      collectionListCaller: list as never,
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('mail');
    // One instance → auto-selected → its records fetched for (platform, slug).
    expect(list).toHaveBeenCalledWith({ platform: 'mail', slug: 'gmail', filters: {}, limit: 31 });
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Renewal'); // primary_field (subject) title
    expect(html).toContain('sam@acme.com'); // summary field
    rig.route.dispose();
  });

  // ── D-210 step 3 — the calendar detail renders data.timeline ──────────
  const flushOpen = async (): Promise<void> => {
    // `openExplorerRecord` is fire-and-forget with TWO async hops (collection.get
    // → data.timeline), not chained onto whenLoaded(); flush micro + macro tasks
    // so both settle and re-render.
    for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0));
  };

  it('keeps a failed collection.get visible and serializes its inline retry', async () => {
    const mailRecord = {
      record_id: 'msg-1', received_at: 1, modified_at: 1,
      hot_fields: { subject: 'Renewal' }, size_bytes: 0, source_id: 'msg-1',
    };
    let resolveRetry!: (value: { record: typeof mailRecord }) => void;
    const retry = new Promise<{ record: typeof mailRecord }>((resolve) => {
      resolveRetry = resolve;
    });
    let attempts = 0;
    const get = vi.fn(() => {
      attempts += 1;
      if (attempts === 1) {
        return Promise.reject(new Error('Mail detail is temporarily unavailable.'));
      }
      return retry;
    });
    const rig = mountRoute({
      collectionListInstancesCaller: vi.fn(async () => ({
        instances: [
          { slug: 'gmail', platform: 'mail', adapter_type: 'gmail', caps: {}, auth_state: 'ok', last_synced_at: null },
        ],
      })) as never,
      collectionListCaller: vi.fn(async () => ({ records: [mailRecord] })) as never,
      collectionGetCaller: get as never,
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('mail');
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, {
      [COLLECTION_RECORD_ID_ATTR]: 'msg-1',
    });
    await flushOpen();

    let html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Mail detail is temporarily unavailable.');
    expect(html).toContain(COLLECTION_DETAIL_RETRY_ACTION);

    emitClick(rig.root.children[0]!, COLLECTION_DETAIL_RETRY_ACTION);
    emitClick(rig.root.children[0]!, COLLECTION_DETAIL_RETRY_ACTION);
    expect(get).toHaveBeenCalledTimes(2);
    html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('aria-disabled="true" aria-busy="true"');
    expect(html).toContain('Retrying…');

    resolveRetry({ record: mailRecord });
    await flushOpen();
    html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('>Renewal</h2>');
    expect(html).not.toContain(COLLECTION_DETAIL_RETRY_ACTION);
    rig.route.dispose();
  });

  it('opening a calendar record fetches its timeline (calendar:<source_id>) and renders it below the fields', async () => {
    const calRecord = {
      record_id: 'evt-1', received_at: 1, modified_at: 1,
      hot_fields: { summary: 'Booking with Alex' }, size_bytes: 0, source_id: 'evt-1',
    };
    const listInstances = vi.fn(async () => ({
      instances: [
        { slug: 'local', platform: 'calendar', adapter_type: 'local', caps: {}, auth_state: 'ok', last_synced_at: null },
      ],
    }));
    const list = vi.fn(async () => ({ records: [calRecord] }));
    const get = vi.fn(async () => ({ record: calRecord }));
    const timeline = vi.fn(async () => ({
      entries: [
        // the D-119 origin edge (reception booking → this event)
        {
          ts: 100, source: 'link', kind: 'inbound:scheduled-from',
          payload: {
            role: 'scheduled-from', direction: 'inbound',
            other_collection: 'reception_booking_request', other_id: 'req-1',
          },
        },
        // a D-120 write link (the owner moved the event)
        { ts: 200, source: 'memory', kind: 'execution.write', payload: { run_id: 'run-9', recipe_id: 'move-booking' } },
      ],
    }));
    const rig = mountRoute({
      collectionListInstancesCaller: listInstances as never,
      collectionListCaller: list as never,
      collectionGetCaller: get as never,
      timelineCaller: timeline as never,
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('calendar');
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'evt-1' });
    await flushOpen();
    // Keyed on the event's source_id — the `calendar:<source_id>` subject the
    // D-120 links + the D-119 scheduled-from edge are written against — NOT the
    // tab id or record_id-as-something-else.
    expect(timeline).toHaveBeenCalledWith({ entity_id: 'calendar:evt-1', limit: expect.any(Number) });
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Timeline'); // the section title renders
    expect(html).toContain('scheduled-from'); // the origin edge is shown
    rig.route.dispose();
  });

  it('opening a NON-calendar (mail) record does NOT fetch a timeline (calendar-scoped)', async () => {
    const mailRecord = {
      record_id: 'msg-1', received_at: 1, modified_at: 1,
      hot_fields: { subject: 'Renewal' }, size_bytes: 0, source_id: 'msg-1',
    };
    const listInstances = vi.fn(async () => ({
      instances: [
        { slug: 'gmail', platform: 'mail', adapter_type: 'gmail', caps: {}, auth_state: 'ok', last_synced_at: null },
      ],
    }));
    const timeline = vi.fn(async () => timelineResponse());
    const rig = mountRoute({
      collectionListInstancesCaller: listInstances as never,
      collectionListCaller: (vi.fn(async () => ({ records: [mailRecord] }))) as never,
      collectionGetCaller: (vi.fn(async () => ({ record: mailRecord }))) as never,
      timelineCaller: timeline as never,
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('mail');
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'msg-1' });
    await flushOpen();
    // The gate is `platform === 'calendar'` — mail opens must not fetch a timeline.
    expect(timeline).not.toHaveBeenCalled();
    rig.route.dispose();
  });

  // ── D-210 R-4 — the owner's reschedule control on a calendar event ──
  const RESCHED_T1 = 1_700_000_000_000;
  const RESCHED_T2 = 1_700_003_600_000; // +1h duration
  const reschedCalRecord = {
    record_id: 'evt-1', received_at: 1, modified_at: 1,
    hot_fields: { summary: 'Booking with Alex', start_at: RESCHED_T1, end_at: RESCHED_T2 },
    size_bytes: 0, source_id: 'evt-1',
  };
  const mountCalendar = (
    over: Parameters<typeof mountRoute>[0] = {},
  ): ReturnType<typeof mountRoute> =>
    mountRoute({
      collectionListInstancesCaller: vi.fn(async () => ({
        instances: [{ slug: 'local', platform: 'calendar', adapter_type: 'local', caps: {}, auth_state: 'ok', last_synced_at: null }],
      })) as never,
      collectionListCaller: vi.fn(async () => ({ records: [reschedCalRecord] })) as never,
      collectionGetCaller: vi.fn(async () => ({ record: reschedCalRecord })) as never,
      ...over,
    });

  it('a calendar event detail shows a Reschedule button that opens a datetime form', async () => {
    const rig = mountCalendar();
    await rig.route.whenLoaded();
    await rig.route.selectTab('calendar');
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'evt-1' });
    await flushOpen();
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('reschedule-open'); // the button
    emitClick(rig.root.children[0]!, 'reschedule-open');
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('datetime-local'); // the picker opened
    expect(html).toContain('reschedule-submit'); // the Save button
    rig.route.dispose();
  });

  it('a CANCELLED event offers no Reschedule — moving it would keep it cancelled', async () => {
    // Live drive, 2026-10-07: the cancelled dental appointment still offered it.
    const cancelled = { ...reschedCalRecord, hot_fields: { ...reschedCalRecord.hot_fields, status: 'cancelled' } };
    const rig = mountCalendar({
      collectionListCaller: vi.fn(async () => ({ records: [cancelled] })) as never,
      collectionGetCaller: vi.fn(async () => ({ record: cancelled })) as never,
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('calendar');
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'evt-1' });
    await flushOpen();
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Booking with Alex'); // the record did open
    expect(html).toContain('<dt>Status</dt><dd>Cancelled</dd>');
    expect(html).not.toContain('reschedule-open');
    rig.route.dispose();
  });

  it('Save runs reschedule-calendar-event with the slug, source_id, and new start/end (end shifts by duration)', async () => {
    const recipeExecuteCaller = vi.fn<
      NonNullable<BootstrapDataRouteOptions['recipeExecuteCaller']>
    >(async (args) => executeResponse(args.recipe_id));
    const rig = mountCalendar({ recipeExecuteCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('calendar');
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'evt-1' });
    await flushOpen();
    emitClick(rig.root.children[0]!, 'reschedule-open');
    const newValue = '2026-05-01T09:30';
    emitInput(rig.root.children[0]!, {
      value: newValue,
      hasAttribute: () => false,
      getAttribute: (k) => (k === 'data-recued-data-action' ? 'reschedule-input' : null),
    });
    emitClick(rig.root.children[0]!, 'reschedule-submit');
    await flushOpen();
    // The exact new_start_at is computed the SAME way the code does (local-time
    // parse), so the assertion is timezone-consistent; the end shifts by the
    // event's current duration.
    const expectedStart = new Date(newValue).getTime();
    expect(recipeExecuteCaller).toHaveBeenCalledWith({
      recipe_id: 'reschedule-calendar-event',
      config: {
        calendar_slug: 'local',
        event_source_id: 'evt-1',
        new_start_at: expectedStart,
        new_end_at: expectedStart + (RESCHED_T2 - RESCHED_T1),
      },
    });
    rig.route.dispose();
  });

  it('an ALL-DAY event is moved by days: a day picker on its first day, the same number of days long (2026-10-07)', async () => {
    // Stored as the UTC midnights of 24 Dec and of the day after 25 Dec. The
    // time picker read it as an instant (23 Dec, 16:00 in Los Angeles) and
    // wrote the picked TIME into a day event.
    const holiday = {
      ...reschedCalRecord,
      hot_fields: { summary: 'Holiday', is_all_day: true, start_at: Date.UTC(2026, 11, 24), end_at: Date.UTC(2026, 11, 26) },
    };
    const recipeExecuteCaller = vi.fn<
      NonNullable<BootstrapDataRouteOptions['recipeExecuteCaller']>
    >(async (args) => executeResponse(args.recipe_id));
    const rig = mountCalendar({
      recipeExecuteCaller,
      collectionListCaller: vi.fn(async () => ({ records: [holiday] })) as never,
      collectionGetCaller: vi.fn(async () => ({ record: holiday })) as never,
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('calendar');
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'evt-1' });
    await flushOpen();
    emitClick(rig.root.children[0]!, 'reschedule-open');
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('New day');
    expect(html).toContain('type="date"');
    expect(html).toContain('value="2026-12-24"');
    expect(html).not.toContain('datetime-local');
    emitInput(rig.root.children[0]!, {
      value: '2027-01-04',
      hasAttribute: () => false,
      getAttribute: (k) => (k === 'data-recued-data-action' ? 'reschedule-input' : null),
    });
    emitClick(rig.root.children[0]!, 'reschedule-submit');
    await flushOpen();
    expect(recipeExecuteCaller).toHaveBeenCalledWith({
      recipe_id: 'reschedule-calendar-event',
      config: {
        calendar_slug: 'local',
        event_source_id: 'evt-1',
        new_start_at: Date.UTC(2027, 0, 4),
        new_end_at: Date.UTC(2027, 0, 6),
      },
    });
    rig.route.dispose();
  });

  it('keeps one reschedule submit active and recovers its form on failure', async () => {
    let resolveExecute!: (response: ServerExecuteResponse) => void;
    const pendingExecute = new Promise<ServerExecuteResponse>((resolve) => {
      resolveExecute = resolve;
    });
    const recipeExecuteCaller = vi.fn<
      NonNullable<BootstrapDataRouteOptions['recipeExecuteCaller']>
    >(() => pendingExecute);
    const rig = mountCalendar({ recipeExecuteCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('calendar');
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, {
      [COLLECTION_RECORD_ID_ATTR]: 'evt-1',
    });
    await flushOpen();
    emitClick(rig.root.children[0]!, 'reschedule-open');
    emitInput(rig.root.children[0]!, {
      value: '2026-05-01T09:30',
      hasAttribute: () => false,
      getAttribute: (key) =>
        key === 'data-recued-data-action' ? 'reschedule-input' : null,
    });

    emitClick(rig.root.children[0]!, 'reschedule-submit');
    emitClick(rig.root.children[0]!, 'reschedule-submit');

    expect(recipeExecuteCaller).toHaveBeenCalledTimes(1);
    let html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(
      'reschedule-submit" aria-disabled="true" aria-busy="true">Rescheduling…',
    );
    expect(html).toContain('reschedule-cancel" aria-disabled="true">Cancel');
    expect(html).not.toContain('reschedule-submit" disabled');

    resolveExecute({
      ...executeResponse('reschedule-calendar-event'),
      success: false,
    });
    await flushOpen();

    html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Recued could not move it. Try again.');
    expect(html).toContain('reschedule-submit">Save');
    expect(html).not.toContain('aria-busy="true"');
    rig.route.dispose();
  });

  it('a NON-calendar (mail) record shows no Reschedule button (calendar-gated)', async () => {
    const mailRecord = {
      record_id: 'msg-1', received_at: 1, modified_at: 1,
      hot_fields: { subject: 'Renewal' }, size_bytes: 0, source_id: 'msg-1',
    };
    const rig = mountRoute({
      collectionListInstancesCaller: vi.fn(async () => ({
        instances: [{ slug: 'gmail', platform: 'mail', adapter_type: 'gmail', caps: {}, auth_state: 'ok', last_synced_at: null }],
      })) as never,
      collectionListCaller: vi.fn(async () => ({ records: [mailRecord] })) as never,
      collectionGetCaller: vi.fn(async () => ({ record: mailRecord })) as never,
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('mail');
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'msg-1' });
    await flushOpen();
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain('reschedule-open');
    rig.route.dispose();
  });

  it('a reschedule completion that lands after the owner navigated away is DROPPED (no resurrected form)', async () => {
    // A deferred execute so we can navigate mid-flight, then resolve as a failure —
    // which, without the seq guard, would resurrect this form's error over whatever
    // is now open. The guard must drop the stale completion.
    let resolveExec: (v: unknown) => void = () => {};
    const execPromise = new Promise((r) => { resolveExec = r; });
    const recipeExecuteCaller = vi.fn<
      NonNullable<BootstrapDataRouteOptions['recipeExecuteCaller']>
    >(() => execPromise as never);
    const rig = mountCalendar({ recipeExecuteCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('calendar');
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'evt-1' });
    await flushOpen();
    emitClick(rig.root.children[0]!, 'reschedule-open');
    emitInput(rig.root.children[0]!, {
      value: '2026-05-01T09:30',
      hasAttribute: () => false,
      getAttribute: (k) => (k === 'data-recued-data-action' ? 'reschedule-input' : null),
    });
    emitClick(rig.root.children[0]!, 'reschedule-submit'); // in-flight (execPromise pending)
    // Navigate away — re-opening the record bumps explorerSeq + nulls the form.
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'evt-1' });
    await flushOpen();
    // Now the reschedule resolves as a FAILURE — the stale completion must be dropped.
    resolveExec({ recipe_id: 'reschedule-calendar-event', recipe_hash: 'h', success: false, output: {}, steps: [], errors: [], duration_ms: 1 });
    await flushOpen();
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain('Reschedule failed'); // not resurrected
    rig.route.dispose();
  });

  // D-210 A.2: visitor manage-link coverage now lives with booking-detail tests;
  // calendar-event detail remains a separate, owner-only reschedule surface.

  // ── D-198 Slice 5 Phase 1c — files → collection explorer (+ chrome) ──
  it('files tab browses via the explorer, not the drill-down/picker', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    await rig.route.selectTab('files');
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('data-recued-collection-explorer');
    // The old raw-id drill-down box + mirror-search picker are gone for files.
    expect(html).not.toContain('data-recued-data-timeline-entity');
    expect(html).not.toContain('data-ref-picker="data-mirror-search"');
    rig.route.dispose();
  });

  it('the files explorer lists file records with the path as the title', async () => {
    const listInstances = vi.fn(async () => ({
      instances: [
        { slug: 'inbox', platform: 'file', adapter_type: 'local', caps: {}, auth_state: 'ok', last_synced_at: null },
      ],
    }));
    const list = vi.fn(async () => ({
      records: [
        { record_id: 'rec-1', received_at: 1, modified_at: 1, hot_fields: { path: '/docs/notes.txt', size: 5, mime_type: 'text/plain' }, size_bytes: 5, source_id: 'rec-1' },
      ],
    }));
    const rig = mountRoute({
      collectionListInstancesCaller: listInstances as never,
      collectionListCaller: list as never,
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('files');
    // One instance → auto-selected → its records fetched for (file, inbox).
    expect(list).toHaveBeenCalledWith({ platform: 'file', slug: 'inbox', limit: expect.any(Number) });
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('/docs/notes.txt'); // primary_field (path) title
    // Upload widget + file-source CTA are preserved as persistent tab chrome.
    expect(html).toContain(DATA_ROUTE_FILE_SOURCES_ATTR);
    rig.route.dispose();
  });

  // ── D-198 Slice 5's webhook explorer tab, removed 2026-10-10 ─────────
  // It browsed the Phase D webhook collection, which nothing in production
  // ever created, so it was always empty. D-201 deliveries are on
  // Connections → Webhooks.
  it('the Received cluster has no "Webhook deliveries" tab', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(`${DATA_ROUTE_TAB_ATTR}="mail_fact"`);
    expect(html).not.toContain(`${DATA_ROUTE_TAB_ATTR}="webhook"`);
    expect(html).not.toContain('Webhook deliveries');
    rig.route.dispose();
  });

  // ── D-198 Phase 2 — Provenance cluster (annotation / link) ───────────
  it('mounts Annotations + Links tabs under the "Provenance" cluster (after Connected)', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(`${DATA_ROUTE_TAB_ATTR}="annotation"`);
    expect(html).toContain(`${DATA_ROUTE_TAB_ATTR}="link"`);
    expect(html).toContain('Annotations');
    expect(html).toContain('Links');
    expect(html.indexOf('Connected')).toBeLessThan(html.indexOf('Provenance'));
    rig.route.dispose();
  });

  it('the annotation tab browses annotation.list (single collection), titled by key', async () => {
    const annotationList = vi.fn(async () => ({
      annotations: [
        { _id: 'a1', _collection: 'annotation', target_collection: 'mail', target_id: 'msg-1', key: 'summary', value: 'Wants a call', authored_by_recipe_id: 'r1', source_record_hash: 'h', recipe_hash: 'rh', authored_at: 1 },
      ],
    }));
    const rig = mountRoute({ annotationListCaller: annotationList as never });
    await rig.route.whenLoaded();
    await rig.route.selectTab('annotation');
    expect(annotationList).toHaveBeenCalled();
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('data-recued-collection-explorer');
    expect(html).toContain('summary'); // primary_field (key) as title
    expect(html).toContain('msg-1'); // summary field (target_id)
    // Single collection → no instance chips, no "Nothing connected".
    expect(html).not.toContain('col-explorer-instance-chip');
    expect(html).not.toContain('Nothing connected');
    rig.route.dispose();
  });

  it('the link tab opens detail from the loaded list — no collection.get', async () => {
    const linkList = vi.fn(async () => ({
      links: [
        { _id: 'l1', _collection: 'link', from_collection: 'mail', from_id: 'msg-1', to_collection: 'calendar', to_id: 'evt-1', role: 'scheduled-from', created_at: 1, authored_by_recipe_id: 'r1' },
      ],
    }));
    const getCaller = vi.fn(async () => ({ record: null }));
    const rig = mountRoute({ linkListCaller: linkList as never, collectionGetCaller: getCaller as never });
    await rig.route.whenLoaded();
    await rig.route.selectTab('link');
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('scheduled-from'); // primary_field (role)

    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'l1' });
    await rig.route.whenLoaded();
    const detail = rig.root.children[0]?.innerHTML ?? '';
    expect(detail).toContain('Record detail');
    expect(detail).toContain('scheduled-from'); // detail rendered from the loaded record
    expect(getCaller).not.toHaveBeenCalled(); // provenance detail never hits collection.get
    rig.route.dispose();
  });

  it('a provenance detail resolves against the CURRENT list (removed id → "no longer exists")', async () => {
    const linkList = vi.fn(async () => ({
      links: [
        { _id: 'l1', _collection: 'link', from_collection: 'mail', from_id: 'm', to_collection: 'calendar', to_id: 'e', role: 'scheduled-from', created_at: 1, authored_by_recipe_id: 'r' },
      ],
    }));
    const rig = mountRoute({ linkListCaller: linkList as never });
    await rig.route.whenLoaded();
    await rig.route.selectTab('link');
    // Open an id NOT in the loaded list (as if a live refresh removed it) — the
    // detail resolves to null (→ "no longer exists"), never a stuck "Loading".
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'gone' });
    await rig.route.whenLoaded();
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('no longer exists');
    expect(html).not.toContain('Loading record');
    rig.route.dispose();
  });

  it('a provenance tab with no caller wired shows a not-wired notice', async () => {
    const rig = mountRoute(); // no annotationListCaller
    await rig.route.whenLoaded();
    await rig.route.selectTab('annotation');
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('Recued cannot show this here');
    rig.route.dispose();
  });

  // ── D-198 Phase 3 — Storage cluster (shared KV) ──────────────────────
  it('mounts the Shared tab under the "Storage" cluster (after Provenance)', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(`${DATA_ROUTE_TAB_ATTR}="shared"`);
    expect(html).toContain('Storage'); // cluster label
    expect(html.indexOf('Provenance')).toBeLessThan(html.indexOf('Storage'));
    rig.route.dispose();
  });

  it('the Shared tab browses the durable KV (shared.list), titled by key', async () => {
    const sharedList = vi.fn(async () => ({
      entries: [
        { key: 'data.shared.onboarding.step', value: 'welcome' },
        { key: 'data.shared.counter', value: 42 },
      ],
    }));
    const rig = mountRoute({ sharedListCaller: sharedList as never });
    await rig.route.whenLoaded();
    await rig.route.selectTab('shared');
    expect(sharedList).toHaveBeenCalled();
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('data-recued-collection-explorer');
    expect(html).toContain('data.shared.onboarding.step'); // primary_field (key) title
    expect(html).toContain('welcome'); // summary field (value)
    // Single global collection → no instance bar.
    expect(html).not.toContain('col-explorer-instance-chip');
    rig.route.dispose();
  });

  it('D-192 — Files tab renders the "Add a file source" CTA with one enroll deep link per declared file vendor', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    await rig.route.selectTab('files');
    const html = rig.root.children[0]?.innerHTML ?? '';
    // The CTA block is present on the Files tab...
    expect(html).toContain(DATA_ROUTE_FILE_SOURCES_ATTR);
    // ...registry-driven: exactly one enroll deep link per FILE_VENDOR_DECLARATIONS
    // entry (a future 3rd file vendor surfaces here with no route edit).
    expect(FILE_VENDOR_DECLARATIONS.length).toBeGreaterThan(0);
    for (const v of FILE_VENDOR_DECLARATIONS) {
      expect(html).toContain(`${DATA_ROUTE_FILE_SOURCE_LINK_ATTR}="${v.vendor}"`);
      // The `#`-hash + `/` separators survive `e()` (it escapes only &<>"'),
      // so the deep link is a valid clickable shell route.
      expect(html).toContain(`href="#connections/others/enroll/${v.vendor}"`);
      expect(html).toContain(v.display_name);
    }
    // No stray links beyond the registry.
    const linkCount = (
      html.match(new RegExp(`${DATA_ROUTE_FILE_SOURCE_LINK_ATTR}=`, 'g')) ?? []
    ).length;
    expect(linkCount).toBe(FILE_VENDOR_DECLARATIONS.length);
    rig.route.dispose();
  });

  it('D-192 — the file-source CTA is Files-tab-only (absent on mail / calendar / crm mirrors)', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    for (const tab of ['mail', 'calendar', 'crm'] as const) {
      await rig.route.selectTab(tab);
      expect(rig.root.children[0]?.innerHTML ?? '').not.toContain(
        DATA_ROUTE_FILE_SOURCES_ATTR,
      );
    }
    rig.route.dispose();
  });

  it('crm mirror tab keeps the raw-id box (no local searchable store)', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    await rig.route.selectTab('crm');
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('data-recued-data-timeline-entity');
    expect(html).not.toContain('data-ref-picker="data-mirror-search"');
    rig.route.dispose();
  });

  it('keeps a CRM timeline load focusable, single-flight, and cancelable by navigation', async () => {
    let resolveTimeline!: (response: TimelineResponse) => void;
    const pendingTimeline = new Promise<TimelineResponse>((resolve) => {
      resolveTimeline = resolve;
    });
    const timelineCaller = vi.fn<DataTimelineCaller>(() => pendingTimeline);
    const rig = mountRoute({ timelineCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('crm');

    emitInput(rig.root.children[0]!, {
      value: 'crm-1',
      hasAttribute: (key) => key === 'data-recued-data-timeline-entity',
      getAttribute: () => null,
    });
    emitClick(rig.root.children[0]!, 'load-timeline');
    emitClick(rig.root.children[0]!, 'load-timeline');

    expect(timelineCaller).toHaveBeenCalledTimes(1);
    let html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('aria-disabled="true" aria-busy="true"');
    expect(html).toContain('Loading…');
    expect(html).not.toContain('load-timeline"\n        disabled');

    await rig.route.selectTab('task');
    await rig.route.selectTab('crm');
    html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Open timeline');
    expect(html).not.toContain('aria-busy="true"');

    resolveTimeline(timelineResponse());
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(rig.route.timeline()).toBeNull();
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('Open timeline');
    rig.route.dispose();
  });

});

describe('R18 — Data deep-linking (#data/<tab>/<entity_id>)', () => {
  it('hydrates a form-response detail from the deep link', async () => {
    const formResponseGetCaller = vi.fn<DataFormResponseGetCaller>(async (args) => ({
      response: formResponse({ _id: args.submission_id, submission_id: args.submission_id }),
    }));
    const rig = mountRoute({
      initialTab: 'form_response',
      initialEntityId: 'submission-deep',
      formResponseGetCaller,
    });
    await rig.route.whenLoaded();

    expect(rig.route.activeTab()).toBe('form_response');
    expect(formResponseGetCaller).toHaveBeenCalledWith({
      submission_id: 'submission-deep',
    });
    expect(rig.root.children[0]?.innerHTML).toContain(
      `${DATA_ROUTE_FORM_RESPONSE_DETAIL_ATTR}="submission-deep"`,
    );
    rig.route.dispose();
  });

  it('an explorer-tab deep link opens the addressed record via collection.get (no timeline)', async () => {
    // D-198 sub-record deep link — `#data/mail/msg-1` opens that record's detail
    // (not just the tab, and never a timeline the explorer wouldn't render).
    const timelineCaller = vi.fn<DataTimelineCaller>(async () => timelineResponse());
    const listInstances = vi.fn(async () => ({
      instances: [{ slug: 'gmail', platform: 'mail', adapter_type: 'gmail', caps: {}, auth_state: 'ok', last_synced_at: null }],
    }));
    const list = vi.fn(async () => ({
      records: [{ record_id: 'msg-1', received_at: 1, modified_at: 1, hot_fields: { subject: 'Renewal', from: 's@a.com' }, size_bytes: 0, source_id: 'msg-1' }],
    }));
    const get = vi.fn(async () => ({
      record: { record_id: 'msg-1', received_at: 1, modified_at: 1, hot_fields: { subject: 'Renewal', from: 's@a.com' }, size_bytes: 0, source_id: 'msg-1', body_inline: 'hi' },
    }));
    const rig = mountRoute({
      timelineCaller, initialTab: 'mail', initialEntityId: 'msg-1',
      collectionListInstancesCaller: listInstances as never,
      collectionListCaller: list as never,
      collectionGetCaller: get as never,
    });
    await rig.route.whenLoaded();

    expect(rig.route.activeTab()).toBe('mail');
    // Opened the addressed record (auto-selected sole instance → get).
    expect(get).toHaveBeenCalledWith({ platform: 'mail', slug: 'gmail', record_id: 'msg-1' });
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Record detail');
    expect(html).toContain('Renewal');
    expect(timelineCaller).not.toHaveBeenCalled();

    rig.route.dispose();
  });

  it('an exact citation link selects its account, opens the record, and offers the cited-answer return', async () => {
    const record = {
      record_id: 'msg-1',
      received_at: 1,
      modified_at: 1,
      hot_fields: { subject: 'Quarterly planning', from: 'lead@example.com' },
      size_bytes: 0,
      source_id: 'provider-msg-1',
      body_inline: 'Agenda and decisions',
    };
    const listInstances = vi.fn(async () => ({
      instances: [
        {
          slug: 'personal',
          platform: 'mail',
          adapter_type: 'gmail',
          caps: {},
          auth_state: 'healthy',
          last_synced_at: 1,
        },
        {
          slug: 'work',
          platform: 'mail',
          adapter_type: 'gmail',
          caps: {},
          auth_state: 'healthy',
          last_synced_at: 1,
        },
      ],
    }));
    const list = vi.fn(async () => ({ records: [record] }));
    const get = vi.fn(async () => ({ record }));
    const rig = mountRoute({
      initialTab: 'mail',
      initialCollectionSlug: 'work',
      initialEntityId: 'msg-1',
      chatReturn: {
        sessionId: 'chat/one',
        messageId: 'answer #1',
      },
      collectionListInstancesCaller: listInstances as never,
      collectionListCaller: list as never,
      collectionGetCaller: get as never,
    });
    await rig.route.whenLoaded();

    expect(list).toHaveBeenCalledWith({
      platform: 'mail',
      slug: 'work',
      filters: {},
      limit: 31,
    });
    expect(list).not.toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'personal' }),
    );
    expect(get).toHaveBeenCalledWith({
      platform: 'mail',
      slug: 'work',
      record_id: 'msg-1',
    });
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(`${DATA_ROUTE_CHAT_RETURN_ATTR}`);
    expect(html).toContain('You came here from a cited Chat answer.');
    expect(html).toContain(
      'href="#chat/session/chat%2Fone/answer/answer%20%231"',
    );
    expect(html).toContain('Back to cited answer');
    expect(html).toContain('Quarterly planning');

    rig.route.dispose();
  });

  it('resolves a run-affected source record across accounts, opens only the unique match, and preserves the run return', async () => {
    const record = {
      record_id: 'event-1',
      received_at: 1,
      modified_at: 1,
      hot_fields: { summary: 'Customer review' },
      size_bytes: 0,
      source_id: 'provider-event-1',
    };
    const listInstances = vi.fn(async () => ({
      instances: [
        {
          slug: 'personal',
          platform: 'calendar',
          adapter_type: 'gcal',
          caps: {},
          auth_state: 'healthy',
          last_synced_at: 1,
        },
        {
          slug: 'work',
          platform: 'calendar',
          adapter_type: 'gcal',
          caps: {},
          auth_state: 'healthy',
          last_synced_at: 1,
        },
      ],
    }));
    const list = vi.fn(async () => ({ records: [record] }));
    const get = vi.fn(async (request: {
      platform: string;
      slug: string;
      record_id: string;
    }) => ({
      record: request.slug === 'work' ? record : null,
    }));
    const replaceState = vi.fn();
    const logsReturn = {
      runId: 'run/one',
      returnToChat: {
        sessionId: 'chat 1',
        planId: 'plan/2',
      },
    };
    const rig = mountRoute({
      initialTab: 'calendar',
      initialEntityId: 'event-1',
      verifyInitialSourceRecord: true,
      logsReturn,
      verificationRelationship: 'derived',
      replaceState,
      collectionListInstancesCaller: listInstances as never,
      collectionListCaller: list as never,
      collectionGetCaller: get as never,
    });
    const loadingHtml = rig.root.children[0]?.innerHTML ?? '';
    expect(loadingHtml).toContain(DATA_ROUTE_VERIFICATION_NEXT_ATTR);
    expect(loadingHtml).toContain(
      'Loading the linked item before next steps become available',
    );
    expect(loadingHtml).not.toContain(
      `${DATA_ROUTE_VERIFICATION_ACTION_ATTR}="reviewed"`,
    );
    await rig.route.whenLoaded();

    expect(get).toHaveBeenCalledWith({
      platform: 'calendar',
      slug: 'personal',
      record_id: 'event-1',
    });
    expect(get).toHaveBeenCalledWith({
      platform: 'calendar',
      slug: 'work',
      record_id: 'event-1',
    });
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(DATA_ROUTE_LOGS_RETURN_ATTR);
    expect(html).toContain('Check the record that was made or changed');
    expect(html).toContain(
      'The run wrote this.',
    );
    expect(html).toContain(
      `${DATA_ROUTE_VERIFICATION_ACTION_ATTR}="reviewed"`,
    );
    expect(html).toContain(
      'href="#chat/session/chat%201/plan/plan%2F2/verification/reviewed/'
      + 'run/run%2Fone/relationship/derived"',
    );
    expect(html).toContain(
      'href="#chat/session/chat%201/plan/plan%2F2/'
      + 'verification/needs_help/run/run%2Fone/relationship/derived"',
    );
    expect(html).toContain('I reviewed it — continue in Chat');
    expect(html).toContain('I need help interpreting this');
    expect(html).toContain(
      'You cannot run anything again from this page',
    );
    expect(html).toContain(
      'href="#logs/run%2Fone/return/chat/session/chat%201/plan/plan%2F2"',
    );
    expect(html).toContain('Back to run outcome');
    expect(html).toContain('Customer review');
    expect(html).toContain(
      `<h2 class="col-explorer-detail-title" `
      + `${COLLECTION_DETAIL_HEADING_ATTR} tabindex="-1">Customer review</h2>`,
    );
    expect(html.indexOf('Customer review')).toBeLessThan(
      html.indexOf(DATA_ROUTE_VERIFICATION_NEXT_ATTR),
    );
    expect(replaceState).toHaveBeenLastCalledWith(
      null,
      '',
      '#data/calendar/record/work/event-1/relationship/derived/'
      + 'return/logs/run%2Fone/return/chat/session/chat%201/plan/plan%2F2',
    );

    await rig.route.selectTab('contact');
    const navigatedHtml = rig.root.children[0]?.innerHTML ?? '';
    expect(navigatedHtml).not.toContain(DATA_ROUTE_LOGS_RETURN_ATTR);
    expect(navigatedHtml).not.toContain(DATA_ROUTE_VERIFICATION_NEXT_ATTR);
    expect(replaceState).toHaveBeenLastCalledWith(
      null,
      '',
      '#data/contact',
    );

    rig.route.dispose();
  });

  it('does not guess when a run-affected record id is ambiguous across accounts', async () => {
    const record = {
      record_id: 'event-1',
      received_at: 1,
      modified_at: 1,
      hot_fields: { summary: 'Shared id' },
      size_bytes: 0,
      source_id: 'event-1',
    };
    const list = vi.fn(
      () => new Promise<{ records: typeof record[] }>(() => {}),
    );
    const replaceState = vi.fn();
    const rig = mountRoute({
      initialTab: 'calendar',
      initialEntityId: 'event-1',
      verifyInitialSourceRecord: true,
      logsReturn: {
        runId: 'run-1',
        returnToChat: {
          sessionId: 'chat-1',
          planId: 'plan-1',
        },
      },
      replaceState,
      collectionListInstancesCaller: vi.fn(async () => ({
        instances: [
          {
            slug: 'personal',
            platform: 'calendar',
            adapter_type: 'gcal',
            caps: {},
            auth_state: 'healthy',
            last_synced_at: 1,
          },
          {
            slug: 'work',
            platform: 'calendar',
            adapter_type: 'gcal',
            caps: {},
            auth_state: 'healthy',
            last_synced_at: 1,
          },
        ],
      })) as never,
      collectionListCaller: list as never,
      collectionGetCaller: vi.fn(async () => ({ record })) as never,
    });
    await rig.route.whenLoaded();

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(
      'More than one connected source has this id.',
    );
    expect(html).toContain('Pick the one you want Recued to check.');
    expect(html).toContain('gcal · personal');
    expect(html).toContain('gcal · work');
    expect(html).toContain(DATA_ROUTE_LOGS_RETURN_ATTR);
    expect(list).not.toHaveBeenCalled();
    expect(html).not.toContain('Record detail');
    expect(html).toContain(
      `${DATA_ROUTE_VERIFICATION_NEXT_ATTR} data-state="unresolved"`,
    );
    expect(html).not.toContain(
      `${DATA_ROUTE_VERIFICATION_ACTION_ATTR}="reviewed"`,
    );
    expect(html).toContain(
      `${DATA_ROUTE_VERIFICATION_ACTION_ATTR}="needs-help"`,
    );
    expect(html).toContain('I need help finding this item');

    emitClick(
      rig.root.children[0]!,
      COLLECTION_SELECT_INSTANCE_ACTION,
      { [COLLECTION_INSTANCE_SLUG_ATTR]: 'personal' },
    );
    expect(list).toHaveBeenCalledWith({
      platform: 'calendar',
      slug: 'personal',
      limit: expect.any(Number),
    });
    expect(replaceState).toHaveBeenLastCalledWith(
      null,
      '',
      '#data/calendar/verify/event-1/return/logs/run-1/return/chat/'
      + 'session/chat-1/plan/plan-1',
    );

    rig.route.dispose();
  });

  it('does not claim a unique source when another account could not be checked', async () => {
    const record = {
      record_id: 'event-1',
      received_at: 1,
      modified_at: 1,
      hot_fields: { summary: 'Apparent match' },
      size_bytes: 0,
      source_id: 'event-1',
    };
    const list = vi.fn(async () => ({ records: [record] }));
    const get = vi.fn(async (request: { slug: string }) => {
      if (request.slug === 'work') throw new Error('account unavailable');
      return { record };
    });
    const rig = mountRoute({
      initialTab: 'calendar',
      initialEntityId: 'event-1',
      verifyInitialSourceRecord: true,
      logsReturn: { runId: 'run-1' },
      collectionListInstancesCaller: vi.fn(async () => ({
        instances: [
          {
            slug: 'personal',
            platform: 'calendar',
            adapter_type: 'gcal',
            caps: {},
            auth_state: 'healthy',
            last_synced_at: 1,
          },
          {
            slug: 'work',
            platform: 'calendar',
            adapter_type: 'gcal',
            caps: {},
            auth_state: 'degraded',
            last_synced_at: 1,
          },
        ],
      })) as never,
      collectionListCaller: list as never,
      collectionGetCaller: get as never,
    });
    await rig.route.whenLoaded();

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(
      'Recued could not check every connected source.',
    );
    expect(html).toContain('Pick one for it to check.');
    expect(html).toContain('gcal · personal');
    expect(html).toContain('gcal · work');
    expect(html).toContain(DATA_ROUTE_LOGS_RETURN_ATTR);
    expect(list).not.toHaveBeenCalled();
    expect(html).not.toContain('Record detail');

    rig.route.dispose();
  });

  it('explains a missing run-affected source record without dropping the run return', async () => {
    const rig = mountRoute({
      initialTab: 'mail',
      initialEntityId: 'message-deleted',
      verifyInitialSourceRecord: true,
      logsReturn: { runId: 'run-1' },
      collectionListInstancesCaller: vi.fn(async () => ({
        instances: [
          {
            slug: 'personal',
            platform: 'mail',
            adapter_type: 'gmail',
            caps: {},
            auth_state: 'healthy',
            last_synced_at: 1,
          },
          {
            slug: 'work',
            platform: 'mail',
            adapter_type: 'gmail',
            caps: {},
            auth_state: 'healthy',
            last_synced_at: 1,
          },
        ],
      })) as never,
      collectionListCaller: vi.fn(async () => ({ records: [] })) as never,
      collectionGetCaller: vi.fn(async () => ({ record: null })) as never,
    });
    await rig.route.whenLoaded();

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(
      'Recued cannot find this item in your Data.',
    );
    expect(html).toContain('It may have been deleted, or it may not have been brought in yet.');
    expect(html).toContain('Back to run outcome');
    expect(html).not.toContain('Record detail');

    rig.route.dispose();
  });

  it('keeps the run return on a globally addressable Data item after hydration', async () => {
    const replaceState = vi.fn();
    const rig = mountRoute({
      initialTab: 'contact',
      initialEntityId: 'sam@example.com',
      logsReturn: { runId: 'run-1' },
      verificationRelationship: 'action',
      replaceState,
      contactGetCaller: vi.fn(async () => ({
        contact: contactRecord({ email: 'sam@example.com', name: 'Sam' }),
      })),
    });
    await rig.route.whenLoaded();

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(DATA_ROUTE_LOGS_RETURN_ATTR);
    expect(html).toContain('Back to run outcome');
    expect(replaceState).toHaveBeenLastCalledWith(
      null,
      '',
      '#data/contact/item/sam%40example.com/relationship/action/'
      + 'return/logs/run-1',
    );
    expect(html).toContain('Look at the record that was used');
    expect(html).not.toContain(
      `${DATA_ROUTE_VERIFICATION_ACTION_ATTR}="reviewed"`,
    );

    rig.route.dispose();
  });

  it('drops a queued citation open after the user switches Data tabs', async () => {
    let resolveInitialInstances!: (value: {
      instances: Array<Record<string, unknown>>;
    }) => void;
    const initialInstances = new Promise<{
      instances: Array<Record<string, unknown>>;
    }>((resolve) => {
      resolveInitialInstances = resolve;
    });
    let instanceReads = 0;
    const listInstances = vi.fn(() => {
      instanceReads += 1;
      if (instanceReads === 1) return initialInstances;
      return Promise.resolve({
        instances: [{
          slug: 'office',
          platform: 'calendar',
          adapter_type: 'gcal',
          caps: {},
          auth_state: 'healthy',
          last_synced_at: 1,
        }],
      });
    });
    const get = vi.fn(async () => ({ record: null }));
    const rig = mountRoute({
      initialTab: 'mail',
      initialCollectionSlug: 'work',
      initialEntityId: 'mail-1',
      collectionListInstancesCaller: listInstances as never,
      collectionListCaller: vi.fn(async () => ({ records: [] })) as never,
      collectionGetCaller: get as never,
    });
    const initialLoad = rig.route.whenLoaded();

    await rig.route.selectTab('calendar');
    resolveInitialInstances({
      instances: [{
        slug: 'work',
        platform: 'mail',
        adapter_type: 'gmail',
        caps: {},
        auth_state: 'healthy',
        last_synced_at: 1,
      }],
    });
    await initialLoad;

    expect(rig.route.activeTab()).toBe('calendar');
    expect(get).not.toHaveBeenCalled();
    rig.route.dispose();
  });

  it('keeps the Chat return available when the cited source was disconnected', async () => {
    const get = vi.fn(async () => ({ record: null }));
    const rig = mountRoute({
      initialTab: 'mail',
      initialCollectionSlug: 'work',
      initialEntityId: 'mail-1',
      chatReturn: {
        sessionId: 'chat_1',
        messageId: 'msg_cited',
      },
      collectionListInstancesCaller: vi.fn(async () => ({
        instances: [{
          slug: 'personal',
          platform: 'mail',
          adapter_type: 'gmail',
          caps: {},
          auth_state: 'healthy',
          last_synced_at: 1,
        }],
      })) as never,
      collectionListCaller: vi.fn(async () => ({ records: [] })) as never,
      collectionGetCaller: get as never,
    });
    await rig.route.whenLoaded();

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(
      'The source this record came from is gone.',
    );
    expect(html).toContain('Back to cited answer');
    expect(get).not.toHaveBeenCalled();
    rig.route.dispose();
  });

  it('a single-collection deep link opens the addressed record from the loaded list', async () => {
    const annotationList = vi.fn(async () => ({
      annotations: [
        { _id: 'a1', _collection: 'annotation', target_collection: 'mail', target_id: 'msg-1', key: 'summary', value: 'Wants a call', authored_by_recipe_id: 'r', source_record_hash: 'h', recipe_hash: 'rh', authored_at: 1 },
      ],
    }));
    const rig = mountRoute({ initialTab: 'annotation', initialEntityId: 'a1', annotationListCaller: annotationList as never });
    await rig.route.whenLoaded();

    expect(rig.route.activeTab()).toBe('annotation');
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Record detail'); // detail opened directly from the deep link
    expect(html).toContain('Wants a call'); // the record's value, from the loaded list
    rig.route.dispose();
  });

  it('a crm deep link still hydrates its data.timeline drill-down', async () => {
    const timelineCaller = vi.fn<DataTimelineCaller>(async () => timelineResponse());
    const rig = mountRoute({ timelineCaller, initialTab: 'crm', initialEntityId: 'hubspot_deal_1' });
    await rig.route.whenLoaded();

    expect(rig.route.activeTab()).toBe('crm');
    expect(timelineCaller).toHaveBeenCalledWith({ entity_id: 'crm:hubspot_deal_1', limit: 50 });

    rig.route.dispose();
  });

  it('hydrates a contact timeline from the deep link', async () => {
    const timelineCaller = vi.fn<DataTimelineCaller>(async () => timelineResponse());
    const rig = mountRoute({
      timelineCaller,
      initialTab: 'contact',
      initialEntityId: 'sam@acme.test',
    });
    await rig.route.whenLoaded();

    expect(rig.route.activeTab()).toBe('contact');
    expect(timelineCaller).toHaveBeenCalledWith({
      entity_id: 'contact:sam@acme.test',
      limit: 50,
    });

    rig.route.dispose();
  });

  it('⛔ D-290 — a tabless or unknown address lands on CONTACTS', async () => {
    // ⛔ BOTH ARMS, AND THE SECOND IS THE ONE THAT MATTERS. The rig pins
    // `initialTab: 'contact'` for the contact-heavy cases around it, so an
    // assertion that only went through the rig would be asserting the RIG's
    // default and would stay green if the route's own fallback regressed. The
    // bare mount below bypasses it: `undefined` is what the drawer's Data seat
    // and every tabless link actually send.
    // D-290 — was `today` under D-267; Today left for its own route and the
    // owner picked Contacts as the landing. Pinned so the new default is a
    // decision, not whatever the tab list happens to start with.
    const unknown = mountRoute({ initialTab: 'bogus-kind' });
    await unknown.route.whenLoaded();
    expect(unknown.route.activeTab()).toBe('contact');
    unknown.route.dispose();

    const bare = mountRoute({ initialTab: null });
    await bare.route.whenLoaded();
    expect(bare.route.activeTab()).toBe('contact');
    bare.route.dispose();
  });

  it('syncs tab/detail URLs through the replace-only History fallback', async () => {
    const replaceState = vi.fn();
    const onHashSync = vi.fn();
    const rig = mountRoute({ replaceState, onHashSync });
    await rig.route.whenLoaded();

    await rig.route.selectTab('task');
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '#data/task');
    expect(onHashSync).toHaveBeenLastCalledWith('#data/task');

    await rig.route.openTimelineDrilldown('mail', 'msg-1');
    // Synced at open (raw) then re-synced after the id normalizes to `mail:msg-1`
    // (codex fold #3) — the final URL matches the rendered entity.
    expect(replaceState).toHaveBeenCalledWith(null, '', '#data/mail/msg-1');
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '#data/mail/mail%3Amsg-1');
    expect(onHashSync).toHaveBeenLastCalledWith('#data/mail/mail%3Amsg-1');

    rig.route.dispose();
  });

  it('does not desync the shell cache when replaceState rejects the URL', async () => {
    const onHashSync = vi.fn();
    const rig = mountRoute({
      replaceState: vi.fn(() => {
        throw new Error('history unavailable');
      }),
      onHashSync,
    });
    await rig.route.whenLoaded();

    await rig.route.selectTab('task');
    expect(onHashSync).not.toHaveBeenCalled();

    rig.route.dispose();
  });
});

describe('R18 — Data live-update (warehouse / memory broadcasts)', () => {
  it('keeps a selected explorer object through late broadcasts and resumes list refresh after closing it', async () => {
    const { subscribe, listeners } = makeSubscribe();
    const linkListCaller = vi.fn(async () => ({ links: [{ _id: 'l1', _collection: 'link',
      from_collection: 'mail', from_id: 'm1', to_collection: 'calendar', to_id: 'e1',
      role: 'scheduled-from', created_at: 1, authored_by_recipe_id: 'r1' }] }));
    const rig = mountRoute({ initialTab: 'link', linkListCaller: linkListCaller as never,
      subscribe, liveRefreshDebounceMs: 0 });
    await rig.route.whenLoaded();
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'l1' });
    await rig.route.whenLoaded();
    const before = linkListCaller.mock.calls.length;
    const selected = rig.route.getRunPageContext?.();
    expect(selected?.objects[0]?.id).toBe('l1');
    listeners.get('warehouse')!({ kind: 'warehouse', subkind: 'link', id: 'l2', cursor: 2 });
    await rig.route.whenLoaded();
    expect(rig.route.getRunPageContext?.()).toEqual(selected);
    expect(linkListCaller).toHaveBeenCalledTimes(before);
    emitClick(rig.root.children[0]!, COLLECTION_DETAIL_CLOSE_ACTION);
    await rig.route.whenLoaded();
    expect(linkListCaller.mock.calls.length).toBeGreaterThan(before);
    expect(rig.route.getRunPageContext?.()).toBeNull();
    rig.route.dispose();
  });

  it('subscribes to Data invalidations and silently re-fetches on a warehouse write', async () => {
    const { subscribe, listeners } = makeSubscribe();
    const rig = mountRoute({ subscribe, liveRefreshDebounceMs: 0 });
    await rig.route.whenLoaded();

    expect(listeners.has('warehouse')).toBe(true);
    expect(listeners.has('memory')).toBe(true);
    const before = vi.mocked(rig.contactListCaller).mock.calls.length;

    // A background warehouse write fans in → silent list re-fetch (no loading
    // flash; the data swaps in on the next render).
    listeners.get('warehouse')!({
      kind: 'warehouse',
      subkind: 'contact',
      id: 'c1',
      cursor: 2,
    });
    await rig.route.whenLoaded();

    expect(vi.mocked(rig.contactListCaller).mock.calls.length).toBeGreaterThan(before);

    rig.route.dispose();
  });

  it('refreshes Form responses after its canonical warehouse insert', async () => {
    const { subscribe, listeners } = makeSubscribe();
    const formResponseListCaller = vi.fn<DataFormResponseListCaller>(async () => ({
      responses: [formResponseListItem()],
    }));
    const rig = mountRoute({
      initialTab: 'form_response',
      formResponseListCaller,
      subscribe,
      liveRefreshDebounceMs: 0,
    });
    await rig.route.whenLoaded();
    const before = formResponseListCaller.mock.calls.length;

    listeners.get('warehouse')!({
      kind: 'warehouse',
      collection: 'form_response',
      op: 'insert',
      id: 'submission-2',
      cursor: 2,
    });
    await rig.route.whenLoaded();
    expect(formResponseListCaller.mock.calls.length).toBeGreaterThan(before);
    rig.route.dispose();
  });

  it('unsubscribes from the live-update bus on dispose', async () => {
    const { subscribe, listeners } = makeSubscribe();
    const rig = mountRoute({ subscribe, liveRefreshDebounceMs: 0 });
    await rig.route.whenLoaded();
    // Name the kinds rather than counting them, so adding one is a deliberate
    // edit here. `merge_*` are D-205 #2b — the first listeners those two
    // broadcast kinds have ever had (both were already in
    // WEBCLIENT_DEFAULT_SUBSCRIPTIONS, fanned to this client and read by nobody).
    expect([...listeners.keys()].sort()).toEqual([
      'mail_fact',
      'memory',
      'merge_candidate',
      'merge_scan_progress',
      // D-324 — a reminder ringing: the Reminders tab reads its list again.
      'notification.notify',
      // Project time forecasts refresh when a billable-hours entry changes.
      'records',
      'warehouse',
    ]);

    rig.route.dispose();
    // The invariant that actually matters: EVERY subscription is torn down —
    // not that there happened to be N of them.
    expect(listeners.size).toBe(0);
  });
});

describe('R18 — codex fold (stale-response guards + URL honesty)', () => {
  const makeDeferred = <T>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));

  it('MEDIUM: a stale list refresh does not clobber a newer one (generation guard)', async () => {
    const dz: Array<ReturnType<typeof makeDeferred<{ contacts: ContactRecord[]; total: number }>>> = [];
    const contactListCaller = vi.fn<DataContactListCaller>(() => {
      const d = makeDeferred<{ contacts: ContactRecord[]; total: number }>();
      dz.push(d);
      return d.promise;
    });
    const rig = mountRoute({ contactListCaller });
    rig.route.refresh(); // gen2 (mount kicked off gen1)
    await flush();
    expect(dz).toHaveLength(2); // both refreshes reached contact.list

    // The newer refresh (gen2) resolves first + renders.
    dz[1]!.resolve({ contacts: [contactRecord({ email: 'b@x.test' })], total: 1 });
    await flush();
    expect(rig.route.contacts().map((c) => c.email)).toEqual(['b@x.test']);

    // The older refresh (gen1) resolves LATE — the guard drops it (no clobber).
    dz[0]!.resolve({ contacts: [contactRecord({ email: 'a@x.test' })], total: 1 });
    await flush();
    expect(rig.route.contacts().map((c) => c.email)).toEqual(['b@x.test']);

    rig.route.dispose();
  });

  it('MEDIUM: a stale mirror timeline refresh does not clobber a newer selection', async () => {
    const dz: Array<ReturnType<typeof makeDeferred<TimelineResponse>>> = [];
    const timelineCaller = vi.fn<DataTimelineCaller>(() => {
      const d = makeDeferred<TimelineResponse>();
      dz.push(d);
      return d.promise;
    });
    const rig = mountRoute({ timelineCaller });
    await rig.route.whenLoaded();

    // Open A, then B before A resolves.
    void rig.route.openTimelineDrilldown('mail', 'A');
    void rig.route.openTimelineDrilldown('mail', 'B');
    await flush();
    expect(dz).toHaveLength(2);

    // B (newer) resolves first.
    dz[1]!.resolve(timelineResponse());
    await flush();
    expect(rig.route.timeline()?.entity_id).toBe('mail:B');

    // A (stale) resolves LATE — dropped; the page keeps showing B.
    dz[0]!.resolve(timelineResponse());
    await flush();
    expect(rig.route.timeline()?.entity_id).toBe('mail:B');

    rig.route.dispose();
  });

  it('LOW: the mirror timeline re-syncs the URL to the resolved id after load', async () => {
    const replaceState = vi.fn();
    const rig = mountRoute();
    (rig.doc as unknown as { defaultView: unknown }).defaultView = {
      history: { replaceState },
    };
    await rig.route.whenLoaded();

    await rig.route.openTimelineDrilldown('mail', 'msg-1');
    // After the id normalizes to `mail:msg-1`, the URL matches the rendered
    // entity (and round-trips on refresh).
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '#data/mail/mail%3Amsg-1');

    rig.route.dispose();
  });

  it('opens a work-entity deep link without redundantly rewriting its existing URL', async () => {
    const replaceState = vi.fn();
    const rig = mountRoute({ initialTab: 'task', initialEntityId: 'task-1' });
    (rig.doc as unknown as { defaultView: unknown }).defaultView = {
      history: { replaceState },
    };
    await rig.route.whenLoaded();

    // Work-entity detail IS the edit dialog — the deep link opens it on `task-1`
    // (fetched to hydrate the form).
    expect(rig.workEntityGetCaller).toHaveBeenCalledWith({ kind: 'task', id: 'task-1' });
    const dialog = rig.route.workEntityState().dialog;
    expect(dialog?.mode).toBe('edit');
    expect(dialog?.entity_id).toBe('task-1');
    // The browser already owns #data/task/task-1. Hydration adopts that place
    // rather than replacing it with the identical hash.
    expect(replaceState).not.toHaveBeenCalled();

    rig.route.dispose();
  });

  it('drops the id from the URL when the work-entity edit dialog closes', async () => {
    const replaceState = vi.fn();
    const rig = mountRoute({ initialTab: 'task', initialEntityId: 'task-1' });
    (rig.doc as unknown as { defaultView: unknown }).defaultView = {
      history: { replaceState },
    };
    await rig.route.whenLoaded();
    expect(replaceState).not.toHaveBeenCalled();

    // Closing the dialog re-normalizes the URL to the bare tab (no false
    // selection) — the render()-tail hash sync handles every close path.
    emitClick(rig.root.children[0]!, 'close-work-entity-dialog');
    expect(rig.route.workEntityState().dialog).toBeNull();
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '#data/task');

    rig.route.dispose();
  });

  it('reviews an unfinished work-entity edit before dropping its address', async () => {
    const replaceState = vi.fn();
    const rig = mountRoute({ initialTab: 'task', initialEntityId: 'task-1' });
    (rig.doc as unknown as { defaultView: unknown }).defaultView = {
      history: { replaceState },
    };
    await rig.route.whenLoaded();
    await rig.route.openEditWorkEntityDialog('task', 'task-1', 'edit');
    const dialog = rig.route.workEntityState().dialog;
    rig.route.setWorkEntityDialogValues({
      ...(dialog?.values ?? {}),
      title: 'Unfinished task edit',
    });

    const composingPreventDefault = vi.fn();
    const composingStopPropagation = vi.fn();
    for (const listener of rig.root.children[0]?.listeners.get('keydown') ?? []) {
      listener({
        key: 'Escape',
        isComposing: true,
        preventDefault: composingPreventDefault,
        stopPropagation: composingStopPropagation,
      } as unknown as Event);
    }
    expect(composingPreventDefault).not.toHaveBeenCalled();
    expect(composingStopPropagation).not.toHaveBeenCalled();
    expect(rig.root.children[0]?.innerHTML ?? '')
      .not.toContain('data-recued-data-work-entity-discard-guard');
    expect(rig.route.workEntityState().dialog?.values.title)
      .toBe('Unfinished task edit');

    emitClick(rig.root.children[0]!, 'close-work-entity-dialog');
    expect(rig.route.workEntityState().dialog?.values.title)
      .toBe('Unfinished task edit');
    expect(rig.root.children[0]?.innerHTML ?? '')
      .toContain('data-recued-data-work-entity-discard-guard');
    expect(replaceState).not.toHaveBeenCalled();

    emitClick(rig.root.children[0]!, 'keep-work-entity-dialog');
    expect(rig.root.children[0]?.innerHTML ?? '')
      .not.toContain('data-recued-data-work-entity-discard-guard');
    expect(rig.route.workEntityState().dialog?.values.title)
      .toBe('Unfinished task edit');

    emitClick(rig.root.children[0]!, 'close-work-entity-dialog');
    emitClick(rig.root.children[0]!, 'discard-work-entity-dialog');
    expect(rig.route.workEntityState().dialog).toBeNull();
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '#data/task');
    rig.route.dispose();
  });
});

describe('D-174 P5 Data route — R18 contact load-more pagination', () => {
  // A caller that returns a FIXED page (default 2) starting at the requested
  // offset, with a stable `total` — so the route pages through it regardless of
  // the DEFAULT_LIMIT (100) it asks for.
  const pagedContactCaller = (total: number, pageSize = 2) =>
    vi.fn<DataContactListCaller>(async (args) => {
      const offset = args.offset ?? 0;
      const n = Math.max(0, Math.min(pageSize, total - offset));
      const contacts = Array.from({ length: n }, (_, i) =>
        contactRecord({
          email: `c${offset + i}@x.test`,
          name: `Contact ${offset + i}`,
        }),
      );
      return { contacts, total };
    });

  it('⛔ D-226 — a pack\'s rollup reaches the LIST ROW, under its own label', async () => {
    // `contactRollupChips` is proved pure elsewhere; what is only provable here
    // is that the row actually CALLS it. A pure function nobody invokes passes
    // every test it has and renders nothing.
    const contactListCaller = vi.fn<DataContactListCaller>(async () => ({
      contacts: [contactRecord()],
      total: 1,
      rollups: {
        [contactRecord().email]: [
          { publisher: 'recued-core', pack_slug: 'invoice-book', label: 'Owes you',
            value: { outstanding: '1220.0000' }, complete: true },
          { publisher: 'recued-core', pack_slug: 'billable-hours', label: 'Unbilled time',
            value: { unbilled_minutes: 90 }, complete: false },
        ],
      },
    }));
    const rig = mountRoute({ contactListCaller });
    await rig.route.whenLoaded();

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(DATA_ROUTE_CONTACT_ROLLUP_ATTR);
    expect(html).toContain('Owes you');
    expect(html).toContain('1220.0000');
    // ⛔ the incomplete one must arrive hedged, both ways: the words the server's
    // `complete: false` earns, and the class that survives a truncated cell.
    expect(html).toContain('at least');
    expect(html).toContain('data-contact-rollup--partial');
    rig.route.dispose();
  });

  it('a contact no pack has anything to say about draws no chips', async () => {
    const contactListCaller = vi.fn<DataContactListCaller>(async () => ({
      contacts: [contactRecord()], total: 1, rollups: {},
    }));
    const rig = mountRoute({ contactListCaller });
    await rig.route.whenLoaded();
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain(DATA_ROUTE_CONTACT_ROLLUP_ATTR);
    rig.route.dispose();
  });

  it('shows a "N of M loaded" footer and appends the next page at offset = loaded', async () => {
    const contactListCaller = pagedContactCaller(5);
    const rig = mountRoute({ contactListCaller });
    await rig.route.whenLoaded();

    let html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(DATA_ROUTE_CONTACT_LOAD_MORE_ATTR);
    expect(html).toContain('2 of 5 loaded');
    expect(html).toContain('Contact 0');
    expect(html).toContain('Contact 1');
    expect(html).not.toContain('Contact 2');
    // Initial fetch is offset-0 (no `offset` key).
    expect(contactListCaller).toHaveBeenCalledWith({ limit: 100, with_rollups: true });

    emitClick(rig.root.children[0]!, 'load-more-contacts');
    await rig.route.whenLoaded();

    html = rig.root.children[0]?.innerHTML ?? '';
    expect(contactListCaller).toHaveBeenCalledWith({ limit: 100, offset: 2, with_rollups: true });
    expect(html).toContain('4 of 5 loaded');
    expect(html).toContain('Contact 0'); // kept
    expect(html).toContain('Contact 2'); // appended
    expect(html).toContain('Contact 3');

    rig.route.dispose();
  });

  it('queues only one contact page for same-tick Load more activations', async () => {
    let resolveFirstAppend!: (value: {
      contacts: ContactRecord[];
      total: number;
    }) => void;
    const firstAppend = new Promise<{
      contacts: ContactRecord[];
      total: number;
    }>((resolve) => {
      resolveFirstAppend = resolve;
    });
    const contactListCaller = vi.fn<DataContactListCaller>(async (args) => {
      const offset = args.offset ?? 0;
      if (offset === 0) {
        return { contacts: [contactRecord()], total: 3 };
      }
      if (offset === 1) return firstAppend;
      return {
        contacts: [contactRecord({ email: 'third@x.test' })],
        total: 3,
      };
    });
    const rig = mountRoute({ contactListCaller });
    await rig.route.whenLoaded();

    emitClick(rig.root.children[0]!, 'load-more-contacts');
    emitClick(rig.root.children[0]!, 'load-more-contacts');
    await Promise.resolve();
    resolveFirstAppend({
      contacts: [contactRecord({ email: 'second@x.test' })],
      total: 3,
    });
    await rig.route.whenLoaded();

    expect(contactListCaller).toHaveBeenCalledTimes(2);
    expect(rig.route.contacts().map((contact) => contact.email)).toEqual([
      contactRecord().email,
      'second@x.test',
    ]);

    rig.route.dispose();
  });

  it('drops the footer once every contact is loaded', async () => {
    const contactListCaller = pagedContactCaller(3);
    const rig = mountRoute({ contactListCaller });
    await rig.route.whenLoaded(); // 2 of 3 → footer

    emitClick(rig.root.children[0]!, 'load-more-contacts');
    await rig.route.whenLoaded(); // offset 2 → 1 more → 3 of 3

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).not.toContain(DATA_ROUTE_CONTACT_LOAD_MORE_ATTR);
    expect(html).toContain('Contact 2');

    rig.route.dispose();
  });

  it('renders no footer when the first page already holds every contact', async () => {
    // Default caller: 1 contact, total 1.
    const rig = mountRoute();
    await rig.route.whenLoaded();
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain(
      DATA_ROUTE_CONTACT_LOAD_MORE_ATTR,
    );
    rig.route.dispose();
  });

  it('coalesces rapid contact search input into one authoritative refresh', async () => {
    vi.useFakeTimers();
    let rig: ReturnType<typeof mountRoute> | null = null;
    try {
      const contactListCaller = pagedContactCaller(5);
      rig = mountRoute({ contactListCaller, contactSearchDebounceMs: 180 });
      await rig.route.whenLoaded();
      const callsBefore = contactListCaller.mock.calls.length;

      for (const value of ['m', 'ma', 'mar', 'mary']) {
        emitInput(rig.root.children[0]!, {
          value,
          hasAttribute: (k) => k === 'data-recued-data-contact-search',
          getAttribute: () => null,
        });
      }

      expect(contactListCaller).toHaveBeenCalledTimes(callsBefore);
      await vi.advanceTimersByTimeAsync(180);
      await rig.route.whenLoaded();
      expect(contactListCaller).toHaveBeenCalledTimes(callsBefore + 1);
      expect(contactListCaller).toHaveBeenLastCalledWith({
        limit: 100,
        query: 'mary',
        with_rollups: true,
      });
    } finally {
      rig?.route.dispose();
      vi.useRealTimers();
    }
  });

  it('carries the active search filter into the load-more offset fetch', async () => {
    const contactListCaller = pagedContactCaller(5);
    const rig = mountRoute({ contactListCaller });
    await rig.route.whenLoaded();

    // Type a search → immediate replace fetch (offset 0 + query).
    emitInput(rig.root.children[0]!, {
      value: 'rivera',
      hasAttribute: (k) => k === 'data-recued-data-contact-search',
      getAttribute: () => null,
    });
    await rig.route.whenLoaded();
    expect(contactListCaller).toHaveBeenCalledWith({
      limit: 100,
      query: 'rivera',
      with_rollups: true,
    });

    emitClick(rig.root.children[0]!, 'load-more-contacts');
    await rig.route.whenLoaded();
    expect(contactListCaller).toHaveBeenCalledWith({
      limit: 100,
      offset: 2,
      query: 'rivera',
      with_rollups: true,
    });

    rig.route.dispose();
  });
});

describe('D-174 P5 Data route — R18 work-entity load-more pagination', () => {
  // Paged task caller: a FIXED page (default 2) from the requested offset with a
  // stable server `total` (the kind/Source count — the client-side search is
  // applied later, so it never narrows `total`).
  const pagedTaskCaller = (total: number, pageSize = 2) =>
    vi.fn<DataWorkEntityListCaller>(async (args) => {
      const offset = args.offset ?? 0;
      const n = Math.max(0, Math.min(pageSize, total - offset));
      const entities = Array.from({ length: n }, (_, i) =>
        taskEntity({ id: `task-${offset + i}`, title: `Task ${offset + i}` }),
      );
      return { entities, total };
    });

  it('shows a footer and appends the next page at offset = loaded', async () => {
    const workEntityListCaller = pagedTaskCaller(5);
    const rig = mountRoute({ workEntityListCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('task');

    let html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(DATA_ROUTE_WORK_ENTITY_LOAD_MORE_ATTR);
    expect(html).toContain('2 of 5 loaded');
    expect(html).toContain('Task 0');
    expect(html).not.toContain('Task 2');
    // First work-entity fetch is offset-0 (no `offset` key).
    expect(workEntityListCaller.mock.calls[0]![0].offset).toBeUndefined();

    emitClick(rig.root.children[0]!, 'load-more-work-entities');
    await rig.route.whenLoaded();

    html = rig.root.children[0]?.innerHTML ?? '';
    expect(workEntityListCaller.mock.calls.at(-1)![0].offset).toBe(2);
    expect(html).toContain('4 of 5 loaded');
    expect(html).toContain('Task 0'); // kept
    expect(html).toContain('Task 2'); // appended
    expect(html).toContain('Task 3');

    rig.route.dispose();
  });

  it('queues only one work-entity page for same-tick Load more activations', async () => {
    let resolveFirstAppend!: (value: {
      entities: WorkEntity[];
      total: number;
    }) => void;
    const firstAppend = new Promise<{
      entities: WorkEntity[];
      total: number;
    }>((resolve) => {
      resolveFirstAppend = resolve;
    });
    const workEntityListCaller = vi.fn<DataWorkEntityListCaller>(async (args) => {
      const offset = args.offset ?? 0;
      if (offset === 0) {
        return { entities: [taskEntity({ id: 'task-0' })], total: 3 };
      }
      if (offset === 1) return firstAppend;
      return {
        entities: [taskEntity({ id: 'task-2', title: 'Task 2' })],
        total: 3,
      };
    });
    const rig = mountRoute({ workEntityListCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('task');

    emitClick(rig.root.children[0]!, 'load-more-work-entities');
    emitClick(rig.root.children[0]!, 'load-more-work-entities');
    await Promise.resolve();
    resolveFirstAppend({
      entities: [taskEntity({ id: 'task-1', title: 'Task 1' })],
      total: 3,
    });
    await rig.route.whenLoaded();

    expect(workEntityListCaller).toHaveBeenCalledTimes(2);
    expect(rig.route.workEntities().map((entity) => entity.id)).toEqual([
      'task-0',
      'task-1',
    ]);

    rig.route.dispose();
  });

  it('drops the footer once every row is loaded', async () => {
    const workEntityListCaller = pagedTaskCaller(3);
    const rig = mountRoute({ workEntityListCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('task'); // 2 of 3 → footer

    emitClick(rig.root.children[0]!, 'load-more-work-entities');
    await rig.route.whenLoaded(); // offset 2 → 1 more → 3 of 3

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).not.toContain(DATA_ROUTE_WORK_ENTITY_LOAD_MORE_ATTR);
    expect(html).toContain('Task 2');

    rig.route.dispose();
  });

  it('renders no footer when the first page holds every row', async () => {
    // Default work-entity caller: 1 task, total 1.
    const rig = mountRoute();
    await rig.route.whenLoaded();
    await rig.route.selectTab('task');
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain(
      DATA_ROUTE_WORK_ENTITY_LOAD_MORE_ATTR,
    );
    rig.route.dispose();
  });

  it('replaces a paged task list with the complete search result without requiring Load more', async () => {
    const workEntityListCaller = pagedTaskCaller(5);
    const rig = mountRoute({ workEntityListCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('task'); // loaded [Task 0, Task 1] of 5

    workEntityListCaller.mockResolvedValueOnce({
      entities: [taskEntity({ id: 'task-3', title: 'Task 3' })], total: 1,
    });
    emitInput(rig.root.children[0]!, {
      value: 'Task 3',
      hasAttribute: () => false,
      getAttribute: (attr) =>
        attr === 'data-action'
          ? 'search-work-entities'
          : attr === 'data-kind'
            ? 'task'
            : null,
    });
    expect(rig.route.workEntityState().search_query).toBe('Task 3');
    await rig.route.whenLoaded();
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(workEntityListCaller).toHaveBeenLastCalledWith({ kind: 'task', limit: 100, search: 'Task 3',
      task_filter: { completion: 'all', sort: 'default', due: { kind: 'all' } }, collapse_task_duplicates: true });
    expect(html).not.toContain(DATA_ROUTE_WORK_ENTITY_LOAD_MORE_ATTR);
    expect(html).toContain('data-entity-id="task-3"');

    rig.route.dispose();
  });
});

describe('D-174 P5 Data route — contact source label', () => {
  it('shows a friendly contact-source label, not the raw enum token', async () => {
    const contactListCaller = vi.fn<DataContactListCaller>(async () => ({
      contacts: [
        contactRecord({ email: 'a@x.test', source: 'email_from' }),
        contactRecord({ email: 'b@x.test', source: 'calendar_attendee' }),
      ],
      total: 2,
    }));
    const rig = mountRoute({ contactListCaller });
    await rig.route.whenLoaded();

    const html = rig.root.children[0]?.innerHTML ?? '';
    // The row shows the human label…
    expect(html).toContain('Inbound email');
    expect(html).toContain('Calendar');
    // …not the raw `ContactSource` enum token (which read as cryptic + collided
    // with the first-class "Source" concept used elsewhere in #data).
    expect(html).not.toContain('email_from');
    expect(html).not.toContain('calendar_attendee');

    rig.route.dispose();
  });
});

describe('D-174 P5 Data route — work-entity edit dialog robustness', () => {
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };

  it('keeps a pending edit read single-flight and marks its exact row busy', async () => {
    const detail = deferred<{ entity: WorkEntity | null }>();
    const workEntityGetCaller = vi.fn<DataWorkEntityGetCaller>(
      () => detail.promise,
    );
    const rig = mountRoute({ workEntityGetCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('task');

    const first = rig.route.openEditWorkEntityDialog('task', 'task-1');
    const duplicate = rig.route.openEditWorkEntityDialog('task', 'task-1');

    expect(workEntityGetCaller).toHaveBeenCalledTimes(1);
    const html = rig.root.children[0]?.innerHTML ?? '';
    const row = html.match(
      /<button[^>]*data-entity-id="task-1"[^>]*>[\s\S]*?<\/button>/,
    )?.[0] ?? '';
    expect(row).toContain('aria-disabled="true"');
    expect(row).toContain('aria-busy="true"');
    expect(row).not.toMatch(/\sdisabled(?:\s|=|>)/);
    expect(row).toContain('Opening…');

    detail.resolve({ entity: taskEntity() });
    await Promise.all([first, duplicate]);
    expect(rig.route.workEntityState().dialog?.entity_id).toBe('task-1');
    rig.route.dispose();
  });

  it('keeps a pending edit save single-flight and exposes its busy state', async () => {
    const saved = deferred<{ entity: WorkEntity }>();
    const workEntityUpsertCaller = vi.fn<DataWorkEntityUpsertCaller>(
      () => saved.promise,
    );
    const rig = mountRoute({ workEntityUpsertCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('task');
    await rig.route.openEditWorkEntityDialog('task', 'task-1', 'edit');

    rig.route.setWorkEntityDialogValues({ ...rig.route.workEntityState().dialog!.values, title: 'Saved task' });

    const first = rig.route.confirmWorkEntityDialog();
    const duplicate = rig.route.confirmWorkEntityDialog();

    expect(workEntityUpsertCaller).toHaveBeenCalledTimes(1);
    const html = rig.root.children[0]?.innerHTML ?? '';
    const submit = html.match(
      /<button[^>]*data-action="submit-work-entity-dialog"[^>]*>[\s\S]*?<\/button>/,
    )?.[0] ?? '';
    expect(submit).toContain('aria-disabled="true"');
    expect(submit).toContain('aria-busy="true"');
    expect(submit).not.toMatch(/\sdisabled(?:\s|=|>)/);
    expect(submit).toContain('Saving…');
    expect(rig.route.hasInFlightWork()).toBe(true);
    expect(rig.route.inFlightWorkPrompt()).toBe(
      'Something is still happening. Leave Data anyway?',
    );

    saved.resolve({ entity: taskEntity({ title: 'Saved task' }) });
    await Promise.all([first, duplicate]);
    expect(rig.root.children[0]?.innerHTML).toContain('work-entity-task-reader');
    expect(rig.route.hasInFlightWork()).toBe(false);
    expect(rig.route.inFlightWorkPrompt()).toBeNull();
    rig.route.dispose();
  });

  it('marks the first invalid work-entity field without dispatching a write', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    await rig.route.selectTab('task');
    await rig.route.openEditWorkEntityDialog('task', 'task-1', 'edit');
    const dialog = rig.route.workEntityState().dialog;
    rig.route.setWorkEntityDialogValues({
      ...(dialog?.values ?? {}),
      title: '',
    });

    await rig.route.confirmWorkEntityDialog();

    expect(rig.workEntityUpsertCaller).not.toHaveBeenCalled();
    expect(rig.route.workEntityState().dialog?.errors.title).toBe('Required');
    const html = rig.root.children[0]?.innerHTML ?? '';
    const title = html.match(
      /<input[^>]*data-form-field="title"[^>]*>/,
    )?.[0] ?? '';
    expect(title).toContain('aria-invalid="true"');
    expect(title).toContain(
      'aria-describedby="form-renderer-title-error"',
    );
    rig.route.dispose();
  });

  it('withholds reviewed until the exact work entity finishes loading', async () => {
    const detail = deferred<{ entity: WorkEntity | null }>();
    const workEntityGetCaller = vi.fn<DataWorkEntityGetCaller>(
      () => detail.promise,
    );
    const rig = mountRoute({
      initialTab: 'task',
      initialEntityId: 'task-1',
      logsReturn: {
        runId: 'run-1',
        returnToChat: {
          sessionId: 'chat-1',
          planId: 'plan-1',
        },
      },
      workEntityGetCaller,
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(workEntityGetCaller).toHaveBeenCalledWith({
      kind: 'task',
      id: 'task-1',
    });
    const loadingHtml = rig.root.children[0]?.innerHTML ?? '';
    expect(loadingHtml).toContain(
      `${DATA_ROUTE_VERIFICATION_NEXT_ATTR} data-state="loading"`,
    );
    expect(loadingHtml).not.toContain(
      `${DATA_ROUTE_VERIFICATION_ACTION_ATTR}="reviewed"`,
    );

    detail.resolve({ entity: taskEntity({ id: 'task-1' }) });
    await rig.route.whenLoaded();

    const readyHtml = rig.root.children[0]?.innerHTML ?? '';
    expect(readyHtml).toContain(
      `${DATA_ROUTE_VERIFICATION_NEXT_ATTR} data-state="ready"`,
    );
    expect(readyHtml).toContain(
      `${DATA_ROUTE_VERIFICATION_ACTION_ATTR}="reviewed"`,
    );

    rig.route.dispose();
  });

  it('drops a stale edit fetch superseded by a newer open (no stale dialog)', async () => {
    const d1 = deferred<{ entity: WorkEntity | null }>();
    const d2 = deferred<{ entity: WorkEntity | null }>();
    let n = 0;
    const workEntityGetCaller = vi.fn<DataWorkEntityGetCaller>(() => {
      n += 1;
      return n === 1 ? d1.promise : d2.promise;
    });
    const rig = mountRoute({ workEntityGetCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('task');

    const p1 = rig.route.openEditWorkEntityDialog('task', 'task-1');
    const p2 = rig.route.openEditWorkEntityDialog('task', 'task-2');
    // The newer open (task-2) resolves first, then the now-stale task-1 fetch.
    d2.resolve({ entity: taskEntity({ id: 'task-2', title: 'Task 2' }) });
    await p2;
    d1.resolve({ entity: taskEntity({ id: 'task-1', title: 'Task 1' }) });
    await p1;

    const dialog = rig.route.workEntityState().dialog;
    expect(dialog?.mode).toBe('edit');
    expect(dialog?.entity_id).toBe('task-2'); // NOT the stale task-1
    rig.route.dispose();
  });

  it('closes the edit dialog when its entity is deleted', async () => {
    const workEntityDeleteCaller = vi.fn<DataWorkEntityDeleteCaller>(async (args) => ({
      ok: true,
      id: args.id,
      tombstoned: true,
    }));
    const rig = mountRoute({ workEntityDeleteCaller });
    await rig.route.whenLoaded();
    await rig.route.openEditWorkEntityDialog('task', 'task-1');
    expect(rig.route.workEntityState().dialog?.entity_id).toBe('task-1');

    await rig.route.deleteWorkEntity('task', 'task-1');
    expect(rig.route.workEntityState().dialog).toBeNull();
    rig.route.dispose();
  });
});

describe('D-174 P5 Data route — D-172 file download (explorer detail)', () => {
  const fileInstances = vi.fn(async () => ({
    instances: [
      { slug: 'inbox', platform: 'file', adapter_type: 'local', caps: {}, auth_state: 'ok', last_synced_at: null },
    ],
  }));
  const fileRecord = {
    record_id: 'rec-1',
    received_at: 1,
    modified_at: 1,
    hot_fields: { path: '/docs/notes.txt', size: 5, mime_type: 'text/plain' },
    size_bytes: 5,
    source_id: 'rec-1',
  };

  it('downloads the OPEN file record via data.file.read (from the explorer detail)', async () => {
    const fileReadCaller = vi.fn<DataFileReadCaller>(async () => ({
      record_id: 'rec-1',
      bytes_b64: 'aGVsbG8=', // base64('hello')
      mime_type: 'text/plain',
      filename: 'notes.txt',
      size_bytes: 5,
    }));
    // The get echoes back the record it was asked for, so opening the RIGHT
    // record is observable (not a coincidence of a single hardcoded id).
    const get = vi.fn(async (args: { record_id: string }) => ({
      record: { ...fileRecord, record_id: args.record_id },
    }));
    const rig = mountRoute({
      initialTab: 'files',
      fileReadCaller,
      collectionListInstancesCaller: fileInstances as never,
      collectionListCaller: (vi.fn(async () => ({ records: [fileRecord] }))) as never,
      collectionGetCaller: get as never,
    });
    await rig.route.whenLoaded();

    // No Download control in the LIST view — a record must be opened first.
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain(DATA_ROUTE_DOWNLOAD_FILE_ATTR);

    // Open the file record → the detail view shows the Download control.
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, {
      [COLLECTION_RECORD_ID_ATTR]: 'rec-1',
    });
    await rig.route.whenLoaded();
    // The open targeted (file, inbox, rec-1) — not the tab id `files`.
    expect(get).toHaveBeenCalledWith({ platform: 'file', slug: 'inbox', record_id: 'rec-1' });
    expect(rig.root.children[0]?.innerHTML ?? '').toContain(DATA_ROUTE_DOWNLOAD_FILE_ATTR);

    emitClick(rig.root.children[0]!, 'download-file');
    await rig.route.whenLoaded();

    // The explorer record id is passed WHOLE to data.file.read (this fixture's
    // id has no `file:` prefix; the realistic-id cases below cover the prefix).
    expect(fileReadCaller).toHaveBeenCalledWith({ record_id: 'rec-1', offset: 0, length: 4194304 });
    rig.route.dispose();
  });

  it('keeps one file download active and recovers its detail control', async () => {
    let resolveRead!: (file: Awaited<ReturnType<DataFileReadCaller>>) => void;
    const pendingRead = new Promise<Awaited<ReturnType<DataFileReadCaller>>>(
      (resolve) => {
        resolveRead = resolve;
      },
    );
    const fileReadCaller = vi.fn<DataFileReadCaller>(() => pendingRead);
    const rig = mountRoute({
      initialTab: 'files',
      fileReadCaller,
      collectionListInstancesCaller: fileInstances as never,
      collectionListCaller: (vi.fn(async () => ({ records: [fileRecord] }))) as never,
      collectionGetCaller: (vi.fn(async () => ({ record: fileRecord }))) as never,
    });
    await rig.route.whenLoaded();
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, {
      [COLLECTION_RECORD_ID_ATTR]: 'rec-1',
    });
    await rig.route.whenLoaded();

    emitClick(rig.root.children[0]!, 'download-file');
    emitClick(rig.root.children[0]!, 'download-file');

    expect(fileReadCaller).toHaveBeenCalledTimes(1);
    let html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('aria-disabled="true" aria-busy="true"');
    expect(html).toContain('Downloading…');
    expect(html).not.toContain('download-file" disabled');

    resolveRead({
      record_id: 'rec-1',
      bytes_b64: 'aGVsbG8=',
      mime_type: 'text/plain',
      filename: 'notes.txt',
      size_bytes: 5,
    });
    await rig.route.whenLoaded();

    html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Download file');
    expect(html).not.toContain('aria-busy="true"');
    rig.route.dispose();
  });

  // D-192 remote byte-fetch — the download must pass the record_id WHOLE. Real
  // ids are `file:<32hex>` (CAS) / `file:remote:<b64>:<b64>` (vendor mirror); the
  // read path is keyed by the FULL id (CAS `collection.get`, remote
  // `parseRemoteFileRecordId`), so stripping the `file:` prefix breaks BOTH. The
  // `'rec-1'` case above never caught it (no prefix to strip).
  const downloadPassesWholeId = (label: string, id: string): void => {
    it(label, async () => {
      const fileReadCaller = vi.fn<DataFileReadCaller>(async () => ({
        record_id: id, bytes_b64: 'aGk=', mime_type: 'application/pdf', filename: 'r.pdf', size_bytes: 2,
      }));
      const row = { ...fileRecord, record_id: id, source_id: id };
      const get = vi.fn(async (args: { record_id: string }) => ({ record: { ...row, record_id: args.record_id } }));
      const rig = mountRoute({
        initialTab: 'files',
        fileReadCaller,
        collectionListInstancesCaller: fileInstances as never,
        collectionListCaller: (vi.fn(async () => ({ records: [row] }))) as never,
        collectionGetCaller: get as never,
      });
      await rig.route.whenLoaded();
      emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: id });
      await rig.route.whenLoaded();
      emitClick(rig.root.children[0]!, 'download-file');
      await rig.route.whenLoaded();
      // The WHOLE id reaches data.file.read — a stripped form is unresolvable (404).
      expect(fileReadCaller).toHaveBeenCalledWith({ record_id: id, offset: 0, length: 4194304 });
      rig.route.dispose();
    });
  };
  downloadPassesWholeId(
    'passes the FULL file:remote:* id to data.file.read (never strips — the parser needs the prefix)',
    'file:remote:czNjb25u:V29yay9yZXBvcnQucGRm',
  );
  downloadPassesWholeId(
    'passes the FULL file:<hex> CAS id to data.file.read (collection.get is keyed by the full id)',
    'file:0123456789abcdef0123456789abcdef',
  );

  it('renders no download control when no fileReadCaller is wired', async () => {
    const rig = mountRoute({
      initialTab: 'files',
      collectionListInstancesCaller: fileInstances as never,
      collectionListCaller: (vi.fn(async () => ({ records: [fileRecord] }))) as never,
      collectionGetCaller: (vi.fn(async () => ({ record: fileRecord }))) as never,
    });
    await rig.route.whenLoaded();
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, {
      [COLLECTION_RECORD_ID_ATTR]: 'rec-1',
    });
    await rig.route.whenLoaded();
    // Even with a record open, no read caller → no download affordance.
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain(
      DATA_ROUTE_DOWNLOAD_FILE_ATTR,
    );
    rig.route.dispose();
  });

  it('Back abandons an in-flight collection.get (no detail/Download reopen)', async () => {
    // Open a record whose get is still pending, hit Back, THEN let the get
    // resolve — the abandoned response must not reinstate the detail view.
    let resolveGet!: (v: { record: typeof fileRecord }) => void;
    const get = vi.fn(
      () => new Promise<{ record: typeof fileRecord }>((r) => { resolveGet = r; }),
    );
    const rig = mountRoute({
      initialTab: 'files',
      fileReadCaller: (vi.fn(async () => ({
        record_id: 'rec-1', bytes_b64: '', mime_type: 'text/plain', filename: 'x', size_bytes: 0,
      }))) as never,
      collectionListInstancesCaller: fileInstances as never,
      collectionListCaller: (vi.fn(async () => ({ records: [fileRecord] }))) as never,
      collectionGetCaller: get as never,
    });
    await rig.route.whenLoaded();

    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, {
      [COLLECTION_RECORD_ID_ATTR]: 'rec-1',
    });
    // Detail view is up (loading), Download painted; now navigate Back.
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('Record detail');
    emitClick(rig.root.children[0]!, COLLECTION_DETAIL_CLOSE_ACTION);
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain('Record detail');

    // The stale get resolves AFTER Back — it must be dropped, not re-shown.
    resolveGet({ record: fileRecord });
    await rig.route.whenLoaded();
    await Promise.resolve();
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('data-recued-collection-explorer');
    expect(html).not.toContain('Record detail');
    expect(html).not.toContain(DATA_ROUTE_DOWNLOAD_FILE_ATTR);
    rig.route.dispose();
  });
});

// ── D-205 #5b — `#data/contact/import`: selective CRM promotion ─────────────
//
//  The cliff: a CRM is `hydrate_on_match`, so on an empty graph it mints ZERO
//  contacts. Connect HubSpot with ten thousand records and `#data/contact` sits
//  empty. Correct, and it reads as broken. This page is where that stops being a
//  mystery — and it is also the FIRST CALLER of the `contact.import.*` rpcs, which
//  shipped one commit earlier with none.

const importSourceHealth = (over: Record<string, unknown> = {}): ContactSourceHealth =>
  ({
    source_id: 'hubspot.work.contact',
    source_label: 'HubSpot (work)',
    enabled: true,
    last_success_at: 1_000,
    degraded: false,
    stale: false,
    last_error_code: null,
    last_error_message: null,
    last_cycle: {
      hydrated: 12,
      unchanged: 0,
      skipped: 9_988, // ← the strangers. Straight off the runner's own counters.
      created: 0,
      promoted: 0,
      disconnected: 0,
      failed_rows: 0,
      unkeyable: 0,
      ambiguous: 0,
      conflicted: 0,
      repointed: 0,
      mirror_failed: 0,
      linked: 12,
      complete: true,
    },
    ...over,
  }) as ContactSourceHealth;

/** ⛔ A cloud search the owner submits while the list is still loading must
 *  take effect. `browseCloudFiles` returned early on `explorerLoading` /
 *  `cloudLoadingMore` BEFORE it kept the query, so an Enter pressed while a
 *  source's first page loaded left the owner's search in the box over a list
 *  that ignored it, and "Load more" then paged the OLD query: 36 rows for a
 *  search that matches 35, the 36th a file the search excludes.
 *
 *  Its sibling race, the first page's repaint replacing the box the owner is
 *  typing into, needs a real focus model, so `chat-cloud-files.spec.ts` pins
 *  it. Either one produced the same 36-row e2e flake. */
describe('Data → Files — a cloud search submitted while the list loads', () => {
  const SOURCE_ID = 'google.work.file';
  const SLUG = `remote:${SOURCE_ID}`;
  const pad = (i: number): string => String(i).padStart(2, '0');
  /** 35 invoices under /Clients, plus one file there that `clients invoice`
   *  must NOT match. It sorts last, so an unfiltered second page carries it. */
  const FILES: CloudFileSelection[] = [
    ...Array.from({ length: 35 }, (_, i) => ({
      record_id: `file:remote:invoice-${pad(i)}`,
      filename: `Invoice ${pad(i)}.pdf`,
      path: `/Clients/Invoice ${pad(i)}.pdf`,
      selection_revision: 'v1',
    })),
    { record_id: 'file:remote:report', filename: 'Cloud report.pdf', path: '/Clients/Cloud report.pdf', selection_revision: 'v1' },
  ];

  /** Pages the way the server's `browse` does: every term must match, keyset
   *  on the id, `limit + 1` to know there is more, and a cursor that is only
   *  good for the query it was minted for. `holdNext` parks the next call. */
  const fakeCloud = () => {
    const calls: CloudFileListRequest[] = [];
    let held: Promise<void> | null = null;
    const list = async (args: CloudFileListRequest): Promise<CloudFileListResult> => {
      calls.push(args);
      const gate = held;
      held = null;
      if (gate !== null) await gate;
      const query = (args.query ?? '').trim();
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      let after: string | undefined;
      if (args.cursor !== undefined) {
        const cursor = JSON.parse(args.cursor) as { query: string; after: string };
        if (cursor.query !== query) throw new Error('Cloud file search changed. Search again.');
        after = cursor.after;
      }
      const matches = FILES
        .filter((f) => terms.every((t) => `${f.filename} ${f.path}`.toLowerCase().includes(t)))
        .filter((f) => after === undefined || f.record_id > after)
        .sort((a, b) => (a.record_id < b.record_id ? -1 : 1));
      const page = matches.slice(0, args.limit ?? 30);
      return {
        files: page,
        ...(matches.length > page.length
          ? { next_cursor: JSON.stringify({ query, after: page.at(-1)!.record_id }) }
          : {}),
      };
    };
    const unused = async (): Promise<never> => { throw new Error('not used by these tests'); };
    return {
      calls,
      holdNext: (): (() => void) => {
        let release!: () => void;
        held = new Promise<void>((resolve) => { release = resolve; });
        return () => release();
      },
      callers: {
        get: unused,
        sessions: async () => ({ sessions: [] }),
        cloud: {
          sources: async () => ({
            sources: [{ source_id: SOURCE_ID, label: 'Work drive', provider: 'google', last_synced_at: NOW, stale: false, authentication_connection: 'work-drive' }],
          }),
          list,
          get: unused,
          importFile: unused,
        },
      },
    };
  };

  const mountFiles = (fake: ReturnType<typeof fakeCloud>) => mountRoute({
    initialTab: 'files',
    collectionListInstancesCaller: (async () => ({
      instances: [
        { slug: 'received', platform: 'file', adapter_type: 'local', caps: {}, auth_state: 'ok', last_synced_at: null },
      ],
    })) as never,
    collectionListCaller: (async () => ({ records: [] })) as never,
    fileChatCallers: fake.callers,
  });

  /** The search box, as the route's delegated handlers see it. */
  const searchBox = (value: string) => {
    const box = {
      value,
      hasAttribute: (k: string) => k === 'data-recued-data-action',
      getAttribute: (k: string) => (k === 'data-recued-data-action' ? 'file-cloud-query' : null),
      closest: (sel: string) => (sel === '[data-recued-data-action]' ? box : null),
    };
    return box;
  };
  const searchWithEnter = (host: FakeEl, value: string): void => {
    emitInput(host, searchBox(value));
    for (const listener of host.listeners.get('keydown') ?? []) {
      listener({ key: 'Enter', target: searchBox(value), preventDefault: () => {} } as unknown as Event);
    }
  };
  const searchWithButton = (host: FakeEl, value: string): void => {
    emitInput(host, searchBox(value));
    emitClick(host, 'file-cloud-search');
  };
  const rows = (host: FakeEl): number => (host.innerHTML.match(/data-collection-record="/g) ?? []).length;
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
  };
  const queries = (fake: ReturnType<typeof fakeCloud>): string[] => fake.calls.map((c) => c.query ?? '');

  it('links a selected cloud source to its existing connection authentication review', async () => {
    const rig = mountFiles(fakeCloud()); await rig.route.whenLoaded(); const host = rig.root.children[0]!;
    emitClick(host, COLLECTION_SELECT_INSTANCE_ACTION, { [COLLECTION_INSTANCE_SLUG_ATTR]: SLUG }); await settle();
    expect(host.innerHTML).toContain('href="#connections/others/switch-file-authentication/api/work-drive"');
    expect(host.innerHTML).toContain('Manage authentication'); rig.route.dispose();
  });
  it('⛔ Enter while the source is still loading searches, and Load more pages THAT search', async () => {
    const fake = fakeCloud();
    const rig = mountFiles(fake);
    await rig.route.whenLoaded();
    const host = rig.root.children[0]!;

    const release = fake.holdNext();
    emitClick(host, COLLECTION_SELECT_INSTANCE_ACTION, { [COLLECTION_INSTANCE_SLUG_ATTR]: SLUG });
    searchWithEnter(host, 'clients invoice');
    release();
    await settle();
    expect(rows(host)).toBe(30);

    emitClick(host, 'file-cloud-more');
    await settle();
    expect(queries(fake)).toEqual(['', 'clients invoice', 'clients invoice']);
    expect(rows(host)).toBe(35);
    expect(host.innerHTML).not.toContain('Cloud report.pdf');
    rig.route.dispose();
  });

  it('a second search while the first is loading wins, from the button too', async () => {
    const fake = fakeCloud();
    const rig = mountFiles(fake);
    await rig.route.whenLoaded();
    const host = rig.root.children[0]!;
    emitClick(host, COLLECTION_SELECT_INSTANCE_ACTION, { [COLLECTION_INSTANCE_SLUG_ATTR]: SLUG });
    await settle();

    const release = fake.holdNext();
    searchWithEnter(host, 'report');
    // Still loading, and Search stays usable: a newer search supersedes.
    expect(host.innerHTML.match(/<button[^>]*file-cloud-search[^>]*>/)?.[0]).not.toContain('disabled');
    searchWithButton(host, 'invoice');
    release();
    await settle();
    expect(queries(fake)).toEqual(['', 'report', 'invoice']);
    // The first search's single answer lands last and must not replace it.
    expect(rows(host)).toBe(30);
    expect(host.innerHTML).not.toContain('Cloud report.pdf');
    rig.route.dispose();
  });

  it('a search while Load more is in flight replaces the list, and the late page is not added', async () => {
    const fake = fakeCloud();
    const rig = mountFiles(fake);
    await rig.route.whenLoaded();
    const host = rig.root.children[0]!;
    emitClick(host, COLLECTION_SELECT_INSTANCE_ACTION, { [COLLECTION_INSTANCE_SLUG_ATTR]: SLUG });
    await settle();
    expect(rows(host)).toBe(30);

    const release = fake.holdNext();
    emitClick(host, 'file-cloud-more');
    expect(host.innerHTML).toContain('Loading…</button>');
    searchWithEnter(host, 'report');
    // The page walk is over the moment the search supersedes it.
    expect(host.innerHTML).not.toContain('Loading…</button>');
    release();
    await settle();
    expect(queries(fake)).toEqual(['', '', 'report']);
    expect(rows(host)).toBe(1);
    expect(host.innerHTML).toContain('Cloud report.pdf');
    rig.route.dispose();
  });
});

describe('D-205 #5b — the import page', () => {
  const rigWithImport = (over: Record<string, unknown> = {}) =>
    mountRoute({
      contactSourceListCaller: vi.fn<DataContactSourceListCaller>(async () => ({
        sources: [importSourceHealth()],
      })),
      contactImportCandidatesCaller: vi.fn<DataContactImportCandidatesCaller>(async () => ({
        candidates: [
          { target_id: 'hubspot:contact:work:hs_2', email: 'carol@acme.test', name: 'Carol Jones', company: 'Acme' },
          { target_id: 'hubspot:contact:work:hs_3', email: 'dave@acme.test', name: 'Dave Lee' },
        ],
        total: 9_988,
        mirrored: 10_000,
      })),
      contactImportPromoteCaller: vi.fn<DataContactImportPromoteCaller>(async () => ({
        created: 1,
        already_known: 0,
        failures: [],
      })),
      ...over,
    });

  it('⛔ FAIL-CLOSED: no Import entry point unless BOTH callers are wired', async () => {
    // A picker that can list but not add is a dead end; one that can add but not list
    // is unusable. Absent → no entry point at all, rather than a page that cannot act.
    // (The discipline #2b established when it fail-closed the upstream-merge button.)
    const rig = mountRoute({}); // neither caller
    await rig.route.whenLoaded();
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain('open-contact-import');
    rig.route.dispose();
  });

  it('🔑 the OVERVIEW makes the cliff legible — the runner already counted the strangers', async () => {
    const rig = rigWithImport();
    await rig.route.whenLoaded();
    await rig.route.openContactImport();

    const html = rig.root.children[0]?.innerHTML ?? '';
    // Nothing new is computed. `skipped` IS the stranger count — it has been persisted
    // on every cycle since #1 and this is the first surface to say what it MEANS.
    expect(html).toContain('12 of your contacts now have more detail');
    expect(html).toContain('9988 people you have never written to');
    expect(html).toContain('Browse &amp; add');
    rig.route.dispose();
  });

  it('a CONTACT BOOK offers no picker — full_import already took everyone', async () => {
    const rig = rigWithImport({
      contactSourceListCaller: vi.fn<DataContactSourceListCaller>(async () => ({
        sources: [
          importSourceHealth({
            source_id: 'google.personal.contact',
            source_label: 'Google Contacts (personal)',
            last_cycle: {
              ...importSourceHealth().last_cycle!,
              hydrated: 40,
              created: 300,
              skipped: 0, // a contact book NEVER skips a stranger
            },
          }),
        ],
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactImport();

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('nothing to choose');
    // ⛔ No picker. Offering one would be an affordance that does nothing — the
    // posture is read off the DECLARATION (`import_scope`), never guessed.
    expect(html).not.toContain('contact-import-browse');
    rig.route.dispose();
  });

  it('browsing lists the STRANGERS, and promoting sends exactly the ticked ids', async () => {
    const promoteCaller = vi.fn<DataContactImportPromoteCaller>(async () => ({
      created: 1,
      already_known: 0,
      failures: [],
    }));
    const rig = rigWithImport({ contactImportPromoteCaller: promoteCaller });
    await rig.route.whenLoaded();
    await rig.route.openContactImport();
    await rig.route.browseImportSource('hubspot.work.contact');

    let html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('Carol Jones');
    expect(html).toContain('10000 records in this CRM');
    expect(html).toContain('9988 people you have never written to');

    rig.route.toggleImportTarget('hubspot:contact:work:hs_2');
    await rig.route.promoteImport();

    expect(rig.route.contactImport()).not.toBeNull();
    expect(promoteCaller).toHaveBeenCalledWith({
      source_id: 'hubspot.work.contact',
      target_ids: ['hubspot:contact:work:hs_2'], // ONLY the ticked one
    });

    // The ticks are cleared: those people are contacts now, and the re-read drops them
    // from the stranger list. A tick left behind would address someone no longer in it.
    expect(rig.route.contactImport()?.selected.size).toBe(0);
    html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('1 added');
    rig.route.dispose();
  });

  it('keeps one CRM promotion attached to the reviewed source and selection', async () => {
    type PromoteResult = Awaited<ReturnType<DataContactImportPromoteCaller>>;
    let finishPromote!: (result: PromoteResult) => void;
    const pendingPromote = new Promise<PromoteResult>((resolve) => {
      finishPromote = resolve;
    });
    const candidatesCaller = vi.fn<DataContactImportCandidatesCaller>(async () => ({
      candidates: [
        { target_id: 'hubspot:contact:work:hs_2', email: 'carol@acme.test', name: 'Carol Jones' },
        { target_id: 'hubspot:contact:work:hs_3', email: 'dave@acme.test', name: 'Dave Lee' },
      ],
      total: 2,
      mirrored: 10_000,
    }));
    const promoteCaller = vi.fn<DataContactImportPromoteCaller>(
      () => pendingPromote,
    );
    const rig = rigWithImport({
      contactImportCandidatesCaller: candidatesCaller,
      contactImportPromoteCaller: promoteCaller,
    });
    await rig.route.whenLoaded();
    await rig.route.openContactImport();
    await rig.route.browseImportSource('hubspot.work.contact');
    rig.route.toggleImportTarget('hubspot:contact:work:hs_2');

    const promoting = rig.route.promoteImport();
    const actionMarkup = (action: string): string => {
      const html = rig.root.children[0]?.innerHTML ?? '';
      return html.match(new RegExp(
        `<[^>]+data-recued-data-action="${action}"[^>]*>`,
      ))?.[0] ?? '';
    };

    expect(rig.route.hasInFlightWork()).toBe(true);
    expect(actionMarkup('contact-import-search')).toMatch(/\sdisabled(?:\s|\/>)/);
    expect(actionMarkup('contact-import-toggle')).toMatch(/\sdisabled(?:\s|\/>)/);
    expect(actionMarkup('contact-import-promote')).toContain(
      'aria-disabled="true" aria-busy="true"',
    );
    expect(actionMarkup('contact-import-promote')).not.toMatch(
      /\sdisabled(?:\s|>)/,
    );
    expect(actionMarkup('contact-import-overview')).toContain(
      'aria-disabled="true"',
    );

    // These calls deliberately bypass the rendered disabled state. The operation
    // must retain the exact Source + checked ids it dispatched with.
    emitInput(rig.root.children[0]!, {
      value: 'newer query',
      hasAttribute: () => false,
      getAttribute: (key) => key === 'data-recued-data-action'
        ? 'contact-import-search'
        : null,
    });
    emitClick(rig.root.children[0]!, 'contact-import-toggle', {
      'data-import-target': 'hubspot:contact:work:hs_3',
    });
    emitClick(rig.root.children[0]!, 'contact-import-overview');
    await rig.route.browseImportSource('salesforce.crm.contact');
    await rig.route.promoteImport();
    expect(candidatesCaller).toHaveBeenCalledTimes(1);
    expect(promoteCaller).toHaveBeenCalledTimes(1);
    expect(rig.route.contactImport()).toMatchObject({
      source_id: 'hubspot.work.contact',
      query: '',
      promoting: true,
    });
    expect(rig.route.contactImport()?.selected).toEqual(
      new Set(['hubspot:contact:work:hs_2']),
    );

    finishPromote({ created: 1, already_known: 0, failures: [] });
    await promoting;
    expect(rig.route.hasInFlightWork()).toBe(false);
    expect(rig.route.contactImport()).toMatchObject({
      source_id: 'hubspot.work.contact',
      promoting: false,
      result: { created: 1, already_known: 0, failures: [] },
    });
    expect(rig.route.contactImport()?.selected.size).toBe(0);
    rig.route.dispose();
  });

  it('🔑 leaving a Source DROPS the selection — a tick must never cross CRMs', async () => {
    // The same `target_id` addresses a different person in a different CRM. Carrying a
    // tick across would promote someone the user never looked at.
    const rig = rigWithImport();
    await rig.route.whenLoaded();
    await rig.route.openContactImport();
    await rig.route.browseImportSource('hubspot.work.contact');

    rig.route.toggleImportTarget('hubspot:contact:work:hs_2');
    expect(rig.route.contactImport()?.selected.size).toBe(1);

    await rig.route.browseImportSource('salesforce.crm.contact');
    expect(rig.route.contactImport()?.selected.size).toBe(0);
    rig.route.dispose();
  });

  it('retires a Source candidate read when returning to the import overview', async () => {
    type CandidatesResult = Awaited<ReturnType<DataContactImportCandidatesCaller>>;
    let finishCandidates!: (result: CandidatesResult) => void;
    const pendingCandidates = new Promise<CandidatesResult>((resolve) => {
      finishCandidates = resolve;
    });
    const candidatesCaller = vi.fn<DataContactImportCandidatesCaller>(
      () => pendingCandidates,
    );
    const rig = rigWithImport({ contactImportCandidatesCaller: candidatesCaller });
    await rig.route.whenLoaded();
    await rig.route.openContactImport();

    const browsing = rig.route.browseImportSource('hubspot.work.contact');
    await vi.waitFor(() => expect(candidatesCaller).toHaveBeenCalledTimes(1));
    emitClick(rig.root.children[0]!, 'contact-import-overview');
    expect(rig.route.contactImport()).toMatchObject({
      source_id: null,
      candidates: [],
      loading: false,
    });

    finishCandidates({
      candidates: [
        { target_id: 'hubspot:contact:work:late', email: 'late@acme.test', name: 'Late Result' },
      ],
      total: 1,
      mirrored: 10_000,
    });
    await browsing;
    expect(rig.route.contactImport()).toMatchObject({
      source_id: null,
      candidates: [],
      total: 0,
      loading: false,
    });
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain('Late Result');
    rig.route.dispose();
  });

  it('`#data/contact/import` is addressable, and cannot collide with a contact id', async () => {
    const rig = rigWithImport({ initialEntityId: 'import', initialTab: 'contact' });
    await rig.route.whenLoaded();
    // Every email carries an `@`; `import` does not.
    expect(rig.route.contactImport()).not.toBeNull();
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('Import contacts');
    rig.route.dispose();
  });
});

// ── D-205 #5c — the manual vCard / CSV import ──────────────────────────────
//
//  An upload writes at the `manual` rung — the TOP of the C-2a ladder, where nothing
//  can ever correct it. Right when you TYPE a value; a foot-gun when you upload a
//  stale export you never opened. So the review shows ONLY the conflicts, and the
//  changes are OPT-IN.

const fakeFile = (name: string, text: string): File =>
  ({ name, text: async () => text }) as unknown as File;

// Annotated to the CONTRACT rather than `as const`: `format` is genuinely
// 'vcard' | 'csv', and pinning it to the literal made a spread-and-override
// for the csv cases a type error, in tests whose whole subject is csv.
const samplePlan = (): ContactImportFilePlan => ({
  format: 'vcard',
  adds: 2,
  unchanged: 5,
  changes: [
    {
      email: 'bob@x.test',
      name: 'Bob Smith',
      line: 3,
      fields: [{ field: 'company', from: 'Acme Inc.', to: 'STALE Inc' }],
    },
  ],
  errors: ['line 9: no email, name or phone — nothing could identify this person'],
});

describe('D-205 #5c — the file import panel', () => {
  const rigWithFile = (over: Record<string, unknown> = {}) =>
    mountRoute({
      contactSourceListCaller: vi.fn<DataContactSourceListCaller>(async () => ({ sources: [] })),
      contactImportFilePreviewCaller: vi.fn<DataContactImportFilePreviewCaller>(
        async () => samplePlan(),
      ),
      contactImportFileApplyCaller: vi.fn<DataContactImportFileApplyCaller>(async () => ({
        added: 2,
        changed: 0,
        skipped: 1,
        failures: [],
      })),
      ...over,
    });

  it('⛔ FAIL-CLOSED: no upload panel unless BOTH callers are wired', async () => {
    const rig = mountRoute({
      contactSourceListCaller: vi.fn<DataContactSourceListCaller>(async () => ({ sources: [] })),
      // preview only — you could look and never act
      contactImportFilePreviewCaller: vi.fn<DataContactImportFilePreviewCaller>(
        async () => samplePlan(),
      ),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactImport();
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain('contact-import-file-pick');
    rig.route.dispose();
  });

  it('🔑 the review shows ONLY the conflicts — and the changes DEFAULT TO OFF', async () => {
    const rig = rigWithFile();
    await rig.route.whenLoaded();
    await rig.route.openContactImport();
    await rig.route.previewImportFile(fakeFile('contacts.vcf', 'BEGIN:VCARD\nEND:VCARD'));

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain('2 new');
    expect(html).toContain('1 change');
    expect(html).toContain('5 already up to date');
    // The conflict renders `from → to` — the user sees exactly what would move.
    expect(html).toContain('Bob Smith');
    expect(html).toContain('Acme Inc.');
    expect(html).toContain('STALE Inc');
    // ⚠ Rows the parser could not read are SHOWN. A row that vanishes is a person
    // missing from the graph and the user would have no way to know.
    expect(html).toContain('1 entry could not be imported');

    // 🔑 The button offers ONLY the adds. The changes are the risky half — three
    // thousand stale values landing at the top of the ladder — so opting IN is the
    // whole point of the review.
    expect(rig.route.contactImport()?.file?.apply_changes).toBe(false);
    expect(html).toContain('Import 2 new');
    expect(html).not.toContain('and 1 change');
    // No dates to name: the list is not there at all.
    expect(html).not.toContain(DATA_ROUTE_CONTACT_IMPORT_DATES_ATTR);
    rig.route.dispose();
  });

  it('D-325 names the dates the file could not use as written; the people still import', async () => {
    const rig = rigWithFile({
      contactImportFilePreviewCaller: vi.fn<DataContactImportFilePreviewCaller>(async () => ({
        ...samplePlan(),
        date_notes: ['row 2 (Bob): anniversary "6/15/2004" is not a date and was not imported. '
          + 'Write it as YYYY-MM-DD, or --MM-DD without a year.'],
      })),
    });
    await rig.route.whenLoaded();
    await rig.route.openContactImport();
    await rig.route.previewImportFile(fakeFile('contacts.csv', 'Name,Email,Anniversary\nBob,bob@x.test,6/15/2004'));

    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).toContain(DATA_ROUTE_CONTACT_IMPORT_DATES_ATTR);
    expect(html).toContain('1 date could not be used as written');
    expect(html).toContain('6/15/2004');
    expect(html).toContain('Import 2 new');
    rig.route.dispose();
  });

  it('keeps a late preview from an earlier file out of the current review', async () => {
    let resolveFirstPlan!: (plan: ReturnType<typeof samplePlan>) => void;
    let resolveSecondPlan!: (plan: ReturnType<typeof samplePlan>) => void;
    const firstPlan = new Promise<ReturnType<typeof samplePlan>>((resolve) => {
      resolveFirstPlan = resolve;
    });
    const secondPlan = new Promise<ReturnType<typeof samplePlan>>((resolve) => {
      resolveSecondPlan = resolve;
    });
    const previewCaller = vi.fn<DataContactImportFilePreviewCaller>(
      ({ text }) => text === 'first-file' ? firstPlan : secondPlan,
    );
    const rig = rigWithFile({ contactImportFilePreviewCaller: previewCaller });
    await rig.route.whenLoaded();
    await rig.route.openContactImport();

    const firstPreview = rig.route.previewImportFile(
      fakeFile('first.csv', 'first-file'),
    );
    const secondPreview = rig.route.previewImportFile(
      fakeFile('second.csv', 'second-file'),
    );
    await vi.waitFor(() => expect(previewCaller).toHaveBeenCalledTimes(2));

    resolveSecondPlan({ ...samplePlan(), format: 'csv', adds: 22 });
    await secondPreview;
    expect(rig.route.contactImport()?.file).toMatchObject({
      name: 'second.csv',
      text: 'second-file',
      plan: { format: 'csv', adds: 22 },
      busy: false,
    });

    resolveFirstPlan({ ...samplePlan(), format: 'csv', adds: 11 });
    await firstPreview;
    expect(rig.route.contactImport()?.file).toMatchObject({
      name: 'second.csv',
      text: 'second-file',
      plan: { format: 'csv', adds: 22 },
      busy: false,
    });

    rig.route.dispose();
  });

  it('applying sends the SAME bytes the plan came from, with the users choice', async () => {
    const applyCaller = vi.fn<DataContactImportFileApplyCaller>(async () => ({
      added: 2,
      changed: 1,
      skipped: 0,
      failures: [],
    }));
    const rig = rigWithFile({ contactImportFileApplyCaller: applyCaller });
    await rig.route.whenLoaded();
    await rig.route.openContactImport();
    await rig.route.previewImportFile(fakeFile('contacts.vcf', 'BEGIN:VCARD\nFN:Bob\nEND:VCARD'));

    rig.route.setImportApplyChanges(true);
    await rig.route.applyImportFile();

    // The client re-sends the FILE, not the plan — the server re-parses and re-derives
    // it, so a client cannot hand back a plan it edited.
    expect(applyCaller).toHaveBeenCalledWith({
      text: 'BEGIN:VCARD\nFN:Bob\nEND:VCARD',
      apply_changes: true,
    });

    // The plan is spent — re-showing it would invite a second apply over contacts that
    // have already moved.
    expect(rig.route.contactImport()?.file?.plan).toBeNull();
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('2 added · 1 changed');
    rig.route.dispose();
  });

  it('keeps one file apply owned and rejects replacement until its durable receipt', async () => {
    type ApplyResult = Awaited<ReturnType<DataContactImportFileApplyCaller>>;
    let finishApply!: (result: ApplyResult) => void;
    const pendingApply = new Promise<ApplyResult>((resolve) => {
      finishApply = resolve;
    });
    const previewCaller = vi.fn<DataContactImportFilePreviewCaller>(
      async () => samplePlan(),
    );
    const applyCaller = vi.fn<DataContactImportFileApplyCaller>(
      () => pendingApply,
    );
    const rig = rigWithFile({
      contactImportFilePreviewCaller: previewCaller,
      contactImportFileApplyCaller: applyCaller,
    });
    await rig.route.whenLoaded();
    await rig.route.openContactImport();
    await rig.route.previewImportFile(fakeFile('first.vcf', 'first-file'));
    rig.route.setImportApplyChanges(true);

    const applying = rig.route.applyImportFile();
    const actionMarkup = (action: string): string => {
      const html = rig.root.children[0]?.innerHTML ?? '';
      return html.match(new RegExp(
        `<[^>]+data-recued-data-action="${action}"[^>]*>`,
      ))?.[0] ?? '';
    };

    expect(rig.route.hasInFlightWork()).toBe(true);
    expect(actionMarkup('contact-import-file-pick')).toMatch(/\sdisabled(?:\s|\/>)/);
    expect(actionMarkup('contact-import-file-toggle-changes')).toMatch(
      /\sdisabled(?:\s|\/>)/,
    );
    expect(actionMarkup('contact-import-file-apply')).toContain(
      'aria-disabled="true" aria-busy="true"',
    );
    expect(actionMarkup('contact-import-file-apply')).not.toMatch(
      /\sdisabled(?:\s|>)/,
    );
    expect(actionMarkup('contact-import-file-clear')).toContain(
      'aria-disabled="true"',
    );
    expect(actionMarkup('close-contact-import')).toContain(
      'aria-disabled="true"',
    );

    // Even programmatic/synthetic dispatch cannot replace the bytes, toggle the
    // reviewed posture, dismiss the only visible owner, or double-submit.
    await rig.route.previewImportFile(fakeFile('second.csv', 'second-file'));
    rig.route.setImportApplyChanges(false);
    emitClick(rig.root.children[0]!, 'contact-import-file-clear');
    emitClick(rig.root.children[0]!, 'close-contact-import');
    await rig.route.applyImportFile();
    expect(previewCaller).toHaveBeenCalledTimes(1);
    expect(applyCaller).toHaveBeenCalledTimes(1);
    expect(rig.route.contactImport()?.file).toMatchObject({
      name: 'first.vcf',
      text: 'first-file',
      apply_changes: true,
      busy: true,
    });

    finishApply({ added: 2, changed: 1, skipped: 0, failures: [] });
    await applying;

    expect(rig.route.hasInFlightWork()).toBe(false);
    expect(rig.route.contactImport()?.file).toMatchObject({
      name: 'first.vcf',
      busy: false,
      plan: null,
      result: { added: 2, changed: 1, skipped: 0 },
    });
    const receipt = rig.root.children[0]?.innerHTML ?? '';
    expect(receipt).toContain(DATA_ROUTE_CONTACT_IMPORT_RESULT_ATTR);
    expect(receipt).toContain('role="status" tabindex="-1"');
    await rig.route.applyImportFile();
    expect(applyCaller).toHaveBeenCalledTimes(1);
    rig.route.dispose();
  });
});

/** UNIVERSAL SEARCH — the COMPOSITION, which is the only part provable here.
 *  The renderer is proved in `universal-search.test.ts` and the aggregator in
 *  `collection-search-all.test.ts`. What neither can see is whether a keystroke
 *  in the mounted route actually reaches the caller — the seam where a wiring
 *  mistake leaves both sides green and the feature inert. */
describe('Data → Search wiring', () => {
  const typeInto = (rig: ReturnType<typeof mountRoute>, value: string): void => {
    // ⚠ The listeners live on the SHELL (`root.children[0]`), not the mount
    // root — the same target every other input test in this file uses.
    emitInput(rig.root.children[0]!, {
      value,
      hasAttribute: (k: string) => k === SEARCH_INPUT_ATTR,
      getAttribute: () => null,
    });
  };

  it('offers the tab', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    expect(rig.root.children[0]!.innerHTML).toContain(`${DATA_ROUTE_TAB_ATTR}="search"`);
  });

  it('⛔ a keystroke reaches the caller, debounced, with the typed query', async () => {
    const calls: string[] = [];
    const rig = mountRoute({
      universalSearchDebounceMs: 1,
      collectionSearchAllCaller: async ({ query }) => {
        calls.push(query);
        return { groups: [] };
      },
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    typeInto(rig, 'kestrel');
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual(['kestrel']);
  });

  it('⛔ DOES NOT REPAINT ON EVERY KEYSTROKE — that would drop the caret', async () => {
    // Re-rendering replaces the input the owner is typing into, sending the
    // caret to the end and making mid-string editing impossible. The DOM
    // already holds the value; state catches up silently.
    const rig = mountRoute({
      universalSearchDebounceMs: 5_000,
      collectionSearchAllCaller: async () => ({ groups: [] }),
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    const before = rig.root.children[0]!.innerHTML;
    typeInto(rig, 'k');
    typeInto(rig, 'ke');
    expect(rig.root.children[0]!.innerHTML).toBe(before);
  });

  it('debounces a burst into ONE call for the final query', async () => {
    const calls: string[] = [];
    const rig = mountRoute({
      universalSearchDebounceMs: 10,
      collectionSearchAllCaller: async ({ query }) => {
        calls.push(query);
        return { groups: [] };
      },
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    typeInto(rig, 'k');
    typeInto(rig, 'ke');
    typeInto(rig, 'kes');
    await new Promise((r) => setTimeout(r, 40));
    expect(calls).toEqual(['kes']);
  });

  it('renders the groups it got back', async () => {
    const rig = mountRoute({
      universalSearchDebounceMs: 1,
      collectionSearchAllCaller: async () => ({
        groups: [{
          platform: 'mail', slug: 'inbox', more: false,
          source_freshness: { stale: false },
          matches: [{
            record_id: 'm1', hot_fields: { subject: 'Kestrel pricing' },
            rank: -1, body: 'body',
          }],
        }] as never,
      }),
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    typeInto(rig, 'kestrel');
    await new Promise((r) => setTimeout(r, 20));
    const html = rig.root.children[0]!.innerHTML;
    expect(html).toContain('Kestrel pricing');
    expect(html).toContain(SEARCH_OPEN_RECORD_ACTION);
  });

  it('⛔ "did you mean" runs the corrected query, and the box takes it', async () => {
    const calls: string[] = [];
    const rig = mountRoute({
      universalSearchDebounceMs: 1,
      collectionSearchAllCaller: async ({ query }) => {
        calls.push(query);
        return query === 'Castelanos invoice'
          ? {
            groups: [],
            did_you_mean: {
              query: 'Castellanos invoice',
              corrections: [{ typed: 'Castelanos', word: 'Castellanos', records: 2 }],
            },
          }
          : { groups: [] };
      },
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    typeInto(rig, 'Castelanos invoice');
    await new Promise((r) => setTimeout(r, 20));
    expect(rig.root.children[0]!.innerHTML).toContain(SEARCH_DID_YOU_MEAN_ACTION);
    emitClick(rig.root.children[0]!, SEARCH_DID_YOU_MEAN_ACTION, {
      [SEARCH_DID_YOU_MEAN_QUERY_ATTR]: 'Castellanos invoice',
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual(['Castelanos invoice', 'Castellanos invoice']);
    const html = rig.root.children[0]!.innerHTML;
    expect(html).toContain('value="Castellanos invoice"');
    // The suggestion belonged to the old query; the new query's answer has none.
    expect(html).not.toContain(SEARCH_DID_YOU_MEAN_ACTION);
    rig.route.dispose();
  });

  it('shows which words the stores dropped beside the results they returned', async () => {
    const rig = mountRoute({
      universalSearchDebounceMs: 1,
      collectionSearchAllCaller: async () => ({
        groups: [{
          platform: 'mail', slug: 'inbox', more: false, source_freshness: { stale: false },
          matches: [{ record_id: 'm1', hot_fields: { subject: 'Car lease invoice' }, rank: -1, body: 'body' }],
        }] as never,
        absent_words: ['Castelanos'],
      }),
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    typeInto(rig, 'Castelanos invoice');
    await new Promise((r) => setTimeout(r, 20));
    expect(rig.root.children[0]!.innerHTML)
      .toContain('No searched mail, calendar or file record holds “Castelanos”, so those collection results match only your other words.');
    rig.route.dispose();
  });

  it('says so when search is not wired, rather than looking empty', async () => {
    const rig = mountRoute({ universalSearchDebounceMs: 1 });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    typeInto(rig, 'kestrel');
    await new Promise((r) => setTimeout(r, 20));
    expect(rig.root.children[0]!.innerHTML).toContain('This server cannot search');
  });

  it('opening a result does not throw', async () => {
    const rig = mountRoute({
      universalSearchDebounceMs: 1,
      collectionSearchAllCaller: async () => ({ groups: [] }),
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    // ⚠ `rig.root.children[0]` — the route mounts a HOST div inside the root and
    // attaches its click listener THERE. Emitting at `rig.root` finds no
    // listener, so the click never dispatches and the test passes without
    // exercising a line of the handler.
    expect(() => emitClick(rig.root.children[0]!, SEARCH_OPEN_RECORD_ACTION, {
      [SEARCH_RECORD_ID_ATTR]: 'mail:m1',
    })).not.toThrow();
  });

  /** ⛔⛔ THE ASSERTION IS THE TAB SWITCH, NOT THE ABSENCE OF A THROW. The test
   *  above is real — a click with missing attributes must not explode — but it
   *  passed for the whole life of a handler that navigated NOWHERE. Opening a
   *  record from search is a handoff to the explorer that OWNS the collection,
   *  and `openExplorerRecord` reads `activeTab` / `explorerSelectedSlug`: on the
   *  search tab, `EXPLORER_TAB_PLATFORM.search` is undefined, so it returned at
   *  its own guard. Silent, throwless, inert — caught only by clicking it in a
   *  browser. Assert the DESTINATION. */
  it('opening a result hands off to the explorer that owns the collection', async () => {
    const rig = mountRoute({
      universalSearchDebounceMs: 1,
      collectionSearchAllCaller: async () => ({
        groups: [{
          platform: 'mail', slug: 'inbox', more: false,
          source_freshness: { stale: false },
          matches: [{
            record_id: 'mail:m1', hot_fields: { subject: 'Kestrel pricing' },
            rank: -1, body: 'body',
          }],
        }] as never,
      }),
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    typeInto(rig, 'kestrel');
    await new Promise((r) => setTimeout(r, 20));
    expect(rig.route.activeTab()).toBe('search');

    emitClick(rig.root.children[0]!, SEARCH_OPEN_RECORD_ACTION, {
      [SEARCH_RECORD_ID_ATTR]: 'mail:m1',
      [SEARCH_GROUP_SLUG_ATTR]: 'inbox',
      [SEARCH_GROUP_PLATFORM_ATTR]: 'mail',
    });
    await new Promise((r) => setTimeout(r, 250));
    expect(rig.route.activeTab()).toBe('mail');
  });

  /** The row must SHIP the coordinates the handoff needs. Rendering the id alone
   *  is what made the handler guess, and a handler test that hand-builds the
   *  attributes would keep passing after the renderer stopped emitting them. */
  it('renders each record row with its owning platform and instance', async () => {
    const rig = mountRoute({
      universalSearchDebounceMs: 1,
      collectionSearchAllCaller: async () => ({
        groups: [{
          platform: 'mail', slug: 'inbox', more: false,
          source_freshness: { stale: false },
          matches: [{
            record_id: 'mail:m1', hot_fields: { subject: 'Kestrel pricing' },
            rank: -1, body: 'body',
          }],
        }] as never,
      }),
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    typeInto(rig, 'kestrel');
    await new Promise((r) => setTimeout(r, 20));
    const html = rig.root.children[0]!.innerHTML;
    expect(html).toContain(`${SEARCH_GROUP_PLATFORM_ATTR}="mail"`);
    expect(html).toContain(`${SEARCH_GROUP_SLUG_ATTR}="inbox"`);
  });
});

/** ⛔⛔ THE ONE THING THIS SURFACE MUST NEVER DO. Every other part of Data → Find
 *  is local; the marketplace call leaves the machine. A wiring slip that fired
 *  it from the input path would turn a private search box into a stream of cloud
 *  queries, and NOTHING in the renderer or the aggregator could detect that. */
describe('Data → Search never reaches the cloud on its own', () => {
  const typeInto = (rig: ReturnType<typeof mountRoute>, value: string): void => {
    emitInput(rig.root.children[0]!, {
      value,
      hasAttribute: (k: string) => k === SEARCH_INPUT_ATTR,
      getAttribute: () => null,
    });
  };

  it('⛔ typing does NOT call the marketplace, even with nothing found locally', async () => {
    const cloudCalls: string[] = [];
    const rig = mountRoute({
      universalSearchDebounceMs: 1,
      collectionSearchAllCaller: async () => ({ groups: [] }),
      marketplacePackSearchCaller: async (query) => {
        cloudCalls.push(query);
        return { packs: [] };
      },
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    typeInto(rig, 'invoicing');
    await new Promise((r) => setTimeout(r, 30));
    expect(cloudCalls).toEqual([]);
  });

  it('calls it only on the explicit click', async () => {
    const cloudCalls: string[] = [];
    const rig = mountRoute({
      universalSearchDebounceMs: 1,
      collectionSearchAllCaller: async () => ({ groups: [] }),
      marketplacePackSearchCaller: async (query) => {
        cloudCalls.push(query);
        return { packs: [{ slug: 'invoice-book', name: 'Invoice book' }] };
      },
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    typeInto(rig, 'invoicing');
    await new Promise((r) => setTimeout(r, 30));
    emitClick(rig.root.children[0]!, 'universal-search-marketplace');
    await new Promise((r) => setTimeout(r, 20));
    expect(cloudCalls).toEqual(['invoicing']);
    expect(rig.root.children[0]!.innerHTML).toContain('Invoice book');
  });
});

// ⛔ D-267's `Today is the landing` suite is gone: Today is neither the landing
// nor hosted here any more (D-290). Its two capture tests moved to
// `apps/webclient/src/today/__tests__/today-route.test.ts`; the landing itself
// is now pinned as `contact` in the deep-linking suite above.

describe('D-267 — both ways into Search mount the same surface', () => {
  const searchRig = () => ({ collectionSearchAllCaller: vi.fn(async () => ({ groups: [] })) });

  /** ⚠ SCOPE, STATED. These assert the SURFACE, not the focus claim: this
   *  harness's fake `routeRoot` has no `querySelector`, so the entry-focus code
   *  (`pendingUniversalSearchFocus`) cannot reach an element here and a focus
   *  assertion would be vacuous — green whether or not the box is ever claimed.
   *  Focus + caret retention are driven in a real browser instead; see the
   *  D-267 note in internal design notes. What IS worth pinning here is that
   *  the two arrival paths behave the same, because the chord and the drawer
   *  seat arrive by HASH (a fresh mount) while the in-page tablist arrives by
   *  `selectTab` — wiring only one would leave the tab click behaving
   *  differently from the chord that names the same destination. */
  it('mounts search from a deep-linked arrival', async () => {
    const { collectionSearchAllCaller } = searchRig();
    const rig = mountRoute({ initialTab: 'search', collectionSearchAllCaller });
    await rig.route.whenLoaded();
    expect(rig.route.activeTab()).toBe('search');
    expect(rig.root.children[0]!.innerHTML).toContain('rq-search');
    rig.route.dispose();
  });

  it('mounts search from an in-page tab selection', async () => {
    const { collectionSearchAllCaller } = searchRig();
    // ⚠ Any tab that is NOT search; `contact` since D-290 retired `'today'`,
    // which this line used to name and which now resolves to `contact`
    // silently — the test would have kept passing while saying something false.
    const rig = mountRoute({ initialTab: 'contact', collectionSearchAllCaller });
    await rig.route.whenLoaded();
    await rig.route.selectTab('search');
    expect(rig.route.activeTab()).toBe('search');
    expect(rig.root.children[0]!.innerHTML).toContain('rq-search');
    rig.route.dispose();
  });
});

describe('D-267 — the work-entity edit dialog carries its provenance', () => {
  const entry = (
    over: Partial<TimelineResponse['entries'][number]> = {},
  ): TimelineResponse['entries'][number] => ({
    ts: 1_700_000_000_000, source: 'link', kind: 'execution.write',
    payload: { run_id: 'run-1', recipe_id: 'invoice-intake' }, ...over,
  });

  it('⛔ asks for THIS entity, addressed the way the timeline expects', async () => {
    const timelineCaller = vi.fn(async () => ({ entries: [entry()] }));
    const rig = mountRoute({
      initialTab: 'task', timelineCaller,
      workEntityListCaller: async () => ({ entities: [taskEntity({ id: 't1' })], total: 1 }),
      workEntityGetCaller: async () => ({ entity: taskEntity({ id: 't1' }) }),
    });
    await rig.route.whenLoaded();
    await rig.route.openEditWorkEntityDialog('task', 't1');
    await new Promise((r) => setTimeout(r, 20));

    // `<collection>:<id>` — the address `data.timeline` parses on the first
    // colon. A kind-less id would query nothing and return an empty feed that
    // reads as "nothing has touched this".
    expect(timelineCaller).toHaveBeenCalledWith({ entity_id: 'task:t1' });
    expect(rig.root.children[0]!.innerHTML).toContain('invoice-intake');
    rig.route.dispose();
  });

  it('⛔ shows NOTHING while the read is in flight, and nothing when it is empty', async () => {
    // Both silences are the same rule: a provenance section is a claim that
    // this is what happened. An empty one asserts "nothing has touched this",
    // which is false while loading and unhelpful when simply unrecorded.
    let release!: (v: { entries: unknown[] }) => void;
    const held = new Promise<{ entries: unknown[] }>((r) => { release = r; });
    const rig = mountRoute({
      initialTab: 'task', timelineCaller: () => held as never,
      workEntityListCaller: async () => ({ entities: [taskEntity({ id: 't1' })], total: 1 }),
      workEntityGetCaller: async () => ({ entity: taskEntity({ id: 't1' }) }),
    });
    await rig.route.whenLoaded();
    await rig.route.openEditWorkEntityDialog('task', 't1');
    await new Promise((r) => setTimeout(r, 20));
    expect(rig.root.children[0]!.innerHTML).not.toContain('work-entity-dialog-history');

    release({ entries: [] });
    await new Promise((r) => setTimeout(r, 20));
    expect(rig.root.children[0]!.innerHTML).not.toContain('work-entity-dialog-history');
    rig.route.dispose();
  });

  it('⛔ a feed that arrives for a CLOSED dialog paints nothing', async () => {
    // The open is sequence-guarded; so is this. Otherwise a slow history read
    // would attribute one row's past to whatever is on screen when it lands.
    let release!: (v: { entries: unknown[] }) => void;
    const held = new Promise<{ entries: unknown[] }>((r) => { release = r; });
    const rig = mountRoute({
      initialTab: 'task', timelineCaller: () => held as never,
      workEntityListCaller: async () => ({ entities: [taskEntity({ id: 't1' })], total: 1 }),
      workEntityGetCaller: async () => ({ entity: taskEntity({ id: 't1' }) }),
    });
    await rig.route.whenLoaded();
    await rig.route.openEditWorkEntityDialog('task', 't1');
    await new Promise((r) => setTimeout(r, 20));
    await rig.route.selectTab('note');
    release({ entries: [entry()] });
    await new Promise((r) => setTimeout(r, 20));
    expect(rig.root.children[0]!.innerHTML).not.toContain('invoice-intake');
    rig.route.dispose();
  });
});

describe('D-267 — the built-in local calendar names itself once', () => {
  const instance = (over: Partial<CollectionInstanceRow> = {}): CollectionInstanceRow => ({
    platform: 'calendar', slug: 'local', adapter_type: 'local',
    auth_state: 'healthy', last_synced_at: null,
    caps: { read: 'yes', list_calendars: 'yes', create_event: 'yes', update_event: 'yes',
      delete_event: 'yes', rsvp: 'no', search: 'local', watch: 'none', auth: 'none', recurrence: 'client' },
    ...over,
  });
  // ⚠ The bar only renders with MORE THAN ONE instance — a lone instance is
  // auto-selected and needs no picker. So the local calendar's label is only
  // ever seen beside a connected one, which is exactly when saying the same
  // word twice is most confusing.
  const mount = () => mountRoute({
    initialTab: 'calendar',
    collectionListInstancesCaller: async () => ({
      instances: [instance(), instance({ slug: 'work-calendar', adapter_type: 'gcal' })],
    }),
    collectionListCaller: async () => ({ records: [] }),
  });

  it('says whose it is, since the TAB cannot', async () => {
    const rig = mount();
    await rig.route.whenLoaded();
    const html = rig.root.children[0]!.innerHTML;
    // Calendar sits under "Connected" because the GROUP is per-collection,
    // while ownership is per-INSTANCE: this one needs no credential and lives
    // on the owner's server. The tab cannot express that; the chip can.
    expect(html).toContain('On this server');
    // Its own word: a chip's name must not run "local" into "On this server".
    expect(html).not.toMatch(/[^\s>]<span class="col-explorer-instance-owned">/);
    rig.route.dispose();
  });
});

describe('D-315 — Data → Received → Mail facts', () => {
  const factRow = (fact_id = 'mfact_1'): MailFactRow => ({
    fact: {
      fact_id,
      type: 'shipment',
      template_id: null,
      email: { slug: 'work', record_id: `mail:${fact_id}` },
      email_at: 1_000,
      position: 0,
      identity_keys: ['UPS|1Z1'],
      thing_id: 'mthing_1',
      variables: { carrier: 'UPS', tracking_number: '1Z1', state: 'delivered' },
      passes: { carrier: 'standard', tracking_number: 'standard' },
      data: null,
      missing: [],
      refused: [],
      complete: true,
      source_hash: 'h',
      revision: 1,
      created_at: 1,
    },
    email: { slug: 'work', record_id: `mail:${fact_id}`, from: 'pkginfo@ups.com', subject: 'Your parcel', at: 1_000 },
    thing: null,
    of_email: { index: 1, count: 1 },
    runs: [],
  });
  const templates = async () => ({ templates: [] });

  it('sits in the Received cluster, after Form responses and before the Connected cluster', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    const html = rig.root.children[0]?.innerHTML ?? '';
    const form = html.indexOf(`${DATA_ROUTE_TAB_ATTR}="form_response"`);
    const facts = html.indexOf(`${DATA_ROUTE_TAB_ATTR}="mail_fact"`);
    const connected = html.indexOf('Connected', html.indexOf('role="tablist"'));
    expect(form).toBeGreaterThan(-1);
    expect(form).toBeLessThan(facts);
    expect(facts).toBeLessThan(connected);
    expect(html).toMatch(/data-data-tab="mail_fact"[\s\S]*?>Mail facts<\/button>/);
    rig.route.dispose();
  });

  it('lists facts through its caller and addresses its view as a third level', async () => {
    const calls: string[] = [];
    const list = vi.fn(async () => ({ rows: [factRow()] }));
    const rig = mountRoute({
      mailFactCallers: { listFacts: list, listTemplates: templates },
      replaceState: (_d, _u, url) => { calls.push(`replace ${String(url)}`); },
      pushState: (_d, _u, url) => { calls.push(`push ${String(url)}`); },
    });
    await rig.route.whenLoaded();
    await rig.route.selectTab('mail_fact');
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(list).toHaveBeenCalledWith({ limit: 50 });
    expect(html).toContain('data-recued-mail-fact-row="mfact_1"');
    expect(html).toContain('Your parcel');
    // Another tab to this one is a sideways move: the entry is replaced.
    expect(calls.at(-1)).toBe('replace #data/mail_fact/facts');
    rig.route.dispose();
  });

  it('opens from its address', async () => {
    const list = vi.fn(async () => ({ rows: [factRow()] }));
    const rig = mountRoute({
      initialTab: 'mail_fact',
      initialEntityId: 'facts',
      mailFactCallers: { listFacts: list, listTemplates: templates },
    });
    await rig.route.whenLoaded();
    expect(list).toHaveBeenCalledTimes(1);
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('data-recued-mail-facts="facts"');
    rig.route.dispose();
  });

  it('re-reads on a mail_fact broadcast, and only on its own tab', async () => {
    const { subscribe, listeners } = makeSubscribe();
    const list = vi.fn(async () => ({ rows: [factRow()] }));
    const rig = mountRoute({ subscribe, liveRefreshDebounceMs: 0, mailFactCallers: { listFacts: list, listTemplates: templates } });
    await rig.route.whenLoaded();
    const broadcast = () => listeners.get('mail_fact')!({ kind: 'mail_fact', subkind: 'facts', cursor: 1 });
    broadcast();
    await rig.route.whenLoaded();
    expect(list).not.toHaveBeenCalled();
    await rig.route.selectTab('mail_fact');
    expect(list).toHaveBeenCalledTimes(1);
    broadcast();
    await rig.route.whenLoaded();
    expect(list).toHaveBeenCalledTimes(2);
    rig.route.dispose();
  });

  it('forwards its filters and its load-more to the tab', async () => {
    const cursor = { email_at: 1_000, slug: 'work', record_id: 'mail:mfact_1' };
    const list = vi.fn(async (query: { before?: unknown }) =>
      query.before === undefined ? { rows: [factRow()], next_cursor: cursor } : { rows: [factRow('mfact_2')] });
    const rig = mountRoute({ mailFactCallers: { listFacts: list, listTemplates: templates } });
    await rig.route.whenLoaded();
    await rig.route.selectTab('mail_fact');
    emitChange(rig.root.children[0]!, {
      value: 'bill',
      getAttribute: (k) => (k === MAIL_FACTS_FILTER_ATTR ? 'type' : null),
    });
    await vi.waitFor(() => expect(list).toHaveBeenLastCalledWith({ limit: 50, type: 'bill' }));
    // Load more waits for the filtered page: until it lands the button is disabled.
    await vi.waitFor(() => expect(rig.root.children[0]?.innerHTML ?? '')
      .toMatch(/data-recued-mail-facts-focus="load-more"\s*>/));
    emitClick(rig.root.children[0]!, 'mail-facts-load-more');
    await vi.waitFor(() => expect(list).toHaveBeenLastCalledWith({ limit: 50, type: 'bill', before: cursor }));
    await vi.waitFor(() => expect(rig.root.children[0]?.innerHTML ?? '').toContain('data-recued-mail-fact-row="mfact_2"'));
    rig.route.dispose();
  });
});

describe('D-324 — Data → Owned → Reminders', () => {
  /** Friday 16 October 2026, 15:00 in New York. */
  const AT = Date.UTC(2026, 9, 16, 19, 0);
  const view = (over: Partial<ReminderView> = {}): ReminderView => ({
    reminder_id: 'rem_1', text: 'Call the dentist', at: AT, when: 'Friday 16 October at 3:00 PM',
    state: 'pending', delivered_at: null, time_zone: 'America/New_York', ...over,
  });
  const listed = (reminders: ReminderView[], delivered: ReminderView[] = []) =>
    vi.fn(async () => ({ reminders, count: reminders.length, delivered }));

  it('sits last in the Owned cluster, before the Received cluster', async () => {
    const rig = mountRoute();
    await rig.route.whenLoaded();
    const html = rig.root.children[0]?.innerHTML ?? '';
    const reminders = html.indexOf(`${DATA_ROUTE_TAB_ATTR}="reminder"`);
    const lastOwned = Math.max(...WORK_ENTITY_KINDS.map((kind) => html.indexOf(`${DATA_ROUTE_TAB_ATTR}="${kind}"`)));
    const received = html.indexOf(`${DATA_ROUTE_TAB_ATTR}="form_response"`);
    expect(reminders).toBeGreaterThan(lastOwned);
    expect(reminders).toBeLessThan(received);
    expect(html).toMatch(/data-data-tab="reminder"[\s\S]*?>Reminders<\/button>/);
    rig.route.dispose();
  });

  it('lists the waiting ones and the rung ones through its caller', async () => {
    const list = listed([view()], [view({ reminder_id: 'rem_0', text: 'Stretch', state: 'delivered', delivered_at: AT - 1 })]);
    const rig = mountRoute({ reminderCallers: { list } });
    await rig.route.whenLoaded();
    await rig.route.selectTab('reminder');
    const host = rig.root.children[0]!;
    expect(list).toHaveBeenCalledWith({ include_delivered: true, limit: 50, page: {} });
    expect(host.innerHTML).toContain('Reminders still to ring');
    expect(host.innerHTML).toContain('Call the dentist');
    expect(host.innerHTML).not.toContain('Stretch');
    emitClick(host, 'reminders-view-history');
    expect(host.innerHTML).toContain('Stretch');
    expect(host.innerHTML).toContain('Rang');
    expect(host.innerHTML).not.toContain('Call the dentist');
    expect(list).toHaveBeenCalledTimes(1);
    rig.route.dispose();
  });

  it('cancels one only after asking, and reads the list again', async () => {
    const list = listed([view()]);
    const cancel = vi.fn(async () => ({ cancelled: true, message: 'Cancelled: it will not ring.' }));
    const rig = mountRoute({ reminderCallers: { list, cancel } });
    await rig.route.whenLoaded();
    await rig.route.selectTab('reminder');
    const host = rig.root.children[0]!;
    emitClick(host, 'reminders-cancel', { 'data-reminder-id': 'rem_1' });
    expect(host.innerHTML).toContain('Cancel this reminder? It will not ring.');
    expect(cancel).not.toHaveBeenCalled();
    emitClick(host, 'reminders-cancel-keep', { 'data-reminder-id': 'rem_1' });
    expect(host.innerHTML).not.toContain('Cancel this reminder?');
    emitClick(host, 'reminders-cancel', { 'data-reminder-id': 'rem_1' });
    emitClick(host, 'reminders-cancel-confirm', { 'data-reminder-id': 'rem_1' });
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledWith({ reminder_id: 'rem_1' }));
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(host.innerHTML).toContain('Cancelled: it will not ring.'));
    rig.route.dispose();
  });

  it('moves one to a new time read on the reminder’s own clock, not the browser’s', async () => {
    const list = listed([view()]);
    const update = vi.fn(async () => ({ updated: true, message: 'Changed: Friday 16 October at 4:30 PM.' }));
    const rig = mountRoute({ reminderCallers: { list, update } });
    await rig.route.whenLoaded();
    await rig.route.selectTab('reminder');
    const host = rig.root.children[0]!;
    emitClick(host, 'reminders-edit', { 'data-reminder-id': 'rem_1' });
    // The field starts at the reminder's own wall clock: 15:00 in New York.
    expect(host.innerHTML).toContain('value="2026-10-16T15:00"');
    emitChange(host, {
      value: '2026-10-16T16:30',
      getAttribute: (k) => (k === REMINDERS_FIELD_ATTR ? 'at' : k === 'data-reminder-id' ? 'rem_1' : null),
    });
    emitClick(host, 'reminders-save', { 'data-reminder-id': 'rem_1' });
    await vi.waitFor(() => expect(update).toHaveBeenCalledWith({ reminder_id: 'rem_1', at: Date.UTC(2026, 9, 16, 20, 30) }));
    await vi.waitFor(() => expect(host.innerHTML).toContain('Changed: Friday 16 October at 4:30 PM.'));
    rig.route.dispose();
  });

  it.each(['#data/reminder', '#data/reminder/rem_1'])('re-reads when a reminder rings, and only on its own tab: %s', async (link_url) => {
    const { subscribe, listeners } = makeSubscribe();
    const list = listed([view()]);
    const rig = mountRoute({ subscribe, liveRefreshDebounceMs: 0, reminderCallers: { list } });
    await rig.route.whenLoaded();
    const rang = () => listeners.get('notification.notify')!({
      kind: 'notification.notify', title: 'Reminder', text: 'Call the dentist', link_url, cursor: 1,
    });
    rang();
    await rig.route.whenLoaded();
    expect(list).not.toHaveBeenCalled();
    await rig.route.selectTab('reminder');
    expect(list).toHaveBeenCalledTimes(1);
    rang();
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    // Another notification is not a reminder ringing.
    listeners.get('notification.notify')!({ kind: 'notification.notify', text: 'Something else', cursor: 2 });
    await rig.route.whenLoaded();
    expect(list).toHaveBeenCalledTimes(2);
    rig.route.dispose();
  });
});

describe('D-315 — an email’s mail-fact actions in Data → Mail (§6)', () => {
  const mailRecord = (record_id: string) => ({
    record_id,
    received_at: 1,
    modified_at: 1,
    hot_fields: { from: 'pkginfo@ups.com', subject: 'UPS Update: Delivered' },
    size_bytes: 0,
    source_id: record_id,
  });

  const mountMail = (
    status: { fact_count: number; security_notice: boolean },
    extra: {
      emailStatus?: () => Promise<{ fact_count: number; security_notice: boolean }>;
      createTemplate?: () => Promise<unknown>;
      subscribe?: BootstrapDataRouteOptions['subscribe'];
    } = {},
  ) => {
    const readEmail = vi.fn(async () => ({
      email: { slug: 'gmail', record_id: 'msg-1', from: 'pkginfo@ups.com', subject: 'UPS Update: Delivered', at: 1 },
      from_name: 'UPS',
      body_text: 'Tracking Number: 1Z999AA10123456784',
      labels: [],
      attachments: [],
      read: 'provider' as const,
    }));
    const listFacts = vi.fn(async () => ({ rows: [] }));
    const emailStatus = vi.fn(extra.emailStatus ?? (async () => status));
    const rig = mountRoute({
      ...(extra.subscribe !== undefined ? { subscribe: extra.subscribe, liveRefreshDebounceMs: 0 } : {}),
      collectionListInstancesCaller: vi.fn(async () => ({
        instances: [
          { slug: 'gmail', platform: 'mail', adapter_type: 'gmail', caps: {}, auth_state: 'ok', last_synced_at: null },
        ],
      })) as never,
      collectionListCaller: vi.fn(async () => ({ records: [mailRecord('msg-1')] })) as never,
      collectionGetCaller: vi.fn(async () => ({ record: mailRecord('msg-1') })) as never,
      mailFactCallers: {
        emailStatus,
        readEmail,
        listFacts,
        listTemplates: async () => ({ templates: [] }),
        createTemplate: (extra.createTemplate ?? vi.fn()) as never,
      },
    });
    return { rig, readEmail, listFacts, emailStatus };
  };

  const openEmail = async (rig: ReturnType<typeof mountRoute>) => {
    await rig.route.whenLoaded();
    await rig.route.selectTab('mail');
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: 'msg-1' });
  };

  it('offers both on an email that gave facts, and opens its facts', async () => {
    const { rig, listFacts, emailStatus } = mountMail({ fact_count: 2, security_notice: false });
    await openEmail(rig);
    await vi.waitFor(() => expect(rig.root.children[0]?.innerHTML ?? '').toContain('Facts from this email (2)'));
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('Make a template from this email');
    expect(emailStatus).toHaveBeenCalledTimes(1);
    emitClick(rig.root.children[0]!, 'mail-fact-show-email');
    await vi.waitFor(() => expect(listFacts).toHaveBeenCalledWith({
      limit: 50,
      email: { slug: 'gmail', record_id: 'msg-1' },
    }));
    expect(rig.route.activeTab()).toBe('mail_fact');
    await vi.waitFor(() => expect(rig.root.children[0]?.innerHTML ?? '')
      .toContain('Facts from one email: <strong>UPS Update: Delivered</strong>'));
    rig.route.dispose();
  });

  it('makes a template from the email', async () => {
    const { rig, readEmail } = mountMail({ fact_count: 0, security_notice: false });
    await openEmail(rig);
    await vi.waitFor(() => expect(rig.root.children[0]?.innerHTML ?? '').toContain('Make a template from this email'));
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain('Facts from this email');
    emitClick(rig.root.children[0]!, 'mail-fact-make-template');
    await vi.waitFor(() => expect(readEmail).toHaveBeenCalledWith({ slug: 'gmail', record_id: 'msg-1' }));
    expect(rig.route.activeTab()).toBe('mail_fact');
    await vi.waitFor(() => expect(rig.root.children[0]?.innerHTML ?? '').toContain('New template'));
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('1Z999AA10123456784');
    rig.route.dispose();
  });

  it('reads the email’s actions again after a mail_fact broadcast, and keeps them shown meanwhile', async () => {
    const { subscribe, listeners } = makeSubscribe();
    let answer: ((value: { fact_count: number; security_notice: boolean }) => void) | null = null;
    const statuses = [
      async () => ({ fact_count: 0, security_notice: false }),
      () => new Promise<{ fact_count: number; security_notice: boolean }>((resolve) => { answer = resolve; }),
    ];
    let calls = 0;
    const { rig, emailStatus } = mountMail({ fact_count: 0, security_notice: false }, {
      subscribe,
      emailStatus: () => statuses[Math.min(calls++, 1)]!(),
    });
    await openEmail(rig);
    await vi.waitFor(() => expect(rig.root.children[0]?.innerHTML ?? '').toContain('Make a template from this email'));
    expect(rig.root.children[0]?.innerHTML ?? '').not.toContain('Facts from this email');
    expect(emailStatus).toHaveBeenCalledTimes(1);

    // A template read it meanwhile: the broadcast says facts changed.
    listeners.get('mail_fact')!({ kind: 'mail_fact', subkind: 'facts', cursor: 2 });
    await vi.waitFor(() => expect(emailStatus).toHaveBeenCalledTimes(2));
    // Until the answer lands, the actions it had stay.
    expect(rig.root.children[0]?.innerHTML ?? '').toContain('Make a template from this email');
    answer!({ fact_count: 3, security_notice: false });
    await vi.waitFor(() => expect(rig.root.children[0]?.innerHTML ?? '').toContain('Facts from this email (3)'));
    rig.route.dispose();
  });

  it('asks before Data is left with a template’s changes, and counts its save as work under way', async () => {
    let saved: () => void = () => {};
    const createTemplate = vi.fn(() => new Promise((resolve) => { saved = () => resolve({ template: {} }); }));
    const { rig } = mountMail({ fact_count: 0, security_notice: false }, { createTemplate });
    await openEmail(rig);
    await vi.waitFor(() => expect(rig.root.children[0]?.innerHTML ?? '').toContain('Make a template from this email'));
    emitClick(rig.root.children[0]!, 'mail-fact-make-template');
    await vi.waitFor(() => expect(rig.root.children[0]?.innerHTML ?? '').toContain('New template'));
    // The email has loaded, and with it the sender's condition: a save sent
    // before then would be followed by a change the editor keeps open for.
    await vi.waitFor(() => expect(rig.root.children[0]?.innerHTML ?? '').toContain('pkginfo@ups.com'));
    expect(rig.route.hasUnsavedChanges()).toBe(false);
    expect(rig.route.unsavedChangesPrompt()).toBeNull();

    emitInput(rig.root.children[0]!, {
      value: 'My parcels',
      hasAttribute: (k) => k === MAIL_FACTS_FIELD_ATTR,
      getAttribute: (k) => (k === MAIL_FACTS_FIELD_ATTR ? 'ed:name' : null),
    });
    expect(rig.route.hasUnsavedChanges()).toBe(true);
    expect(rig.route.unsavedChangesPrompt())
      .toBe('Leave Data? Your changes to a mail-fact template or kind of email are not saved.');
    expect(rig.route.hasInFlightWork()).toBe(false);

    emitClick(rig.root.children[0]!, 'mail-facts-ed-save');
    expect(createTemplate).toHaveBeenCalledTimes(1);
    expect(rig.route.hasInFlightWork()).toBe(true);
    saved();
    await vi.waitFor(() => expect(rig.route.hasInFlightWork()).toBe(false));
    expect(rig.route.hasUnsavedChanges()).toBe(false);
    rig.route.dispose();
  });

  it('tells the shell of a template’s changes through the saved-view frame as well', async () => {
    const root = makeFakeEl('div');
    const route = bootstrapSavedDataRoute({
      root: root as unknown as HTMLElement, document: makeFakeDocument() as unknown as Document,
      initialTab: 'mail_fact', initialEntityId: 'templates', initialDetailId: 'new',
      contactListCaller: vi.fn(async () => ({ contacts: [], total: 0 })),
      mailFactCallers: { listTemplates: async () => ({ templates: [] }) },
      savedViews: {
        list: async () => ({ views: [] }), get: async () => ({ view: null }),
        create: async () => { throw new Error('Unexpected write'); },
        update: async () => { throw new Error('Unexpected write'); },
        rename: async () => { throw new Error('Unexpected write'); },
        delete: async () => { throw new Error('Unexpected write'); },
      },
    } as never);
    await route.whenLoaded();
    expect(route.hasUnsavedChanges()).toBe(false);
    const walk = (node: FakeEl): FakeEl[] => [node, ...node.children.flatMap(walk)];
    // The frame's own tools listen for input too (a saved view's name): the
    // Data route's host is the other one.
    const host = walk(root).find((node) => (node.listeners.get('input') ?? []).length > 0
      && !node.hasAttribute('data-saved-data-views'))!;
    emitInput(host, {
      value: 'My parcels',
      hasAttribute: (k) => k === MAIL_FACTS_FIELD_ATTR,
      getAttribute: (k) => (k === MAIL_FACTS_FIELD_ATTR ? 'ed:name' : null),
    });
    expect(route.hasUnsavedChanges()).toBe(true);
    expect(route.unsavedChangesPrompt())
      .toBe('Leave Data? Your changes to a mail-fact template or kind of email are not saved.');
    route.dispose();
  });

  it('offers neither on a security notice (§9)', async () => {
    const { rig, emailStatus } = mountMail({ fact_count: 1, security_notice: true });
    await openEmail(rig);
    await vi.waitFor(() => expect(emailStatus).toHaveBeenCalled());
    await rig.route.whenLoaded();
    const html = rig.root.children[0]?.innerHTML ?? '';
    expect(html).not.toContain('Make a template from this email');
    expect(html).not.toContain('Facts from this email');
    rig.route.dispose();
  });
});

/** D-106 follow-up — a file in a folder Recued watches (`file:local:*`). */
describe('Data → Files — a folder Recued watches', () => {
  const folder = { slug: 'clients', platform: 'file', adapter_type: 'fs', caps: {}, auth_state: 'healthy', last_synced_at: 1 };
  const LOCAL_ID = 'file:local:Y2xpZW50cw:bm90ZXMubWQ';
  const watched = { record_id: LOCAL_ID, source_id: 'notes.md', received_at: 1, modified_at: 1, size_bytes: 5,
    hot_fields: { filename: 'notes.md', path: 'notes.md', size: 5, mime_type: 'text/markdown', mtime: 1 } };
  const unused = async (): Promise<never> => { throw new Error('not used by these tests'); };

  it('names a folder in Connections’ words, not by its adapter id', async () => {
    const rig = mountRoute({
      initialTab: 'files',
      collectionListInstancesCaller: (async () => ({
        instances: [folder, { ...folder, slug: 'archive', adapter_type: 's3' }],
      })) as never,
      collectionListCaller: (async () => ({ records: [] })) as never,
    });
    await rig.route.whenLoaded();
    const html = rig.root.children[0]!.innerHTML;
    expect(html).toContain('Local folder · clients');
    expect(html).not.toContain('fs · clients');
    // A bucket enrolled before the lane stopped offering S3 keeps the plain form.
    expect(html).toContain('s3 · archive');
    expect(html).toContain('Saved files');
    rig.route.dispose();
  });

  it('offers to import its file into Chat, as a connected source’s file', async () => {
    // Chat attaches retained files only, so a watched file goes in as a copy.
    const rig = mountRoute({
      initialTab: 'files',
      collectionListInstancesCaller: (async () => ({ instances: [folder] })) as never,
      collectionListCaller: (async () => ({ records: [watched] })) as never,
      collectionGetCaller: (async () => ({ record: watched })) as never,
      fileChatCallers: {
        get: unused,
        sessions: async () => ({ sessions: [] }),
        cloud: { sources: async () => ({ sources: [] }), list: unused, get: unused, importFile: unused },
      } as never,
      onUseFileInChat: () => {},
    });
    await rig.route.whenLoaded();
    emitClick(rig.root.children[0]!, COLLECTION_OPEN_RECORD_ACTION, { [COLLECTION_RECORD_ID_ATTR]: LOCAL_ID });
    await vi.waitFor(() => expect(rig.root.children[0]!.innerHTML)
      .toContain('data-recued-data-action="file-use-in-chat">Import and use in Chat</button>'));
    rig.route.dispose();
  });
});

describe('D-336 slice K — the Memory view counts what the relation list misses', () => {
  const settle = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

  it('reads the counts beside the feed and shows their line above it', async () => {
    const memoryClaimCountsCaller = vi.fn(async () => ({
      agent_notes: 4, agent_notes_without_claim: 2, own_relations: [{ relation: 'taught piano to', notes: 1 }],
    }));
    const rig = mountRoute({ initialTab: 'memory', memoryListCaller: vi.fn(async () => ({ entries: [] })), memoryClaimCountsCaller });
    await rig.route.whenLoaded();
    await settle();
    const html = rig.root.children[0]!.innerHTML;
    expect(memoryClaimCountsCaller).toHaveBeenCalledTimes(1);
    expect(html).toContain(MEMORY_CLAIM_COUNTS_ATTR);
    expect(html).toContain('2 of the 4 notes an AI saved have no relationship.');
    expect(html).toContain('Relations in your own words: "taught piano to" (1).');
    rig.route.dispose();
  });

  it('shows no line where the server cannot count, and the feed as before', async () => {
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller: vi.fn(async () => ({ entries: [] })),
      memoryClaimCountsCaller: vi.fn(async () => { throw new Error('unknown_method: memory.claim_counts'); }),
    });
    await rig.route.whenLoaded();
    await settle();
    const html = rig.root.children[0]!.innerHTML;
    expect(html).not.toContain(MEMORY_CLAIM_COUNTS_ATTR);
    expect(html).toContain('No memory entries');
    rig.route.dispose();
  });

  it('drops the line when the feed itself fails, so no count sits over the error', async () => {
    let fail = false;
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller: vi.fn(async () => { if (fail) throw new Error('the server went away'); return { entries: [] }; }),
      memoryClaimCountsCaller: vi.fn(async () => ({ agent_notes: 2, agent_notes_without_claim: 1, own_relations: [] })),
    });
    await rig.route.whenLoaded();
    await settle();
    expect(rig.root.children[0]!.innerHTML).toContain(MEMORY_CLAIM_COUNTS_ATTR);
    fail = true;
    rig.route.refresh();
    await rig.route.whenLoaded();
    await settle();
    expect(rig.root.children[0]!.innerHTML).not.toContain(MEMORY_CLAIM_COUNTS_ATTR);
    rig.route.dispose();
  });
});

describe('D-336 slice L — the Memory form adds a thing you own from its name', () => {
  const settle = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
  const startLinkingRex = async (assetAddCaller: NonNullable<BootstrapDataRouteOptions['assetAddCaller']>) => {
    const memoryCreateCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['memoryCreateCaller']>>(
      async () => ({ memory_id: 'umem_new', provenance_edges_written: 0 }),
    );
    const rig = mountRoute({
      initialTab: 'memory',
      memoryListCaller: vi.fn(async () => ({ entries: [] })),
      memoryCreateCaller,
      assetAddCaller,
    });
    await rig.route.whenLoaded();
    const routeRoot = rig.root.children[0]!;
    emitClick(routeRoot, MEMORY_ADD_ACTION);
    emitMemoryInput(routeRoot, 'kind', 'fact');
    emitClick(routeRoot, MEMORY_CLAIM_ADD_ACTION);
    emitMemoryInput(routeRoot, 'claim-subject', 'Lena');
    emitMemoryInput(routeRoot, 'claim-relation', 'owns');
    emitMemoryInput(routeRoot, 'claim-object', 'Rex');
    emitClick(routeRoot, MEMORY_CLAIM_LINK_ACTION, { 'data-memory-claim-end': 'object', 'data-memory-claim-link': 'asset' });
    await settle();
    return { rig, routeRoot, memoryCreateCaller };
  };

  it('nothing you own by that name: the picker adds the thing, links it, and the save carries it', async () => {
    const assetAddCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['assetAddCaller']>>(async () => ({ id: 'asset-rex' }));
    const { rig, routeRoot, memoryCreateCaller } = await startLinkingRex(assetAddCaller);
    expect(routeRoot.innerHTML).toContain('Nothing you own matches “Rex”.');
    expect(routeRoot.innerHTML).toContain('>Add “Rex” as a thing you own</button>');
    emitClick(routeRoot, MEMORY_CLAIM_ADD_THING_ACTION, { 'data-memory-claim-end': 'object' });
    expect(routeRoot.innerHTML).toContain('Adding “Rex”…');
    await settle();
    expect(assetAddCaller).toHaveBeenCalledTimes(1);
    expect(assetAddCaller).toHaveBeenCalledWith({ name: 'Rex', idempotency_key: expect.any(String) });
    expect(routeRoot.innerHTML).toContain('data-memory-claim-linked="object"');
    expect(routeRoot.innerHTML).toContain('Rex<span class="memory-field-hint"> · a thing you own</span>');
    emitClick(routeRoot, MEMORY_COMPOSE_SUBMIT_ACTION);
    await settle();
    expect(memoryCreateCaller).toHaveBeenCalledWith(expect.objectContaining({
      claim: { subject: { text: 'Lena' }, relation: 'owns', object: { asset_id: 'asset-rex', name: 'Rex' } },
    }));
    rig.route.dispose();
  });

  it('a failed add says why and keeps its key: trying again cannot add the thing twice', async () => {
    let calls = 0;
    const assetAddCaller = vi.fn<NonNullable<BootstrapDataRouteOptions['assetAddCaller']>>(async () => {
      calls += 1;
      if (calls === 1) throw new Error('The server went away.');
      return { id: 'asset-rex' };
    });
    const { rig, routeRoot } = await startLinkingRex(assetAddCaller);
    emitClick(routeRoot, MEMORY_CLAIM_ADD_THING_ACTION, { 'data-memory-claim-end': 'object' });
    await settle();
    expect(routeRoot.innerHTML).toContain('The server went away.');
    expect(routeRoot.innerHTML).toContain('>Add “Rex” as a thing you own</button>');
    emitClick(routeRoot, MEMORY_CLAIM_ADD_THING_ACTION, { 'data-memory-claim-end': 'object' });
    await settle();
    const keys = assetAddCaller.mock.calls.map(([args]) => args.idempotency_key);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(routeRoot.innerHTML).toContain('data-memory-claim-linked="object"');
    rig.route.dispose();
  });
});

// Recovery is optional (the webclient can disable it). A save reply must still
// confirm the reviewed fields and destination before offering an Open shortcut.
describe('contact task confirmation without draft recovery', () => {
  for (const reply of ['confirmed', 'pending', 'wrong-source', 'wrong-fields'] as const) {
    it(`checks a ${reply} reply independently of recovery storage`, async () => {
      const person = contactRecord({ contact_id: 'contact-sam' });
      const upsert = vi.fn<DataWorkEntityUpsertCaller>(async args => {
        if (args.kind !== 'task' || !('source_id' in args)) throw new Error('Expected a new task with an explicit Source.');
        // As in the default fake: a requested event deadline is not the saved task's.
        const { kind: _kind, source_id, event_deadline: _eventDeadline, ...fields } = args;
        return { entity: taskEntity({ ...fields, id: 'created-follow-up', source_id: source_id!,
          ...(reply === 'pending' ? { pending_write: { staged_at: 3, operation: 'update', dirty_fields: ['title'], state: 'awaiting_verify' } } : {}),
          ...(reply === 'wrong-source' ? { source_id: 'different.task' } : {}),
          ...(reply === 'wrong-fields' ? { title: 'A different task' } : {}) }) };
      });
      const rig = mountRoute({ contactGetCaller: async () => ({ contact: person }), workEntityUpsertCaller: upsert });
      Object.assign(rig.doc, { URL: 'https://app.test/' });
      try {
        await rig.route.whenLoaded(); await rig.route.openContactDetail(person.email);
        emitClick(rig.root.children[0]!, 'contact-create-task');
        await vi.waitFor(() => expect(rig.root.children[0]!.innerHTML).toContain('data-mode="create"'));
        rig.route.setWorkEntityDialogValues({ title: 'Reviewed follow-up', body: 'Contact: https://app.test/#data/contact/contact-sam', done: false, due_at: null });
        await rig.route.confirmWorkEntityDialog();
        expect(upsert).toHaveBeenCalledTimes(1);
        const html = rig.root.children[0]!.innerHTML;
        if (reply === 'confirmed') {
          expect(html).toContain('data-contact-work-created'); expect(html).toContain(DATA_ROUTE_CONTACT_DETAIL_ATTR);
        } else {
          expect(html).toContain('did not confirm'); expect(html).not.toContain('data-contact-work-created');
          await rig.route.confirmWorkEntityDialog(); expect(upsert).toHaveBeenCalledTimes(1);
        }
      } finally { rig.route.dispose(); }
    });
  }
});

describe('D-408 slice 3 — a contact whose Chat has history says "Continue in Chat"', () => {
  type Status = NonNullable<BootstrapDataRouteOptions['recordChatStatus']>;
  const chatButton = (rig: ReturnType<typeof mountRoute>): string =>
    rig.root.children[0]!.innerHTML.match(/<button[^>]*data-recued-data-action="chat-about-contact"[^>]*>([^<]*)<\/button>/u)?.[1] ?? '(none)';
  const mount = (status?: Status) => {
    const onAskContact = vi.fn();
    const rig = mountRoute({ contactGetCaller: async () => ({ contact: contactRecord({ contact_id: 'contact-sam' }) }), onAskContact,
      ...(status ? { recordChatStatus: status } : {}) });
    return { rig, onAskContact };
  };

  it('reads the status once the page settles, asking about the contact the button opens', async () => {
    const status = vi.fn<Status>(async () => ({ state: 'linked', chat_session_id: 'chat-sam', has_messages: true }));
    const { rig, onAskContact } = mount(status);
    try {
      await rig.route.whenLoaded(); await rig.route.openContactDetail('sam@example.com');
      await vi.waitFor(() => expect(chatButton(rig)).toBe('Continue in Chat'));
      expect(status).toHaveBeenCalledExactlyOnceWith({ record: { kind: 'contact', id: 'contact-sam' } });
      emitClick(rig.root.children[0]!, 'chat-about-contact');
      expect(onAskContact).toHaveBeenCalledOnce();
      expect(onAskContact.mock.calls[0]![0].id).toBe('contact-sam');
      await rig.route.openContactDetail('sam@example.com');
      expect(chatButton(rig)).toBe('Chat about this');
      await vi.waitFor(() => expect(chatButton(rig)).toBe('Continue in Chat'));
      expect(status).toHaveBeenCalledTimes(2);
    } finally { rig.route.dispose(); }
  });

  for (const [name, status] of [
    ['no Chat yet', vi.fn<Status>(async () => ({ state: 'none' }))],
    ['a Chat with no conversation', vi.fn<Status>(async () => ({ state: 'linked', chat_session_id: 'chat-sam', has_messages: false }))],
    ['an older server', vi.fn<Status>(async () => { throw Object.assign(new Error('Unknown method'), { code: 'unknown_method' }); })],
  ] as const) {
    it(`keeps "Chat about this" for ${name}`, async () => {
      const { rig } = mount(status);
      try {
        await rig.route.whenLoaded(); await rig.route.openContactDetail('sam@example.com');
        await vi.waitFor(() => expect(status).toHaveBeenCalled());
        await Promise.resolve(); await Promise.resolve();
        expect(chatButton(rig)).toBe('Chat about this');
      } finally { rig.route.dispose(); }
    });
  }

  it('an answer for an earlier opening of the page leaves the page open now as it is', async () => {
    let resolve!: (value: Awaited<ReturnType<Status>>) => void;
    const status = vi.fn<Status>(() => new Promise(done => { resolve = done; }));
    const { rig } = mount(status);
    try {
      await rig.route.whenLoaded(); await rig.route.openContactDetail('sam@example.com');
      await vi.waitFor(() => expect(status).toHaveBeenCalledOnce());
      const first = resolve;
      await rig.route.openContactDetail('sam@example.com');
      await vi.waitFor(() => expect(status).toHaveBeenCalledTimes(2));
      first({ state: 'linked', chat_session_id: 'chat-sam', has_messages: true });
      await Promise.resolve(); await Promise.resolve();
      expect(chatButton(rig)).toBe('Chat about this');
    } finally { rig.route.dispose(); }
  });

  // The route hands the same reader to a booking's, a commitment's and a project's button.
  const label = (rig: ReturnType<typeof mountRoute>, action: string): string =>
    rig.root.children[0]!.innerHTML.match(new RegExp(`<button[^>]*data-action="${action}"[^>]*>([^<]*)</button>`, 'u'))?.[1] ?? '(none)';
  const yes = () => vi.fn<Status>(async () => ({ state: 'linked', chat_session_id: 'chat-1', has_messages: true }));

  it('a booking', async () => {
    const status = yes();
    const rig = mountRoute({ workEntityListCaller: vi.fn(async () => ({ entities: [bookingEntity()], total: 1 })),
      workEntityGetCaller: vi.fn(async () => ({ entity: bookingEntity() })), onAskBooking: vi.fn(), recordChatStatus: status });
    try {
      await rig.route.whenLoaded(); await rig.route.selectTab('booking');
      emitClick(rig.root.children[0]!, 'open-work-entity-detail', { 'data-kind': 'booking', 'data-entity-id': 'booking-1' });
      await vi.waitFor(() => expect(label(rig, 'chat-about-booking')).toBe('Continue in Chat'));
      expect(status).toHaveBeenCalledWith({ record: { kind: 'booking', id: 'booking-1' } });
    } finally { rig.route.dispose(); }
  });

  it('a commitment', async () => {
    const commitment = { _kind: 'commitment', id: 'commitment-1', source_id: 'recued.commitment', statement: 'Send the proposal',
      direction: 'outbound', promised_at: 1, lifecycle_state: 'pending', due_status: 'no_deadline', expiry_policy: 'indefinite',
      derivation: 'user_declared', state_changed_at: 1, lifecycle_changed_at: 1, due_status_changed_at: 1, created_at: 1, updated_at: 2,
      last_seen_at: 1, sync_state: 'live', conflict_policy: 'recued_wins', blocks_task_ids: [], blocks_project_ids: [] } as unknown as WorkEntity;
    const status = yes();
    const rig = mountRoute({ workEntityGetCaller: vi.fn<DataWorkEntityGetCaller>(async () => ({ entity: commitment })), onAskCommitment: vi.fn(), recordChatStatus: status });
    try {
      await rig.route.whenLoaded(); await rig.route.selectTab('commitment');
      await rig.route.openEditWorkEntityDialog('commitment', 'commitment-1', 'read');
      await vi.waitFor(() => expect(label(rig, 'chat-about-commitment')).toBe('Continue in Chat'));
      expect(status).toHaveBeenCalledWith({ record: { kind: 'commitment', id: 'commitment-1' } });
    } finally { rig.route.dispose(); }
  });

  it('a project', async () => {
    const project = { _kind: 'project', id: 'project-1', title: 'Launch', state: 'active', source_id: 'recued.project', last_seen_at: 1,
      sync_state: 'live', conflict_policy: 'recued_wins', created_at: 1, updated_at: 2, related_contact_ids: [] } as unknown as WorkEntity;
    const status = yes();
    const rig = mountRoute({ workEntityGetCaller: vi.fn<DataWorkEntityGetCaller>(async () => ({ entity: project })), onAskProject: vi.fn(), recordChatStatus: status });
    try {
      await rig.route.whenLoaded(); await rig.route.selectTab('project');
      await rig.route.openEditWorkEntityDialog('project', 'project-1', 'read');
      await vi.waitFor(() => expect(label(rig, 'project-communication-chat')).toBe('Continue in Chat'));
      expect(status).toHaveBeenCalledWith({ record: { kind: 'project', id: 'project-1' } });
    } finally { rig.route.dispose(); }
  });
});
