import { approvalHides, BROWSER_SECRET_OTHER_CODE_LINE, hidesAValue, renderResourceReview } from '@recued/contracts';
/** D-169 P2 Slice 3 — shared approval (D-158 `ask`) card.
 *
 *  ONE interactive primitive both the webclient and the bridge side panel
 *  render for a pending D-158 `notification.ask` (I-12 / TR-9 / O-3 — no
 *  per-client copy). It renders the ask's title / body + one button per
 *  option. One click answers, but where a wrong click would last a second one
 *  is asked for first: an answer that allows more than this one time, a thing
 *  that cannot be undone, a change to account settings or access
 *  (`askConfirmWords` in contracts, one rule for every surface). The host owns the
 *  actual submit — the bridge side panel round-trips to its service worker,
 *  which calls the `notification.submitAnswer` rpc; the webclient (a
 *  Slice-3b follow-on) will call the same rpc — and the notification block
 *  dedups first-answer-wins across every surface (D-158 I-6).
 *
 *  ⚠️  Render model — DOM node, not an HTML string. Most `@recued/ui-shared`
 *  primitives return an HTML string wired by `data-action` delegation, but
 *  the bridge side panel (the primary consumer) is a DOM-node builder with
 *  no `innerHTML` and no delegation dispatcher, and an *interactive* card
 *  needs real click handlers. Returning an `HTMLElement` + taking an
 *  `onAnswer` callback fits both consumers (each `appendChild`s the node)
 *  and keeps the click wiring inside the primitive. All user / server
 *  derived text is set via `textContent` — inert, no HTML injection.
 *
 *  ⚠️  Prop is a STRUCTURAL shape, NOT an import of `PendingAsk` from
 *  `@recued/notification` — `@recued/ui-shared` keeps zero dependency on
 *  the notification block. Both the bridge side-panel store row and the
 *  contracts `ServerPendingAsk` wire type satisfy `AskCardModel`
 *  (`AskOption` is just `{ id, label }`).
 *
 *  Spec: D-169 § N.5 #4 / I-11 / I-12 / TR-9. */

import {
  BROWSER_SECRET_OFFER_OPTION, MAIL_FACT_PICKED_NOTE, RUN_QUESTION_ONCE, TRIGGER_PREAPPROVAL_AI_NOTE, WRITE_STAYS_IN_RECUED_CLAUSE,
  askConfirmLabel, askConfirmWords, askConsequence, askDetailLabel, askOptionIntent, eventPickedNoteIn, humanizeAskField,
  internalReferencesLine, riskConfirmWords, unconfirmedSenderNoteIn,
} from '@recued/contracts';

import { formatClientDateTime } from '../date-time.js';
import { answerClickCounts, ASKS_AGAIN_ATTR, ASKS_AGAIN_STYLES, sendAnswer } from './answer-clicks.js';

/** One answer choice — mirrors the D-158 `AskOption` ({ id, label }) and
 *  the `ServerPendingAsk.options[]` wire shape without importing either. */
export interface AskCardOption {
  /** Stable option slug — the value submitted as the answer. */
  id: string;
  /** Human-readable button label. */
  label: string;
}

/** The renderable subset of a pending ask. Satisfied by the bridge
 *  side-panel store's approval row and the contracts `ServerPendingAsk`. */
/** D-410 slice 10, part 3 — one call of a held batch: its number in the ask's text, and its case. */
export interface AskCardHeldCall {
  n: number;
  case_id: string;
  chat_session_id?: string;
  case_title?: string;
}

export interface AskCardModel {
  resource_review?: import('@recued/contracts').ResourceReview;
  ask_id: string;
  title?: string;
  text: string;
  options: ReadonlyArray<AskCardOption>;
  /** D-234 § 234.3 — "read the thing this is about", already absolute.
   *  Mirrors `NotificationMessage.link_url` / `ServerPendingAsk.link_url`
   *  without importing either (this shape stays structural). Absent ⇒ no
   *  link element at all. */
  link_url?: string;
  /** D-234 § 234.4e — invite a written reason with the answer. `'required'`
   *  will not submit without one. Absent ⇒ no note field is rendered.
   *  Mirrors `ServerPendingAsk.note_prompt` without importing it. */
  note_prompt?: 'optional' | 'required';
  /** D-234 § 234.4f — the document the answerer reads before deciding. Rendered
   *  COLLAPSED: the question is the decision, the body is the evidence, and a
   *  card that opens four pages by default stops being a card. */
  body?: string;
  /** D-270 — the SERVER-RESOLVED "what will happen" rows, and when present they
   *  REPLACE the scraped highlights rather than sitting beside them.
   *
   *  ⛔⛔ THE CARD HAS ALWAYS SHOWN VALUES — BY REGEX OVER ITS OWN PROSE.
   *  `projectGeneratedApprovalAsk(model.text)` parses the rendered sentence,
   *  keeps at most THREE fields chosen from a hardcoded key list
   *  (`to · subject · title · statement · summary · event.summary · body ·
   *  top_tier_kind`), and buries the rest behind
   *  "The technical bits". So an operation whose decisive field is not on that
   *  list shows none of it in the summary, and every value is whatever the prose
   *  happened to say rather than what the held op currently holds.
   *
   *  🔑 That is the hazard the landing contract names, already happening: two
   *  surfaces deriving the same fact two ways, where *"the one that is wrong is
   *  the one nobody is looking at."* These rows come from the checkpoint through
   *  the operation's pack-declared `editable_args` allowlist — complete, not
   *  capped, and rendered in a NAMED zone for `datetime`.
   *
   *  ⛔ REPLACES, NEVER APPENDS. Two summary blocks on one card is strictly
   *  worse than either alone: the reader cannot tell which is authoritative.
   *
   *  ⛔ Absent ⇒ the card renders exactly as it did before, scraped highlights
   *  and all. An unresolvable case is just an ordinary card — no notice, no empty
   *  block (owner ruling 2026-09-13). And the set is ALL-OR-NOTHING: partial rows
   *  would promise "what this commits to" while hiding a value.
   *
   *  ⚠ THE SCRAPED FIELDS STILL FILL "The technical bits", AND THAT IS A
   *  DELIBERATE TRADE, NOT AN OVERSIGHT. These rows come from the operation's
   *  `editable_args` — the REVIEWABLE fields, which is a narrower set than the
   *  args the call dispatches. Suppressing the technical block when they are
   *  present would hide every non-reviewable argument the card used to show, so
   *  the block stays. The residual cost is that one field can render twice, in
   *  two formats, when it appears in both — the summary row is the authoritative
   *  one (resolved from the held op, in a named zone). Reopen if a real case
   *  shows the two DISAGREEING on a value rather than on formatting.
   *
   *  2026-12-24 — a row marked `detail` holds what no person can read, an id or a hash of Recued's own: it is shown
   *  under "The technical bits".
   *
   *  Mirrors `ServerPendingAsk.details` structurally, like every other field
   *  here. */
  details?: ReadonlyArray<{ label: string; value: string; detail?: true }>;
  /** The held action's name as the owner knows it ("Send an email"), resolved by
   *  the server. Mirrors `ServerPendingAsk.action_name`. The "Action" row shows
   *  it, and the action's id moves to the technical bits. Absent ⇒ an ask in the
   *  owner's words keeps the id in the technical bits only, and an older
   *  server's ask shows it in the row as before. */
  action_name?: string;
  /** Unix-ms the ask was raised — `PendingAsk.created_at`, already carried on
   *  `ServerPendingAsk` and forwarded by the `notification.pending_asks`
   *  projection. Rendered as a compact age so a decision that has been waiting
   *  is visibly waiting.
   *
   *  ⛔ THE FIELD WAS ALWAYS ON THE WIRE AND NOTHING READ IT. Every surface
   *  showed a flat list in which an ask raised four days ago is indistinguishable
   *  from one raised four seconds ago, and the only thing that ever resolved an
   *  ignored one was the `preflight.stale_after_days` guard silently reaping it.
   *  Absent ⇒ no age element (a caller that does not carry the field renders
   *  exactly as before). */
  created_at?: number;
  /** D-335 slice Z — an ask for a secret a browser step types: the card takes it in a field of its
   *  own (`AskCardHandlers.onSecret`). Mirrors `ServerPendingAsk.secret_prompt` structurally. */
  secret_prompt?: {
    kind: 'password' | 'PIN' | 'sign-in code';
    site: string;
    field: string;
    remember: boolean;
    expires_at: number;
    /** D-402 slice H5 — the browser it is typed in, by the owner's name: a remembered one is that browser's. */
    browser?: string;
  };
  /** D-423 P3b — where a number the held browser write types came from ("This number came by email at 10:42: …"), each
   *  email by its mailbox and record (`AskCardOptions.emailHref`), and why it asks where the owner lets these writes run.
   *  The ask's text says the same. `code_in` (P3c): the email whose sign-in code a yes types. Mirrors
   *  `ServerPendingAsk.typed_from` structurally. */
  typed_from?: { sources: ReadonlyArray<{ words: string; email?: { slug: string; record_id: string }; says?: string }>; why?: string;
    code_in?: { slug: string; record_id: string } };
  /** D-423 P3c — that code itself, which stands in no text of the ask. Mirrors `ServerPendingAsk.email_code`. */
  email_code?: string;
  /** D-188 — the owner paused the server and this approval's held action is one the pause
   *  stops, so it waits for Resume: the card says so above its buttons and offers only
   *  `allowed_options` (declining); the others stay visible but unavailable. The server
   *  refuses them while paused whatever the card does. Mirrors `ServerPendingAsk.paused`. */
  paused?: { message: string; allowed_options: ReadonlyArray<string> };
  /** D-410 slice 4a, part 2 — an AI automation's held call, asked in one of its cases (§7, §15.5): the card says what
   *  the call does and why it asks, from these rows and its text, and offers Take over (`AskCardHandlers.onTakeOver`).
   *  Mirrors `ServerPendingAsk.ai_automation` structurally. */
  ai_automation?: {
    case_id: string;
    chat_session_id?: string;
    /** The owner holds the case already: what still waits in it can be withdrawn. */
    handed_over?: true;
    /** D-410 part 5b, step 4 — a lead's ask, which holds no call: Take over leaves it, and with the case the owner's
     *  the card says so instead of offering it. */
    lead?: true;
    /** 2026-12-24 — `detail`: how it was decided, shown under "The technical bits". */
    why: ReadonlyArray<{ label: string; value: string; detail?: true }>;
    /** D-410 slice 4b — the case by its Chat's title: the card names it, linked to its Chat (`AskCardOptions.caseHref`). */
    case_title?: string;
    /** D-410 slice 4b — the record the call acts on: an `email` is linked as "Open the email"
     *  (`AskCardOptions.recordHref`); D-410 part 5d, step 4a — a `file`, the document a send's ask would send, as "Read
     *  the document". Any other kind is shown as nothing. */
    record?: { kind: string };
    /** D-410 part 5d, step 4a — an order's ask, which holds no call: no Take over (Not this one hands the case over). */
    order?: true;
    /** D-410 slice 10 — the notice of a call held for its time: it goes at `goes_at` unless the owner stops it, which
     *  the card says in place of how long it has waited, never asking for an answer to go on. */
    notify_first?: { goes_at?: number };
  };
  /** D-410 slice 10, part 3 — a batch an AI automation held past its limits: each of its calls' cases, by the call's
   *  number in the text, which the card lists under the text, each linked to its Chat (`AskCardOptions.heldCallHref`).
   *  Mirrors `ServerPendingAsk.held_batch` structurally. */
  held_batch?: { calls: ReadonlyArray<AskCardHeldCall> };
  /** D-419 §5.11 — the running goals its automation works for, in the owner's words: the card names each, linked to its
   *  page (`AskCardOptions.goalHref`). Mirrors `ServerPendingAsk.goals` structurally. */
  goals?: ReadonlyArray<{ goal_id: string; words: string }>;
  /** D-410 ruling 19 — the AI's advice on the ask, for an action the owner switched it on for: still being read, its
   *  points and lean with what it read, or why there is none. It changes nothing; the card never shows the lean as a
   *  pass. Mirrors `ServerPendingAsk.advice` structurally. */
  advice?:
    | { state: 'reading' }
    | { state: 'ready'; lean: 'routine' | 'closer'; points: ReadonlyArray<string>; read: { message?: { from: string } } }
    | { state: 'unread'; reason: string };
}

export interface AskCardHandlers {
  /** Fired with the chosen option's `id` when the user clicks its button.
   *  The host submits the answer via the `notification.submitAnswer` rpc.
   *  MAY be async: while the returned promise is pending the card guards all
   *  options with `aria-disabled` while keeping the chosen option focusable
   *  and visibly busy. On success the host removes the card (the answered ask
   *  drops out of the list). If the promise REJECTS (transient failure / not
   *  paired) the card clears the guard + shows a brief inline error so the
   *  user can retry — the busy state is in-flight-only, never sticky. */
  onAnswer: (optionId: string, note?: string) => void | Promise<void>;
  /** D-335 slice Z — gives the secret an ask asks for (`notification.giveSecret`): resolves true
   *  when the waiting step took it. Absent ⇒ the card says where to give it instead. */
  onSecret?: (value: string, remember: boolean) => Promise<boolean>;
  /** Shows the passwords and keys that the rows cover (`notification.askHiddenValues`), or covers them again: the host draws the
   *  card anew, with or without `shownDetails`. Resolves with a sentence ⇒ trying again would not help, and that is why: the button
   *  says it. Rejects ⇒ it says that it could not, and to try again. Absent ⇒ no button (the Bridge's panel). */
  onHiddenValues?: () => Promise<string | void>;
  /** D-410 slice 4a, part 2 — takes the ask's case over (`ai_automation.case.take_over`, ruling 15): every ask in it is
   *  withdrawn, this one too, and a reply among them is kept in its Chat as a draft. Resolves once it is done: the host
   *  says what it did and drops the withdrawn asks. Rejects ⇒ the card says it could not, and it can be tried again.
   *  Absent ⇒ no Take over on the card (the Bridge's panel). */
  onTakeOver?: () => Promise<void>;
}

/** Optional host-owned async state. A composed queue can rebuild the card
 *  during a submit (for example after a live queue event) without losing the
 *  exact option that owns progress or its failure message. */
export interface AskCardOptions {
  /** Keep this ask's reason editor connected during a repaint. The host must
   *  retire the card when the reviewed decision changes and reconcile its
   *  parent without detaching retained cards. */
  previousCard?: HTMLElement;
  /** The rows with what they cover, once the owner asked for it. Drawn in place of the model's, which still say how the ask's
   *  text is laid out. */
  shownDetails?: AskCardModel['details'];
  busy?: boolean;
  /** A give-secret request survives a host repaint; its value is never kept as a draft. */
  secretBusy?: boolean;
  secretRemember?: boolean;
  secretError?: string | null;
  busyOptionId?: string;
  errorMessage?: string | null;
  /** Clock for the waiting-age label ({@link AskCardModel.created_at}).
   *  Injectable so a test can assert a rendered age deterministically —
   *  asserting against `Date.now()` is how an age test flakes at a boundary. */
  now?: number;
  /** Show what "Allow this session" lets happen, above the buttons
   *  ({@link splitSessionGrantTerms}). The #approvals page does; the compact
   *  surfaces leave it off. The owner, 2026-10-19: "its okay for the
   *  #approvals (full view one) to show the explanation, but for the popover
   *  … maybe not necessary because it takes too much attention away". */
  showSessionGrantTerms?: boolean;
  /** D-336 slice N — the card in Chat of a held chat write, an in-app route (`#chat/…`) the
   *  host builds from `ServerPendingAsk.chat_plan`. This card stays read-only (D-270: the link
   *  owns editing), so it says where the call can be read in its conversation and, where that
   *  card can change it before the yes (`chatChangeable`), changed. A host with no Chat, the
   *  Bridge's panel, passes none. */
  chatHref?: string;
  chatChangeable?: boolean;
  /** D-410 slice 4a, part 2 — the ask's case is being taken over: survives a host repaint, as `busy` does. */
  takingOver?: boolean;
  /** D-410 slice 4b (§17.1) — an AI automation's ask: its case's Chat (`#chat/…`) and the page in Data of the record it
   *  acts on (`#data/…`), in-app routes the host builds from `ServerPendingAsk.ai_automation`. Anything else is not the
   *  host's link, and is dropped. A host with no Chat or Data, the Bridge's panel, passes none: the case is named. */
  caseHref?: string;
  recordHref?: string;
  /** D-410 slice 10, part 3 (§17.1) — a held batch's call's case Chat (`#chat/…`), an in-app route the host builds from
   *  the call's Chat. Anything else is dropped. A host with no Chat passes none: each case is named. */
  heldCallHref?: (call: AskCardHeldCall) => string | undefined;
  /** D-419 §5.11 — a goal's page (`#automation/…`), an in-app route the host builds from its id. Anything else is dropped.
   *  A host with no such page, the Bridge's panel, passes none: the goal is named. */
  goalHref?: (goal_id: string) => string | undefined;
  /** D-423 P3b — an email's page in Data (`#data/…`), an in-app route the host builds from its ids. Anything else is
   *  dropped. A host with no Data, the Bridge's panel, passes none: the email is named. */
  emailHref?: (email: { readonly slug: string; readonly record_id: string }) => string | undefined;
}

