/** D-410 slice 12c — errands on the owner's commitments (§7.5, ruling 30): the bill or renewal an errand case is about,
 *  as its commitment holds it, and the owner's ask about it. Recued pays no bill and cancels no subscription, and the
 *  Bills and Subscriptions packs promise it never will: the case asks the owner, never a company. */
import { aiAutomationInvoiceDayWords } from './ai-automation-invoice.js';
import {
  AI_AUTOMATION_ERRAND_ANSWERS, aiAutomationErrandOf, isAiAutomationErrandKind, type AiAutomationErrandAnswer,
  type AiAutomationErrandKind,
} from './ai-automation-playbook.js';

/** An errand case's key, as its row keeps it: the case's own id (`errand:case_…`), never a thread's (a thread's key is a
 *  hash), an invoice's case's nor an order's. */
export const aiAutomationErrandCaseKey = (case_id: string): string => `errand:${case_id}`;
/** Whether a case's key is still its own: it has not yet taken the thread of the email its commitment was read from. */
export const isAiAutomationErrandCaseKey = (thread_key: string): boolean => thread_key.startsWith('errand:');

/** An errand as its commitment holds it now, read fresh each time its case asks. */
export interface AiAutomationErrandFacts {
  readonly commitment_key: string;
  readonly kind: AiAutomationErrandKind;
  /** The commitment's own words, as its pack wrote them ("Pay Thames Water invoice 4471 (84.20 GBP)"). */
  readonly statement: string;
  /** Its date, a calendar day (`YYYY-MM-DD`): a bill's due date, a renewal's. */
  readonly due_on: string;
}

/** The kind of an errand's ask, whose handler is wired at every boot, so one raised before a restart is answered
 *  after. */
export const AI_AUTOMATION_ERRAND_ASK_KIND = 'ai_automation.errand';

/** Its answers, by its kind (ruling 30): Keep it or Cancel it; Paid or Not yet. */
export const AI_AUTOMATION_ERRAND_ASK_OPTIONS: Readonly<Record<
  AiAutomationErrandKind, ReadonlyArray<{ readonly id: AiAutomationErrandAnswer; readonly label: string }>
>> = {
  renewal: [{ id: 'keep', label: 'Keep it' }, { id: 'cancel', label: 'Cancel it' }],
  bill: [{ id: 'paid', label: 'Paid' }, { id: 'not_yet', label: 'Not yet' }],
};

/** Whether an answer is one the ask of its kind offers. */
export const aiAutomationErrandAnswerFits = (
  kind: AiAutomationErrandKind, answer: unknown,
): answer is AiAutomationErrandAnswer => (AI_AUTOMATION_ERRAND_ANSWERS[kind] as readonly unknown[]).includes(answer);

/** What an errand's ask carries back to its handler: the case, the errand it asked about, and which of the case's asks
 *  it was (`asks` as it went), so an answer to an earlier one moves nothing. */
export interface AiAutomationErrandAskPayload {
  readonly case_id: string;
  readonly commitment_key: string;
  readonly kind: AiAutomationErrandKind;
  readonly asked: number;
}

export const parseAiAutomationErrandAskPayload = (value: unknown): AiAutomationErrandAskPayload | null => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.case_id !== 'string' || raw.case_id.trim() === '' || aiAutomationErrandOf(raw.commitment_key) === null
    || !isAiAutomationErrandKind(raw.kind) || typeof raw.asked !== 'number' || !Number.isSafeInteger(raw.asked) || raw.asked < 1) {
    return null;
  }
  return { case_id: raw.case_id, commitment_key: raw.commitment_key as string, kind: raw.kind, asked: raw.asked };
};

/** Its commitment's words without a full stop of their own, so the ask can end them. */
const statementOf = (statement: string): string => statement.trim().replace(/[.\s]+$/u, '');

/** An errand's ask as the owner reads it: the question, then its commitment's own words and its date ("Decide whether
 *  to keep Netflix Premium (15.99 GBP) before it renews on 20 December 2026."). */
export const aiAutomationErrandAskMessage = (
  facts: Pick<AiAutomationErrandFacts, 'kind' | 'statement' | 'due_on'>,
): { readonly title: string; readonly text: string } => {
  const day = aiAutomationInvoiceDayWords(facts.due_on);
  const statement = statementOf(facts.statement);
  return facts.kind === 'renewal'
    ? { title: 'Keep it, or cancel it?', text: day === undefined ? `${statement}.` : `${statement} on ${day}.` }
    : { title: 'Did you pay this bill?', text: day === undefined ? `${statement}.` : `${statement}: it was due ${day}.` };
};

/** The owner's notice about an errand case that surfaced (§7.1): its commitment's words, and why it needs them; handed
 *  over, that the case is theirs now. An errand whose commitment could not be read is named by its case alone. */
export const aiAutomationErrandNotice = (
  facts: Pick<AiAutomationErrandFacts, 'statement'> | undefined, because: string, handed_over: boolean,
): { readonly title: string; readonly text: string } => ({
  title: 'AI automation: an errand needs you',
  text: `${facts === undefined ? 'An errand' : `"${statementOf(facts.statement)}"`} needs you: ${because}.`
    + (handed_over ? ' The case is yours now: the automation asks you nothing more about it until you hand it back.' : ''),
});
