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
  serviceAppointment?: boolean; availability?: boolean; transfer?: boolean; move?: boolean; kit?: boolean;
} = {}) => {
  const now = () => Date.parse('2026-10-17T12:00Z');
  const yesterday = now() - 86_400_000;
  const dayAt = (at: number) => assetDateAt(at, 'UTC');
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  const source = { kind: 'owner', ref: 'browser-fixture' } as const;
  work.registerSource({ id: 'recued.asset', top_tier_kind: 'asset', source_kind: 'builtin', source_label: 'Recued', write_capable: true });
  const projector = work.writeAsset({ id: 'projector', name: 'Projector', source_id: 'recued.asset', source }, options.transfer ? yesterday : now());
  const kitPartBooking = { id: 'projector-case', reservation_id: 'reserve:projector-case', expected_revision: 1 };
  if (options.kit) {
    work.writeAsset({ id: kitPartBooking.id, name: 'Travel case', belongs_to: projector.id, source_id: 'recued.asset', source }, now());
  }
  const checks = options.kit ? createAssetContentsCheckStore(db, work) : undefined;
  const contacts = createContactStore(db);
  const ana = contacts.upsertManual({ email: 'ana@example.test', name: 'Ana' });
  const mira = contacts.upsertManual({ email: 'mira@example.test', name: 'Mira' });
  const loans = createAssetLoanStore(db, work, id => {
    const contact = contacts.getByContactIdResolved(id);
    return contact ? { contact_id: contact.contact_id ?? contact.email, name: contact.name ?? contact.email } : null;
  }, dayAt, checks);
  if (options.kit) loans.reserve({ action: 'asset.reserve', id: kitPartBooking.id, request_id: kitPartBooking.reservation_id,
    borrower_id: mira.contact_id!, pickup_on: '2026-10-17', due_on: '2026-10-18' }, now());
  if (options.serviceAppointment) loans.reserve({ action: 'asset.reserve', id: 'projector', request_id: 'reserve:projector-before-service',
    borrower_id: ana.contact_id!, pickup_on: '2026-10-17', due_on: '2026-10-18' }, now());
  const transferRequests: YoursAssetLoanTransfer[] = [];
  const moveRequests: YoursAssetReservationMove[] = [];
  let dropKitSaveReply = options.kit;
  if (options.transfer) {
    loans.lend({ action: 'asset.lend', id: projector.id, request_id: 'loan:projector-outgoing',
      borrower_id: ana.contact_id!, due_on: '2026-10-16' }, source, yesterday);
    loans.reserve({ action: 'asset.reserve', id: projector.id, request_id: 'reserve:projector-incoming',
      borrower_id: mira.contact_id!, pickup_on: '2026-10-17', due_on: '2026-10-20' }, yesterday);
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
      assets, related_assets: options.kit && request.asset_id ? work.listAssetChildren(asset.id) : [], total_assets: assets.length,
      ...(withAvailability ? { asset_lending_availability: { today, ...(dates ? { search: { dates, entries,
        counts: { available: entries.filter(entry => entry.status === 'available').length,
          due_back: entries.filter(entry => entry.status === 'due_back').length,
          blocked: entries.filter(entry => entry.status === 'blocked').length },
      } } : {}) } } : {}),
      ...(request.asset_id === asset.id ? { asset_loans: loans.snapshot(asset, dayAt(now())) } : {}),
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
      case 'asset.lending_block.save':
        loans.saveBlock(input, now());
        return { id: input.asset_id, message: 'Lending dates blocked.' };
      case 'asset.lending_block.clear':
        loans.clearBlock(input);
        return { id: input.asset_id, message: 'Blocked dates cleared.' };
      case 'asset.reserve': loans.reserve(input, now()); break;
      case 'asset.reservation.edit': loans.editReservation(input, now()); break;
      case 'asset.reservation.cancel': loans.cancelReservation(input); break;
      case 'asset.reservation.checkout': loans.checkoutReservation(input, source, now()); break;
      case 'asset.return_with_check': loans.recordCheckedReturn(input, source, now()); break;
      case 'asset.reservation.transfer': {
        transferRequests.push(input);
        loans.transferReservation(input, source, now());
        return { id: input.id, message: 'Loan transferred.' };
      }
      case 'asset.reservation.move': {
        loans.moveReservation(input, now());
        moveRequests.push(input);
        return { id: input.target_asset_id, message: 'Reservation moved.' };
      }
      default: throw new Error('Unexpected asset reservation command.');
    }
    return { id: input.id, message: 'Saved.' };
  };
  await page.exposeFunction('__assetReservationsRpc', async (method: string, args: unknown) => {
    try {
      if (method === 'yours.read') return { result: snapshot((args ?? {}) as YoursReadRequest) };
      if (method === 'yours.asset.lending_block.review') return { result: loans.reviewBlock(args as YoursAssetLendingBlockReviewRequest, now()) };
      if (method === 'yours.asset.loan_transfer.review') return { result: loans.reviewTransfer(args as YoursAssetLoanTransferReviewRequest, now()) };
      if (method === 'yours.asset.kit_reservation.review') return { result: loans.reviewKitReservation(args as YoursKitReservationReviewRequest, now()) };
      if (method === 'yours.change') {
        const input = args as YoursCommand;
        const result = change(input);
        if (dropKitSaveReply && input.action === 'asset.reserve' && input.kit_review_revision) {
          dropKitSaveReply = false;
          return { error: { code: 'timeout', message: 'The reservation reply was lost.' } };
        }
        if (options.transfer && input.action === 'asset.reservation.transfer' && transferRequests.length === 1)
          return { error: { code: 'timeout', message: 'The transfer reply was lost.' } };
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
    transferRequests, moveRequests,
    releaseKitPart: () => loans.cancelReservation({ action: 'asset.reservation.cancel', ...kitPartBooking }),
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
