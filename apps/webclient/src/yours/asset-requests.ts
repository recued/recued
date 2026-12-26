import { isAssetDate, type Asset, type YoursCommand, type YoursCommandResult } from '@recued/contracts';

type Change = (command: YoursCommand) => Promise<YoursCommandResult>;
export type AssetRequests = ReturnType<ReturnType<typeof assetRequests>>;

export function confirmedCorrection(result: YoursCommandResult, request: string, item: Asset, field: string) {
  const receipt = result.reading_correction;
  return result.id === item.id && receipt?.request_id === request && receipt.asset_id === item.id
    && receipt.asset_created_at === item.created_at && receipt.field === field && Array.isArray(receipt.open_tasks)
    && receipt.open_tasks.every(title => typeof title === 'string')
    && ['incorrect', 'restored', 'later_restored', 'later_incorrect', 'stopped', 'unavailable'].includes(receipt.state);
}

export function confirmedRepair(result: YoursCommandResult, request: string, item: Asset) {
  const receipt = result.repair_resolution;
  if (result.id !== item.id || receipt?.request_id !== request || receipt.asset_created_at !== item.created_at) return false;
  if (receipt.state === 'stopped') return true;
  if (!receipt.hold_id || !['held', 'cleared', 'superseded', 'unavailable'].includes(receipt.state)) return false;
  return receipt.mode === 'keep' || receipt.mode === 'return'
    ? !!receipt.loan?.id && ['open', 'returned', 'closed', 'unavailable'].includes(receipt.loan.state)
    : receipt.mode === 'recheck' || receipt.mode === 'report';
}

export function confirmedReturn(result: YoursCommandResult, request: string, item: Asset) {
  const receipt = result.return_resolution;
  if (result.id !== item.id || receipt?.request_id !== request || receipt.asset_created_at !== item.created_at) return false;
  return receipt.state === 'stopped' || (receipt.state === 'saved' && !!receipt.loan_id && Number.isSafeInteger(receipt.returned_at));
}

export function confirmedPickup(result: YoursCommandResult, request: string, item: Asset, transfer = false) {
  const receipt = transfer ? result.transfer_resolution : result.pickup_resolution;
  if (result.id !== item.id || receipt?.request_id !== request || receipt.asset_created_at !== item.created_at) return false;
  return receipt.state === 'stopped' || (!!receipt.loan_id && (!transfer || receipt.loan_id === request) && !!receipt.reservation_id &&
    (receipt.state === 'current' ? receipt.due_on === null || isAssetDate(receipt.due_on)
      : ['returned', 'transferred', 'closed', 'unavailable'].includes(receipt.state)));
}

export function confirmedReturnDate(result: YoursCommandResult, request: string, item: Asset) {
  const receipt = result.return_date_resolution;
  if (result.id !== item.id || receipt?.request_id !== request || receipt.asset_created_at !== item.created_at) return false;
  if (receipt.state === 'stopped') return true;
  if (!receipt.loan_id || !(receipt.requested_due_on === null || isAssetDate(receipt.requested_due_on))) return false;
  if (receipt.state === 'closed') return true;
  return (receipt.current_due_on === null || isAssetDate(receipt.current_due_on))
    && (receipt.state === 'later_changed' || (receipt.state === 'saved' && receipt.current_due_on === receipt.requested_due_on));
}

export function confirmedBlock(result: YoursCommandResult, request: string, item: Asset) {
  const receipt = result.lending_block_resolution;
  if (result.id !== item.id || receipt?.request_id !== request) return false;
  if (receipt.state === 'stopped') return true;
  return !!receipt.block_id && receipt.review?.asset?.id === item.id && receipt.review.asset.created_at === item.created_at
    && Array.isArray(receipt.review.reservations) && Array.isArray(receipt.review.other_blocks)
    && ['created', 'updated', 'cleared', 'later_cleared', 'later_changed', 'ended'].includes(receipt.state);
}

export function confirmedMove(result: YoursCommandResult, request: string) {
  const receipt = result.reservation_move_resolution;
  if (receipt?.request_id !== request) return false;
  if (receipt.state === 'stopped') return true;
  if (!receipt.destination?.id) return false;
  return receipt.state === 'unavailable' || (['reserved', 'cancelled', 'checked_out'].includes(receipt.state)
    && !!receipt.asset?.id && !!receipt.reservation?.id && receipt.reservation.revision >= receipt.moved_revision);
}

// Keep only the opaque request ID in this tab. Never persist a contact or a draft.
// Connection-local memory still covers route changes if storage is unavailable.
const attempts = new WeakMap<object, Map<string, string>>();
function requestStorage(doc: Document, owner: object, scope?: string) {
  const memory = attempts.get(owner) ?? new Map<string, string>();
  attempts.set(owner, memory);
  let store: Storage | undefined;
  try { if (scope) store = doc.defaultView?.sessionStorage; } catch { /* private browsing */ }
  return { memory, store };
}