/** Stable hook on the card root — the value is the `ask_id` so a host can
 *  query a specific card. */
export const ASK_CARD_ATTR = 'data-recued-ask-card';
/** D-410 slice 10, part 3 — a held batch's list of its calls' cases (value: the ask id); each entry carries the call's
 *  number (`ASK_CARD_HELD_CALL_ATTR`). */
export const ASK_CARD_HELD_CALLS_ATTR = 'data-recued-ask-held-calls';
export const ASK_CARD_HELD_CALL_ATTR = 'data-recued-ask-held-call';
/** D-419 §5.11 — the line naming a goal the ask serves (value: the goal's id). */
export const ASK_CARD_GOAL_ATTR = 'data-recued-ask-goal';
/** D-423 P3b — where a number the held write types came from (value: the ask id). */
export const ASK_CARD_TYPED_FROM_ATTR = 'data-recued-ask-typed-from';
/** D-423 P3c — in it, the sign-in code a yes types (value: the ask id). */
export const ASK_CARD_EMAIL_CODE_ATTR = 'data-recued-ask-email-code';
/** What a held browser write does, in the question's words, where no row says it (value: the ask id). */
export const ASK_CARD_BROWSER_ATTR = 'data-recued-ask-browser';
/** What heads a held batch's list of its calls' cases. */
export const ASK_CARD_HELD_CALLS_HEADING = 'Each call\'s case';
/** Stable hook on each option button — the value is the `AskOption.id`. */
export const ASK_CARD_OPTION_ATTR = 'data-recued-ask-option';
/** D-234 § 234.4e — stable hook on the written-reason field; the value is the
 *  `ask_id`, so a test or host can address one card's note box. */
export const ASK_CARD_NOTE_ATTR = 'data-recued-ask-note';
/** D-409 slice 2 — stable hook on the "Its AI decides what it writes." line of a held write an AI wrote. */
export const ASK_CARD_AI_NOTE_ATTR = 'data-recued-ask-ai-note';
/** D-348 A10 — stable hook on the "The email that started it picks which one it changes." line. */
export const ASK_CARD_EMAIL_NOTE_ATTR = 'data-recued-ask-email-note';
/** D-428 §5.3 — on the line saying that nothing confirms who sent the email behind the run. */
export const ASK_CARD_SENDER_NOTE_ATTR = 'data-recued-ask-sender-note';
/** D-234 § 234.4f — stable hook on the readable-body disclosure; the value is
 *  the `ask_id`. */
export const ASK_CARD_BODY_ATTR = 'data-recued-ask-body';
/** Stable hook on the inline submit-error line (hidden until a submit fails). */
export const ASK_CARD_ERROR_ATTR = 'data-recued-ask-error';
/** Stable hook on the D-234 § 234.3 "read it" link (absent when unlinked). */
export const ASK_CARD_LINK_ATTR = 'data-recued-ask-link';
/** D-336 slice N — stable hook on the link to a held chat write's card in Chat; the value is
 *  the `ask_id`. */
export const ASK_CARD_CHAT_LINK_ATTR = 'data-recued-ask-chat-link';
/** Concise action/target/highlight projection for generated write asks. */
export const ASK_CARD_SUMMARY_ATTR = 'data-recued-ask-summary';
/** Collapsed technical details for generated write asks. */
export const ASK_CARD_DETAILS_ATTR = 'data-recued-ask-details';
/** What a second click is asked for (`askConfirmWords`): hidden until an answer that needs one is clicked. */
export const ASK_CARD_CONFIRM_ATTR = 'data-recued-ask-confirm';
/** D-188 — on a card the owner's pause holds back: why its approve waits (value: ask id). */
export const ASK_CARD_PAUSED_ATTR = 'data-recued-ask-paused';
/** …and on each option that waits for Resume. */
export const ASK_CARD_PAUSED_OPTION_ATTR = 'data-recued-ask-paused-option';
/** What "Allow this session" lets happen (`showSessionGrantTerms`); the value
 *  is the `ask_id`. */
export const ASK_CARD_GRANT_ATTR = 'data-recued-ask-grant';
/** D-409 — what the ask's standing answers let happen ("Always allow for this trigger", "Always allow (30 days / 100
 *  uses)"), under the same switch; the value is the `ask_id`. */
export const ASK_CARD_STANDING_ATTR = 'data-recued-ask-standing';
/** D-335 slice Z — stable hook on a secret ask's form; the value is the `ask_id`. */
export const ASK_CARD_SECRET_ATTR = 'data-recued-ask-secret';
/** D-410 slice 4a, part 2 — why an AI automation's call asks (value: the ask id). */
export const ASK_CARD_WHY_ATTR = 'data-recued-ask-why';
/** D-410 ruling 19 — the AI's advice on the ask (value: the ask id). */
export const ASK_CARD_ADVICE_ATTR = 'data-recued-ask-advice';
/** D-410 slice 4a, part 2 — Take over, on an AI automation's ask (value: the ask id). */
export const ASK_CARD_TAKE_OVER_ATTR = 'data-recued-ask-take-over';
/** "Show hidden values" and "Hide them again" (value: the ask id). */
export const ASK_CARD_SHOW_HIDDEN_ATTR = 'data-recued-ask-show-hidden';
/** D-410 slice 4b — an AI automation's ask: the line naming its case (a link to its Chat), and the link to its record
 *  (value: the ask id). */
export const ASK_CARD_CASE_ATTR = 'data-recued-ask-case';
/** D-410 part 5b, step 4 — a lead's ask in a case the owner holds: the line saying so, in Take over's place (value: the
 *  ask id). */
export const ASK_CARD_CASE_HELD_ATTR = 'data-recued-ask-case-held';

/** D-410 part 5b, step 4 — a lead's ask's Take over, in the words of the card and the tray: what it withdraws, and that
 *  this ask is not among them. */
export const AI_AUTOMATION_LEAD_TAKE_OVER_WORDS = 'You answer the case yourself: its other asks are withdrawn, and a reply'
  + ' stays in its Chat as a draft. This ask stays until you answer it.';
/** …and in a case the owner holds, in its place: the automation's words for such a case, as its ask says them. */
export const AI_AUTOMATION_LEAD_CASE_HELD_WORDS = 'The case is yours: the automation only drafts in it.';
/** D-410 slice 10 — the notice of a call held for its time: the line saying when it goes, in place of its age (value:
 *  the ask id). */
export const ASK_CARD_GOES_ATTR = 'data-recued-ask-goes';
/** …and its Take over's words: the call it tells of does not go, as none of the case's asks does. */
export const AI_AUTOMATION_NOTICE_TAKE_OVER_WORDS = 'You answer the case yourself: it does not go, its other asks are'
  + ' withdrawn, and a reply stays in its Chat as a draft.';
export const ASK_CARD_RECORD_LINK_ATTR = 'data-recued-ask-record-link';

const oneSpaced = (text: string): string => text.replace(/\s+/gu, ' ').trim();
/** D-423 — what an email says around its sign-in code, as an ask's text says it. */
const emailSays = (says: string): string => `The email says: “${says}”`;
/** D-423 — the lines of an ask's text that its card shows in a way of its own, and not twice: beside the email's link, and as the
 *  field for another code. */
const typedFromSaid = (model: AskCardModel): ReadonlySet<string> => new Set([
  ...(model.typed_from?.sources ?? []).flatMap(({ words, says }) => [words, ...(says !== undefined ? [emailSays(says)] : [])]),
  ...(model.typed_from?.why !== undefined ? [model.typed_from.why] : []),
  ...(model.typed_from?.code_in !== undefined ? [BROWSER_SECRET_OTHER_CODE_LINE] : []),
].map(oneSpaced));

/** D-335 slice Z — an ask for a secret a browser step types takes the value in a field of its own,
 *  given with its own button: never as an option's answer or a note, both of which are kept. The
 *  field is cleared once the value is sent, and nothing else holds it. A host that cannot give one
 *  (no `onSecret`, as the Bridge's side panel) says where to give it.
 *
 *  ⚠ A repaint of the list builds the card anew, and a value typed but not yet sent goes with the
 *  old one: unlike a note, a secret is not kept as a draft. */
const renderAskSecret = (
  doc: Document,
  model: AskCardModel,
  onSecret: AskCardHandlers['onSecret'],
  busy: boolean,
  error: string | null | undefined,
  rememberPending: boolean,
): HTMLElement => {
  const prompt = model.secret_prompt!;
  // D-423 P3c — the ask offers the code from its email, so this field is for another one.
  const offered = model.typed_from?.code_in !== undefined;
  const form = doc.createElement('form');
  form.className = 'rx-ask-card-secret';
  form.setAttribute(ASK_CARD_SECRET_ATTR, model.ask_id);
  form.noValidate = true;
  if (onSecret === undefined) {
    const where = doc.createElement('p');
    where.textContent = 'Give it on the Approvals page of the Recued app.';
    form.appendChild(where);
    return form;
  }
  const id = `rx-ask-secret-${model.ask_id}`;
  const label = doc.createElement('label');
  label.className = 'rx-ask-card-secret-label';
  label.setAttribute('for', id);
  const inBrowser = prompt.browser !== undefined ? `, in “${prompt.browser}”` : '';
  label.textContent = prompt.kind === 'sign-in code'
    ? `${offered ? 'Another' : 'The sign-in'} code for ${prompt.site}${inBrowser}`
    : `Your ${prompt.kind} for ${prompt.site}${inBrowser}, for the field “${prompt.field}”`;
  const input = doc.createElement('input');
  input.id = id;
  input.type = 'password';
  input.disabled = busy;
  input.className = 'rx-ask-card-secret-input';
  // ⚠ MIRRORS THE SERVER'S `BROWSER_SECRET_MAX_CHARS`, which gives nothing longer.
  input.maxLength = 1_000;
  // A sign-in code may come from the phone's own suggestion; nothing is offered to be saved here.
  input.autocomplete = prompt.kind === 'sign-in code' ? 'one-time-code' : 'off';
  input.spellcheck = false;
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('autocorrect', 'off');
  form.appendChild(label);
  form.appendChild(input);
  let remember: HTMLInputElement | undefined;
  if (prompt.remember) {
    const row = doc.createElement('label');
    row.className = 'rx-ask-card-secret-remember';
    remember = doc.createElement('input');
    remember.type = 'checkbox';
    remember.disabled = busy;
    remember.checked = busy && rememberPending;
    row.appendChild(remember);
    row.appendChild(doc.createTextNode(` Remember it for this field on ${prompt.site}${inBrowser}`));
    form.appendChild(row);
  }
  const give = doc.createElement('button');
  give.type = 'submit';
  give.className = `rx-ask-card-btn rx-ask-card-btn--${offered ? 'neutral' : 'approve'}`;
  give.textContent = 'Use it';
  if (busy) { give.setAttribute('aria-busy', 'true'); give.setAttribute('aria-disabled', 'true'); }
  const status = doc.createElement('div');
  status.className = 'rx-ask-card-secret-status';
  status.setAttribute('role', 'alert');
  status.hidden = !error;
  status.textContent = error ?? '';
  form.appendChild(give);
  form.appendChild(status);
  const say = (text: string): void => {
    status.textContent = text;
    status.hidden = false;
  };
  let sending = busy;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (sending) return;
    if (input.value === '') {
      say('Type it first.');
      input.focus({ preventScroll: true });
      return;
    }
    sending = true;
    give.focus({ preventScroll: true });
    input.disabled = true;
    if (remember) remember.disabled = true;
    give.setAttribute('aria-busy', 'true');
    give.setAttribute('aria-disabled', 'true');
    status.hidden = true;
    const value = input.value;
    void (async () => {
      try {
        const given = await onSecret(value, remember?.checked === true);
        input.value = '';
        if (!given) say('The step was no longer waiting for it, so it was not given.');
      } catch {
        say('Recued could not give it. Try again.');
      } finally {
        sending = false;
        input.disabled = false;
        if (remember) remember.disabled = false;
        give.removeAttribute('aria-busy');
        give.removeAttribute('aria-disabled');
      }
    })();
  });
  return form;
};

/** The terms of "Allow this session" as the composer wrote them
 *  (`renderOpenGrantBlock`, `@recued/gateway`): its opening sentence, one item
 *  per input it keeps fixed or lets follow a source, and its closing line. */
export interface SessionGrantTerms {
  readonly lead: string;
  readonly items: readonly string[];
  readonly closing: readonly string[];
}

/** Take the composer's "Allow this session" paragraph out of an ask's text.
 *
 *  ⛔ ONLY THE PARAGRAPH RIGHT BEFORE THE QUESTION. The composer writes it there,
 *  with nothing after it but the question. It strips blank lines from the one
 *  raw string the body carries (`Reason:`) and collapses whitespace in every
 *  value it lists, so no other text can open a paragraph in that place. Text
 *  that only starts the same way anywhere else is not taken. */
export const splitSessionGrantTerms = (
  text: string,
): { readonly text: string; readonly terms: SessionGrantTerms | null } => {
  const paragraphs = text.split(/\r?\n\r?\n/);
  const question = paragraphs.at(-1)?.trim() ?? '';
  const block = paragraphs.length >= 3 ? paragraphs.at(-2)! : '';
  if (!/^Approve(?: all [^?\n]+)?\?$/.test(question) || !block.startsWith("'Allow this session' lets ")) {
    return { text, terms: null };
  }
  const [lead, ...rest] = block.split(/\r?\n/);
  return {
    text: [...paragraphs.slice(0, -2), paragraphs.at(-1)!].join('\n\n'),
    terms: {
      lead: lead!.trim(),
      items: rest.filter((line) => line.startsWith('- ')).map((line) => line.slice(2).trim()),
      closing: rest.filter((line) => !line.startsWith('- ') && line.trim() !== '').map((line) => line.trim()),
    },
  };
};
/** D-409 — what an ask's standing answers let happen: each paragraph right before its question that opens with one of
 *  the ask's own options' labels in quotes ("“Always allow for this trigger” stops asking about …", "“Always allow (30
 *  days / 100 uses)” lets …"), once "Allow this session"'s terms are taken off. Only that run of paragraphs, as for
 *  those terms, so text that only starts the same way anywhere else is not taken. They carry whom it reaches (D-409
 *  slice 4), which only messages showed before. */
export const standingOfferTerms = (text: string, labels: readonly string[]): string[] => {
  const paragraphs = splitSessionGrantTerms(text).text.split(/\r?\n\r?\n/);
  const question = paragraphs.at(-1)?.trim() ?? '';
  if (!/^Approve(?: all [^?\n]+)?\?$/.test(question)) return [];
  const opens = (paragraph: string): boolean =>
    labels.some((label) => label.trim() !== '' && paragraph.startsWith(`“${label}” `));
  const terms: string[] = [];
  for (let at = paragraphs.length - 2; at >= 1; at -= 1) {
    const paragraph = paragraphs[at]!.trim();
    if (!opens(paragraph)) break;
    terms.unshift(paragraph);
  }
  return terms;
};

/** The waiting-age element on an ask card. */
export const ASK_CARD_AGE_ATTR = 'data-recued-ask-age';

/** Compact waiting age for an approval card — `just now` / `12m` / `3h` /
 *  `4d` / `3w`.
 *
 *  ⚠ NOT `formatRelative` (`@recued/renderer`), deliberately: that one is
 *  DAY-granular and collapses the entire first day to `today`, which is
 *  precisely the range an approvals queue needs resolution in — an ask raised
 *  twenty minutes ago and one raised twenty hours ago are a different decision
 *  and would read identically. It also takes an ISO string where an ask carries
 *  unix-ms. Different input, different granularity requirement.
 *
 *  Clamps a future `created_at` to `just now` rather than rendering a negative
 *  age: a clock skew between server and client is not worth showing the owner
 *  `-3m`, and the ask is real regardless. */
export const formatAskAge = (created_at: number, now: number): string => {
  if (!Number.isFinite(created_at)) return '';
  const ms = now - created_at;
  if (ms < 60_000) return 'just now';
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return `${Math.floor(days / 7)}w`;
};

/** D-410 slice 10 — when a call held for its time goes, in words, as its notice's card, its card in Chat and the tray
 *  all say it: "at 2:05 PM" on the day it is shown, else "on Tue, 9 Dec at 2:05 PM", in the viewer's locale and zone. */
