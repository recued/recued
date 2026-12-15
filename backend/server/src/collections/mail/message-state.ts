/** Owner-started mail triage. A read never changes remote flags. */
import { createHash } from 'node:crypto';
import {
  RpcError, type CollectionRecord, type MailMessageRef, type MailMessageState, type MailMessageStateChange, type MailMessageStateResult,
  type MailMessageMoveRequest, type MailMessageMoveResult, type MailMoveFolder, type MailLabelCatalog, type MailMessageLabelsChange,
} from '@recued/contracts';
import { pickPrimaryFolder, type MailCollection } from './mail-collection.js';
import { sameGmailLabels } from './gmail-provider.js';
import { isGmailLabelId, isOutlookMoveFolderId, normalizeRfcMessageId, type MailProvider, type CanonicalMessage } from './provider.js';
import { handleMailFlag, handleMailMark, handleMailMove, type MailDispatcherDeps, type MailMutationOutcome } from './mail-dispatcher.js';

type StateCollection = Pick<MailCollection, 'get' | 'accountEmail'>
  & Partial<Pick<MailCollection, 'mutationCapable' | 'applyVerifiedMutation'>>
  & { readonly provider: Pick<MailProvider, 'fetchMessage' | 'markMessage' | 'flagMessage' | 'moveMessage' | 'canChangeInbox'
    | 'readMovePlacement' | 'listMoveFolders' | 'getMoveFolder' | 'listUserLabels'> & Partial<Pick<MailProvider, 'kind'>> };
type StateReading = Pick<CanonicalMessage, 'is_read' | 'is_flagged'>
  & { folder?: string; folder_or_label?: string; labels?: readonly string[] };
const canMoveToFolder = (collection: StateCollection) => collection.provider.kind === 'graph'
  && collection.mutationCapable === true && Boolean(collection.provider.moveMessage && collection.provider.readMovePlacement
    && collection.provider.listMoveFolders && collection.provider.getMoveFolder);
