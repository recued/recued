import { RpcError, type HandlerSlice, type ServerRpcRegistry, type YoursCommand, type YoursReadRequest } from '@recued/contracts';
import type { WsClient } from '../ws-server.js';
import type { YoursService } from './yours-service.js';

const owner = (client: WsClient) => {
  if (!client.instance_id || client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'Yours requires a paired webclient.', 401);
  return { channel: 'user' as const, actor: 'user_self' as const, user_id: client.user_id ?? 'local',
    client_token_id: client.client_token_id ?? client.instance_id };
};
const errors = async <T>(fn: () => Promise<T>): Promise<T> => {
  try { return await fn(); }
  catch (error) { if (error instanceof RpcError) throw error; throw new RpcError('bad_request', error instanceof Error ? error.message : String(error), 400); }
};
type YoursRpcMethod = 'yours.read' | 'yours.context' | 'yours.change' | 'yours.today' | 'yours.delivery' | 'yours.agenda' | 'yours.learning'
  | 'yours.household_lists' | 'yours.sphere' | 'yours.spheres' | 'yours.writer.read' | 'yours.writer.preview' | 'yours.writer.change'
  | 'yours.asset.edit.review' | 'yours.asset.replace.review' | 'yours.asset.readings.history' | 'yours.asset.readings.review' | 'yours.asset.service.review'
  | 'yours.asset.service.appointments' | 'yours.asset.lending_block.review' | 'yours.asset.lending_pause.review' | 'yours.asset.loan_transfer.review' | 'yours.asset.kit_reservation.review'
  | 'yours.inventory.choices' | 'yours.inventory.list' | 'yours.inventory.read' | 'yours.inventory.start' | 'yours.inventory.mark' | 'yours.inventory.finish';