export function assetRequests(kind: 'correction' | 'block' | 'move' | 'loan' | 'repair' | 'pickup' | 'transfer' | 'return' | 'return-date' | 'replacement' | 'link' | 'fact' | 'writer' | 'reading' | 'evidence' | 'contents', doc: Document, owner: object, scope?: string) {
  const { memory, store } = requestStorage(doc, owner, scope);
  return (asset: Asset, field?: string) => {
    const key = `recued.yours.${kind}.` + JSON.stringify([scope, asset.id, asset.created_at, ...(field ? [field] : [])]);
    const read = () => {
      let id = memory.get(key);
      try { id ??= store?.getItem(key) ?? undefined; } catch { /* use memory */ }
      if (kind === 'contents') return id && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(id) ? id : undefined;
      return id?.startsWith(kind + ':') && /^[0-9a-f-]{36}$/u.test(id.slice(kind.length + 1)) ? id : undefined;
    };
    const forget = (id: string) => {
      if (read() !== id) return;
      memory.delete(key);
      try { store?.removeItem(key); } catch { /* use memory */ }
    };
    return {
      read, forget,
      remember(id: string) {
        memory.set(key, id);
        try { store?.setItem(key, id); } catch { /* use memory */ }
      },
      async check(change: Change, request_id: string) {
        if (kind === 'correction') {
          if (!field) throw new Error('Choose a reading.');
          const result = await change({ action: 'asset.reading.resolve', asset_id: asset.id, asset_created_at: asset.created_at, field, request_id });
          if (!confirmedCorrection(result, request_id, asset, field)) throw new Error('Couldn’t confirm the change. Check again when connected.');
          forget(request_id);
          return result;
        }
        if (kind === 'block') {
          const result = await change({ action: 'asset.lending_block.resolve', asset_id: asset.id, asset_created_at: asset.created_at, request_id });
          if (!confirmedBlock(result, request_id, asset)) throw new Error('Couldn’t confirm the block. Check again when connected.');
          forget(request_id);
          return result;
        }
        if (kind === 'repair') {
          const result = await change({ action: 'asset.repair.resolve', asset_id: asset.id, asset_created_at: asset.created_at, request_id });
          if (!confirmedRepair(result, request_id, asset)) throw new Error('Couldn’t confirm the repair. Check again when connected.');
          forget(request_id);
          return result;
        }
        if (kind === 'pickup' || kind === 'transfer') {
          const action = kind === 'transfer' ? 'asset.transfer.resolve' : 'asset.pickup.resolve';
          const result = await change({ action, id: asset.id, asset_created_at: asset.created_at, request_id });
          if (!confirmedPickup(result, request_id, asset, kind === 'transfer')) throw new Error(`Couldn’t confirm the ${kind}. Check again when connected.`);
          if (kind === 'pickup') forget(request_id);
          return result;
        }
        if (kind === 'return') {
          const result = await change({ action: 'asset.return.resolve', id: asset.id, asset_created_at: asset.created_at, request_id });
          if (!confirmedReturn(result, request_id, asset)) throw new Error('Couldn’t confirm the return. Check again when connected.');
          // Forget only after the route has also refreshed current custody.
          return result;
        }
        if (kind === 'return-date') {
          const result = await change({ action: 'asset.return_date.resolve', id: asset.id, asset_created_at: asset.created_at, request_id });
          if (!confirmedReturnDate(result, request_id, asset)) throw new Error('Couldn’t confirm the return date. Check again when connected.');
          forget(request_id);
          return result;
        }
        if (kind === 'move') {
          const result = await change({ action: 'asset.reservation.move.resolve', request_id });
          if (!confirmedMove(result, request_id)) throw new Error('Couldn’t confirm the move. Check again when connected.');
          forget(request_id);
          return result;
        }
        if (kind === 'contents') {
          const result = await change({ action: 'asset.contents.resolve', asset_id: asset.id, asset_created_at: asset.created_at, request_id });
          const outcome = result.contents_resolution;
          if (result.id !== asset.id || !(outcome?.status === 'stopped' || (outcome?.status === 'saved'
            && outcome.check?.id === request_id && outcome.check.kit?.id === asset.id && outcome.check.kit.created_at === asset.created_at)))
            throw new Error('The contents check could not be confirmed. Try again when connected.');
          forget(request_id);
          return result;
        }
        if (kind === 'evidence') {
          const result = await change({ action: 'asset.evidence.resolve', id: asset.id, asset_created_at: asset.created_at, request_id });
          const receipt = result.evidence_resolution;
          if (result.id !== asset.id || !(receipt?.status === 'stopped' || (receipt?.status === 'saved' && receipt.version_id && receipt.path)))
            throw new Error('The evidence could not be checked. Try again when connected.');
          forget(request_id);
          return result;
        }
        if (kind === 'reading') {
          const result = await change({ action: 'asset.attribute_reading.resolve', id: asset.id, asset_created_at: asset.created_at, request_id });
          const receipt = result.attribute_reading_resolution;
          if (result.id !== asset.id || !(receipt?.status === 'stopped' || (receipt?.status === 'saved' && receipt.field && receipt.reading)))
            throw new Error('The reading could not be checked. Try again when connected.');
          forget(request_id);
          return result;
        }
        if (kind === 'writer') {
          const result = await change({ action: 'binding.resolve', asset_id: asset.id, asset_created_at: asset.created_at, request_id });
          if (!['saved', 'disabled', 'stopped'].includes(result.writer_resolution ?? ''))
            throw new Error('Writer access could not be checked. Try again when connected.');
          forget(request_id);
          return result;
        }
        if (kind === 'fact') {
          const result = await change({ action: 'asset.fact.resolve', id: asset.id, asset_created_at: asset.created_at, request_id });
          if (result.id !== asset.id || !['stopped', 'saved'].includes(result.fact_resolution ?? ''))
            throw new Error('The fact could not be checked. Try again when connected.');
          forget(request_id);
          return result;
        }
        if (kind === 'link') {
          const result = await change({ action: 'asset.record_link.resolve', asset_id: asset.id, asset_created_at: asset.created_at, request_id });
          if (result.id !== asset.id || !['stopped', 'linked', 'removed'].includes(result.link_resolution ?? ''))
            throw new Error('The link could not be checked. Try again when connected.');
          forget(request_id);
          return result;
        }
        if (kind === 'replacement') {
          const result = await change({ action: 'asset.replace.resolve', asset_id: asset.id, asset_created_at: asset.created_at, request_id });
          if (result.id !== asset.id || !['stopped', 'saved'].includes(result.replacement_resolution ?? ''))
            throw new Error('The replacement could not be checked. Try again when connected.');
          forget(request_id);
          return result;
        }
        const result = await change({ action: 'asset.loan.resolve', id: asset.id, asset_created_at: asset.created_at, request_id });
        if (result.id !== asset.id || !['stopped', 'current', 'closed'].includes(result.loan_resolution ?? ''))
          throw new Error('The loan could not be checked. Try again when connected.');
        forget(request_id);
        return result;
      },
    };
  };
}

