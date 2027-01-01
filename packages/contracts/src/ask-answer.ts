/** 2026-12-26 — what an answer to an ask means, and which answers take a second click (the owner: one rule everywhere).
 *
 *  One click for a plain yes, just this once. A second one where a wrong click would last: an answer that allows more
 *  than this one time, a thing that cannot be undone, a change to account settings or access.
 *
 *  Until then every place had a rule of its own. The Bridge and the Approvals page asked again after each yes, and the
 *  list behind the bell after none, not even for what cannot be undone. The broadest answers of all ("Never ask for this
 *  op again", "Always, for this recipe", "Don’t ask about browser actions in this chat") took one click everywhere: a yes
 *  was known by words such as "allow", and these have none.
 *
 *  ⛔ It catches a slip and protects nothing else: the server decides what an answer may do. An email's reply takes one
 *  step: it is typed, in the answer's own words. A chat app sends a tap as it is made, so there the server asks
 *  (`submitAnswer`, of the notification block).
 *
 *  Pure: no I/O, no clock. */

import { UPDATE_APPROVALS_ASK_AGAIN, UPDATE_APPROVALS_KEEP } from './approval-ahead.js';
import {
  BROWSER_PASS_ALWAYS_OPTION_ID, BROWSER_PASS_JOB_OPTION_ID, BROWSER_PASS_REQUEST_OPTION_ID, BROWSER_PASS_SESSION_OPTION_ID,
  UPLOAD_ANY_OPTION, UPLOAD_FOLDER_OPTION, UPLOAD_JOB_OPTION,
} from './browser-pass.js';
import { BROWSER_SECRET_ALWAYS_OPTION, BROWSER_SECRET_OFFER_OPTION } from './browser-secret.js';
import { CHAIN_RULE_OPTION_ID } from './chain-rule.js';
import { KIND_GRANT_OPTION_ID } from './kind-session-grant.js';
import { RUN_QUESTION_ALWAYS } from './run-question.js';
import { TRIGGER_PREAPPROVAL_OPTION_ID } from './trigger-preapproval.js';

/** "Allow this session": exactly this call again, for the rest of the conversation. */
export const ALLOW_SESSION_OPTION_ID = 'allow_session';
/** The two answers that change what an operation asks from now on. */
export const NEVER_ASK_OPERATION_OPTION_ID = 'approve_never_ask_op';
export const RELAX_OPERATION_TO_ASK_OPTION_ID = 'approve_relax_to_ask';

/** The answers that allow more than this one time. ⛔ A closed list, by id and never by an answer's words. The composer of
 *  a held call's answers does not compile with an id that is neither here nor a plain yes or no. */
export const LASTING_ANSWER_IDS = [
  ALLOW_SESSION_OPTION_ID,
  NEVER_ASK_OPERATION_OPTION_ID,
  RELAX_OPERATION_TO_ASK_OPTION_ID,
  BROWSER_PASS_SESSION_OPTION_ID,
  BROWSER_PASS_ALWAYS_OPTION_ID,
  BROWSER_PASS_REQUEST_OPTION_ID,
  BROWSER_PASS_JOB_OPTION_ID,
  UPLOAD_JOB_OPTION,
  UPLOAD_FOLDER_OPTION,
  UPLOAD_ANY_OPTION,
  BROWSER_SECRET_ALWAYS_OPTION,
  CHAIN_RULE_OPTION_ID,
  KIND_GRANT_OPTION_ID,
  TRIGGER_PREAPPROVAL_OPTION_ID,
  RUN_QUESTION_ALWAYS,
] as const;
export type LastingAnswerId = (typeof LASTING_ANSWER_IDS)[number];

/** What an ask is read from here: the fields every surface has. */
export interface AnswerableAsk {
  readonly title?: string;
  readonly text: string;
  readonly options: ReadonlyArray<{ readonly id: string }>;
}
export interface AskAnswer {
  readonly id: string;
  readonly label: string;
}

/** ⛔ "Keep letting it run", after an update, has an id other asks use for a harmless answer ("Keep it", of a renewal):
 *  it counts beside "Ask me again" only. */
const allowsMoreThanOnce = (ask: Pick<AnswerableAsk, 'options'>, id: string): boolean =>
  (LASTING_ANSWER_IDS as readonly string[]).includes(id)
  || (id === UPDATE_APPROVALS_KEEP && ask.options.some((option) => option.id === UPDATE_APPROVALS_ASK_AGAIN));

export type AskOptionIntent = 'approve' | 'reject' | 'neutral';

/** Whether an answer reads as a yes or a no. An ask's options may be anybody's words, a peer's or a recipe's. */
export const askOptionIntent = (option: AskAnswer): AskOptionIntent => {
  if (option.id === BROWSER_SECRET_OFFER_OPTION) return 'approve';
  const value = `${option.id} ${option.label}`.toLocaleLowerCase();
  // D-410 slice 10, part 3 — a held batch's Release lets every call in it go: an approving answer, confirmed as one.
  // Its Hold lets none go and refuses none: neither.
  if (/\b(approve|allow|accept|send|confirm|yes|release)\b/.test(value)) return 'approve';
  if (/\b(deny|reject|decline|discard|cancel|no)\b/.test(value)) return 'reject';
  return 'neutral';
};