export interface MailMessageStateDeps {
  getCollection(slug: string): StateCollection | undefined;
  getIncarnation?(slug: string): string | null;
  /** D-188 — the owner's pause. While it holds, the status is not checked at the mailbox. */
  isPaused?(): boolean;
}
/** D-188 — why a paused server shows the stored status and cannot change it. */
export const MAIL_STATE_PAUSED_REASON = 'The server is paused. Resume it to change this email.';
const changed = (): never => { throw new RpcError('resource_changed', 'This email or mailbox changed. Refresh Mail before continuing.', 409); };
const capture = (deps: MailMessageStateDeps, input: MailMessageRef) => {
  if (!input || typeof input.slug !== 'string' || !input.slug || input.slug.length > 256
    || typeof input.record_id !== 'string' || !input.record_id || input.record_id.length > 4096) {
    throw new RpcError('invalid_args', 'A mailbox and message identity are required.', 400);
  }
  const collection = deps.getCollection(input.slug), record = collection?.get(input.record_id);
  if (!collection || !record) throw new RpcError('not_found', 'This email is unavailable. Refresh Mail.', 404);
  const incarnation = deps.getIncarnation?.(input.slug);
  const identityOf = (current: CollectionRecord): string => createHash('sha256').update(JSON.stringify([
    input.slug, incarnation, collection.accountEmail, current.record_id, current.source_id,
    current.hot_fields.rfc_message_id ?? null, current.hot_fields.thread_id ?? null,
  ])).digest('hex');
  const identity = identityOf(record);
  const scope = input.conversation;
  if (scope !== undefined && (!scope || typeof scope.incarnation !== 'string' || !scope.incarnation || scope.incarnation.length > 256
    || scope.thread_id !== null && (typeof scope.thread_id !== 'string' || !scope.thread_id || scope.thread_id.length > 4096))) {
    throw new RpcError('invalid_args', 'A valid conversation identity is required.', 400);
  }
  const assertMailbox = (): void => {
    if (deps.getCollection(input.slug) !== collection || deps.getIncarnation?.(input.slug) !== incarnation) changed();
  };
  const assertCurrent = () => {
    assertMailbox();
    const current = collection.get(input.record_id);
    if (!current || identityOf(current) !== identity) return changed();
    if (scope && (scope.incarnation !== incarnation || scope.thread_id !==
      (typeof current.hot_fields.thread_id === 'string' && current.hot_fields.thread_id.trim() ? current.hot_fields.thread_id : null))) changed();
    return current;
  };
  assertCurrent();
  const supported = collection.mutationCapable === true && Boolean(incarnation) && Boolean(collection.provider.fetchMessage);
  const stateOf = (message?: StateReading): MailMessageState => ({
    identity: incarnation ? identity : null,
    is_read: message ? message.is_read : record.hot_fields.is_read === true,
    is_flagged: message ? message.is_flagged === true : record.hot_fields.is_flagged === true,
    verified: Boolean(message),
    can_mark: supported && Boolean(message) && Boolean(collection.provider.markMessage),
    can_flag: supported && Boolean(message) && Boolean(collection.provider.flagMessage),
    ...(collection.provider.kind === 'gmail' && message?.folder !== undefined ? {
      folder: message.folder,
      can_change_inbox: supported && Boolean(collection.provider.moveMessage)
        && collection.provider.canChangeInbox?.(message.labels ?? [], message.folder !== 'INBOX') === true,
    } : {}),
    ...(collection.provider.kind === 'gmail' && message?.labels !== undefined ? {
      labels: message.labels,
      ...(supported && collection.provider.listUserLabels && collection.provider.moveMessage ? { can_change_labels: true as const } : {}),
    } : {}),
    ...(supported && canMoveToFolder(collection) && isOutlookMoveFolderId(message?.folder_or_label) ? { can_move_to_folder: true as const } : {}),
    ...(!supported ? { unavailable_reason: collection.mutationCapable !== true
      ? 'This mailbox is read-only. Mail editing access can be changed in Connections.'
      : 'This mailbox cannot verify email changes. Reconnect it in Connections.' }
      : !message ? { unavailable_reason: 'Email status could not be checked. Refresh this email before changing it.' } : {}),
  });
  return { collection, record, identity, assertMailbox, assertCurrent, supported, stateOf };
};