// The route can have no Asset at all after a lost deletion reply. The server
// binds the request to the reviewed incarnation and returns that original time.
export function assetDeletionRequests(doc: Document, owner: object, scope?: string) {
  const { memory, store } = requestStorage(doc, owner, scope);
  const prefix = 'recued.yours.delete.' + JSON.stringify([scope]) + '.';
  const read = (id: string) => {
    const key = prefix + id;
    let request = memory.get(key);
    try { request ??= store?.getItem(key) ?? undefined; } catch { /* use memory */ }
    return request && /^delete:[0-9a-f-]{36}$/u.test(request) ? request : undefined;
  };
  return {
    read,
    pendingIds() {
      const keys = new Set(memory.keys());
      try {
        if (store) for (let i = 0; i < store.length; i++) keys.add(store.key(i) ?? '');
      } catch { /* use memory */ }
      return [...keys].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length)).filter(id => id && read(id));
    },
    remember(id: string, request: string) {
      memory.set(prefix + id, request);
      try { store?.setItem(prefix + id, request); } catch { /* use memory */ }
    },
    forget(id: string, request: string) {
      if (read(id) !== request) return;
      memory.delete(prefix + id);
      try { store?.removeItem(prefix + id); } catch { /* use memory */ }
    },
    async check(change: Change, id: string, request_id: string) {
      const result = await change({ action: 'asset.delete.resolve', id, request_id });
      if (!confirmedDeletion(result, id, request_id)) throw new Error('Couldn’t confirm deletion. Check again when connected.');
      return result;
    },
  };
}

export function confirmedDeletion(result: YoursCommandResult, id: string, request: string, created?: number) {
  const receipt = result.deletion_resolution;
  if (result.id !== id || receipt?.id !== id || receipt.request_id !== request) return false;
  if (receipt.state === 'stopped') return created === undefined;
  return receipt.state === 'deleted' && Number.isSafeInteger(receipt.deleted_at) && Number.isSafeInteger(receipt.asset_created_at)
    && (created === undefined || receipt.asset_created_at === created)
    && (!receipt.asset || (receipt.asset.id === id && receipt.asset.created_at === receipt.asset_created_at));
}
