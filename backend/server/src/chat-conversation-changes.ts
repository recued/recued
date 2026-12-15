import { RpcError, type ChatPlanRecord, type ChatSessionChange, type ChatSessionChangeCursor,
  type ChatSessionChangesResult } from '@recued/contracts';
import { reviewedLocalMutationKind } from './storage/ordinary-local-mutation-receipts.js';

const PAGE_SIZE = 30;

export const parseConversationChangesCursor = (input: unknown): ChatSessionChangeCursor | undefined => {
  if (input === undefined) return undefined;
  const cursor = input as Partial<ChatSessionChangeCursor> | null;
  if (!cursor || typeof cursor.at !== 'number' || !Number.isFinite(cursor.at) || cursor.at < 0
    || typeof cursor.id !== 'string' || !cursor.id || cursor.id.length > 1024) {
    throw new RpcError('bad_request', 'Choose a valid page of conversation changes.', 400);
  }
  return { at: cursor.at, id: cursor.id };
};

const planState = ({ plan, execution }: ChatPlanRecord): ChatSessionChange['state'] => {
  switch (execution?.status) {
    case 'completed': return execution.local_receipt ? 'confirmed' : 'unconfirmed';
    case 'unknown': return 'unconfirmed';
    case 'running': return 'running';
    case 'held': return execution.hold_kind === 'approval' ? 'awaiting_approval' : 'waiting';
    case 'failed': return 'failed';
  }
  return plan.status === 'proposed' ? 'awaiting_approval' : plan.status;
};

const changeForPlan = (record: ChatPlanRecord): ChatSessionChange | undefined => {
  const { plan, execution, message_id } = record;
  const receipt = execution?.status === 'completed' ? execution.local_receipt : undefined;
  const kind = receipt?.kind ?? (plan.resource_review && reviewedLocalMutationKind(plan.resource_review));
  if (!kind) return undefined;
  const resources = plan.resource_review?.resources ?? [];
  const label = resources.length > 1 ? `${resources.length} records` : resources[0]?.label?.trim().slice(0, 160);
  return {
    target: { kind: 'plan', id: plan.plan_id, ...(message_id ? { message_id } : {}) },
    kind, state: planState(record), at: plan.created_at,
    ...(label ? { label } : {}),
    ...(receipt ? { committed_at: receipt.committed_at } : {}),
  };
};

const compare = (left: ChatSessionChangeCursor, right: ChatSessionChangeCursor): number =>
  right.at - left.at || (left.id < right.id ? 1 : left.id > right.id ? -1 : 0);

export const conversationChangesPage = (
  session_id: string, plans: readonly ChatPlanRecord[], calls: readonly ChatSessionChange[], before?: ChatSessionChangeCursor,
): ChatSessionChangesResult => {
  const changes = [...calls];
  for (const plan of plans) {
    if (plan.plan.session_id !== session_id) continue;
    const change = changeForPlan(plan);
    if (change) changes.push(change);
  }
  const page = changes.map(change => ({ change, cursor: { at: change.at, id: `${change.target.kind}:${change.target.id}` } }))
    .filter(row => before === undefined || compare(row.cursor, before) > 0)
    .sort((left, right) => compare(left.cursor, right.cursor))
    .slice(0, PAGE_SIZE + 1);
  return { session_id, changes: page.slice(0, PAGE_SIZE).map(row => row.change),
    ...(page.length > PAGE_SIZE ? { next: page[PAGE_SIZE - 1]!.cursor } : {}) };
};