/** Reuse this provider copy for reply/forward, avoiding a second body fetch. */
export const readMailMessageState = async (deps: MailMessageStateDeps, input: MailMessageRef): Promise<{
  state: MailMessageState; message?: CanonicalMessage | null; assertCurrent(): void;
}> => {
  const bound = capture(deps, input);
  if (!bound.supported) return { state: bound.stateOf(), assertCurrent: bound.assertCurrent };
  // D-188 — the emergency stop: nothing reaches the mailbox, so the stored status is shown,
  // unchecked. Changing it waits for Resume (its rpc is refused while paused).
  if (deps.isPaused?.() === true) {
    return { state: { ...bound.stateOf(), unavailable_reason: MAIL_STATE_PAUSED_REASON }, assertCurrent: bound.assertCurrent };
  }
  const readStartedAt = Date.now();
  let message: CanonicalMessage | null = null;
  try { message = await bound.collection.provider.fetchMessage!(bound.record.source_id); } catch { /* Keep the stored status, with actions disabled. */ }
  const current = bound.assertCurrent();
  if (!message || message.source_id !== bound.record.source_id || typeof bound.record.hot_fields.rfc_message_id === 'string'
      && bound.record.hot_fields.rfc_message_id.replace(/^<|>$/g, '') !== message.rfc_message_id?.replace(/^<|>$/g, '')) {
    return { state: bound.stateOf(), message: null, assertCurrent: bound.assertCurrent };
  }
  // Body/reply verification is independent of the optional flag metadata.
  if (typeof message.is_read !== 'boolean' || typeof message.is_flagged !== 'boolean') {
    return { state: bound.stateOf(), message, assertCurrent: bound.assertCurrent };
  }
  const folder = bound.collection.provider.kind === 'gmail' ? pickPrimaryFolder(message.folder_or_label, message.labels) : undefined;
  const labels = folder !== undefined ? message.labels : undefined;
  const stateDiffers = current.hot_fields.is_read !== message.is_read || current.hot_fields.is_flagged !== message.is_flagged
    || folder !== undefined && current.hot_fields.folder !== folder
    || labels !== undefined && !sameGmailLabels(recordLabels(current), labels);
  // A mutation or sync that landed during the read wins. The timestamp fence
  // also covers same-millisecond writes; retrying a read is safer than rolling
  // a confirmed action back. This mirrors the folder-snapshot reconciliation.
  if (current.modified_at !== bound.record.modified_at || current.hot_fields.is_read !== bound.record.hot_fields.is_read
    || current.hot_fields.is_flagged !== bound.record.hot_fields.is_flagged
    || folder !== undefined && current.hot_fields.folder !== bound.record.hot_fields.folder
    || labels !== undefined && !sameGmailLabels(recordLabels(current), recordLabels(bound.record))
    || stateDiffers && (current.modified_at ?? current.received_at) >= readStartedAt) {
    // The message still matches the verified identity. Use it for the body and
    // reply context while the mirror supplies the newer flags.
    return { state: { ...bound.stateOf(), is_read: current.hot_fields.is_read === true, is_flagged: current.hot_fields.is_flagged === true,
      unavailable_reason: 'Email status changed while it was being checked. Refresh this email before changing it.' },
      message, assertCurrent: bound.assertCurrent };
  }
  // A successful check also reconciles a write whose acknowledgement was lost.
  // An ordinary read only writes when the verified state differs.
  if (stateDiffers) {
    bound.collection.applyVerifiedMutation?.(input.record_id, {
      source_id: message.source_id, is_read: message.is_read, is_flagged: message.is_flagged,
      folder_or_label: message.folder_or_label, ...(message.labels ? { labels: message.labels } : {}),
    });
    bound.assertCurrent();
  }
  return { state: bound.stateOf({ ...message, folder }), message, assertCurrent: bound.assertCurrent };
};

type MoveReceipt = {
  fingerprint: string; incarnation: string | null | undefined; record_id: string; destination: MailMoveFolder;
};
const moveRequests = new WeakMap<StateCollection, Map<string, MoveReceipt>>();
const activeMoves = new WeakMap<StateCollection, Set<string>>();
const MOVE_RECEIPT_LIMIT = 64;
const MOVE_REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const requireMailRunning = (deps: MailMessageStateDeps): void => {
  if (deps.isPaused?.() === true) throw new RpcError('forbidden', MAIL_STATE_PAUSED_REASON, 403);
};
const recordLabels = (record: CollectionRecord): string[] => Array.isArray(record.hot_fields.labels)
  ? record.hot_fields.labels.filter((label): label is string => typeof label === 'string') : [];

export const listMailLabels = async (deps: MailMessageStateDeps, slug: string): Promise<MailLabelCatalog> => {
  requireMailRunning(deps);
  const collection = deps.getCollection(slug);
  const incarnation = deps.getIncarnation?.(slug);
  if (!incarnation || collection?.provider?.kind !== 'gmail' || !collection.provider.listUserLabels) {
    throw new RpcError('forbidden', 'This mailbox does not provide Gmail labels.', 403);
  }
  let labels: MailLabelCatalog['labels'];
  try { labels = await collection.provider.listUserLabels(); }
  catch { throw new RpcError('upstream_error', 'Gmail labels could not be checked.', 502); }
  requireMailRunning(deps);
  if (collection !== deps.getCollection(slug) || incarnation !== deps.getIncarnation?.(slug)) return changed();
  return { slug, incarnation, labels };
};

