import Database from 'better-sqlite3';
import type { Page } from '@playwright/test';
import { assetDateAt, type ContactSearchLocalRequest, type YoursAssetLendingBlockReviewRequest, type YoursCommand,
  type YoursAssetLoanTransfer, type YoursAssetLoanTransferReviewRequest, type YoursKitReservationReviewRequest,
  type YoursAssetReservationDates, type YoursAssetReservationMove, type YoursReadRequest, type YoursSnapshot } from '@recued/contracts';
import { handleContactSearchLocal } from '../../../../backend/server/src/contact-handler.js';
import { createAssetContentsCheckStore } from '../../../../backend/server/src/storage/asset-contents-check-store.js';
import { createAssetLoanStore } from '../../../../backend/server/src/storage/asset-loan-store.js';
import { createContactStore } from '../../../../backend/server/src/storage/contact-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../../backend/server/src/storage/work-entity-store.js';

/** The full-app harness drives the real loan and reservation transactions over SQLite. */
export const installAssetReservationsFixture = async (page: Page, options: {
  returnReply?: 'lost' | 'held' | 'kit' | 'unread';
  pickupReply?: 'lost' | 'held';
  returnDate?: 'saved' | 'held' | 'lost' | 'noBooking';
  blockReply?: 'held' | 'cleared';
  loanReply?: 'held' | 'lost'; loanContacts?: boolean;
  transfer?: 'blocked' | 'parts' | 'held' | 'returned' | 'unread';
  serviceAppointment?: boolean; availability?: boolean; move?: boolean; kit?: boolean; loseReservationReply?: boolean;
} = {}) => {
  const now = () => Date.parse('2026-10-17T12:00Z');
  const yesterday = now() - 86_400_000;
  const dayAt = (at: number) => assetDateAt(at, 'UTC');
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  const source = { kind: 'owner', ref: 'browser-fixture' } as const;
  work.registerSource({ id: 'recued.asset', top_tier_kind: 'asset', source_kind: 'builtin', source_label: 'Recued', write_capable: true });
  const projector = work.writeAsset({ id: 'projector', name: 'Projector', serial_number: 'AV-82', source_id: 'recued.asset', source }, options.transfer ? yesterday : now());
  const kitPartBooking = { id: 'projector-case', reservation_id: 'reserve:projector-case', expected_revision: 1 };
  if (options.kit) {
    work.writeAsset({ id: kitPartBooking.id, name: 'Travel case', belongs_to: projector.id, source_id: 'recued.asset', source }, now());
  }
  const checks = options.kit || options.returnReply === 'kit' ? createAssetContentsCheckStore(db, work) : undefined;
  const contacts = createContactStore(db);
  const withRemote = options.transfer === 'parts';
  const ana = contacts.upsertManual({ email: 'ana@example.test', name: withRemote ? 'Alex Reed' : 'Ana' });
  const mira = contacts.upsertManual({ email: 'mira@example.test', name: withRemote ? 'Alex Reed' : 'Mira' });
  if (options.loanContacts) {
    contacts.upsertManual({ email: 'mira.work@example.test', name: 'Mira' });
    contacts.upsertManual({ email: 'miles@example.test', name: 'Miles' });
    contacts.upsertManual({ email: 'mina@example.test', name: 'Mina' });
  }
  const loanRequests: Array<Extract<YoursCommand, { action: 'asset.lend' }>> = [];
  const loans = createAssetLoanStore(db, work, id => {
    const contact = contacts.getByContactIdResolved(id);
    return contact ? { contact_id: contact.contact_id ?? contact.email, name: contact.name ?? contact.email, email: contact.email } : null;
  }, dayAt, checks);
  if (options.kit) loans.reserve({ action: 'asset.reserve', id: kitPartBooking.id, request_id: kitPartBooking.reservation_id,
    borrower_id: mira.contact_id!, pickup_on: '2026-10-17', due_on: '2026-10-18' }, now());
  if (options.serviceAppointment) loans.reserve({ action: 'asset.reserve', id: 'projector', request_id: 'reserve:projector-before-service',
    borrower_id: ana.contact_id!, pickup_on: '2026-10-17', due_on: '2026-10-18' }, now());
  let heldBlock: Extract<YoursCommand, { action: 'asset.lending_block.save' }> | undefined;
  const returnRequests: Array<Extract<YoursCommand, { action: 'asset.return.save' }>> = [];
  const transferRequests: YoursAssetLoanTransfer[] = [];
  let failLendingRead = false;
  const moveRequests: YoursAssetReservationMove[] = [];
  let loseReservationReply = options.loseReservationReply ?? options.kit;
  const pickupRequests: Array<Extract<YoursCommand, { action: 'asset.reservation.checkout' }>> = [];
  const dateRequests: Array<Extract<YoursCommand, { action: 'asset.change_return_date' }>> = [];
  if (options.returnDate) {
    loans.lend({ action: 'asset.lend', id: projector.id, request_id: 'loan:projector-date',
      borrower_id: ana.contact_id!, due_on: '2026-10-21' }, source, now());
    if (options.returnDate !== 'noBooking') loans.reserve({ action: 'asset.reserve', id: projector.id,
      request_id: 'reserve:projector-pickup', borrower_id: mira.contact_id!, pickup_on: '2026-10-24', due_on: '2026-10-25' }, now());
  }
  if (options.transfer) {
    loans.lend({ action: 'asset.lend', id: projector.id, request_id: 'loan:projector-outgoing',
      borrower_id: ana.contact_id!, due_on: '2026-10-16' }, source, yesterday);
    const dates = { pickup_on: '2026-10-17', due_on: '2026-10-20' };
    const remote = { id: 'remote', source_id: projector.source_id, source };
    if (withRemote) work.writeAsset({ ...remote, name: 'Remote control', serial_number: 'RC-14', belongs_to: projector.id }, yesterday);
    loans.reserve({ action: 'asset.reserve', id: projector.id, request_id: 'reserve:projector-incoming',
      borrower_id: mira.contact_id!, ...dates, kit_review_revision: withRemote
        ? loans.reviewKitReservation({ asset_id: projector.id, asset_created_at: projector.created_at, ...dates }, yesterday).revision
        : undefined }, yesterday);
    if (withRemote) work.writeAsset({ ...remote, belongs_to: null }, now());
  }
  if (options.transfer === 'blocked') {
    const repair = { asset_id: projector.id, asset_created_at: projector.created_at,
      from_on: '2026-10-19', through_on: '2026-10-19', reason: 'Repair shop' };
    loans.saveBlock({ ...repair, action: 'asset.lending_block.save', request_id: 'block:projector-transfer',
      review_revision: loans.reviewBlock(repair, now()).revision }, now());
  }
  const withAvailability = options.availability || options.move;
  if (withAvailability) {
    work.writeAsset({ id: 'projector-loan', name: 'Projector short throw', source_id: 'recued.asset', source }, now());
    work.writeAsset({ id: 'projector-reserved', name: 'Projector conference', source_id: 'recued.asset', source }, now());
    work.writeAsset({ id: 'microphone', name: 'Microphone', source_id: 'recued.asset', source }, now());
    loans.lend({ action: 'asset.lend', id: 'projector-loan', request_id: 'loan:projector-short-throw',
      borrower_id: ana.contact_id!, due_on: '2026-10-19' }, source, now());
    loans.reserve({ action: 'asset.reserve', id: 'projector-reserved', request_id: 'reserve:projector-conference',
      borrower_id: ana.contact_id!, pickup_on: '2026-10-20', due_on: '2026-10-21' }, now());
  }
  const moveDates = { pickup_on: '2026-10-20', due_on: '2026-10-21' };
  if (options.move) {
    work.writeAsset({ id: 'projector-spare', name: 'Projector spare', source_id: 'recued.asset', source }, now());
    loans.reserve({ action: 'asset.reserve', id: projector.id, request_id: 'reserve:projector-mira-move',
      borrower_id: mira.contact_id!, ...moveDates }, now());
  }
  const snapshot = (request: YoursReadRequest): YoursSnapshot => {
    const asset = work.readAsset(request.asset_id ?? 'projector')!;
    const today = dayAt(now());
    const candidates = withAvailability && !request.asset_id ? work.listAssets({ search: request.search }) : [asset];
    const dates = request.asset_lending_dates;
    const ordered = dates ? candidates.flatMap(row => {
      const availability = loans.reservationAvailability(row, dates, today);
      return availability ? [{ row, availability }] : [];
    }) : [];
    const order = { available: 0, due_back: 1, blocked: 2 };
    ordered.sort((a, b) => order[a.availability.status] - order[b.availability.status]);
    const entries = ordered.map(row => row.availability);
    const assets = dates ? ordered.map(row => row.row) : candidates;
    return {
      ...(request.review_return ? { return_plan: loans.returnPlan(asset, today, 'owner') } : {}),
      ...(request.review_pickup ? { pickup_review: loans.reviewPickup(asset, request.review_pickup, today, 'owner') } : {}),
      reservation_move: request.reservation_move ? loans.reviewMove(request.reservation_move, now()) : undefined,
      assets, related_assets: options.kit && request.asset_id ? work.listAssetChildren(asset.id) : [], total_assets: assets.length,
      ...(withAvailability ? { asset_lending_availability: { today, ...(dates ? { search: { dates, entries,
        counts: { available: entries.filter(entry => entry.status === 'available').length,
          due_back: entries.filter(entry => entry.status === 'due_back').length,
          blocked: entries.filter(entry => entry.status === 'blocked').length },
      } } : {}) } } : {}),
      ...(request.asset_id === asset.id ? { asset_loans: loans.snapshot(asset, dayAt(now()), request.review_return_date ? 'owner' : undefined) } : {}),
      ...(options.serviceAppointment && request.asset_id === asset.id ? { asset_service_visits: {
        asset_id: asset.id, can_log: true, can_attach_receipt: false, today: dayAt(now()), visits: [],
        next_due: [{ rule_id: 'projector-service', due_on: '2026-10-17', title: 'Service', appointment: {
          state: 'booked', event: {
            ref: { slug: 'local', incarnation: 'local-v1', source_id: 'service-1', record_id: 'service-1', calendar_id: 'local', received_at: now() },
            title: 'Projector repair', calendar_name: 'Recued calendar', start_at: now(), is_all_day: false,
            lending_dates: { from_on: '2026-10-17', through_on: '2026-10-19' },
          },
        } }],
      } } : {}),
      classes: [], proposals: [], total_proposals: 0, occurrences: [], occasions: [], episodes: [],
      sources: [], suppressions: [], intake: { emails_read: 0, receipts_found: 0, likely_assets: 0, last_scan_at: null },
      unmatched_replies: [], phone_ready: false, settings: { digest: 'off', last_time: 'off', measures: false }, sphere_placements: [],
    };
  };
  const change = (input: YoursCommand) => {
    switch (input.action) {
      case 'asset.lend': loans.lend(input, source, now()); break;
      case 'asset.change_return_date':
        return { id: input.id, message: 'Return date updated.', return_date_resolution: loans.changeReturnDate(input, now(), 'owner', true) };
      case 'asset.return_date.resolve':
        return { id: input.id, message: 'Return date checked.', return_date_resolution: loans.resolveReturnDate(input, 'owner') };
      case 'asset.loan.resolve':
        return { id: input.id, message: 'Loan checked.', loan_resolution: loans.resolveLoan(input) };
      case 'asset.lending_block.save':
      case 'asset.lending_block.clear':
      case 'asset.lending_block.resolve': {
        const lending_block_resolution = input.action === 'asset.lending_block.resolve'
          ? loans.resolveBlock(input, now(), 'owner') : loans.saveBlock(input, now(), 'owner');
        return { id: input.asset_id, message: 'Lending dates checked.', lending_block_resolution };
      }
      case 'asset.reserve': loans.reserve(input, now()); break;
      case 'asset.reservation.resolve':
        return { id: input.id, message: 'Reservation checked.', reservation_resolution: loans.resolveReservation(input, now()) };
      case 'asset.reservation.edit': loans.editReservation(input, now()); break;
      case 'asset.reservation.cancel': loans.cancelReservation(input); break;
      case 'asset.reservation.checkout':
        return { id: input.id, message: 'Pickup recorded.', pickup_resolution: loans.checkoutReservation(input, source, now(), 'owner').resolution };
      case 'asset.pickup.resolve': {
        const pickup_resolution = loans.resolvePickup(input, 'owner');
        return { id: input.id, message: pickup_resolution.state === 'stopped' ? 'Pickup stopped.' : 'Pickup recorded.', pickup_resolution };
      }
      case 'asset.return_with_check': {
        const { check } = loans.recordCheckedReturn(input, source, now());
        return { id: input.id, message: 'Kit returned.', contents_resolution: { status: 'saved', check } };
      }
      case 'asset.return.save':
      case 'asset.return.resolve': {
        const { resolution } = loans.changeReturn(input, source, now(), 'owner');
        return { id: input.id, message: resolution.state === 'saved' ? 'Return recorded.' : 'Return stopped.', return_resolution: resolution };
      }
      case 'asset.reservation.transfer':
        return { id: input.id, message: 'Loan transferred.', transfer_resolution: loans.transferReservation(input, source, now(), 'owner').resolution };
      case 'asset.transfer.resolve':
        return { id: input.id, message: 'Transfer checked.', transfer_resolution: loans.resolvePickup(input, 'owner') };
      case 'asset.reservation.move': {
        const reservation_move_resolution = loans.moveReservation(input, now(), 'owner', true);
        moveRequests.push(input);
        return { id: input.target_asset_id, message: 'Reservation moved.', reservation_move_resolution };
      }
      default: throw new Error('Unexpected asset reservation command.');
    }
    return { id: input.id, message: 'Saved.' };
  };
  await page.exposeFunction('__assetReservationsRpc', async (method: string, args: unknown) => {
    try {
      if (method === 'yours.read' && failLendingRead) {
        failLendingRead = false;
        return { error: { code: 'timeout', message: 'Could not refresh Lending.' } };
      }
      if (method === 'yours.read') return { result: snapshot((args ?? {}) as YoursReadRequest) };
      if (method === 'yours.asset.lending_block.review') return { result: loans.reviewBlock(args as YoursAssetLendingBlockReviewRequest, now()) };
      if (method === 'yours.asset.loan_transfer.review') return { result: loans.reviewTransfer(args as YoursAssetLoanTransferReviewRequest, now(), 'owner') };
      if (method === 'yours.asset.kit_reservation.review') return { result: loans.reviewKitReservation(args as YoursKitReservationReviewRequest, now()) };
      if (method === 'yours.change') {
        const input = args as YoursCommand;
        if (input.action === 'asset.return.save') {
          returnRequests.push(input);
          if (options.returnReply === 'lost') change(input);
          if (options.returnReply === 'lost' || options.returnReply === 'held')
            return { error: { code: 'timeout', message: 'Response timed out' } };
        }
        if (input.action === 'asset.reservation.transfer') {
          transferRequests.push(input);
          if (options.transfer === 'held') return { error: { code: 'timeout', message: 'Transfer delayed.' } };
          if (options.transfer === 'blocked' || options.transfer === 'returned') {
            change(input);
            if (options.transfer === 'returned') {
              loans.recordReturn({ action: 'asset.return', id: projector.id, loan_id: input.request_id }, source, now());
              loans.lend({ action: 'asset.lend', id: projector.id, request_id: 'loan:projector-later',
                borrower_id: ana.contact_id!, due_on: '2026-10-22' }, source, now());
            }
            return { error: { code: 'timeout', message: 'The transfer reply was lost.' } };
          }
        }
        if (input.action === 'asset.reservation.checkout') {
          pickupRequests.push(input);
          if (options.pickupReply && pickupRequests.length === 1) {
            if (options.pickupReply === 'lost') change(input);
            return { error: { code: 'timeout', message: 'Response timed out' } };
          }
        }
        if (input.action === 'asset.change_return_date') {
          dateRequests.push(input);
          if (dateRequests.length === 1 && (options.returnDate === 'lost' || options.returnDate === 'held')) {
            if (options.returnDate === 'lost') change(input);
            return { error: { code: 'timeout', message: 'Response timed out' } };
          }
        }
        if (input.action === 'asset.lend') {
          loanRequests.push(input);
          if (options.loanReply && loanRequests.length === 1) {
            if (options.loanReply === 'lost') change(input);
            return { error: { code: 'timeout', message: 'The loan reply did not arrive.' } };
          }
        }
        if (options.blockReply && !heldBlock && input.action === 'asset.lending_block.save') {
          heldBlock = input;
          if (options.blockReply === 'cleared') {
            change(input);
            const { asset_id, asset_created_at, from_on, through_on } = input;
            const block = { id: input.request_id, revision: 1 };
            const review = loans.reviewBlock({ asset_id, asset_created_at, from_on, through_on, block, clear: true }, now());
            change({ action: 'asset.lending_block.clear', asset_id, asset_created_at, block_id: block.id, expected_revision: 1,
              request_id: 'block:clear-before-retry', review_revision: review.revision });
          }
          return { error: { code: 'timeout', message: 'The lending block reply did not arrive.' } };
        }
        const result = change(input);
        if (input.action === 'asset.reservation.transfer' && options.transfer === 'unread'
          || input.action === 'asset.return.save' && options.returnReply === 'unread') failLendingRead = true;
        if (loseReservationReply && input.action === 'asset.reserve') {
          loseReservationReply = false;
          return { error: { code: 'timeout', message: 'The reservation reply was lost.' } };
        }
        if (options.move && input.action === 'asset.reservation.move' && moveRequests.length === 1)
          return { error: { code: 'timeout', message: 'The move reply was lost.' } };
        return { result };
      }
      if (method === 'contact.search.local') return { result: await handleContactSearchLocal({ store: contacts, now }, args as ContactSearchLocalRequest) };
      return undefined;
    } catch (error) {
      return { error: { code: (error as { code?: string })?.code ?? 'bad_request', message: error instanceof Error ? error.message : String(error) } };
    }
  });
  await page.addInitScript(() => {
    const fixture = window as unknown as { __assetReservationsRpc(method: string, args: unknown): Promise<unknown> };
    Object.assign(window, { __connectionsFixture: (method: string, args: unknown) => fixture.__assetReservationsRpc(method, args) });
  });
  return {
    loanRequests,
    pickupRequests,
    deliverHeldPickup: () => change(pickupRequests[0]!),
    dateRequests,
    deliverHeldDate: () => change(dateRequests[0]!),
    restoreDate: () => loans.changeReturnDate({ action: 'asset.change_return_date', id: projector.id,
      loan_id: 'loan:projector-date', due_on: '2026-10-21', expected_due_on: '2026-10-23' }, now()),
    deliverHeldBlock: () => change(heldBlock!),
    deliverHeldLoan: () => change(loanRequests[0]!),
    changeProjector: () => work.writeAsset({ id: projector.id, name: 'Travel projector', serial_number: 'AV-99',
      source_id: projector.source_id, source }, now()),
    transferRequests, moveRequests, returnRequests,
    deliverHeldReturn: () => change(returnRequests[0]!),
    attachRemote: () => work.writeAsset({ id: 'return-remote', name: 'Remote', serial_number: 'RC-14',
      belongs_to: projector.id, source_id: projector.source_id, source }, now()),
    deliverHeldTransfer: () => change(transferRequests[0]!),
    correctRemote: () => work.writeAsset({ id: 'remote', source_id: projector.source_id, source, serial_number: 'RC-58' }, now()),
    releaseKitPart: () => loans.cancelReservation({ action: 'asset.reservation.cancel', ...kitPartBooking }),
    changeBooking: (reservation_id: string, dates?: YoursAssetReservationDates) => {
      const ref = { id: projector.id, reservation_id, expected_revision: 1 };
      if (dates) loans.editReservation({ action: 'asset.reservation.edit', ...ref, borrower_id: mira.contact_id!, ...dates }, now());
      else loans.cancelReservation({ action: 'asset.reservation.cancel', ...ref });
    },
    readProjectorLoans: () => loans.snapshot(work.readAsset(projector.id)!, dayAt(now())),
    bookSpare: () => loans.reserve({ action: 'asset.reserve', id: 'projector-spare', request_id: 'reserve:spare-competing',
      borrower_id: ana.contact_id!, ...moveDates }, now()),
    reserveProjector: (dates: YoursAssetReservationDates) => loans.reserve({
      action: 'asset.reserve', id: 'projector', request_id: 'reserve:projector-competing',
      borrower_id: mira.contact_id!, ...dates,
    }, now()),
    dispose: () => db.close(),
  };
};
