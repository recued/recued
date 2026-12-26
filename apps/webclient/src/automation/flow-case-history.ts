import {
  aiAutomationActionWords, aiAutomationAskRows, aiAutomationPresetsRow,
  type AutomationCaseEvent, type AutomationHistoryPage,
} from '@recued/contracts';
import { aiCaseFacts } from '../chat/ai-automation-case-bar.js';
import { serializeChatSessionAddress } from '../shell/route.js';
import { when, words, type Flow, type FlowLink, type FlowStep } from './flow-model.js';

const milestones: Record<string, string> = {
  resolved: 'Resolved', escalated: 'Handed over to you', lead: 'Qualified as a lead', no_answer: 'Closed without a reply',
  follow_up_unsent: 'Follow-up was not sent', errand_paid: 'Paid', errand_kept: 'Kept', errand_cancelled: 'Cancelled',
  repair_reported: 'Repair reported', repair_contractor_asked: 'Contractor contacted', repair_done: 'Repair done',
  rent_reminded: 'Rent reminder sent',
};

const approvals = { label: 'Open Approvals', href: '#approvals' };

const eventStep = (event: AutomationCaseEvent, page: AutomationHistoryPage, links: FlowLink[]): FlowStep => {
  const { at, kind } = event;
  if (kind === 'milestone') return {
    at, title: Object.hasOwn(milestones, event.name) ? milestones[event.name]! : words(event.name),
    text: event.unconfirmed ? 'Closed without confirmation.' : 'Latest record of this milestone.',
    tone: 'done', links,
  };
  if (!('action' in event)) return {
    at, title: kind === 'mail' ? 'Email received' : kind === 'owner_comment' ? 'Your reply recorded' : 'Message received',
    text: 'Added to this case.', tone: 'done', links,
  };
  const { action } = event;
  const { what, became } = aiAutomationActionWords(action);
  const later = kind === 'action' && action.settled_at !== undefined && action.settled_at > at && action.outcome !== undefined;
  const presets = action.grid && aiAutomationPresetsRow(action.grid);
  const waiting = page.current.waiting?.find(row => row.hold_run_id === action.hold_run_id);
  const timed = action.outcome === 'went' || waiting !== undefined || action.grid?.notify_first !== undefined;
  const asked = action.decision === 'ask';
  const pending = asked && !action.outcome;
  const stopped = action.decision === 'refuse' || ['denied', 'refused', 'failed', 'expired', 'withdrawn'].includes(action.outcome ?? '');
  const status = later ? asked ? timed ? 'Held for notice' : 'Asked for approval' : 'Action started'
    : waiting ? waiting.state === 'going' ? 'Going now' : 'Waiting for its time'
    : !action.outcome && action.decision === 'run' ? 'Allowed to run. No outcome recorded.' : became;
  return {
    role: 'decision', title: what, at, text: status, tone: later ? 'done' : stopped ? 'stop' : pending ? 'waiting' : 'done',
    tag: later ? 'Decision' : kind === 'outcome' ? 'Result' : pending ? 'Waiting' : 'Action',
    facts: action.grid ? [...aiAutomationAskRows(action.grid, { inCase: true }), ...(presets ? [presets] : [])].map(row => `${row.label} · ${row.value}`)
      : ['The original grid decision is unavailable.'],
    links: pending && !timed ? [approvals, ...links] : links,
  };
};

export const caseFlow = (page: AutomationHistoryPage): Flow => {
  const { current, pending } = page;
  const { life, timer_at, waiting, chat_session_id } = current;
  const links = chat_session_id ? [{ href: serializeChatSessionAddress({ sessionId: chat_session_id }), label: 'Open case in Chat' }] : [];
  const steps = [...page.events].reverse().map(event => eventStep(event, page, links));
  if (!page.next_cursor) steps.unshift({ title: 'Case opened', at: current.created_at, tone: 'done',
    text: 'Recued started tracking this case.', links });
  const facts = [aiCaseFacts(current)];
  const held = pending > 0 || !!waiting?.length;
  if (pending) facts.push(`${pending} ${pending === 1 ? 'action needs' : 'actions need'} your approval.`);
  for (const item of waiting ?? []) facts.push(item.state === 'going' ? 'An action is going ahead now.'
    : item.goes_at === undefined ? 'Waiting for the notice to go out.' : `Due at ${when(item.goes_at)} unless you stop it.`);
  if (timer_at !== undefined) facts.push(`Next case check · ${when(timer_at)}`);
  const title = life.closed ? 'Case closed' : life.handed_over ? 'With you' : pending ? 'Waiting for your approval'
    : waiting?.length ? 'Timed action' : 'Current position';
  const next = life.closed ? 'No further step is scheduled for this case.'
    : life.handed_over ? 'You are handling this case. Open it to continue.'
    : pending ? 'Review the request before this action can continue.'
    : waiting?.length ? facts[1]! : facts[0]!;
  steps.push({ title, text: next, tag: 'Now', tone: life.closed ? 'done' : held || life.handed_over ? 'waiting' : 'next',
    facts: facts.filter(text => text !== next), links: [...(pending ? [approvals] : []), ...links,
      ...(waiting?.length ? [{ label: 'Review timed actions', href: '#today/stream' }] : [])] });
  return { title: 'Case history', note: aiCaseFacts(current), steps, warnings: [] };
};