export const makeYoursHandlers = (service?: YoursService): HandlerSlice<ServerRpcRegistry, YoursRpcMethod, WsClient> | undefined => service ? {
  methods: ['yours.read', 'yours.context', 'yours.change', 'yours.today', 'yours.delivery', 'yours.agenda', 'yours.learning', 'yours.household_lists', 'yours.sphere', 'yours.spheres', 'yours.writer.read', 'yours.writer.preview', 'yours.writer.change', 'yours.asset.edit.review', 'yours.asset.replace.review',
    'yours.asset.readings.history', 'yours.asset.readings.review', 'yours.asset.service.review', 'yours.asset.service.appointments', 'yours.asset.lending_block.review', 'yours.asset.lending_pause.review', 'yours.asset.loan_transfer.review', 'yours.asset.kit_reservation.review',
    'yours.inventory.choices',
    'yours.inventory.list', 'yours.inventory.read', 'yours.inventory.start', 'yours.inventory.mark', 'yours.inventory.finish'],
  handlers: {
    'yours.delivery': async (_args, client) => { owner(client); return errors(async () => service.deliveryStatus()); },
    'yours.agenda': async (_args, client) => { owner(client); return errors(async () => service.agendaStatus()); },
    'yours.learning': async (_args, client) => { owner(client); return errors(() => service.learningStatus()); },
    'yours.household_lists': async (args, client) => { owner(client); return errors(() => service.householdLists(args)); },
    'yours.today': async (args, client) => { owner(client); return errors(() => service.today(args)); },
    'yours.read': async (args, client) => { const actor = owner(client); return errors(() => service.snapshot((args ?? {}) as YoursReadRequest, actor.user_id)); },
    'yours.context': async (args, client) => { owner(client); return errors(async () => service.context(args)); },
    'yours.inventory.choices': async (args, client) => { owner(client); return errors(async () => service.inventoryChoices(args)); },
    'yours.inventory.list': async (args, client) => { owner(client); return errors(async () => service.listInventory(args?.offset)); },
    'yours.inventory.read': async (args, client) => { owner(client); return errors(async () => service.readInventory(args?.id)); },
    'yours.inventory.start': async (args, client) => { owner(client); return errors(async () => service.startInventory(args)); },
    'yours.inventory.mark': async (args, client) => { owner(client); return errors(async () => service.markInventory(args)); },
    'yours.inventory.finish': async (args, client) => { owner(client); return errors(async () => service.finishInventory(args)); },
    'yours.asset.edit.review': async (args, client) => { const actor = owner(client); return errors(async () => service.reviewAssetEdit(args, actor.user_id)); },
    'yours.asset.replace.review': async (args, client) => { owner(client); return errors(async () => service.replacementReview(args)); },
    'yours.asset.service.review': async (args, client) => { owner(client); return errors(async () => service.serviceCorrectionReview(args)); },
    'yours.asset.lending_block.review': async (args, client) => { owner(client); return errors(async () => service.lendingBlockReview(args)); },
    'yours.asset.lending_pause.review': async (args, client) => { owner(client); return errors(async () => service.lendingPauseReview(args)); },
    'yours.asset.loan_transfer.review': async (args, client) => { const actor = owner(client); return errors(async () => service.loanTransferReview(args, actor.user_id)); },
    'yours.asset.kit_reservation.review': async (args, client) => { owner(client); return errors(async () => service.kitReservationReview(args)); },
    'yours.asset.service.appointments': async (args, client) => { owner(client); return errors(async () => service.serviceAppointmentChoices(args?.query ?? '')); },
    'yours.asset.readings.history': async (args, client) => { owner(client); return errors(async () => service.readingHistory(args)); },
    'yours.asset.readings.review': async (args, client) => { owner(client); return errors(async () => service.readingCorrectionReview(args)); },
    'yours.writer.read': async (args, client) => { owner(client); return errors(() => service.writerRead(args)); },
    'yours.writer.preview': async (args, client) => { owner(client); return errors(() => service.writerPreview(args)); },
    'yours.writer.change': async (args, client) => { const actor = owner(client); return errors(() => service.writerChange(args, actor)); },
    'yours.sphere': async (args, client) => { owner(client); return errors(async () => service.placement(args?.ref)); },
    'yours.spheres': async (args, client) => { owner(client); return errors(async () => {
      if (!Array.isArray(args?.refs) || args.refs.length > 500) throw new Error('Choose up to 500 records to place');
      return { placements: args.refs.map(ref => ({ ref, ...service.placement(ref) })) };
    }); },
    'yours.change': async (args, client) => {
      const actor = owner(client);
      // A cached loan form can submit on the same touch that chose a contact.
      if (args?.action === 'asset.lend' && !args.expected)
        throw new RpcError('resource_changed', 'Reload the webclient to review the borrower and equipment before lending.', 409);
      // The old full editor applied its class before submitting the facts.
      // Keep single-field actions, class management and pursuit review separate.
      if (args?.action === 'class.apply' || (args?.action === 'asset.update' && args.pursuit_end_revision === undefined
        && (args.confirm_retirement !== undefined || args.patch?.class_id !== undefined))) {
        throw new RpcError('resource_changed', 'Reload the webclient to review this asset before saving.', 409);
      }
      // A cached observation form has no field revision or retry identity. A pursuit's form sends the Progress it
      // showed (2026-12-27), which the service checks against the saved one.
      if (args?.action === 'asset.update' && (args.patch?.observations
        || (args.patch?.readings && (args.expected_progress === undefined || Object.keys(args.patch.readings).join() !== 'progress')))) {
        throw new RpcError('resource_changed', 'Reload the webclient to review this observation before saving.', 409);
      }
      // Older editors and Mute both sent an entire cached rule, sometimes with an unconditional confirmation.
      if ((args?.action === 'rule.save' && args.creating !== true) || (args?.action === 'rule.delete' && !args.expected_revision)) {
        throw new RpcError('resource_changed', 'Reload the webclient to review this rule before changing it.', 409);
      }
      if ((args?.action === 'goal.set' || args?.action === 'range.set') && !args.expected) {
        throw new RpcError('resource_changed', 'Reload the webclient to review the reading before changing a goal or range.', 409);
      }
      // Older webclients sent a whole cached occasion even to mute a single reminder.
      // Local Chat commands are composed from the live record inside the server.
      if ((args?.action === 'occasion.save' && args.occasion?.id !== undefined && !args.expected_revision)
        || (args?.action === 'occasion.next' && !args.expected_last_on)) {
        throw new RpcError('resource_changed', 'Reload the webclient to review this occasion before changing it.', 409);
      }
      return errors(() => service.command(args as YoursCommand, actor, 'webclient'));
    },
  },
} : undefined;