const activeLabelChanges = new WeakMap<StateCollection, Set<string>>();
const validLabelChanges = (value: unknown): value is string[] => Array.isArray(value)
  && value.length <= 100 && value.every(isGmailLabelId) && new Set(value).size === value.length;

export const updateMailMessageLabels = async (
  deps: MailMessageStateDeps & MailDispatcherDeps, input: MailMessageLabelsChange,
): Promise<MailMessageStateResult> => {
  if (!input || typeof input.expected_identity !== 'string' || !/^[a-f0-9]{64}$/u.test(input.expected_identity)
    || !validLabelChanges(input.add_labels) || !validLabelChanges(input.remove_labels)
    || input.add_labels.some(label => input.remove_labels.includes(label))
    || input.add_labels.length + input.remove_labels.length === 0) {
    throw new RpcError('invalid_args', 'Choose up to 100 Gmail labels to add and up to 100 to remove.', 400);
  }
  requireMailRunning(deps);
  const bound = capture(deps, input);
  const { collection } = bound;
  if (!bound.supported || collection.provider.kind !== 'gmail' || !collection.provider.listUserLabels || !collection.provider.moveMessage) {
    throw new RpcError('forbidden', 'This Gmail mailbox needs mail editing access to change labels.', 403);
  }
  if (bound.identity !== input.expected_identity) return changed();
  const { slug, record_id } = input;
  const active = activeLabelChanges.get(collection) ?? new Set<string>();
  if (active.has(record_id)) throw new RpcError('conflict', 'Labels for this email are already being updated.', 409);
  activeLabelChanges.set(collection, active);
  active.add(record_id);
  try {
    const catalog = await listMailLabels(deps, slug);
    bound.assertCurrent();
    const allowed = new Set(catalog.labels.map(label => label.id));
    if ([...input.add_labels, ...input.remove_labels].some(id => !allowed.has(id))) {
      throw new RpcError('resource_changed', 'A selected Gmail label is unavailable. Refresh this email and choose a current label.', 409);
    }
    const checked = await readMailMessageState(deps, input);
    const record = bound.assertCurrent();
    requireMailRunning(deps);
    if (!checked.state.verified || !checked.state.can_change_labels || !checked.state.labels) return changed();

    // A fresh read can settle a lost acknowledgement without applying the same write again.
    const current = new Set(checked.state.labels);
    const add_labels = input.add_labels.filter(id => !current.has(id));
    const remove_labels = input.remove_labels.filter(id => current.has(id));
    if (add_labels.length === 0 && remove_labels.length === 0) return { slug, record_id, record, state: checked.state };

    const assertUnchanged = (): void => {
      const latest = bound.assertCurrent();
      if (latest.modified_at !== record.modified_at || latest.hot_fields.folder !== record.hot_fields.folder
        || latest.hot_fields.is_read !== record.hot_fields.is_read || latest.hot_fields.is_flagged !== record.hot_fields.is_flagged
        || !sameGmailLabels(recordLabels(latest), recordLabels(record))) changed();
    };
    const result = await handleMailMove({ ...deps, assertCurrent: assertUnchanged }, {
      slug, record_id, destination: { add_labels, remove_labels }, verify_labels: true,
    });
    const updated = bound.assertCurrent();
    return { slug, record_id, record: updated, state: bound.stateOf({ ...result, labels: recordLabels(updated) }) };
  } finally {
    active.delete(record_id);
  }
};

const outlookFolderRead = async <T>(read: () => Promise<T>): Promise<T> => {
  try { return await read(); }
  catch { throw new RpcError('upstream_error', 'Outlook folders could not be checked. Refresh and try again.', 502); }
};