export const formatGoesAt = (at: number, now: number): string => {
  const when = new Date(at);
  try {
    const time = when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    if (when.toDateString() === new Date(now).toDateString()) return `at ${time}`;
    return `on ${when.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} at ${time}`;
  } catch {
    return `at ${formatClientDateTime(at, { includeSeconds: false })}`;
  }
};

/** …and the line a notice's card and the tray say it on: "Goes at 2:05 PM unless you stop it", or, before its time is
 *  kept (its notice going out starts it), "Goes unless you stop it". Never an answer it waits for: it needs none. */
export const notifyFirstGoesLine = (goes_at: number | undefined, now: number): string =>
  goes_at === undefined || !Number.isFinite(goes_at) ? 'Goes unless you stop it' : `Goes ${formatGoesAt(goes_at, now)} unless you stop it`;

/** Treat a blank / whitespace-only title as absent (matches the bridge
 *  side panel's `nonBlankTitle`) so a present-but-empty title doesn't
 *  render a blank heading line. */
const nonBlankAskTitle = (title: string | undefined): string | undefined =>
  title !== undefined && title.trim() !== '' ? title : undefined;

/** Keep compact visible controls distinguishable when several decision cards
 *  share a queue. Prefer the card's human subject; title-less asks fall back
 *  to the first meaningful line of their prompt, then their stable id. */
const askActionSubject = (model: AskCardModel): string => {
  const title = nonBlankAskTitle(model.title);
  if (title !== undefined) return title;
  const firstLine = model.text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== '');
  return firstLine ?? `request ${model.ask_id}`;
};

const contextualActionLabel = (label: string, subject: string): string =>
  `${label}: ${subject}`;

interface ProjectedApprovalAsk {
  operation: string;
  target: string | null;
  recipe: string;
  step: string;
  reason: string | null;
  /** D-161 Part B — who STARTED the run, present only when it came in through
   *  a door (a public form, or an outside AI). Absent for the owner's own runs,
   *  which is the overwhelmingly common case and must stay silent. */
  origin: string | null;
  fields: ReadonlyArray<{ key: string; value: string }>;
  highlights: ReadonlyArray<{ key: string; value: string }>;
  /** What the action changes, in the composer's words — see
   *  {@link askConsequence}. Null ⇒ the card states no consequence. */
  consequence: string | null;
  /** The ask opens in the owner's words and its ids sit on the `Technical:`
   *  line. False for an older server's first line, which was the ids. */
  ownerWords: boolean;
  /** D-409 slice 2 — the composer said its AI decides what it writes (a flush-left line before any
   *  `Reason:`): the card says so above the values. */
  aiWrites: boolean;
  /** D-348 A10 — the composer said the email that started the run picks the record (a flush-left line before any
   *  `Reason:`): the card says so above the values. D-416: or a calendar event, a file, a record, a run. */
  emailPicks: boolean;
  /** D-416 §6 — which of those notes the composer wrote (`EVENT_PICKED_NOTES`), for the card to say the same. */
  pickedNote?: string;
  /** D-428 §5.3 — the composer said that nothing confirms who sent the email behind the run
   *  (`UNCONFIRMED_SENDER_NOTES`), claimed as those are: the card says the same. */
  senderNote?: string;
  /** What a held browser write does ({@link browserWordsIn}). Null ⇒ it holds none. */
  browser: readonly string[] | null;
}

/** What a held browser write does, the paragraph the composer gives it: "On “Checkout” (example.com), this clicks the button
 *  “Pay”. …", each step of a sequence, and where a number it types came from. ⛔ A projected card shows what it claims and
 *  nothing else, and nothing claimed these lines: with no rows from the server, as in the Bridge's panel, it offered
 *  Approve for a click without saying on what, and a sequence's steps were listed on no card (found building D-423).
 *  Only before a `Reason:`, whose text the body carries raw. What a page or an email says stays on one line of it. */
const browserWordsIn = (lines: readonly string[]): readonly string[] | null => {
  const reason = lines.findIndex((line) => /^Reason:/iu.test(line.trim()));
  const own = reason === -1 ? lines : lines.slice(0, reason);
  const first = own.findIndex((line) =>
    /^(?:(?:On .+|In your browser), this |This (?:opens a new tab in your browser at this address:|does \d+ steps? in your browser, in order:)$)/u.test(line));
  if (first === -1) return null;
  const end = own.indexOf('', first);
  return own.slice(first, end === -1 ? undefined : end);
};

/** The notification block's generated approval prose has a stable first line
 *  followed by an indented key/value payload. Project it conservatively; an
 *  arbitrary/custom ask that does not match keeps its original text verbatim. */
/** The ids of a generated ask. The first line carried them ("Recipe X wants to
 *  run Y (step Z)."), and an older server still writes it that way. A first line
 *  in the owner's words ("\"Send a composed email\" is waiting for your
 *  approval.") moves them to the `Technical:` line, line 3: read from exactly
 *  there, a position nothing but the composer writes. */
const askIdentity = (
  lines: readonly string[],
): { recipe: string; operation: string; target: string | null; step: string; ownerWords: boolean } | null => {
  const first = lines[0]?.trim() ?? '';
  const old = first.match(/^Recipe (.+?) wants to run (.+?)(?: on (.+?))? \(step (.+?)\)\.$/);
  if (old !== null) {
    return { recipe: old[1]!, operation: old[2]!, target: old[3] ?? null, step: old[4]!, ownerWords: false };
  }
  if (!/^".+" is waiting for your approval\b/.test(first)) return null;
  const technical = (lines[2]?.trim() ?? '')
    .match(/^Technical: recipe (.+?), step (.+?), action (.+?)(?: on (.+?))?\.$/);
  return technical === null
    ? null
    : {
      recipe: technical[1]!, step: technical[2]!, operation: technical[3]!, target: technical[4] ?? null,
      ownerWords: true,
    };
};

/** D-402 ruling 19 — the words of the question before a run on each side of the rows it lists ("- To:
 *  dana@example.com"), which are then drawn as the rows the server sent, each value as it was written, where the text
 *  has them. Null when its text lists none of them, or others: it is shown as it is, so nothing it says is lost. Null
 *  too for every other ask ("Yes, this time" is this question's answer alone), whose own layout places its rows.
 *  2026-12-25 — `folded`: the text's line for the rows no person reads (`detail`), which it names and does not list; a
 *  question asked before then lists them too. */
export const askWordsAroundRows = (
  ask: Pick<AskCardModel, 'text' | 'details' | 'options'>,
): { readonly before: string; readonly folded: string; readonly after: string } | null => {
  const rows = ask.details ?? [];
  if (rows.length === 0 || !ask.options.some((option) => option.id === RUN_QUESTION_ONCE)) return null;
  const lines = ask.text.split('\n');
  const first = lines.findIndex((line) => line.startsWith('- '));
  if (first === -1) return null;
  let next = first;
  for (const row of rows) {
    if (lines[next]?.startsWith(`- ${askDetailLabel(row.label)}: `)) next += 1;
    else if (row.detail !== true) return null;
  }
  const names = [...new Set(rows.filter((row) => row.detail === true).map((row) => askDetailLabel(row.label)))];
  const named = names.length > 0 && lines[next] === `- ${internalReferencesLine(names)}`;
  return {
    before: lines.slice(0, first).join('\n').trim(), folded: named ? lines[next]!.slice(2) : '',
    after: lines.slice(named ? next + 1 : next).join('\n').trim(),
  };
};

const projectGeneratedApprovalAsk = (text: string): ProjectedApprovalAsk | null => {
  const lines = text.split(/\r?\n/);
  const identity = askIdentity(lines);
  if (identity === null) return null;

  const fields: Array<{ key: string; value: string }> = [];
  let reason: string | null = null;
  let origin: string | null = null;
  let aiWrites = false;
  let emailPicks = false;
  let pickedNote: string | undefined;
  let senderNote: string | undefined;
  let reasonSeen = false;
  // The notification block groups fields nested under a shared path beneath
  // a value-less header (`metadata:` then its leaves, indented further).
  //
  // ⛔ THE GROUP PREFIX MUST BE RE-APPLIED BEFORE THE FILTER BELOW READS THE
  // KEY. Reading a grouped child as its bare leaf makes `metadata.timeline`
  // arrive as `timeline`, which passes a filter written to reject exactly
  // that field — so the card would start showing the producer bookkeeping it
  // exists to keep out, and the change that did it would look like a
  // rendering tweak two packages away.
  let group = '';
  let groupIndent = -1;
  for (const line of lines.slice(1)) {
    const field = line.match(/^(\s{2,})([^:]+):\s*(.*)$/);
    if (field !== null) {
      const indent = field[1]!.length;
      const leaf = field[2]!.trim();
      const value = field[3]!.trim();
      // Back out to (or past) the header's own indent ⇒ the group is over.
      if (group !== '' && indent <= groupIndent) {
        group = '';
        groupIndent = -1;
      }
      // A value-less line opens a group. `renderInline` never yields the
      // empty string — an empty object renders `(empty)` — so this cannot
      // collide with a real field.
      if (value === '') {
        group = leaf;
        groupIndent = indent;
        continue;
      }
      const key = group === '' ? leaf : `${group}.${leaf}`;
      // Generated metadata is producer bookkeeping, not a decision input.
      // Keep it in the server-side ask for enforcement/audit, but do not
      // project it into the approval card's user-facing technical details.
      if (key !== 'metadata' && !key.startsWith('metadata.')) {
        fields.push({ key, value });
      }
      continue;
    }
    const reasonLine = line.trim().match(/^Reason:\s*(.+)$/i);
    if (reasonLine !== null) {
      reason = reasonLine[1]!.trim();
      reasonSeen = true;
    }
    // D-409 slice 2 — claimed only before a `Reason:`, whose text the body carries raw: the composer writes this
    // line first, so no reason's text can make the card say an AI wrote a call it did not.
    if (!reasonSeen && line.trim() === TRIGGER_PREAPPROVAL_AI_NOTE) aiWrites = true;
    // D-348 A10, D-416 — the same, for what started the run picking the record, by whichever note the composer wrote.
    const picked = reasonSeen ? undefined : eventPickedNoteIn(line.trim());
    if (picked !== undefined) {
      emailPicks = true;
      pickedNote = picked;
    }
    if (!reasonSeen) senderNote ??= unconfirmedSenderNoteIn(line.trim());
    // D-161 Part B — the composer emits this FLUSH-LEFT so it never reaches the
    // field rule above. Claimed here explicitly rather than left to fall
    // through as ignored prose: a projected card renders only what it projects,
    // so an unclaimed line is a line the owner never sees — which is precisely
    // the failure this sentence exists to fix.
    const originLine = line.trim().match(/^Started by:\s*(.+)$/i);
    // ⛔ FIRST MATCH WINS — `origin ?? `, never plain assignment.
    //
    // `reason` is interpolated into the body RAW (`\n\nReason: ${reason}`, no
    // whitespace collapse) and lands AFTER this line. Were a later match to
    // overwrite, any text reaching `reason` that carried a newline plus its own
    // "Started by: …" would REPLACE the substrate's provenance claim with one of
    // its own choosing — a forged answer to the exact question this row exists to
    // answer. The composer emits its line before anything but its own two
    // sentences, so taking the first occurrence closes that by construction
    // rather than by trusting every present and future `reason` producer.
    if (originLine !== null) origin ??= originLine[1]!.trim().replace(/\.$/, '');
  }

  return {
    ...identity,
    reason,
    origin,
    aiWrites,
    emailPicks,
    ...(pickedNote !== undefined ? { pickedNote } : {}),
    ...(senderNote !== undefined ? { senderNote } : {}),
    fields,
    highlights: askHighlights(fields),
    consequence: askConsequence(text),
    browser: browserWordsIn(lines),
  };
};

/** The few values a projected ask shows in the open, the rest left to the technical bits. `statement` names a
 *  commitment and `event.summary` a calendar event: without them those cards showed only the action, their subject
 *  hidden in the technical bits. (Server-resolved rows replace this list when they resolve.) */
const askHighlights = (
  fields: ReadonlyArray<{ key: string; value: string }>,
): Array<{ key: string; value: string }> => {
  const fieldByKey = new Map(fields.map((field) => [field.key, field.value]));
  const highlights: Array<{ key: string; value: string }> = [];
  for (const key of ['to', 'subject', 'title', 'statement', 'summary', 'event.summary', 'body', 'top_tier_kind']) {
    const value = fieldByKey.get(key);
    if (value !== undefined && value !== '' && value !== '(null)') {
      highlights.push({ key, value });
    }
    if (highlights.length === 3) break;
  }
  return highlights;
};

/** D-410 slice 4a, part 2 — an AI automation's held call, as its ask's text says it (a held AI tool call's ask,
 *  `buildPreflightAsk`, `@recued/gateway`): its opening ("Your AI automation wants to reply to an email."), why Recued
 *  held it, its tool on the `Technical:` line, and its arguments where no host wrote its rows. A paragraph of rows the
 *  card shows whole from the server goes (the reply, why it asks: the text clips them), and so does the question, which
 *  the buttons answer, and "To change it first, open the chat …" where the card links that Chat. Every other paragraph
 *  is kept as written: a projected card shows only what it projects, so a line it does not claim is shown. Null when
 *  the text does not open as a held call's: the card shows it as it is. */
interface ProjectedAiAutomationAsk {
  readonly opening: string;
  readonly consequence: string | null;
  readonly tool: string | null;
  readonly fields: ReadonlyArray<{ key: string; value: string }>;
  readonly prose: readonly string[];
}

const projectAiAutomationAsk = (
  text: string,
  shownLabels: ReadonlySet<string>,
  chatLinked: boolean,
  /** D-410 slice 4b — the card names the case on a line of its own, so the text's sentence naming it is left out. */
  caseNamed = false,
): ProjectedAiAutomationAsk | null => {
  const [head = [], ...rest] = text.split(/\r?\n[ \t]*\r?\n/u).map((paragraph) => paragraph.split(/\r?\n/u));
  const opening = head[0]?.trim() ?? '';
  if (!/^\S.* wants to .+\.$/u.test(opening)) return null;
  let consequence: string | null = null;
  let tool: string | null = null;
  const prose: string[] = [];
  const headProse: string[] = [];
  for (const [i, line] of head.slice(1).entries()) {
    // Line 2 only, as on a recipe's ask: the composer's clause, before any text a call carries.
    const held = i === 0 ? line.trim().match(/^(.+), so Recued held (?:it|them) for you\.$/u) : null;
    const technical: RegExpMatchArray | null = tool === null ? line.trim().match(/^Technical: tool (\S+)\.$/u) : null;
    if (held !== null) consequence = `${held[1]!}.`;
    else if (technical !== null) tool = technical[1]!;
    else if (line.trim() !== '') headProse.push(line);
  }
  if (headProse.length > 0) prose.push(headProse.join('\n'));
  const fields: Array<{ key: string; value: string }> = [];
  for (const [i, lines] of rest.entries()) {
    const whole = lines.join('\n').trim();
    if (whole === '') continue;
    const shown = lines.every((line) => /^- and \d+ more in Recued$/u.test(line)
      || shownLabels.has(line.match(/^- ([^:]+): /u)?.[1] ?? ''));
    if (shown) continue;
    // The call's own arguments, as a held call lists them.
    const args = lines.map((line) => line.match(/^\s{2,}([^:\s][^:]*):\s*(\S.*)$/u));
    if (args.every((arg) => arg !== null)) {
      for (const arg of args) fields.push({ key: arg![1]!.trim(), value: arg![2]!.trim() });
      continue;
    }
    if (i === rest.length - 1 && /^Approve(?: all \d+| all of them)?\?$/u.test(whole)) continue;
    if (chatLinked && /^To change it first, open the chat “.+” in Recued\.$/u.test(whole)) continue;
    if (caseNamed && /^Its case is the chat “.+” in Recued\.$/u.test(whole)) continue;
    prose.push(whole);
  }
  return { opening, consequence, tool, fields, prose };
};

/** The label a D-270 detail row is shown under. It lives in contracts since the
 *  server names fields inside a row's value with the same rule (the `Not set` and
 *  `Empty` rows); re-exported so both cards keep importing it from here. */
export { askDetailLabel };

/** The tier an older server put at the end of an approval's title:
 *  "Approve mail-send (write)". */
const askRisk = (title: string | undefined): 'write' | 'admin' | 'destructive' | null => {
  const match = title?.match(/\((write|admin|destructive)\)\s*$/i);
  return match === undefined || match === null
    ? null
    : match[1]!.toLocaleLowerCase() as 'write' | 'admin' | 'destructive';
};

const keepAskChildren = (host: HTMLElement, nodes: readonly Node[]): void => {
  const keep = new Set(nodes);
  for (const child of Array.from(host.childNodes)) if (!keep.has(child)) host.removeChild(child);
  let cursor = host.firstChild;
  for (const node of nodes) {
    if (cursor === node) cursor = cursor.nextSibling;
    else host.insertBefore(node, cursor);
  }
};