/** What a held action's title ends with, after the recipe's or the operation's own name, where its kind changes the
 *  decision. Written by the composer and read here. */
export const ASK_TITLE_CANNOT_BE_UNDONE = ' — cannot be undone';
/** The same level, of an action whose name does not say that it deletes (`nameSaysItDeletes`): a paused campaign can go on. */
export const ASK_TITLE_NOT_ALWAYS_UNDONE = ' — can’t always be undone';
export const ASK_TITLE_CHANGES_ACCESS = ' — changes account settings or access';

/** Why a held action waited: line 2 of a generated ask (`buildPreflightAsk`): *"Write actions change your data in Recued,
 *  so Recued held it for you."* → *"Write actions change your data in Recued."* It is the composer's own clause: a card
 *  that worded it by itself told owners a booking on their own calendar changed something outside Recued (2026-10-07).
 *
 *  ⚠ LINE 2 ONLY, and only under a generated opening. `Reason:` is interpolated into the body raw and lands later, so a
 *  search anywhere would let a reason supply the sentence the owner reads as Recued's. */
export const askConsequence = (text: string): string | null => {
  const lines = text.split(/\r?\n/);
  if (!/^(?:Recipe .+ wants to run |An AI agent wants to run |".+" is waiting for your approval)/.test(lines[0]?.trim() ?? '')) {
    return null;
  }
  const held = (lines[1] ?? '').trim().match(/^(.+), so Recued held (?:it|them) for you\.$/);
  return held === null ? null : `${held[1]!}.`;
};

/** The kind of a held action whose approval has lasting effects, as its ask states it: at the end of its title (an older
 *  server: "Approve mail-send (destructive)"), or on its second line, for a title that names nothing. Nothing for a
 *  write, or an ask that states no kind. */
const statedRisk = (ask: AnswerableAsk): keyof typeof RISK_SAID | undefined => {
  const title = ask.title?.trimEnd() ?? '';
  if (title.endsWith(ASK_TITLE_CANNOT_BE_UNDONE) || /\(destructive\)$/i.test(title)) return 'deletes';
  if (title.endsWith(ASK_TITLE_NOT_ALWAYS_UNDONE)) return 'destructive';
  if (title.endsWith(ASK_TITLE_CHANGES_ACCESS) || /\(admin\)$/i.test(title)) return 'admin';
  const consequence = askConsequence(ask.text) ?? '';
  return consequence.startsWith('Destructive actions') ? (consequence.endsWith('cannot be undone.') ? 'deletes' : 'destructive')
    : consequence.startsWith('Admin actions') ? 'admin' : undefined;
};

/** `destructive`: where only the level is known, the words that are true for all of it. */
const RISK_SAID = {
  deletes: 'This cannot be undone',
  destructive: 'This can’t always be undone',
  admin: 'This changes account settings or access',
} as const;

const confirmWords = (risk: string | undefined, lasts: boolean): string | undefined => {
  const said = risk !== undefined && Object.hasOwn(RISK_SAID, risk) ? RISK_SAID[risk as keyof typeof RISK_SAID] : undefined;
  if (said === undefined && !lasts) return undefined;
  const why = said === undefined ? 'This allows more than this one time'
    : lasts ? `${said}, and you allow it more than this one time` : said;
  return `${why}. Confirm only if you mean it.`;
};

/** D-430 — the one answer that reaches files which are not there yet, so it says that instead. */
const UPLOAD_ANY_CONFIRM_WORDS = 'This app will be able to upload any file it can read, now or in the future, to this site'
  + ' without asking again. You can end this in Contracts.';

/** What to say before an answer is taken, or nothing: one click is enough. */
export const askConfirmWords = (ask: AnswerableAsk, option: AskAnswer): string | undefined => {
  if (option.id === UPLOAD_ANY_OPTION) return UPLOAD_ANY_CONFIRM_WORDS;
  const lasts = allowsMoreThanOnce(ask, option.id);
  return confirmWords(lasts || askOptionIntent(option) === 'approve' ? statedRisk(ask) : undefined, lasts);
};
/** The same for a yes to a run's own approval, which carries its tier and offers nothing that lasts. */
export const riskConfirmWords = (risk_tier: string): string | undefined => confirmWords(risk_tier, false);
/** …and for the lasting answer a held call's card in Chat offers beside "Say yes, once". */
export const LASTING_ANSWER_CONFIRM_WORDS = confirmWords(undefined, true)!;

/** A button's words on the second click. The label stays whole behind it: a button that got shorter would let the next
 *  one slide under the pointer. */
export const askConfirmLabel = (label: string): string => `Confirm: ${label}`;