export const moveOutlookMessage = async (
  deps: MailMessageStateDeps & MailDispatcherDeps, input: MailMessageMoveRequest,
): Promise<MailMessageMoveResult> => {
  if (!input || typeof input.expected_identity !== 'string' || !/^[a-f0-9]{64}$/u.test(input.expected_identity)
    || typeof input.slug !== 'string' || !input.slug || input.slug.length > 256
    || typeof input.record_id !== 'string' || !input.record_id || input.record_id.length > 4096
    || (input.action === 'folders' ? input.parent_id !== undefined && !isOutlookMoveFolderId(input.parent_id)
      : input.action !== 'move' || !isOutlookMoveFolderId(input.source_folder_id) || !isOutlookMoveFolderId(input.destination_folder_id)
        || input.destination_folder_id === input.source_folder_id || typeof input.request_id !== 'string'
        || !MOVE_REQUEST_ID.test(input.request_id))) {
    throw new RpcError('invalid_args', 'Choose an Outlook folder for this email.', 400);
  }
  requireMailRunning(deps);
  const collection = deps.getCollection(input.slug);
  if (!collection || !canMoveToFolder(collection)) {
    throw new RpcError('forbidden', 'This Outlook mailbox needs mail editing access to move an email.', 403);
  }
  const incarnation = deps.getIncarnation?.(input.slug);
  const fingerprint = input.action === 'move' ? JSON.stringify([
    input.record_id, input.expected_identity, input.source_folder_id, input.destination_folder_id,
  ]) : '';
  const receipts = moveRequests.get(collection) ?? new Map<string, MoveReceipt>();
  if (input.action === 'move') moveRequests.set(collection, receipts);
  const receipt = input.action === 'move' ? receipts.get(input.request_id) : undefined;
  const moved = (record: CollectionRecord, destination: MailMoveFolder): MailMessageMoveResult => ({
    kind: 'moved', slug: input.slug, previous_record_id: input.record_id, record, destination,
  });
  if (receipt) {
    if (receipt.fingerprint !== fingerprint || receipt.incarnation !== incarnation) return changed();
    const record = collection.get(receipt.record_id);
    if (!record || record.hot_fields.folder !== receipt.destination.id) return changed();
    return moved(record, receipt.destination);
  }

  const bound = capture(deps, input);
  if (!bound.supported || bound.identity !== input.expected_identity) return changed();
  const provider = collection.provider;
  const checkPlacement = async () => {
    requireMailRunning(deps);
    const placement = await outlookFolderRead(() => provider.readMovePlacement!(bound.record.source_id));
    const current = bound.assertCurrent();
    requireMailRunning(deps);
    const messageId = current.hot_fields.rfc_message_id;
    const rfc = normalizeRfcMessageId(typeof messageId === 'string' ? messageId : undefined);
    if (!placement || placement.source_id !== current.source_id || rfc && rfc !== placement.rfc_message_id) return changed();
    return placement;
  };

  if (input.action === 'folders') {
    const placement = await checkPlacement();
    const [current_folder, folders] = await outlookFolderRead(() => Promise.all([
      provider.getMoveFolder!(placement.folder_id), provider.listMoveFolders!(input.parent_id),
    ]));
    bound.assertCurrent(); requireMailRunning(deps);
    if (current_folder?.id !== placement.folder_id) return changed();
    return { kind: 'folders', current_folder, folders };
  }

  const active = activeMoves.get(collection) ?? new Set<string>();
  const messageKey = `message:${input.record_id}`, requestKey = `request:${input.request_id}`;
  if (active.has(messageKey) || active.has(requestKey)) {
    throw new RpcError('conflict', 'This email is already being moved. Check its current folder.', 409);
  }
  activeMoves.set(collection, active);
  active.add(messageKey);
  active.add(requestKey);
  try {
    const destination = await outlookFolderRead(() => provider.getMoveFolder!(input.destination_folder_id));
    if (!destination || destination.id !== input.destination_folder_id) {
      throw new RpcError('resource_changed', 'That Outlook folder is unavailable. Choose a current folder.', 409);
    }
    const placement = await checkPlacement();
    if (placement.folder_id !== input.source_folder_id) return changed();
    const result = await handleMailMove({
      ...deps,
      assertCurrent: () => {
        bound.assertMailbox();
        // An overlapping sync may already have replaced the old identity.
        if (collection.get(input.record_id)) bound.assertCurrent();
      },
    }, {
      slug: input.slug, record_id: input.record_id, destination: { folder: destination.id }, expected_folder: destination.id,
    });
    const record = collection.get(result.record_id);
    if (!record || record.received_at !== bound.record.received_at || record.hot_fields.folder !== destination.id
      || record.hot_fields.rfc_message_id !== bound.record.hot_fields.rfc_message_id) {
      throw new RpcError('resource_changed', 'Outlook confirmed the move. Refresh Mail to open the moved email.', 409);
    }
    receipts.set(input.request_id, { fingerprint, incarnation, record_id: record.record_id, destination });
    if (receipts.size > MOVE_RECEIPT_LIMIT) receipts.delete(receipts.keys().next().value!);
    return moved(record, destination);
  } finally {
    active.delete(messageKey);
    active.delete(requestKey);
  }
};