/** The answer each approval asks about a second time, and the card it asks on. A host draws its cards again whenever
 *  another approval comes or goes: the question stays open through that, as long as the card it was asked on is there. */
const asking = new Map<string, { readonly card: HTMLElement; readonly option_id: string }>();

/** Render one pending ask as an interactive card. A host can retain the card
 *  for an unchanged review so its reason editor keeps native editing state. */
export const renderAskCard = (
  doc: Document,
  model: AskCardModel,
  handlers: AskCardHandlers,
  options: AskCardOptions = {},
): HTMLElement => {
  const card = doc.createElement('div');
  card.className = 'rx-ask-card';
  card.setAttribute(ASK_CARD_ATTR, model.ask_id);
  const previousCard = options.previousCard?.getAttribute(ASK_CARD_ATTR) === model.ask_id
    ? options.previousCard : undefined;
  const previousNote = previousCard?.querySelector<HTMLTextAreaElement>(`[${ASK_CARD_NOTE_ATTR}]`);
  const retained = model.note_prompt !== undefined && previousCard && previousNote?.parentElement
    && previousNote.getAttribute(ASK_CARD_NOTE_ATTR) === model.ask_id
    ? { card: previousCard, field: previousNote, wrap: previousNote.parentElement } : undefined;
  const actionSubject = askActionSubject(model);

  const projected = projectGeneratedApprovalAsk(model.text);
  // 2026-12-24 — what the call sends that a person can read, and what none can, which "The technical bits" hold.
  // 2026-12-28 — a key that is shown stays where it was covered: by its letters alone it would pass for an id of Recued's.
  const foldedBefore = (model.details ?? []).filter((row) => row.detail === true);
  const folds = (row: { label: string; detail?: true }): boolean => row.detail === true && foldedBefore.some(({ label }) => label === row.label);
  const rowsNow = options.shownDetails ?? model.details ?? [];
  const openRows = rowsNow.filter((row) => !folds(row));
  const foldedRows = rowsNow.filter(folds);
  /** "The technical bits" open by themselves when what the owner asked to see is in there. */
  const showsInFold = options.shownDetails !== undefined && foldedBefore.some((row) => hidesAValue(row.value));
  // D-410 slice 4a, part 2 — an AI automation's held call, laid out from its text and the rows the server gives whole.
  const automationAsk = model.ai_automation;
  // D-410 slice 4b — the case it is in, by its Chat's name, which the card says on a line of its own.
  const caseTitle = automationAsk?.case_title?.replace(/\s+/gu, ' ').trim() ?? '';
  const automation = automationAsk === undefined ? null : projectAiAutomationAsk(
    model.text,
    new Set([...(model.details ?? []), ...automationAsk.why].map((row) => askDetailLabel(row.label))),
    typeof options.chatHref === 'string' && /^#chat\//.test(options.chatHref),
    caseTitle !== '',
  );
  const titledRisk = askRisk(model.title);
  // An older server's title names the operation and its tier, so the card says
  // the tier in words instead. A title in the owner's words is shown as it is.
  const title = projected !== null && titledRisk !== null
    ? `Approve ${titledRisk} action`
    : nonBlankAskTitle(model.title);
  if (title !== undefined) {
    const heading = doc.createElement('div');
    heading.className = 'rx-ask-card-title';
    heading.textContent = title;
    card.appendChild(heading);
  }

  // D-410 slice 10 — a notice says when its call goes in place of how long it has waited: it waits for its time, not
  // for the owner.
  const noticeOf = automationAsk?.notify_first;
  if (noticeOf !== undefined) {
    const goes = doc.createElement('div');
    goes.className = 'rx-ask-card-age';
    goes.setAttribute(ASK_CARD_GOES_ATTR, model.ask_id);
    goes.textContent = notifyFirstGoesLine(noticeOf.goes_at, options.now ?? Date.now());
    if (noticeOf.goes_at !== undefined && Number.isFinite(noticeOf.goes_at)) goes.title = new Date(noticeOf.goes_at).toLocaleString();
    card.appendChild(goes);
  } else if (model.created_at !== undefined) {
    const age = doc.createElement('div');
    age.className = 'rx-ask-card-age';
    age.setAttribute(ASK_CARD_AGE_ATTR, String(model.created_at));
    const label = formatAskAge(model.created_at, options.now ?? Date.now());
    age.textContent = label === 'just now' ? 'Raised just now' : `Waiting ${label}`;
    // The machine-readable instant rides `title`, so a card that says "4d" can
    // still answer "since when" on hover without a second element.
    age.title = new Date(model.created_at).toLocaleString();
    card.appendChild(age);
  }

  // D-419 §5.11 — which goal it serves, on every kind of ask, before what it would do.
  for (const goal of model.goals ?? []) {
    const href = options.goalHref?.(goal.goal_id);
    const linked = typeof href === 'string' && /^#automation\//u.test(href) ? href : null;
    const line = doc.createElement(linked !== null ? 'a' : 'p');
    line.className = 'rx-ask-card-case';
    line.setAttribute(ASK_CARD_GOAL_ATTR, goal.goal_id);
    if (linked !== null) line.setAttribute('href', linked);
    line.textContent = `For your goal “${goal.words.replace(/\s+/gu, ' ').trim()}”`;
    card.appendChild(line);
  }

  const appendRows = (
    host: HTMLElement, rows: ReadonlyArray<{ label: string; value: string }>, rowClass: string,
  ): void => {
    for (const row of rows) {
      const line = doc.createElement('div');
      line.className = rowClass;
      const label = doc.createElement('dt');
      label.textContent = row.label;
      const value = doc.createElement('dd');
      value.textContent = row.value;
      line.appendChild(label);
      line.appendChild(value);
      host.appendChild(line);
    }
  };

  /** D-410 ruling 19 — the AI's advice, after what the call does and before the technical bits: its lean in words, in
   *  the card's own colours (never a pass), its points, and what it read, the sender's email named as theirs. */
  const appendAdvice = (): void => {
    const advice = model.advice;
    if (advice === undefined) return;
    const box = doc.createElement('div');
    box.className = `rx-ask-card-advice rx-ask-card-advice--${advice.state === 'ready' ? advice.lean : advice.state}`;
    box.setAttribute(ASK_CARD_ADVICE_ATTR, model.ask_id);
    const title = doc.createElement('p');
    title.className = 'rx-ask-card-advice-title';
    title.textContent = advice.state === 'reading' ? 'Recued\'s AI is reading this ask…'
      : advice.state === 'unread' ? `No advice from Recued's AI: ${advice.reason}.`
        : advice.lean === 'routine' ? 'Recued\'s AI: looks routine' : 'Recued\'s AI: look closer';
    box.appendChild(title);
    if (advice.state === 'ready') {
      if (advice.points.length > 0) {
        const list = doc.createElement('ul');
        list.className = 'rx-ask-card-advice-points';
        for (const point of advice.points) {
          const item = doc.createElement('li');
          item.textContent = point;
          list.appendChild(item);
        }
        box.appendChild(list);
      }
      const read = doc.createElement('p');
      read.className = 'rx-ask-card-advice-read';
      read.textContent = advice.read.message !== undefined
        ? `It read the action and the email from ${advice.read.message.from}, which they wrote. It decides nothing: you do.`
        : 'It read the action. It decides nothing: you do.';
      box.appendChild(read);
    }
    card.appendChild(box);
  };

  /** D-410 slice 4b (§15.5, §17.1) — the case an AI automation's ask is in, by its Chat's name and linked to that
   *  Chat. Named without a link where the host has no Chat to open. */
  const appendCaseLine = (): void => {
    if (caseTitle === '') return;
    const caseHref = typeof options.caseHref === 'string' && /^#chat\//u.test(options.caseHref) ? options.caseHref : null;
    const line = doc.createElement(caseHref !== null ? 'a' : 'p');
    line.className = 'rx-ask-card-case';
    line.setAttribute(ASK_CARD_CASE_ATTR, model.ask_id);
    if (caseHref !== null) line.setAttribute('href', caseHref);
    line.textContent = `Its case: “${caseTitle}”`;
    card.appendChild(line);
  };

  /** D-423 P3b — where a number it types came from, each email with a link to open it, and why it asks here. P3c — with a
   *  sign-in code its yes types, and what the email says of it. */
  const appendTypedFrom = (): void => {
    const typed = model.typed_from;
    if (typed === undefined) return;
    const box = doc.createElement('div');
    box.className = 'rx-ask-card-typed-from';
    box.setAttribute(ASK_CARD_TYPED_FROM_ATTR, model.ask_id);
    for (const { words, email, says } of typed.sources) {
      const line = doc.createElement('p');
      const said = doc.createElement('span');
      said.textContent = words;
      line.appendChild(said);
      const href = email === undefined ? undefined : options.emailHref?.(email);
      if (typeof href === 'string' && /^#data\//u.test(href)) {
        const open = doc.createElement('a');
        open.setAttribute('href', href);
        open.textContent = 'Open the email';
        open.setAttribute('aria-label', contextualActionLabel('Open the email', words));
        line.appendChild(open);
      }
      box.appendChild(line);
      if (model.email_code !== undefined && email !== undefined && email.slug === typed.code_in?.slug && email.record_id === typed.code_in.record_id) {
        const code = doc.createElement('p');
        code.className = 'rx-ask-card-email-code';
        code.setAttribute(ASK_CARD_EMAIL_CODE_ATTR, model.ask_id);
        code.textContent = model.email_code;
        box.appendChild(code);
      }
      if (says !== undefined) {
        const around = doc.createElement('p');
        around.className = 'rx-ask-card-typed-from-why';
        around.textContent = emailSays(says);
        box.appendChild(around);
      }
    }
    if (typed.why !== undefined) {
      const why = doc.createElement('p');
      why.className = 'rx-ask-card-typed-from-why';
      why.textContent = typed.why;
      box.appendChild(why);
    }
    card.appendChild(box);
  };

  /** D-410 slice 10, part 3 (§17.1) — a held batch's calls, each by its number in the text, with its case linked to its
   *  Chat. A case with no Chat, or a host with none, is named. */
  const appendHeldCalls = (): void => {
    const calls = model.held_batch?.calls ?? [];
    if (calls.length === 0) return;
    const box = doc.createElement('div');
    box.className = 'rx-ask-card-held-calls';
    box.setAttribute(ASK_CARD_HELD_CALLS_ATTR, model.ask_id);
    const heading = doc.createElement('p');
    heading.className = 'rx-ask-card-held-calls-title';
    heading.textContent = ASK_CARD_HELD_CALLS_HEADING;
    box.appendChild(heading);
    const list = doc.createElement('ul');
    list.className = 'rx-ask-card-held-calls-list';
    for (const call of calls) {
      const item = doc.createElement('li');
      item.setAttribute(ASK_CARD_HELD_CALL_ATTR, String(call.n));
      const number = doc.createElement('span');
      number.className = 'rx-ask-card-held-call-n';
      number.textContent = `${String(call.n)}.`;
      const href = options.heldCallHref?.(call);
      const linked = typeof href === 'string' && /^#chat\//u.test(href) ? href : null;
      const name = doc.createElement(linked !== null ? 'a' : 'span');
      name.className = 'rx-ask-card-held-call-case';
      if (linked !== null) name.setAttribute('href', linked);
      const title = call.case_title?.replace(/\s+/gu, ' ').trim() ?? '';
      name.textContent = title !== '' ? `“${title}”` : 'Its case';
      item.appendChild(number);
      item.appendChild(name);
      list.appendChild(item);
    }
    box.appendChild(list);
    card.appendChild(box);
  };

  const appendTechnicalBits = (technical: ReadonlyArray<{ label: string; value: string }>): void => {
    if (technical.length === 0) return;
    const details = doc.createElement('details');
    details.className = 'rx-ask-card-details';
    details.setAttribute(ASK_CARD_DETAILS_ATTR, '');
    details.open = showsInFold;
    const detailsSummary = doc.createElement('summary');
    detailsSummary.textContent = `The technical bits (${String(technical.length)})`;
    detailsSummary.setAttribute('aria-label', `The technical bits for ${actionSubject} (${String(technical.length)})`);
    const list = doc.createElement('dl');
    appendRows(list, technical, 'rx-ask-card-detail-row');
    details.appendChild(detailsSummary);
    details.appendChild(list);
    card.appendChild(details);
  };

  if (automation !== null && automationAsk !== undefined) {
    // D-410 slice 4a, part 2 (§7, §15.5) — what the call does, in its opening's words and the rows the server gives
    // whole (a reply keeps its line breaks); why it asks; then the technical bits. The Action row a recipe's ask shows
    // is left out: the technical bits have an Action row of their own, the action's term and rank.
    const lead = doc.createElement('p');
    lead.className = 'rx-ask-card-text';
    lead.textContent = automation.opening;
    card.appendChild(lead);
    if (automation.consequence !== null) {
      const consequence = doc.createElement('p');
      consequence.className = automation.consequence === `${WRITE_STAYS_IN_RECUED_CLAUSE}.`
        ? 'rx-ask-card-consequence rx-ask-card-consequence--local'
        : 'rx-ask-card-consequence';
      consequence.textContent = automation.consequence;
      card.appendChild(consequence);
    }
    // Which conversation it is, read before what it would send.
    appendCaseLine();
    const shown = openRows.length > 0
      ? openRows.map((row) => ({ label: askDetailLabel(row.label), value: row.value }))
      : askHighlights(automation.fields).map((field) => ({ label: humanizeAskField(field.key), value: field.value }));
    if (shown.length > 0) {
      const summary = doc.createElement('dl');
      summary.className = 'rx-ask-card-summary';
      summary.setAttribute(ASK_CARD_SUMMARY_ATTR, '');
      appendRows(summary, shown, 'rx-ask-card-summary-row');
      card.appendChild(summary);
    }
    // 2026-12-24 — its reasons in the open; how the grid came to them (a rank, a term, a cell) with the technical bits.
    const reasons = automationAsk.why.filter((row) => row.detail !== true);
    if (reasons.length > 0) {
      const why = doc.createElement('div');
      why.className = 'rx-ask-card-why';
      why.setAttribute(ASK_CARD_WHY_ATTR, model.ask_id);
      const heading = doc.createElement('p');
      heading.className = 'rx-ask-card-why-title';
      heading.textContent = 'Why it asks';
      const list = doc.createElement('dl');
      list.setAttribute('aria-label', 'Why it asks');
      appendRows(list, reasons.map((row) => ({ label: askDetailLabel(row.label), value: row.value })),
        'rx-ask-card-detail-row');
      why.appendChild(heading);
      why.appendChild(list);
      card.appendChild(why);
    }
    appendAdvice();
    for (const paragraph of automation.prose) {
      const text = doc.createElement('p');
      text.className = 'rx-ask-card-text';
      text.textContent = paragraph;
      card.appendChild(text);
    }
    appendTechnicalBits([
      ...automationAsk.why.filter((row) => row.detail === true).map((row) => ({ label: askDetailLabel(row.label), value: row.value })),
      ...(automation.tool !== null ? [{ label: 'Tool', value: automation.tool }] : []),
      ...automation.fields.map((field) => ({ label: humanizeAskField(field.key), value: field.value })),
    ]);
  } else if (projected === null) {
    const appendWords = (text: string): void => {
      const body = doc.createElement('div');
      body.className = 'rx-ask-card-text';
      body.textContent = text;
      card.appendChild(body);
    };
    // D-423 P3c — the question for a sign-in code that came by email: what needs it, the code and its email, what to do.
    const beside = typedFromSaid(model), lines = model.text.split('\n'), at = lines.findIndex((line) => beside.has(oneSpaced(line)));
    // D-402 ruling 19 — the question before a run: what it will do, what that sends or changes, then its answers.
    const around = at >= 0 ? null : askWordsAroundRows(model);
    if (at >= 0) {
      appendWords(lines.slice(0, at).join('\n'));
      appendTypedFrom();
      appendWords(lines.slice(at).filter((line) => !beside.has(oneSpaced(line))).join('\n'));
    } else appendWords(around?.before ?? model.text);
    // 2026-12-28 — any other text says its values itself (an app's direct call): what it covers comes below it, once asked for.
    if (around !== null || options.shownDetails !== undefined) {
      const summary = doc.createElement('dl');
      summary.className = 'rx-ask-card-summary';
      summary.setAttribute(ASK_CARD_SUMMARY_ATTR, '');
      appendRows(summary, openRows.map((row) => ({ label: askDetailLabel(row.label), value: row.value })), 'rx-ask-card-summary-row');
      card.appendChild(summary);
      if (around !== null && around.after !== '') appendWords(around.after);
      appendTechnicalBits(foldedRows.map((row) => ({ label: askDetailLabel(row.label), value: row.value })));
    }
    // D-410 part 5b, step 4 — an AI automation's ask that is not a held call (a lead's) names its case too.
    if (automationAsk !== undefined) appendCaseLine();
    // D-410 slice 10, part 3 — a held batch, each of its calls' cases.
    appendHeldCalls();
    appendAdvice();
  } else {
    if (projected.consequence !== null) {
      const consequence = doc.createElement('p');
      // The warning colour is for a consequence that warns. A write that stays
      // in Recued is still held, but painting its sentence red says the
      // opposite of what it says in words.
      consequence.className = projected.consequence === `${WRITE_STAYS_IN_RECUED_CLAUSE}.`
        ? 'rx-ask-card-consequence rx-ask-card-consequence--local'
        : 'rx-ask-card-consequence';
      consequence.textContent = projected.consequence;
      card.appendChild(consequence);
    }
    if (projected.aiWrites) {
      // D-409 slice 2 (spec §3) — above the values it is about, as `Started by` is: who wrote them changes how a
      // reviewer reads each one.
      const note = doc.createElement('p');
      note.className = 'rx-ask-card-ai-note';
      note.setAttribute(ASK_CARD_AI_NOTE_ATTR, '');
      note.textContent = TRIGGER_PREAPPROVAL_AI_NOTE;
      card.appendChild(note);
    }
    if (projected.emailPicks) {
      // D-348 A10 — above the values, as the AI's line is: which record the email picked is what the owner checks.
      const note = doc.createElement('p');
      note.className = 'rx-ask-card-ai-note';
      note.setAttribute(ASK_CARD_EMAIL_NOTE_ATTR, '');
      note.textContent = projected.pickedNote ?? MAIL_FACT_PICKED_NOTE;
      card.appendChild(note);
    }
    if (projected.senderNote !== undefined) {
      const note = doc.createElement('p');
      note.className = 'rx-ask-card-ai-note';
      note.setAttribute(ASK_CARD_SENDER_NOTE_ATTR, '');
      note.textContent = projected.senderNote;
      card.appendChild(note);
    }
    // Above the values too: where a number came from is what a yes to typing it goes by.
    appendTypedFrom();

    const summary = doc.createElement('dl');
    summary.className = 'rx-ask-card-summary';
    summary.setAttribute(ASK_CARD_SUMMARY_ATTR, '');
    const appendSummaryRow = (labelText: string, valueText: string): void => {
      const row = doc.createElement('div');
      row.className = 'rx-ask-card-summary-row';
      const label = doc.createElement('dt');
      label.textContent = labelText;
      const value = doc.createElement('dd');
      value.textContent = valueText;
      row.appendChild(label);
      row.appendChild(value);
      summary.appendChild(row);
    };
    // ⛔ THE ACTION BY ITS NAME, NOT ITS ID. The row read "mail-send" under a
    // title in the owner's words (owner, 2026-10-19). The server names the
    // action when it can ("Send an email"); otherwise an ask in the owner's words
    // keeps the id with the other ids, in the technical bits. Only an older
    // server's ask, whose first line was its ids, still shows it here.
    const actionName = model.action_name?.trim() || undefined;
    const idInSummary = actionName === undefined && !projected.ownerWords;
    if (actionName !== undefined) appendSummaryRow('Action', actionName);
    else if (idInSummary) appendSummaryRow('Action', projected.operation);
    if (projected.target !== null) appendSummaryRow('Target', projected.target);
    // D-161 Part B — ABOVE the highlights, not inside Technical details. The
    // highlights are the values the call would send; who supplied them changes
    // how a reviewer reads every one of them, so it cannot sit behind a
    // disclosure the reviewer may never open.
    if (projected.origin !== null) appendSummaryRow('Started by', projected.origin);
    // D-270 — server-resolved rows win over the prose scrape. The scraped
    // highlights stay as the fallback for every ask the server could not resolve
    // (owner ruling: that case is just an ordinary card), so this is a
    // replacement at the row level and never a second block.
    if (model.details !== undefined && model.details.length > 0) {
      // ⛔ HUMANIZE AN UNLABELLED ROW, OR THIS REPLACEMENT IS A REGRESSION.
      // `buildAskLandingDetails` falls back to the RAW arg key when a field
      // declares no label, while the scraped path it replaces always ran
      // `humanizeAskField`. Without this, making the server rows authoritative
      // turns "Top tier kind" into `top_tier_kind` on exactly the fields whose
      // pack never bothered to name them.
      // ⚠ Applied ONLY to an identifier-shaped label, never to a declared one:
      // `humanizeAskField` splits on `[._-]`, which would mangle a real label
      // like "e-mail" into "E mail".
      for (const row of openRows) appendSummaryRow(askDetailLabel(row.label), row.value);
    } else {
      for (const field of projected.highlights) {
        appendSummaryRow(humanizeAskField(field.key), field.value);
      }
    }
    // A call that sends nothing has nothing to list: no empty box.
    if (summary.children.length > 0) card.appendChild(summary);
    // Beside the server's rows, only a sequence, whose steps no row lists; and never what the lines above say already.
    const said = typedFromSaid(model);
    const browser = (projected.browser ?? []).filter((line) => !said.has(line));
    if (browser.length > 0 && ((model.details ?? []).length === 0 || browser[0]!.endsWith('in order:'))) {
      const words = doc.createElement('div');
      words.className = 'rx-ask-card-browser';
      words.setAttribute(ASK_CARD_BROWSER_ATTR, model.ask_id);
      words.textContent = browser.join('\n');
      card.appendChild(words);
    }
    appendAdvice();

    const details = doc.createElement('details');
    details.className = 'rx-ask-card-details';
    details.setAttribute(ASK_CARD_DETAILS_ATTR, '');
    details.open = showsInFold;
    const detailsSummary = doc.createElement('summary');
    const technicalDetailCount = projected.fields.length
      + foldedRows.length
      + 2
      + (idInSummary ? 0 : 1)
      + (projected.target === null ? 0 : 1)
      + (projected.reason === null ? 0 : 1);
    detailsSummary.textContent = `The technical bits (${technicalDetailCount})`;
    detailsSummary.setAttribute(
      'aria-label',
      `The technical bits for ${actionSubject} (${technicalDetailCount})`,
    );
    details.appendChild(detailsSummary);
    const detailsList = doc.createElement('dl');
    const appendDetail = (labelText: string, valueText: string): void => {
      const row = doc.createElement('div');
      row.className = 'rx-ask-card-detail-row';
      const label = doc.createElement('dt');
      label.textContent = labelText;
      const value = doc.createElement('dd');
      value.textContent = valueText;
      row.appendChild(label);
      row.appendChild(value);
      detailsList.appendChild(row);
    };
    appendDetail('Recipe', projected.recipe);
    appendDetail('Step', projected.step);
    if (!idInSummary) appendDetail('Action', projected.operation);
    if (projected.target !== null) appendDetail('Target', projected.target);
    if (projected.reason !== null) appendDetail('Reason', projected.reason);
    for (const row of foldedRows) appendDetail(askDetailLabel(row.label), row.value);
    for (const field of projected.fields) {
      appendDetail(humanizeAskField(field.key), field.value);
    }
    details.appendChild(detailsList);
    card.appendChild(details);
  }

  if (model.resource_review) {
    const review = doc.createElement('pre');
    review.className = 'rx-ask-card-resource-review';
    review.setAttribute('data-resource-review', '');
    review.setAttribute('role', 'region');
    review.setAttribute('aria-label', 'Reviewed changes');
    review.setAttribute('tabindex', '0');
    review.textContent = renderResourceReview(model.resource_review);
    card.appendChild(review);
  }

  // What the approval covers, for the owner to read before they answer. It answers nothing.
  const onHiddenValues = handlers.onHiddenValues;
  if (onHiddenValues !== undefined && approvalHides(model)) {
    const show = doc.createElement('button');
    show.type = 'button';
    show.className = 'rx-ask-card-show-hidden';
    show.setAttribute(ASK_CARD_SHOW_HIDDEN_ATTR, model.ask_id);
    show.textContent = options.shownDetails !== undefined ? 'Hide them again' : 'Show hidden values';
    let asked = false;
    show.addEventListener('click', () => {
      if (asked) return;
      asked = true;
      const focused = doc.activeElement === show;
      onHiddenValues().then(
        (why) => {
          if (typeof why === 'string') { asked = false; show.textContent = why; }
          else if (focused) doc.querySelector<HTMLElement>(`[${ASK_CARD_SHOW_HIDDEN_ATTR}="${model.ask_id}"]`)?.focus({ preventScroll: true });
        },
        () => { asked = false; show.textContent = 'Recued could not show them. Try again.'; },
      );
    });
    card.appendChild(show);
  }

  // D-234 § 234.3 — the READ affordance, between the body and the buttons.
  //
  // ⛔ EVERY OTHER STRING ON THIS CARD IS `textContent`; AN `href` IS NOT. The
  // module contract above says all server-derived text is set inert — that
  // guarantee does not extend to an attribute the browser NAVIGATES, where
  // `htmlEscape`-style handling leaves `javascript:` intact. Hence a scheme
  // allowlist, duplicated rather than imported: `packages/ui-shared` keeps zero
  // dependency on the notification block, so this is the same rule as
  // `safeHttpUrl`, enforced where the anchor is actually built.
  //
  // ⚠ Not a button and not `onAnswer` — reading is not answering. The card
  // stays a decision surface; this only says where the subject can be read.
  const linkHref = typeof model.link_url === 'string'
    && /^https?:\/\//i.test(model.link_url)
    ? model.link_url
    : null;
  if (linkHref !== null) {
    const link = doc.createElement('a');
    link.className = 'rx-ask-card-link';
    link.setAttribute(ASK_CARD_LINK_ATTR, model.ask_id);
    link.setAttribute('href', linkHref);
    link.textContent = 'Open the full details';
    link.setAttribute('aria-label', `Open the full details for ${actionSubject}`);
    card.appendChild(link);
  }
  // D-336 slice N — and a held chat write's card in Chat, where it is changed before the yes.
  // An in-app route only: anything else is not the host's link, and is dropped.
  if (typeof options.chatHref === 'string' && /^#chat\//.test(options.chatHref)) {
    const chat = doc.createElement('a');
    chat.className = 'rx-ask-card-link';
    chat.setAttribute(ASK_CARD_CHAT_LINK_ATTR, model.ask_id);
    chat.setAttribute('href', options.chatHref);
    chat.textContent = options.chatChangeable === true ? 'Change it in Chat' : 'Review in Chat';
    chat.setAttribute('aria-label', contextualActionLabel(chat.textContent, actionSubject));
    card.appendChild(chat);
  }
  // D-410 slice 4b (§17.1) — and the record an AI automation's call acts on, on its page in Data: a reply's email, read
  // before the reply goes. An in-app route only, as the Chat's is. D-410 part 5d, step 4a — or the document a send's ask
  // would send, read before it goes.
  const recordKind = model.ai_automation?.record?.kind;
  if ((recordKind === 'email' || recordKind === 'file')
    && typeof options.recordHref === 'string' && /^#data\//u.test(options.recordHref)) {
    const record = doc.createElement('a');
    record.className = 'rx-ask-card-link';
    record.setAttribute(ASK_CARD_RECORD_LINK_ATTR, model.ask_id);
    record.setAttribute('href', options.recordHref);
    record.textContent = recordKind === 'file' ? 'Read the document' : 'Open the email';
    record.setAttribute('aria-label', contextualActionLabel(
      recordKind === 'file' ? 'Read the document it would send' : 'Open the email it answers', actionSubject));
    card.appendChild(record);
  }

  // Inline error line — hidden until a submit fails. Created up front so
  // the click handlers can toggle it; appended after the action row.
  const errorEl = doc.createElement('div');
  errorEl.className = 'rx-ask-card-error';
  errorEl.setAttribute(ASK_CARD_ERROR_ATTR, model.ask_id);
  errorEl.setAttribute('role', 'alert');
  errorEl.textContent = options.errorMessage ?? 'Recued could not send that. Try again.';
  errorEl.hidden = options.errorMessage == null;
  const answerErrorText = errorEl.textContent;

  // D-234 § 234.4f — the document behind the question, in a disclosure. ⛔ It is
  // rendered from the ASK RECORD, never from `message.text` — the notification
  // that reaches Slack / Telegram / email carries the question alone, and this
  // element only ever exists on a surface the owner is signed in to.
  const bodyWrap = doc.createElement('details');
  bodyWrap.className = 'rx-ask-card-body';
  if (model.body !== undefined && model.body !== '') {
    bodyWrap.setAttribute(ASK_CARD_BODY_ATTR, model.ask_id);
    const bodySummary = doc.createElement('summary');
    bodySummary.className = 'rx-ask-card-body-summary';
    bodySummary.textContent = 'Read what this is about';
    const bodyText = doc.createElement('pre');
    bodyText.className = 'rx-ask-card-body-text';
    // ⚠ `textContent`, never `innerHTML` — this string was written by ANOTHER
    // SERVER'S OWNER and arrives verbatim. The card is DOM-built precisely so a
    // peer cannot put markup on the reader's screen.
    bodyText.textContent = model.body;
    bodyWrap.appendChild(bodySummary);
    bodyWrap.appendChild(bodyText);
  }

  // D-234 § 234.4e — the written reason. Rendered ONLY when the ask invited one,
  // so an ordinary approval card is unchanged (no field, no label, no extra tab
  // stop). A textarea rather than an input: a reason is prose, and a
  // single-line box silently truncates the reader's attention to a phrase.
  const noteWrap = doc.createElement('div');
  noteWrap.className = 'rx-ask-card-note';
  const noteEl = retained?.field ?? doc.createElement('textarea');
  // Build around the existing field without moving it into the detached
  // draft card: even a temporary detach clears Chromium's native Undo stack.
  const noteSlot = retained ? doc.createTextNode('') : noteEl;
  let noteRequiredError: HTMLElement | null = null;
  if (model.note_prompt !== undefined) {
    const required = model.note_prompt === 'required';
    const noteId = `rx-ask-note-${model.ask_id}`;
    const label = doc.createElement('label');
    label.className = 'rx-ask-card-note-label';
    label.setAttribute('for', noteId);
    // ⚠ The label says which it is. "Why (required)" is the difference between a
    // user who types and one who hits a guard they did not see coming.
    label.textContent = required ? 'Why? (required)' : 'Add a note (optional)';
    noteEl.id = noteId;
    noteEl.className = 'rx-ask-card-note-input';
    noteEl.setAttribute(ASK_CARD_NOTE_ATTR, model.ask_id);
    noteEl.rows = 3;
    // ⚠ MIRRORS THE SERVER'S `ASK_NOTE_MAX`. The block caps at 600 on entry, so
    // an unbounded box would silently discard the tail of what someone wrote —
    // the surface must not let them type what will not survive.
    noteEl.maxLength = 600;
    if (required) noteEl.required = true;
    noteEl.placeholder = required
      ? 'Say why — this answer needs a reason'
      : 'Why, or what you want instead';
    noteRequiredError = doc.createElement('div');
    noteRequiredError.className = 'rx-ask-card-note-error';
    noteRequiredError.setAttribute('role', 'alert');
    noteRequiredError.textContent = 'A reason is required before you can answer.';
    noteRequiredError.hidden = true;
    noteWrap.appendChild(label);
    noteWrap.appendChild(noteSlot);
    noteWrap.appendChild(noteRequiredError);
  } else {
    noteWrap.hidden = true;
  }

  const actions = doc.createElement('div');
  actions.className = 'rx-ask-card-actions';

  const confirmation = doc.createElement('div');
  confirmation.className = 'rx-ask-card-confirm';
  confirmation.setAttribute(ASK_CARD_CONFIRM_ATTR, model.ask_id);
  confirmation.setAttribute('role', 'status');
  confirmation.hidden = true;

  const buttonOptions: Array<{ button: HTMLButtonElement; option: AskCardOption }> = [];
  // D-188 — an option the owner's pause holds back: shown, never sent, never re-enabled.
  const pausedAllowed = model.paused !== undefined ? new Set(model.paused.allowed_options) : undefined;
  const heldByPause = (option: AskCardOption): boolean =>
    pausedAllowed !== undefined && !pausedAllowed.has(option.id);
  let pending = options.busy === true || options.takingOver === true;
  let armedOptionId: string | null = null;
  // D-410 slice 4a, part 2 — Take over, guarded with the answers: one of them at a time.
  let takeOverButton: HTMLButtonElement | null = null;
  let takeOverLabel = '';
  const setOptionLabel = (
    button: HTMLButtonElement,
    label: string,
  ): void => {
    button.textContent = label;
    button.setAttribute(
      'aria-label',
      contextualActionLabel(label, actionSubject),
    );
  };
  const pendingLabel = (option: AskCardOption): string => {
    // D-410 slice 10, part 3 — a held batch's two answers, by what they do.
    if (option.id === 'release') return 'Releasing…';
    if (option.id === 'hold') return 'Holding…';
    if (option.id === BROWSER_SECRET_OFFER_OPTION) return 'Typing it in…';
    const intent = askOptionIntent(option);
    return intent === 'approve'
      ? 'Approving…'
      : intent === 'reject'
        ? 'Rejecting…'
        : 'Submitting…';
  };
  const setBusy = (optionId: string | undefined): void => {
    takeOverButton?.setAttribute('aria-disabled', 'true');
    for (const row of buttonOptions) {
      row.button.setAttribute('aria-disabled', 'true');
      if (row.option.id === optionId) {
        row.button.setAttribute('aria-busy', 'true');
        setOptionLabel(row.button, pendingLabel(row.option));
      } else {
        row.button.removeAttribute('aria-busy');
        setOptionLabel(row.button, row.option.label);
      }
    }
  };
  const clearBusy = (): void => {
    if (takeOverButton !== null) {
      takeOverButton.removeAttribute('aria-disabled');
      takeOverButton.removeAttribute('aria-busy');
      setOptionLabel(takeOverButton, takeOverLabel);
    }
    for (const row of buttonOptions) {
      if (!heldByPause(row.option)) row.button.removeAttribute('aria-disabled');
      row.button.removeAttribute('aria-busy');
    }
  };
  /** Every answer as it was before one of them was asked about a second time. */
  const disarm = (): void => {
    armedOptionId = null;
    asking.delete(model.ask_id);
    confirmation.hidden = true;
    resetOptionButtons();
  };
  const resetOptionButtons = (): void => {
    for (const row of buttonOptions) {
      const intent = askOptionIntent(row.option);
      row.button.className = `rx-ask-card-btn rx-ask-card-btn--${intent}`;
      setOptionLabel(row.button, row.option.label);
      row.button.setAttribute('aria-pressed', 'false');
    }
  };
  const askAgain = (option: AskCardOption, button: HTMLButtonElement, words: string): void => {
    armedOptionId = option.id;
    asking.set(model.ask_id, { card: retained?.card ?? card, option_id: option.id });
    resetOptionButtons();
    button.className = 'rx-ask-card-btn rx-ask-card-btn--confirming';
    setOptionLabel(button, askConfirmLabel(option.label));
    button.setAttribute('aria-pressed', 'true');
    confirmation.hidden = false;
    confirmation.textContent = words;
  };
  for (const option of model.options) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    const intent = askOptionIntent(option);
    btn.className = `rx-ask-card-btn rx-ask-card-btn--${intent}`;
    btn.setAttribute(ASK_CARD_OPTION_ATTR, option.id);
    btn.setAttribute('data-intent', intent);
    btn.setAttribute('aria-pressed', 'false');
    setOptionLabel(btn, option.label);
    if (askConfirmWords(model, option) !== undefined) btn.setAttribute(ASKS_AGAIN_ATTR, askConfirmLabel(option.label));
    if (heldByPause(option)) {
      btn.setAttribute('aria-disabled', 'true');
      btn.setAttribute(ASK_CARD_PAUSED_OPTION_ATTR, '');
    }
    btn.addEventListener('click', (event) => {
      // `aria-disabled` deliberately keeps the active option in the tab order,
      // so every activation path needs this explicit single-flight guard.
      if (pending || heldByPause(option) || !answerClickCounts(model.ask_id, event)) return;
      const confirmWords = askConfirmWords(model, option);
      if (confirmWords !== undefined && armedOptionId !== option.id) {
        askAgain(option, btn, confirmWords);
        return;
      }
      // Another answer than the one asked about a second time: that question is over.
      if (armedOptionId !== null && armedOptionId !== option.id) disarm();
      // First submitted answer wins on this surface. Keep the chosen button
      // focusable while every option is guarded, so keyboard focus and visible
      // progress retain the exact async owner instead of falling to <body>.
      // ⛔ ENFORCE `required` HERE, BEFORE anything is submitted. The server
      // treats a missing required note as an INVALID reply and no-ops it — which
      // on this surface would look like a click that did nothing and an ask that
      // stayed open. Catching it client-side turns a silent no-op into a
      // sentence. (The server check remains the authority; this is the
      // affordance, not the gate.)
      if (model.note_prompt === 'required' && noteEl.value.trim() === '') {
        if (noteRequiredError !== null) noteRequiredError.hidden = false;
        noteEl.focus({ preventScroll: true });
        return;
      }
      if (noteRequiredError !== null) noteRequiredError.hidden = true;
      const ownedFocus = doc.activeElement === btn;
      const settledLabel = btn.textContent ?? option.label;
      asking.delete(model.ask_id);
      pending = true;
      setBusy(option.id);
      const focusAfterBusy = doc.activeElement;
      errorEl.hidden = true;
      // Call `onAnswer` SYNCHRONOUSLY (the async IIFE body runs up to the
      // first `await` before suspending), so a click fires the submit in
      // the same tick — then await its promise only to drive the reject →
      // re-enable + inline-error path.
      void (async () => {
        try {
          // ⚠ Trimmed, and the second argument is OMITTED entirely when there is
          // no note — not passed as `undefined`.
          //
          // ⛔ THAT DISTINCTION IS NOT PEDANTRY: it is what keeps the call shape
          // BYTE-IDENTICAL for the ~all asks that invite no reason. Passing an
          // explicit `undefined` changed `toHaveBeenCalledWith(id)` for every
          // existing consumer and broke two shipped tests — a silent behaviour
          // change to every approval card in the product, to carry a field they
          // do not have. An ask with no note field has no note argument.
          const typed = model.note_prompt !== undefined ? noteEl.value.trim() : '';
          await sendAnswer(model.ask_id, () => (typed === '' ? handlers.onAnswer(option.id) : handlers.onAnswer(option.id, typed)));
        } catch (cause) {
          pending = false;
          clearBusy();
          setOptionLabel(btn, settledLabel);
          // D-410 ruling 17 — an answer the owner cancelled in the warning before it (an AI automation's records start
          // the recipe it would always allow) sent nothing and failed at nothing: the card is as it was, unanswered.
          if ((cause as { code?: unknown } | null | undefined)?.code === 'aborted') disarm();
          else {
            errorEl.textContent = answerErrorText;
            errorEl.hidden = false;
          }
          if (ownedFocus && doc.activeElement === focusAfterBusy) {
            btn.focus({ preventScroll: true });
          }
        }
      })();
    });
    buttonOptions.push({ button: btn, option });
    actions.appendChild(btn);
  }
  const open = asking.get(model.ask_id);
  for (const { button, option } of open?.card.isConnected === true ? buttonOptions : []) {
    const words = option.id === open?.option_id && !heldByPause(option) ? askConfirmWords(model, option) : undefined;
    if (words !== undefined) askAgain(option, button, words);
  }
  // D-410 slice 4a, part 2 — Take over (ruling 15): the owner answers the case themselves. Not one of the answers: it
  // withdraws this ask and every other in the case, and keeps a reply among them in its Chat as a draft. A case the
  // owner holds already (an escalation) offers to withdraw what still waits in it, the same call.
  // D-410 part 5b, step 4 — a lead's ask is not withdrawn by it: whether the sender is a lead waits for its own answer.
  // In a case the owner holds, there is nothing for it to do here, so the card says the case is theirs instead, which
  // its text may not: the text says how the case stood when the ask was raised.
  const onTakeOver = handlers.onTakeOver;
  const leadAsk = automationAsk?.lead === true;
  const takeOverRow = leadAsk && automationAsk?.handed_over === true ? (() => {
    const row = doc.createElement('div');
    row.className = 'rx-ask-card-take-over';
    const note = doc.createElement('span');
    note.className = 'rx-ask-card-take-over-hint';
    note.setAttribute(ASK_CARD_CASE_HELD_ATTR, model.ask_id);
    note.textContent = AI_AUTOMATION_LEAD_CASE_HELD_WORDS;
    row.appendChild(note);
    return row;
  })() : automationAsk !== undefined && automationAsk.order !== true && onTakeOver !== undefined ? (() => {
    const yours = automationAsk.handed_over === true;
    takeOverLabel = yours ? 'Withdraw it' : 'Take over';
    const busyLabel = yours ? 'Withdrawing…' : 'Taking over…';
    const failed = yours ? 'Recued could not withdraw it. Try again.' : 'Recued could not take it over. Try again.';
    const row = doc.createElement('div');
    row.className = 'rx-ask-card-take-over';
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'rx-ask-card-btn rx-ask-card-btn--neutral';
    button.setAttribute(ASK_CARD_TAKE_OVER_ATTR, model.ask_id);
    setOptionLabel(button, takeOverLabel);
    const hint = doc.createElement('span');
    hint.className = 'rx-ask-card-take-over-hint';
    hint.id = `rx-ask-take-over-${model.ask_id}`;
    hint.textContent = yours
      ? 'The case is yours already. Withdrawn, a reply stays in its Chat as a draft.'
      : leadAsk ? AI_AUTOMATION_LEAD_TAKE_OVER_WORDS
        : noticeOf !== undefined ? AI_AUTOMATION_NOTICE_TAKE_OVER_WORDS
          : 'You answer the case yourself: its asks are withdrawn, and a reply stays in its Chat as a draft.';
    button.setAttribute('aria-describedby', hint.id);
    button.addEventListener('click', () => {
      if (pending) return;
      pending = true;
      setBusy(undefined);
      button.setAttribute('aria-busy', 'true');
      // Its name says what it is doing, as an answer's does: the visible words stay part of what a reader hears.
      setOptionLabel(button, busyLabel);
      errorEl.hidden = true;
      void (async () => {
        try {
          await onTakeOver();
        } catch {
          pending = false;
          clearBusy();
          errorEl.textContent = failed;
          errorEl.hidden = false;
        }
      })();
    });
    takeOverButton = button;
    if (options.takingOver === true) {
      button.setAttribute('aria-busy', 'true');
      setOptionLabel(button, busyLabel);
    }
    row.appendChild(button);
    row.appendChild(hint);
    return row;
  })() : null;
  if (pending) setBusy(options.busyOptionId);
  if (takeOverRow !== null) card.appendChild(takeOverRow);
  // D-234 § 234.4e — the reason sits ABOVE the buttons, deliberately: a field
  // discovered after the decision is a field nobody fills. Hidden entirely when
  // the ask invited no note, so an ordinary approval card is byte-identical.
  // The evidence comes before the reason, and both before the buttons: read,
  // then explain, then decide.
  if (model.body !== undefined && model.body !== '') card.appendChild(bodyWrap);
  if (model.note_prompt !== undefined) card.appendChild(noteWrap);
  // Right above the buttons, because it explains one of them. `allow_session`
  // is the option id the gateway offers it under (`ALLOW_SESSION_ASK_OPTION`).
  const terms = options.showSessionGrantTerms === true
    && projected !== null
    && model.options.some((option) => option.id === 'allow_session')
    ? splitSessionGrantTerms(model.text).terms
    : null;
  if (terms !== null) {
    const grant = doc.createElement('div');
    grant.className = 'rx-ask-card-grant';
    grant.setAttribute(ASK_CARD_GRANT_ATTR, model.ask_id);
    const lead = doc.createElement('p');
    lead.textContent = terms.lead;
    grant.appendChild(lead);
    if (terms.items.length > 0) {
      const list = doc.createElement('ul');
      for (const item of terms.items) {
        const entry = doc.createElement('li');
        entry.textContent = item;
        list.appendChild(entry);
      }
      grant.appendChild(list);
    }
    for (const line of terms.closing) {
      const closing = doc.createElement('p');
      closing.textContent = line;
      grant.appendChild(closing);
    }
    card.appendChild(grant);
  }
  // D-409 — and what its "Always allow" answers let happen, whom they reach among it, right above them too.
  const standing = options.showSessionGrantTerms === true && projected !== null
    ? standingOfferTerms(model.text, model.options.map((option) => option.label))
    : [];
  if (standing.length > 0) {
    const offers = doc.createElement('div');
    offers.className = 'rx-ask-card-grant';
    offers.setAttribute(ASK_CARD_STANDING_ATTR, model.ask_id);
    for (const paragraph of standing) {
      const line = doc.createElement('p');
      line.textContent = paragraph;
      offers.appendChild(line);
    }
    card.appendChild(offers);
  }
  // D-335 slice Z — the secret's own field and button, above the one option (to stop the task).
  // D-423 P3c — below the buttons, folded, where the ask offers the code from its email.
  const secret = model.secret_prompt === undefined ? undefined : renderAskSecret(doc, model, handlers.onSecret,
    options.busy === true || options.secretBusy === true, options.secretError, options.secretRemember === true);
  const offered = model.typed_from?.code_in !== undefined;
  if (secret !== undefined && !offered) card.appendChild(secret);
  // D-188 — why approving waits, right above the buttons it explains.
  if (model.paused !== undefined) {
    const paused = doc.createElement('p');
    paused.className = 'rx-ask-card-paused';
    paused.setAttribute(ASK_CARD_PAUSED_ATTR, model.ask_id);
    paused.setAttribute('role', 'status');
    paused.textContent = model.paused.message;
    card.appendChild(paused);
  }
  card.appendChild(actions);
  // 2026-12-26 — under the buttons, on every card: above them it pushed them down, and another answer came to stand where
  // the one just clicked had been.
  card.appendChild(confirmation);
  if (secret !== undefined && offered && handlers.onSecret !== undefined) {
    const other = doc.createElement('details');
    other.className = 'rx-ask-card-secret-other';
    if (options.secretBusy === true || options.secretError) other.setAttribute('open', '');
    const summary = doc.createElement('summary');
    summary.textContent = 'Use another code';
    other.appendChild(summary);
    other.appendChild(secret);
    card.appendChild(other);
  }
  card.appendChild(errorEl);
  if (retained) {
    keepAskChildren(retained.wrap, Array.from(noteWrap.childNodes).map(node => node === noteSlot ? noteEl : node));
    keepAskChildren(retained.card, Array.from(card.childNodes).map(node => node === noteWrap ? retained.wrap : node));
    return retained.card;
  }
  return card;
};

