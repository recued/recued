/** Telegram is an alternate surface for the SAME material review. It may
 * offer decision buttons only when the complete review fits the live adapter. */
import { isPreapprovalEmailFile, MAIL_SOURCE_LABEL, preapprovalAsksOneEmail, preapprovalDetail, PREAPPROVAL_NEXT_RUN_ONLY, PREAPPROVAL_RISK_WORDS,
  preapprovalRunComesAnyway, preapprovalShown, preapprovalTitle, preapprovalUncoveredName, RpcError, type PreapprovalReview } from '@recued/contracts';
import type { NotificationBlock } from '@recued/notification';
import { createTelegramTransport, telegramMessageFits, type TelegramTransportOptions } from '@recued/transport';
import { createRemoteCredentialResolver } from './composition/bin/wire-remote-channel.js';
import { resolveTelegramRecipient } from './composition/bin/wire-telegram-channel.js';
import type { ConnectionStoreSqlite } from './storage/connection-store.js';
import type { KeyManager } from './key-manager.js';
import type { PreapprovalRepository } from './storage/preapproval-repository.js';

/** The question as a person reads it on a phone: what is asked, when, by whom, and each action's values, an email as an
 *  email. What no person can read (an operation's name, a connection's number, the values as they are sent, checksums) is
 *  folded under it, never dropped (D-270). An email's text stands under every line Recued wrote about it, so none of its
 *  words can pass for one. */
export const formatPreapprovalTelegramReview = (
  review: PreapprovalReview,
): { title: string; text: string; folded: string } | null => {
  const at = (value: number) => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZone: review.time_zone, timeZoneName: 'short' }).format(new Date(value));
  const selected = new Set(review.selected_member_ids);
  const calls = review.members.filter(member => selected.has(member.member_id));
  // Resource snapshots are paired owner material. A remote review that omits
  // them cannot offer decision buttons; use the existing link-only delivery.
  if (calls.some(call => call.resource_review)) return null;
  const actions = calls.filter(call => !call.parent_member_id);
  const email = preapprovalAsksOneEmail(review);
  const author = review.requested_through;
  const { kind } = review.activation;
  const lines = [
    ...(review.scheduled_for !== null ? [`When: ${at(review.scheduled_for)}`]
      : kind === 'mail_undo_send' ? [] : [`When: once, ${kind === 'next_trigger' ? 'the next time it is triggered' : 'at its next run'} after your yes`]),
    `Answer by: ${at(review.decision_deadline)}`,
    `${email ? 'Not sent' : 'Not started'} by ${at(review.dispatch_deadline)}: it ${email ? 'does not go out' : 'does not run'}.`,
    `Asked for by: ${[author.display_name, author.credential_label].filter(Boolean).join(' · ')}`,
    ...(preapprovalRunComesAnyway(kind) ? [PREAPPROVAL_NEXT_RUN_ONLY] : []),
    ...review.interaction_notes,
  ];
  const technical = ['Technical details',
    ...(author.contract_id && author.contract_id !== author.display_name ? [`Contract: ${author.contract_id}`] : [])];
  const line = (name: string, value: string): string => `${name}: ${value}`;
  let number = 0;
  for (const call of calls) {
    const { rows, folded, source } = preapprovalShown(review, call);
    technical.push(...(calls.length > 1 ? ['', call.label] : []), line('Operation', call.op_id),
      ...(call.account_id ? [line('Account', call.account_id)] : []),
      ...(call.connection_id ? [line('Connection', call.connection_id)] : []),
      ...(Object.keys(folded).length ? [line('Other values', JSON.stringify(folded))] : []),
      ...(source === undefined ? [] : [line(MAIL_SOURCE_LABEL, source)]),
      ...(Object.keys(call.output).length ? [line('Output', JSON.stringify(call.output))] : []),
      ...call.resources.map(resource => `Read: ${resource.key}; version ${resource.revision}; ${resource.content_hash}`));
    // Told with its email.
    if (isPreapprovalEmailFile(review, call)) continue;
    const detail = preapprovalDetail(call);
    lines.push('', ...(email && call === actions[0] ? [] : [`${++number}. ${call.label}${call.parent_member_id ? ' (needed by the action above)' : ''}`]),
      ...(detail !== undefined ? [detail] : []),
      ...(call.risk === 'destructive' || call.risk === 'admin' ? [PREAPPROVAL_RISK_WORDS[call.risk]] : []),
      ...(call.conditional ? ['Runs only when the condition you saw is true.'] : []),
      ...rows.filter(([name]) => name !== 'Message').map(([name, value]) => line(name, value)),
      ...calls.filter(file => file.parent_member_id === call.member_id && isPreapprovalEmailFile(review, file))
        .map(file => `- ${line(file.label, file.detail)}`),
      ...rows.filter(([name]) => name === 'Message').map(([name, value]) => line(name, value)));
  }
  if (review.coverage === 'partial') {
    lines.push('', 'This does not cover everything. If these need your yes, they ask when their turn comes:',
      ...review.uncovered.map(call => `- ${preapprovalUncoveredName(call.op_id)}`),
      ...review.members.filter(member => !selected.has(member.member_id)).map(member => `- ${member.label}`));
    // Why, as it is told to the AI that prepared it.
    technical.push('', 'Not covered:', ...review.uncovered.map(call => `- ${call.op_id ?? 'unknown'}: ${call.reason}`),
      ...review.members.filter(member => !selected.has(member.member_id))
        .map(member => `- ${member.op_id}: ${member.reason ?? 'not chosen'}`));
  }
  const message = { title: preapprovalTitle(review), text: lines.join('\n'), folded: technical.join('\n') };
  return telegramMessageFits(message) ? message : null;
};