export const updateMailMessageState = async (
  deps: MailMessageStateDeps & MailDispatcherDeps, input: MailMessageStateChange,
): Promise<MailMessageStateResult> => {
  if (!input || typeof input.expected_identity !== 'string' || !/^[a-f0-9]{64}$/.test(input.expected_identity)
    || !input.change || !['read', 'star', 'inbox'].includes(input.change.kind) || typeof input.change.value !== 'boolean') {
    throw new RpcError('invalid_args', 'Choose a read, star, or Inbox action for this email.', 400);
  }
  if (deps.isPaused?.() === true) throw new RpcError('forbidden', MAIL_STATE_PAUSED_REASON, 403);
  const bound = capture(deps, input);
  if (!bound.supported) throw new RpcError('forbidden', bound.stateOf().unavailable_reason!, 403);
  if (bound.identity !== input.expected_identity) changed();
  // The existing dispatchers enforce capability and verb checks and reflect only
  // provider-verified state. Recheck the binding before reflection after their await.
  const guarded = { ...deps, assertCurrent: bound.assertCurrent };
  const { slug, record_id, change } = input;
  let result: MailMutationOutcome;
  if (change.kind === 'inbox') {
    const provider = bound.collection.provider;
    if (provider.kind !== 'gmail' || !provider.canChangeInbox || !provider.moveMessage) {
      throw new RpcError('forbidden', 'Inbox changes are unavailable for this mailbox.', 403);
    }
    const checked = await readMailMessageState(deps, input);
    const record = bound.assertCurrent();
    if (deps.isPaused?.() === true) throw new RpcError('forbidden', MAIL_STATE_PAUSED_REASON, 403);
    if (!checked.state.verified || checked.state.folder === undefined || !checked.message) return changed();
    if ((checked.state.folder === 'INBOX') === change.value) {
      return { slug, record_id, record, state: checked.state };
    }
    if (!provider.canChangeInbox(checked.message.labels ?? [], change.value)) {
      throw new RpcError('forbidden', 'This message cannot be moved with the mailbox’s current sync settings.', 403);
    }
    result = await handleMailMove(guarded, {
      slug, record_id, destination: change.value ? { add_labels: ['INBOX'] } : { remove_labels: ['INBOX'] },
    });
    if ((result.folder === 'INBOX') !== change.value) {
      throw new RpcError('upstream_error', 'The mailbox did not confirm the Inbox change.', 502);
    }
  } else {
    result = change.kind === 'read'
      ? await handleMailMark(guarded, { slug, record_id, read: change.value })
      : await handleMailFlag(guarded, { slug, record_id, flagged: change.value });
  }
  const record = bound.assertCurrent();
  return { slug, record_id, record, state: bound.stateOf({ ...result, labels: recordLabels(record) }) };
};