export type ApprovalCardDecision = 'approve' | 'reject';

/** Renderable subset of a server-side pending approval. Kept structural
 *  instead of importing `ServerPendingApproval` so `ui-shared` stays a
 *  leaf renderer for every client surface. */
export interface ApprovalCardModel {
  approval_id: string;
  recipe_id: string;
  step_id: string;
  ingredient_slug: string;
  risk_tier: 'write' | 'admin' | 'destructive';
  description: string;
  resolved_input: Record<string, unknown>;
  created_at: number;
  timeout_at: number;
  initiator_instance: string;
  /** D-174 #4 — optional route-resolved display names. The card prefers
   *  them over the raw ids in the meta line; absent → renders the id
   *  (back-compat: `recipe_id` / `initiator_instance` stay authoritative
   *  for the recipe href + any keying). */
  recipe_name?: string;
  initiator_label?: string;
}

export interface ApprovalCardLinks {
  recipeHref?: string;
  connectionHref?: string;
  runHref?: string;
  /** Distinguish exact-run review from a host's recipe-wide history fallback. */
  runLabel?: string;
}

export interface ApprovalCardHandlers {
  onResolve: (decision: ApprovalCardDecision) => void | Promise<void>;
  /** R20 — a gate that asks twice (`riskConfirmWords`) does not resolve on the
   *  first Approve click; it arms a confirm step. `onArm` fires on that first click (the host marks
   *  the card armed + re-renders → the danger-styled Confirm replaces Approve);
   *  `onDisarm` fires on Cancel. The host owns the armed flag so a confirm-in-
   *  progress survives a benign re-render (a background bus event shouldn't yank
   *  it away). There is NO auto-confirm — resolving needs a deliberate Confirm
   *  click — and a pending gate is immutable, so the armed decision stays bound
   *  to exactly the reviewed operation. Both are no-ops for a gate one click
   *  answers, and an absent `onArm` makes every card resolve at once
   *  (back-compat for any non-route consumer). */
  onArm?: () => void;
  onDisarm?: () => void;
}