export const createPreapprovalTelegramDelivery = (deps: {
  repository: PreapprovalRepository;
  connectionStore: ConnectionStoreSqlite;
  block: Pick<NotificationBlock, 'getNotificationSettings'>;
  keys?: KeyManager;
  reviewLink(proposalId: string): string | null;
  /** Actual HTTP seam only; tests can record the real transport's requests. */
  transportOptions?: TelegramTransportOptions;
}) => {
  const transport = createTelegramTransport(deps.transportOptions);
  const resolveCredential = createRemoteCredentialResolver({ connectionStore: deps.connectionStore,
    vendor: 'telegram', resolveRecipient: resolveTelegramRecipient, ...(deps.keys ? { keys: deps.keys } : {}) });
  return {
    async deliver(proposalId: string): Promise<'disabled' | 'review' | 'link' | 'terminal'> {
      if (!(await deps.block.getNotificationSettings()).telegram.approval) return 'disabled';
      const credential = await resolveCredential();
      if (!credential?.expected_sender) return 'disabled';
      const prompt = deps.repository.reservePrompt(proposalId);
      if (!prompt) return 'terminal';
      const review = await deps.repository.reviewTelegram(proposalId, 'telegram', credential.expected_sender);
      const prior = deps.repository.listDeliveries(proposalId).find(delivery =>
        delivery.proposal_revision === prompt.proposal_revision && delivery.review_digest === prompt.review_digest
        && delivery.connection_id === 'telegram' && delivery.owner_sender === credential.expected_sender
        && delivery.conversation_id === credential.recipient);
      if (prior) return 'review';
      const priorLink = deps.repository.listReviewLinks(proposalId).find(delivery =>
        delivery.proposal_revision === prompt.proposal_revision && delivery.review_digest === prompt.review_digest
        && delivery.connection_id === 'telegram' && delivery.owner_sender === credential.expected_sender
        && delivery.conversation_id === credential.recipient);
      if (priorLink) return 'link';
      const message = formatPreapprovalTelegramReview(review);
      if (!message) {
        const link = deps.reviewLink(proposalId);
        const sent = await transport.send({ recipient: credential.recipient, token: credential.token,
          title: 'An action waits for your yes', text: 'It does not fit here. Open it in Recued to read it and answer.',
          ...(link ? { link_url: link } : {}) });
        if (!sent.ok || !sent.vendor_message_id) throw new RpcError('preapproval_unresolved', 'The review link could not be delivered.', 503);
        deps.repository.recordReviewLink(prompt, { connection_id: 'telegram', owner_sender: credential.expected_sender,
          conversation_id: credential.recipient, vendor_message_id: sent.vendor_message_id });
        return 'link';
      }
      const sent = await transport.sendPrompt({ ...message, recipient: credential.recipient, token: credential.token,
        correlation_id: prompt.ask_id, options: [
          { id: 'approve', label: 'Approve once' }, { id: 'deny', label: 'Decline' },
        ] });
      if (!sent.ok || !sent.vendor_message_id) throw new RpcError('preapproval_unresolved', 'The full review could not be delivered.', 503);
      try {
        deps.repository.recordDelivery(prompt, { connection_id: 'telegram', owner_sender: credential.expected_sender,
          conversation_id: credential.recipient, vendor_message_id: sent.vendor_message_id });
      } catch (error) {
        // The owner/selection may change while sendMessage is in flight.
        // Unticketed buttons cannot approve; retire the visible copy too.
        await transport.closePrompt({ recipient: credential.recipient, token: credential.token,
          vendor_message_id: sent.vendor_message_id, text: 'This has changed since. Open it in Recued to read it as it is now.' });
        throw error;
      }
      return 'review';
    },
    async close(proposalId: string): Promise<void> {
      const credential = await resolveCredential();
      if (!credential?.expected_sender) return;
      const prompts = deps.repository.listPrompts(proposalId);
      for (const delivery of deps.repository.listDeliveries(proposalId)) {
        if (delivery.connection_id !== 'telegram' || delivery.owner_sender !== credential.expected_sender
          || delivery.conversation_id !== credential.recipient) continue;
        const prompt = prompts.find(item => item.proposal_revision === delivery.proposal_revision && item.review_digest === delivery.review_digest);
        if (!prompt || deps.repository.projectPrompt(prompt.ask_id, { proposal_id: proposalId,
          proposal_revision: prompt.proposal_revision, review_digest: prompt.review_digest }).kind === 'pending') continue;
        const result = await transport.closePrompt({ recipient: credential.recipient, token: credential.token,
          vendor_message_id: delivery.vendor_message_id, text: 'This no longer waits for an answer. Recued shows what became of it.' });
        if (!result.ok) throw new RpcError('preapproval_unresolved', 'The remote review could not be closed.', 503);
      }
    },
  };
};