export interface ApprovalCardOptions {
  links?: ApprovalCardLinks;
  /** Permanently unavailable (for example a timed-out gate). Uses native
   * disabled semantics because there is no pending action to retain. */
  disabled?: boolean;
  /** Temporarily settling. Actions remain focusable but guarded with ARIA so
   * the initiating control can visibly own progress through route repaints. */
  busy?: boolean;
  /** `APPROVAL_CARD_ACTION_ATTR` value of the action that owns `busy`. */
  busyAction?: string;
  disabledReason?: string;
  errorMessage?: string | null;
  /** R20 — host-owned armed state for the confirm step of a gate that asks
   *  twice (see `ApprovalCardHandlers.onArm`). Ignored for any other. */
  armed?: boolean;
}

/** Stable hook on the server-approval card root. */
export const APPROVAL_CARD_ATTR = 'data-recued-approval-card';
/** Stable hook on approve/reject buttons. */
export const APPROVAL_CARD_ACTION_ATTR = 'data-recued-approval-action';
/** Stable hook on cross-route links. */
export const APPROVAL_CARD_LINK_ATTR = 'data-recued-approval-link';
/** Stable hook on the inline resolve-error line. */
export const APPROVAL_CARD_ERROR_ATTR = 'data-recued-approval-error';
/** Stable hook on the stale/disabled reason line. */
export const APPROVAL_CARD_STATUS_ATTR = 'data-recued-approval-status';
/** Stable hook on the confirm step's caution line (armed state only). */
export const APPROVAL_CARD_CAUTION_ATTR = 'data-recued-approval-caution';

const formatEpochMs = (value: number): string => {
  if (!Number.isFinite(value)) return 'unknown time';
  return formatClientDateTime(value, { invalidText: 'unknown time' });
};

const formatResolvedInput = (input: Record<string, unknown>): string => {
  try {
    const text = JSON.stringify(input);
    if (text === undefined || text === '{}') return 'No resolved input';
    return text.length > 320 ? `${text.slice(0, 317)}...` : text;
  } catch {
    return 'Resolved input could not be displayed';
  }
};

/** Render one server-side pending approval as an interactive card. */
export const renderApprovalCard = (
  doc: Document,
  model: ApprovalCardModel,
  handlers: ApprovalCardHandlers,
  options: ApprovalCardOptions = {},
): HTMLElement => {
  const card = doc.createElement('div');
  card.className = 'rx-approval-card';
  card.setAttribute(APPROVAL_CARD_ATTR, model.approval_id);
  const actionSubject = model.description.trim() || `approval ${model.approval_id}`;

  const heading = doc.createElement('div');
  heading.className = 'rx-approval-card-title';
  heading.textContent = model.description;
  card.appendChild(heading);

  const meta = doc.createElement('div');
  meta.className = 'rx-approval-card-meta';
  meta.textContent = [
    model.ingredient_slug,
    model.risk_tier,
    `recipe ${model.recipe_name ?? model.recipe_id}`,
    `step ${model.step_id}`,
    `from ${model.initiator_label ?? model.initiator_instance}`,
  ].join(' · ');
  card.appendChild(meta);

  const timing = doc.createElement('div');
  timing.className = 'rx-approval-card-meta';
  timing.textContent = `requested ${formatEpochMs(model.created_at)} · expires ${formatEpochMs(model.timeout_at)}`;
  card.appendChild(timing);

  const input = doc.createElement('pre');
  input.className = 'rx-approval-card-input';
  input.textContent = formatResolvedInput(model.resolved_input);
  card.appendChild(input);

  const links = doc.createElement('div');
  links.className = 'rx-approval-card-links';
  const appendLink = (
    kind: 'recipe' | 'connection' | 'run',
    label: string,
    href: string | undefined,
  ): void => {
    if (href === undefined) return;
    const link = doc.createElement('a');
    link.setAttribute('href', href);
    link.setAttribute(APPROVAL_CARD_LINK_ATTR, kind);
    link.textContent = label;
    link.setAttribute('aria-label', `${label} for ${actionSubject}`);
    links.appendChild(link);
  };
  appendLink('recipe', 'Recipe', options.links?.recipeHref);
  appendLink('connection', 'Connection', options.links?.connectionHref);
  appendLink('run', options.links?.runLabel ?? 'Run audit', options.links?.runHref);
  if (links.children.length > 0) card.appendChild(links);

  const errorEl = doc.createElement('div');
  errorEl.className = 'rx-approval-card-error';
  errorEl.setAttribute(APPROVAL_CARD_ERROR_ATTR, model.approval_id);
  errorEl.setAttribute('role', 'alert');
  errorEl.textContent = options.errorMessage ?? 'Could not resolve approval - try again.';
  errorEl.hidden = options.errorMessage === undefined || options.errorMessage === null;

  const statusEl = doc.createElement('div');
  statusEl.className = 'rx-approval-card-status';
  statusEl.setAttribute(APPROVAL_CARD_STATUS_ATTR, model.approval_id);
  statusEl.textContent = options.disabledReason ?? '';
  statusEl.hidden = options.disabledReason === undefined;

  const armed = options.armed === true;
  // R20 — a gate for something that cannot be undone, or that changes account
  // settings or access (2026-12-26), arms a confirm step on the first Approve
  // click. Without an `onArm` handler the card keeps the immediate-resolve
  // behavior (back-compat for non-route consumers).
  const confirmWords = handlers.onArm === undefined ? undefined : riskConfirmWords(model.risk_tier);

  const actions = doc.createElement('div');
  actions.className = 'rx-approval-card-actions';

  const buttons: HTMLButtonElement[] = [];
  let pending = false;
  const accessibleVerb = (action: string, label: string): string =>
    action === 'cancel' ? 'Cancel confirmation' : label;
  const setActionLabel = (
    button: HTMLButtonElement,
    action: string,
    label: string,
  ): void => {
    button.textContent = label;
    button.setAttribute(
      'aria-label',
      contextualActionLabel(accessibleVerb(action, label), actionSubject),
    );
  };
  const setDisabled = (disabled: boolean): void => {
    for (const b of buttons) b.disabled = disabled;
  };
  const idleLabels = new Map<HTMLButtonElement, string>();
  const busyLabel = (action: string, fallback: string): string =>
    action === 'reject'
      ? 'Rejecting…'
      : action === 'approve' || action === 'confirm'
        ? 'Approving…'
        : fallback;
  const setBusy = (busy: boolean, ownerAction?: string): void => {
    for (const button of buttons) {
      const action = button.getAttribute(APPROVAL_CARD_ACTION_ATTR) ?? '';
      const idleLabel = idleLabels.get(button) ?? button.textContent ?? '';
      if (busy) {
        button.setAttribute('aria-disabled', 'true');
        if (action === ownerAction) {
          button.setAttribute('aria-busy', 'true');
          setActionLabel(button, action, busyLabel(action, idleLabel));
        } else {
          button.removeAttribute('aria-busy');
          setActionLabel(button, action, idleLabel);
        }
      } else {
        button.removeAttribute('aria-disabled');
        button.removeAttribute('aria-busy');
        setActionLabel(button, action, idleLabel);
      }
    }
  };
  /** A resolve button — fires `onResolve(decision)` behind the in-flight
   *  guard. `actionAttr` is decoupled from `decision` so "Confirm" carries
   *  its own hook while still resolving `approve`. */
  const makeResolveButton = (
    decision: ApprovalCardDecision,
    actionAttr: string,
    label: string,
    className: string,
  ): HTMLButtonElement => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.setAttribute(APPROVAL_CARD_ACTION_ATTR, actionAttr);
    setActionLabel(btn, actionAttr, label);
    btn.disabled = options.disabled === true;
    idleLabels.set(btn, label);
    btn.addEventListener('click', (event) => {
      if (pending || options.busy === true || btn.disabled || !answerClickCounts(model.approval_id, event)) return;
      pending = true;
      setBusy(true, actionAttr);
      errorEl.hidden = true;
      void (async () => {
        try {
          await sendAnswer(model.approval_id, () => handlers.onResolve(decision));
        } catch {
          pending = false;
          setDisabled(options.disabled === true);
          setBusy(options.busy === true, options.busyAction);
          errorEl.textContent =
            options.errorMessage ?? 'Could not resolve approval - try again.';
          errorEl.hidden = false;
        }
      })();
    });
    buttons.push(btn);
    return btn;
  };
  /** An arm / cancel toggle — flips host-owned state + triggers a re-render
   *  (which rebuilds this button), so it needs no in-flight guard. */
  const makeToggleButton = (
    actionAttr: string,
    label: string,
    className: string,
    onClick: () => void,
  ): HTMLButtonElement => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.setAttribute(APPROVAL_CARD_ACTION_ATTR, actionAttr);
    setActionLabel(btn, actionAttr, label);
    btn.disabled = options.disabled === true;
    idleLabels.set(btn, label);
    btn.addEventListener('click', (event) => {
      if (pending || options.busy === true || btn.disabled) return;
      // Taking it back gives no answer, so it is never too quick.
      if (actionAttr !== 'cancel' && !answerClickCounts(model.approval_id, event)) return;
      onClick();
    });
    buttons.push(btn);
    return btn;
  };

  if (confirmWords !== undefined && armed) {
    // Armed: Cancel + a danger-styled Confirm (resolves approve), and a
    // caution line under them. This is the REAL confirm that replaces the
    // old hollow Review-then-route.
    actions.appendChild(
      makeToggleButton(
        'cancel',
        'Cancel',
        'rx-approval-card-btn rx-approval-card-btn--reject',
        () => handlers.onDisarm?.(),
      ),
    );
    actions.appendChild(
      makeResolveButton(
        'approve',
        'confirm',
        'Confirm',
        'rx-approval-card-btn rx-approval-card-btn--confirm',
      ),
    );
  } else if (confirmWords !== undefined) {
    // Unarmed: Reject resolves immediately; Approve ARMS.
    actions.appendChild(
      makeResolveButton(
        'reject',
        'reject',
        'Reject',
        'rx-approval-card-btn rx-approval-card-btn--reject',
      ),
    );
    actions.appendChild(
      makeToggleButton(
        'arm',
        'Approve',
        'rx-approval-card-btn rx-approval-card-btn--approve',
        () => handlers.onArm?.(),
      ),
    );
  } else {
    // One click is enough (or no arm handler): Reject + immediate Approve.
    actions.appendChild(
      makeResolveButton(
        'reject',
        'reject',
        'Reject',
        'rx-approval-card-btn rx-approval-card-btn--reject',
      ),
    );
    actions.appendChild(
      makeResolveButton(
        'approve',
        'approve',
        'Approve',
        'rx-approval-card-btn rx-approval-card-btn--approve',
      ),
    );
  }

  card.appendChild(actions);
  if (confirmWords !== undefined && armed) {
    const caution = doc.createElement('div');
    caution.className = 'rx-approval-card-caution';
    caution.setAttribute(APPROVAL_CARD_CAUTION_ATTR, model.approval_id);
    caution.textContent = confirmWords;
    card.appendChild(caution);
  }
  card.appendChild(statusEl);
  card.appendChild(errorEl);
  setBusy(options.busy === true, options.busyAction);
  return card;
};

// ════════════════════════════════════════════════════════════════
// Chat plan-approval card (R20) — a D-137 write-plan pulled into #approvals
// ════════════════════════════════════════════════════════════════

/** Renderable subset of a pending chat write-plan (D-137). Structural so the
 *  webclient's `PendingChatPlan` satisfies it without importing chat types. */
export interface ChatPlanCardModel {
  resource_review?: import('@recued/contracts').ResourceReview;
  plan_id: string;
  /** Server-stamped lineage for a fresh approval after an uncertain action. */
  retry_of_plan_id?: string;
  tool: string;
  tier: 1 | 2 | 3;
  args: unknown;
  /** False when recovery can identify the pending plan but cannot recover the
   * exact reviewed payload. The card keeps safe rejection available while
   * withholding approval authority. Defaults to true for older consumers. */
  payload_available?: boolean;
}

export type ChatPlanCardDecision = 'approve' | 'reject';

export interface ChatPlanCardHandlers {
  /** Approve → `chat.plan.approve`; Reject → `chat.plan.cancel` (the host maps
   *  the verb — the wire verb is unchanged, only the LABEL is "Reject", R20).
   *  MAY be async: actions stay focusable but guarded while the promise is
   *  pending; a rejection clears the guard + shows the inline error. */
  onResolve: (decision: ChatPlanCardDecision) => void | Promise<void>;
  onRequestRevision?: () => void;
}

export interface ChatPlanCardOptions {
  /** Permanently unavailable card. Transient progress belongs in `busy`. */
  disabled?: boolean;
  /** Host-owned pending state, retained across composed-queue repaints. */
  busy?: boolean;
  /** Exact approve/reject action that owns the pending operation. */
  busyAction?: ChatPlanCardDecision;
  errorMessage?: string | null;
  /** Durable address for reviewing the plan in its originating Chat. */
  chatHref?: string;
}

/** Stable hook on the chat-plan card root (value = plan_id). */
export const CHAT_PLAN_CARD_ATTR = 'data-recued-chat-plan-card';
/** Stable hook on approve/reject buttons (value = the decision). */
export const CHAT_PLAN_CARD_ACTION_ATTR = 'data-recued-chat-plan-action';
/** Stable hook on the inline resolve-error line. */
export const CHAT_PLAN_CARD_ERROR_ATTR = 'data-recued-chat-plan-error';
/** Stable hook on the fresh-review explanation. */
export const CHAT_PLAN_CARD_RETRY_NOTICE_ATTR =
  'data-recued-chat-plan-retry-notice';
/** Stable hook on the non-executable recovered-payload explanation. */
export const CHAT_PLAN_CARD_UNAVAILABLE_NOTICE_ATTR =
  'data-recued-chat-plan-unavailable-notice';
/** Stable hook on the durable route back to the originating Chat message. */
export const CHAT_PLAN_CARD_CHAT_LINK_ATTR =
  'data-recued-chat-plan-chat-link';

const formatPlanArgs = (args: unknown): string => {
  try {
    const text = JSON.stringify(args);
    if (text === undefined || text === '{}' || text === 'null') return 'No arguments';
    return text.length > 320 ? `${text.slice(0, 317)}...` : text;
  } catch {
    return 'Arguments could not be displayed';
  }
};

/** Render one pending chat write-plan as an interactive card. Reuses the
 *  `.rx-approval-card*` visual shell so plans sit consistently in the unified
 *  #approvals list beside gates + asks. */
export const renderChatPlanCard = (
  doc: Document,
  model: ChatPlanCardModel,
  handlers: ChatPlanCardHandlers,
  options: ChatPlanCardOptions = {},
): HTMLElement => {
  const payloadAvailable = model.payload_available !== false;
  const actionSubject = model.tool.trim() || `plan ${model.plan_id}`;
  const card = doc.createElement('div');
  card.className = 'rx-approval-card';
  card.setAttribute(CHAT_PLAN_CARD_ATTR, model.plan_id);
  if (model.retry_of_plan_id !== undefined) {
    card.setAttribute('data-retry-of-plan-id', model.retry_of_plan_id);
  }

  const heading = doc.createElement('div');
  heading.className = 'rx-approval-card-title';
  heading.textContent =
    model.retry_of_plan_id === undefined
      ? `Run ${model.tool}`
      : `Fresh review: ${model.tool}`;
  card.appendChild(heading);

  const meta = doc.createElement('div');
  meta.className = 'rx-approval-card-meta';
  meta.textContent =
    model.retry_of_plan_id === undefined
      ? `chat plan · tier ${model.tier}`
      : `new permission after an uncertain outcome · tier ${model.tier}`;
  card.appendChild(meta);

  if (model.retry_of_plan_id !== undefined) {
    const notice = doc.createElement('p');
    notice.className = 'rx-approval-card-retry-notice';
    notice.setAttribute(CHAT_PLAN_CARD_RETRY_NOTICE_ATTR, '');
    notice.textContent =
      'The earlier permission was already used. Review these details again; '
      + 'approving this card grants new one-time permission but does not run it.';
    card.appendChild(notice);
  }

  if (!payloadAvailable) {
    const notice = doc.createElement('p');
    notice.className =
      'rx-approval-card-retry-notice rx-approval-card-unavailable-notice';
    notice.setAttribute(CHAT_PLAN_CARD_UNAVAILABLE_NOTICE_ATTR, '');
    notice.textContent =
      'The exact reviewed details are unavailable after recovery. '
      + 'This plan cannot be approved, but you can safely reject it.';
    card.appendChild(notice);
  }

  const input = doc.createElement('pre');
  input.className = 'rx-approval-card-input';
  input.textContent = payloadAvailable
    ? formatPlanArgs(model.args)
    : 'Reviewed arguments unavailable.';
  card.appendChild(input);
  if (payloadAvailable && model.resource_review) {
    const review = doc.createElement('pre');
    review.className = 'rx-approval-card-input';
    review.setAttribute('data-resource-review', '');
    review.textContent = renderResourceReview(model.resource_review);
    card.appendChild(review);
  }

  if (options.chatHref !== undefined) {
    const links = doc.createElement('div');
    links.className = 'rx-approval-card-links';
    const link = doc.createElement('a');
    link.setAttribute('href', options.chatHref);
    link.setAttribute(CHAT_PLAN_CARD_CHAT_LINK_ATTR, '');
    link.textContent = 'Review in Chat';
    link.setAttribute('aria-label', `Review ${actionSubject} in Chat`);
    links.appendChild(link);
    card.appendChild(links);
  }

  const errorEl = doc.createElement('div');
  errorEl.className = 'rx-approval-card-error';
  errorEl.setAttribute(CHAT_PLAN_CARD_ERROR_ATTR, model.plan_id);
  errorEl.setAttribute('role', 'alert');
  errorEl.textContent = options.errorMessage ?? 'Could not resolve plan - try again.';
  errorEl.hidden = options.errorMessage === undefined || options.errorMessage === null;

  const actions = doc.createElement('div');
  actions.className = 'rx-approval-card-actions';

  const buttons: HTMLButtonElement[] = [];
  let pending = options.busy === true;
  const setActionLabel = (
    button: HTMLButtonElement,
    label: string,
  ): void => {
    button.textContent = label;
    button.setAttribute(
      'aria-label',
      contextualActionLabel(label, actionSubject),
    );
  };
  const setBusy = (
    busy: boolean,
    busyAction?: ChatPlanCardDecision,
  ): void => {
    for (const b of buttons) {
      const action = b.getAttribute(
        CHAT_PLAN_CARD_ACTION_ATTR,
      ) as ChatPlanCardDecision;
      b.disabled = options.disabled === true
        || (
          action === 'approve'
          && !payloadAvailable
        );
      if (busy) {
        b.setAttribute('aria-disabled', 'true');
        if (action === busyAction) {
          b.setAttribute('aria-busy', 'true');
          setActionLabel(
            b,
            action === 'approve' ? 'Approving…' : 'Rejecting…',
          );
        } else {
          b.removeAttribute('aria-busy');
          setActionLabel(b, action === 'approve' ? 'Approve' : 'Reject');
        }
      } else {
        b.removeAttribute('aria-disabled');
        b.removeAttribute('aria-busy');
        setActionLabel(b, action === 'approve' ? 'Approve' : 'Reject');
      }
    }
  };
  const makeButton = (
    decision: ChatPlanCardDecision,
    label: string,
    className: string,
  ): HTMLButtonElement => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.setAttribute(CHAT_PLAN_CARD_ACTION_ATTR, decision);
    setActionLabel(btn, label);
    btn.disabled =
      options.disabled === true
      || (decision === 'approve' && !payloadAvailable);
    if (decision === 'approve' && !payloadAvailable) {
      btn.title = 'Recued needs the exact details before you can say yes.';
    }
    btn.addEventListener('click', (event) => {
      if (
        pending
        || btn.disabled
        || btn.getAttribute('aria-disabled') === 'true'
        || !answerClickCounts(model.plan_id, event)
      ) return;
      pending = true;
      setBusy(true, decision);
      errorEl.hidden = true;
      void (async () => {
        try {
          await sendAnswer(model.plan_id, () => handlers.onResolve(decision));
        } catch {
          pending = false;
          setBusy(false);
          errorEl.textContent =
            options.errorMessage ?? 'Could not resolve plan - try again.';
          errorEl.hidden = false;
        }
      })();
    });
    buttons.push(btn);
    return btn;
  };
  actions.appendChild(
    makeButton('reject', 'Reject', 'rx-approval-card-btn rx-approval-card-btn--reject'),
  );
  if (handlers.onRequestRevision && payloadAvailable) {
    const revise = doc.createElement('button');
    revise.type = 'button';
    revise.className = 'rx-approval-card-btn';
    revise.disabled = options.disabled === true || pending;
    setActionLabel(revise, 'Request a revision');
    revise.addEventListener('click', () => {
      if (!pending && !revise.disabled) handlers.onRequestRevision?.();
    });
    actions.appendChild(revise);
  }
  actions.appendChild(
    makeButton('approve', 'Approve', 'rx-approval-card-btn rx-approval-card-btn--approve'),
  );
  card.appendChild(actions);
  card.appendChild(errorEl);
  setBusy(pending, options.busyAction);
  return card;
};

/** Self-contained CSS for the card. No ancestor selectors — every rule
 *  targets `.rx-ask-card*` directly so the card looks consistent wherever
 *  it is injected (the bridge side panel, the webclient). Colours read the
 *  global CSS custom properties each host shell defines, with neutral
 *  fallbacks so the card is legible even with no theme variables present. */
export const ASK_CARD_STYLES = `${ASKS_AGAIN_STYLES}
.rx-ask-card-resource-review {
  max-width: 100%;
  max-height: 24rem;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 12px;
}
.rx-ask-card-resource-review:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}

.rx-ask-card {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px;
  margin: 8px 0;
  background: var(--surface);
}
.rx-ask-card-title {
  min-width: 0;
  font-weight: 650;
  font-size: 15px;
  margin-bottom: 6px;
  color: var(--fg);
  overflow-wrap: anywhere;
}
.rx-ask-card-age {
  min-width: 0;
  font-size: 12px;
  line-height: 1.4;
  margin-bottom: 6px;
  /* Secondary by default - the age is context for the decision, not the
     decision. It earns emphasis only once genuinely old, which a host can do
     by styling on the data-recued-ask-age value; the card hard-codes no
     staleness threshold, because "old" is preflight.stale_after_days-relative
     and that is owner-configurable.
     NOTE: no backticks in here - this block is inside a template literal. */
  color: var(--muted, var(--fg));
  opacity: 0.75;
}
.rx-ask-card-text {
  min-width: 0;
  font-size: 13px;
  line-height: 1.4;
  color: var(--fg);
  margin-bottom: 8px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.rx-ask-card-consequence {
  margin: 0 0 10px;
  font-size: 13px;
  line-height: 1.4;
  color: var(--danger);
  font-weight: 600;
}
.rx-ask-card-consequence--local {
  color: var(--fg);
}
.rx-ask-card-ai-note {
  margin: 0 0 10px;
  font-size: 13px;
  line-height: 1.4;
  color: var(--fg);
  font-weight: 600;
}
/* D-423 P3b - where a number it types came from, and why it asks here. */
.rx-ask-card-typed-from { min-width: 0; margin: 0 0 10px; font-size: 13px; line-height: 1.4; color: var(--fg); overflow-wrap: anywhere; }
.rx-ask-card-typed-from p { margin: 0 0 4px; font-weight: 600; }
.rx-ask-card-typed-from p:last-child { margin-bottom: 0; }
.rx-ask-card-typed-from a { margin-left: 6px; color: var(--accent, #2563eb); white-space: nowrap; }
.rx-ask-card-typed-from .rx-ask-card-typed-from-why { font-weight: 400; }
/* D-423 P3c - the sign-in code a yes types. */
.rx-ask-card-typed-from .rx-ask-card-email-code { margin: 8px 0; font: 600 26px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: 0.12em; }
.rx-ask-card-secret-other { min-width: 0; margin: 10px 0 0; font-size: 13px; }
.rx-ask-card-secret-other > summary { cursor: pointer; padding: 6px 0; color: var(--fg-muted, var(--fg)); }
/* What a held browser write does, each line as its ask says it. */
.rx-ask-card-browser { min-width: 0; margin: 10px 0 0; font-size: 13px; line-height: 1.5; color: var(--fg); white-space: pre-wrap; overflow-wrap: anywhere; }
.rx-ask-card-grant {
  min-width: 0;
  margin: 10px 0 0;
  padding: 2px 0 2px 10px;
  border-left: 3px solid var(--border);
  font-size: 12px;
  line-height: 1.45;
  color: var(--fg-muted, var(--fg));
  overflow-wrap: anywhere;
}
.rx-ask-card-grant p { margin: 0; }
.rx-ask-card-grant p + p { margin-top: 6px; }
.rx-ask-card-grant ul { margin: 6px 0; padding-left: 18px; }
.rx-ask-card-grant li { margin: 2px 0; }
.rx-ask-card-summary,
.rx-ask-card-details dl {
  display: grid;
  gap: 7px;
  margin: 0;
}
.rx-ask-card-summary { margin-bottom: 10px; }
.rx-ask-card-summary-row,
.rx-ask-card-detail-row {
  display: grid;
  grid-template-columns: minmax(72px, .35fr) minmax(0, 1fr);
  gap: 8px;
  align-items: start;
}
.rx-ask-card-summary dt,
.rx-ask-card-detail-row dt {
  min-width: 0;
  color: var(--fg-subtle);
  font-size: 11px;
  font-weight: 650;
  text-transform: uppercase;
  letter-spacing: .035em;
  overflow-wrap: anywhere;
}
.rx-ask-card-summary dd,
.rx-ask-card-detail-row dd {
  min-width: 0;
  margin: 0;
  color: var(--fg);
  font-size: 13px;
  line-height: 1.4;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.rx-ask-card-details {
  margin: 8px 0 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-sunk);
}
.rx-ask-card-details summary {
  color: var(--fg-muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.rx-ask-card-details[open] summary { margin-bottom: 10px; }
.rx-ask-card-confirm {
  min-width: 0;
  margin-top: 10px;
  padding: 8px 10px;
  border-left: 3px solid var(--danger);
  background: var(--danger-weak, var(--surface-sunk));
  color: var(--fg);
  font-size: 12px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.rx-ask-card-confirm[hidden] { display: none; }
/* D-188 — why approving waits while the server is paused: a deliberate state, not a fault. */
.rx-ask-card-paused {
  min-width: 0;
  margin: 10px 0 0;
  padding: 8px 10px;
  border-left: 3px solid var(--border);
  background: var(--surface-sunk);
  color: var(--fg);
  font-size: 12px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.rx-ask-card-actions {
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
.rx-ask-card-btn {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  min-height: 44px;
  padding: 9px 16px;
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  background: var(--surface);
  color: var(--fg);
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  line-height: 1.2;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.rx-ask-card-btn--approve {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
.rx-ask-card-btn--reject {
  border-color: var(--danger);
  color: var(--danger);
}
.rx-ask-card-btn--confirming {
  border-color: var(--danger);
  background: var(--danger);
  color: var(--on-danger, #fff);
}
.rx-ask-card-btn:hover:not(:disabled):not([aria-disabled="true"]) { filter: brightness(.96); }
.rx-ask-card-btn:disabled,
.rx-ask-card-btn[aria-disabled="true"] { opacity: 0.5; cursor: not-allowed; }
.rx-ask-card-body {
  min-width: 0;
  margin-top: 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px 8px;
  background: var(--surface);
}
.rx-ask-card-body-summary {
  cursor: pointer;
  font-size: 12px;
  color: var(--muted);
}
.rx-ask-card-body-text {
  margin: 8px 0 0;
  max-height: 40vh;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  font-size: 13px;
  color: var(--fg);
}
.rx-ask-card-note {
  min-width: 0;
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rx-ask-card-note-label {
  font-size: 12px;
  color: var(--muted);
}
.rx-ask-card-note-input {
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  font: inherit;
  font-size: 13px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
}
.rx-ask-card-note-error {
  font-size: 12px;
  color: var(--danger);
}
.rx-ask-card-secret {
  min-width: 0;
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}
.rx-ask-card-secret-label,
.rx-ask-card-secret-remember {
  font-size: 12px;
  color: var(--muted);
}
.rx-ask-card-secret-input {
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
  font: inherit;
  font-size: 13px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
}
.rx-ask-card-secret-status {
  font-size: 12px;
  color: var(--danger);
}
.rx-ask-card-error {
  min-width: 0;
  margin-top: 6px;
  font-size: 12px;
  color: var(--danger);
  overflow-wrap: anywhere;
}
.rx-ask-card-error[hidden] { display: none; }
/* D-234 § 234.3 — the "read it" affordance. Deliberately a LINK, not a button:
   it must not read as one of the answers. WARN: CSS IS INVISIBLE TO A RENDER
   TEST, so the display rule here is what actually puts it on its own row - the
   DOM assertion passes either way. (No backticks in this block: it lives inside
   a template literal.) */
.rx-ask-card-link {
  display: block;
  margin-top: 6px;
  font-size: 12px;
  color: var(--accent, #2563eb);
  overflow-wrap: anywhere;
}
/* D-410 slice 4b - the case an AI automation's call is in, on a line of its own under what the call does; a link to
   its Chat where the host has one. D-419 - a goal the ask serves, under its title; a link to the goal's page. */
.rx-ask-card-case {
  display: block;
  min-width: 0;
  margin: 0 0 8px;
  font-size: 13px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
a.rx-ask-card-case { color: var(--accent, #2563eb); }
/* D-410 slice 4a, part 2 - why an AI automation's call asks: rows as the technical bits', under their own heading. */
.rx-ask-card-why { min-width: 0; margin: 0 0 10px; }
.rx-ask-card-why-title { margin: 0 0 6px; color: var(--fg-muted); font-size: 12px; font-weight: 600; }
.rx-ask-card-why dl { display: grid; gap: 7px; margin: 0; }
/* D-410 ruling 19 - the AI's advice: the card's own muted colours whatever its lean, so it never reads as a pass. */
.rx-ask-card-advice { min-width: 0; margin: 0 0 10px; padding: 8px 10px; border-left: 3px solid var(--border, #d0d7de); }
.rx-ask-card-advice--closer { border-left-color: var(--fg-muted, #57606a); }
.rx-ask-card-advice-title { margin: 0 0 4px; font-size: 12px; font-weight: 600; color: var(--fg-muted); }
.rx-ask-card-advice-points { margin: 0 0 4px; padding-left: 18px; font-size: 13px; line-height: 1.4; overflow-wrap: anywhere; }
.rx-ask-card-advice-read { margin: 0; font-size: 12px; color: var(--fg-muted); overflow-wrap: anywhere; }
.rx-ask-card-show-hidden {
  align-self: flex-start; justify-self: start; margin: 4px 0; padding: 0; border: 0; background: none;
  color: var(--accent, inherit); font: inherit; text-align: start; text-decoration: underline; cursor: pointer;
}
/* Take over, beside its words: on its own row, never among the answers. */
.rx-ask-card-take-over {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  min-width: 0;
  margin-top: 10px;
}
.rx-ask-card-take-over-hint {
  flex: 1 1 14em;
  min-width: 0;
  color: var(--fg-muted);
  font-size: 12px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
`;

export const APPROVAL_CARD_STYLES = `
.rx-approval-card {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 12px;
  margin: 8px 0;
  background: var(--surface);
}
.rx-approval-card-title {
  min-width: 0;
  font-weight: 650;
  font-size: 13px;
  line-height: 1.35;
  color: var(--fg);
  margin-bottom: 5px;
  overflow-wrap: anywhere;
}
.rx-approval-card-meta {
  min-width: 0;
  font-size: 12px;
  line-height: 1.35;
  color: var(--muted);
  margin-bottom: 5px;
  overflow-wrap: anywhere;
}
.rx-approval-card-retry-notice {
  margin: 7px 0;
  padding: 7px 8px;
  border-left: 3px solid var(--accent);
  background: var(--surface-subtle, #f7f8f8);
  color: var(--fg);
  font-size: 12px;
  line-height: 1.4;
}
.rx-approval-card-unavailable-notice {
  border-left-color: var(--danger, var(--fail));
  color: var(--danger, var(--fail));
}
.rx-approval-card-input {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  margin: 8px 0;
  padding: 8px;
  border: 1px solid var(--border-subtle, var(--border));
  border-radius: 4px;
  background: var(--surface-subtle, #f7f8f8);
  color: var(--fg);
  font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.rx-approval-card-links {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin: 8px 0;
}
.rx-approval-card-links a {
  box-sizing: border-box;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  padding: 5px 4px;
  border-radius: 5px;
  color: var(--accent);
  font-size: 12px;
  text-decoration: none;
}
.rx-approval-card-links a:hover {
  background: var(--accent-weak, var(--surface-subtle));
}
.rx-approval-card-links a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.rx-approval-card-actions {
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.rx-approval-card-btn {
  box-sizing: border-box;
  min-height: 36px;
  min-width: 0;
  max-width: 100%;
  padding: 6px 12px;
  border: 1px solid var(--accent);
  border-radius: 4px;
  background: var(--surface);
  color: var(--accent);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  line-height: 1.2;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.rx-approval-card-btn--approve {
  background: var(--accent);
  color: var(--on-accent);
}
.rx-approval-card-btn--reject {
  border-color: var(--danger, var(--fail));
  color: var(--danger, var(--fail));
}
/* R20 — the confirm step: a filled danger button so the second, deliberate
   click reads unmistakably as the one with lasting effects. */
.rx-approval-card-btn--confirm {
  border-color: var(--danger, var(--fail));
  background: var(--danger, var(--fail));
  color: var(--on-danger, #ffffff);
}
.rx-approval-card-btn:hover:not(:disabled):not([aria-disabled="true"]) { opacity: 0.9; }
.rx-approval-card-btn:disabled,
.rx-approval-card-btn[aria-disabled="true"] { opacity: 0.5; cursor: not-allowed; }
.rx-approval-card-caution {
  min-width: 0;
  margin-top: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--danger, var(--fail));
  overflow-wrap: anywhere;
}
.rx-approval-card-error,
.rx-approval-card-status {
  min-width: 0;
  margin-top: 6px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.rx-approval-card-error { color: var(--danger, var(--fail)); }
.rx-approval-card-status { color: var(--muted); }
.rx-approval-card-error[hidden],
.rx-approval-card-status[hidden] { display: none; }
`;
