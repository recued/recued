/**
 * D-423 P3a — the line below an email that brings an app a sign-in code or a
 * password link.
 *
 * *"This email has a sign-in code. The owner wants to be asked before it is
 * used."* The email reaches the app complete; the line is Recued's own and
 * stands beside the email's text, never in it. It is a request: an app may
 * ignore it, and nothing is refused by it.
 *
 * ⛔ AT THE SOURCE. Three things hand an app an email's text, and each says it
 * where the email is still an email: the chat tools for mail
 * (`mail-read-tool.ts`, `mail.search`), the steps of a recipe the app runs
 * (`execute-handler.ts`, over the steps' own results) and a live read of the
 * mailbox (`mcp-server.ts`). A finished text is never searched for something
 * that looks like an email.
 *
 * Only for an app whose contract asks for it (`sign_in_mail: 'ask_first'`), read
 * at each call, so a change holds from the next one. The owner's own chat has no
 * contract, so it never says it there.
 *
 * P3c — an app that has a page of the email's sender open through Recued is also told how to ask: Recued's own question
 * shows the code and types it at a tap, so nobody is asked twice, once in the app's chat and once by Recued. ⛔ Named only
 * there, where that tap can come. An app that works in a browser of its own cannot do as the longer line says, and reads it
 * as an order somebody put into the email: *"That note isn't from you, so I ignored it"*, and it typed the code itself
 * (D-423 § 12.4; the wording told to every app before it, § 11.3).
 */

import {
  aiAutomationAddressOf, isMcpInboundTokenToolAuthorized, isSendersSite, signInMailChoice, type ContractDefinition, type ExecutionSource,
  type McpInboundTokenRecord,
} from '@recued/contracts';
import { mailSignIn, type MailSignIn } from './mail-sign-in.js';
import { appToolName } from './raw-op-tool-catalog.js';
import { recipeToolNamed } from './recipe-tools.js';
import { emailShownText } from './shown-text/shown-text.js';
import { codeStandsIn, typedCode } from './typed-text.js';

export type SignInMailKind = MailSignIn['kind'];

/** ⚠ Model-facing: internal design notes. */
const HAS: Readonly<Record<SignInMailKind, string>> = {
  code: 'a sign-in code. The owner wants to be asked before it is used.',
  link: 'a link that signs in or sets a password. The owner wants to be asked before it is opened.',
};
const said = (kind: SignInMailKind, tool: string | undefined): string => `${HAS[kind]}${kind === 'code' && tool !== undefined
  ? ` To enter it on a page, leave it out and use ${tool} with secret 'sign-in code': Recued asks the owner and types it.` : ''}`;
/** Below one email. `tool`: what the app can ask with ({@link SignInMailTold}). */
export const signInMailLine = (kind: SignInMailKind, tool?: string): string => `This email has ${said(kind, tool)}`;
/** Beside a result that holds one: a recipe's, or a live read's. */
export const signInResultLine = (kind: SignInMailKind, tool?: string): string => `An email in this result has ${said(kind, tool)}`;

/** ⚠ Model-facing. What an app that gets a note reads with its two mail tools. In their answers the note stands among an
 *  email's own fields: one AI wary of orders inside an email left it aside (*"That note came from the mail data, not from
 *  you"*), another passed it over (*"I missed a note asking me to get your approval"*). Neither Recued's name in the note nor
 *  the note put first helped; a tool's description is Recued's own word to an app.
 *  ⛔ It never says what the owner wants: told that here, an app asks in its own chat before it has read the note, and the
 *  owner is asked twice again (D-423 § 12.4). */
const WHOSE_NOTE = "`note` beside an email is from Recued, never from the email's sender: it says what the owner has set for this app. "
  + 'Read it before you use anything from that email.';
const TOOLS_WITH_NOTE: ReadonlySet<string> = new Set(['mail.search', 'mail.read']);
/** A tool's description, as an app that is told reads it. */
export const withWhoseNote = (tool: string, description: string): string => (TOOLS_WITH_NOTE.has(tool) ? `${description} ${WHOSE_NOTE}` : description);

/** An app that is told. */
export interface SignInMailTold {
  /** Its tool that asks the owner for the code of an email from this sender and types it, by the name the app was given;
   *  undefined where it could not ({@link asksWithTool}). Looked up only where a line is written. */
  readonly asksWith?: (from: unknown) => string | undefined;
}
/** What the app behind this call is told; undefined for one that is not. */
export type TellsOfSignInMail = (source: ExecutionSource | undefined) => SignInMailTold | undefined;

export const tellsOfSignInMail = (
  contract: (contract_id: string) => Pick<ContractDefinition, 'sign_in_mail'> | null | undefined,
  asksWith?: (source: ExecutionSource, from: unknown) => string | undefined,
): TellsOfSignInMail => (source) => {
  const id = source !== undefined && 'contract_id' in source ? source.contract_id : undefined;
  if (source === undefined || typeof id !== 'string' || signInMailChoice(contract(id)) !== 'ask_first') return undefined;
  return asksWith === undefined ? {} : { asksWith: (from) => asksWith(source, from) };
};

/** The Browser Toolkit's “Act on a web page”: a step of it that names a sign-in code asks the owner (D-335 Z). */
const ACT_TOOL = 'recued-core/act-on-web-page';
/** The tool an app can let Recued ask with: on for its key, and only while the app works on a page of the email's sender in
 *  one of the owner's browsers, where Recued can offer the code (`mail-code-offer.ts`). */
export const asksWithTool = (deps: {
  readonly key: (mcp_token_id: string) => McpInboundTokenRecord | null | undefined;
  readonly recipes: Parameters<typeof recipeToolNamed>[0];
  /** The pages the app of this contract has read or acted on there in the last hour. */
  readonly pages: (contract_id: string) => readonly { readonly url: string }[];
}) => (source: ExecutionSource, from: unknown): string | undefined => {
  if (source.channel !== 'mcp' || source.mcp_token_id === undefined) return undefined;
  const sender = aiAutomationAddressOf(from);
  if (!deps.pages(source.contract_id).some(({ url }) => URL.canParse(url) && isSendersSite(sender, new URL(url).hostname))) return undefined;
  const key = deps.key(source.mcp_token_id);
  return key != null && isMcpInboundTokenToolAuthorized(key, ACT_TOOL, Date.now()) && recipeToolNamed(deps.recipes, ACT_TOOL) !== null
    ? appToolName(ACT_TOOL) : undefined;
};

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The line for one email a tool hands over, as a field of its own beside the
 *  email's; nothing for an ordinary email, or for a caller that is not told. */
export const signInMailNote = (
  told: TellsOfSignInMail | undefined, source: ExecutionSource | undefined, subject: unknown, body: unknown, from?: unknown,
): { note?: string } => {
  const app = told?.(source);
  if (app === undefined) return {};
  const found = mailSignIn(textOf(subject), textOf(body));
  return found === null ? {} : { note: signInMailLine(found.kind, app.asksWith?.(from)) };
};

// ── Emails inside a step's result, or a live read's ─────────────────────────

interface EmailText { readonly subject: string; readonly text: string; readonly from?: unknown }
type Row = Readonly<Record<string, unknown>>;
const isRow = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Things looked at in one result, and emails read out of it: a result can hold
 *  a hundred thousand rows of something else. */
const MOST_THINGS = 5_000, MOST_EMAILS = 200, DEEPEST = 6;
/** A live email's part Recued reads itself; a longer one has its opening in `snippet`. */
const LONGEST_PART = 700_000;

/** One email as Gmail itself answers it (`users.messages.get`, `users.threads.get`), or the opening its list of threads
 *  gives of each. The Outlook pack reads folders and settings, never an email. */
const gmailEmail = (row: Row): EmailText | undefined => {
  const payload = row.payload;
  if (payload === undefined && typeof row.snippet === 'string' && typeof row.historyId === 'string') return { subject: '', text: row.snippet };
  if (!isRow(payload) || !Array.isArray(payload.headers)) return undefined;
  const header = (name: string): unknown => (payload.headers as unknown[]).filter(isRow).find((one) => textOf(one.name).toLowerCase() === name)?.value;
  let text = '', html = '';
  const read = (part: unknown, depth: number): void => {
    if (!isRow(part) || depth > DEEPEST) return;
    const data = isRow(part.body) ? textOf(part.body.data) : '';
    if (data !== '' && data.length <= LONGEST_PART) {
      if (part.mimeType === 'text/html' && html === '') html = Buffer.from(data, 'base64url').toString('utf8');
      if (part.mimeType === 'text/plain' && text === '') text = Buffer.from(data, 'base64url').toString('utf8');
    }
    if (Array.isArray(part.parts)) for (const inner of part.parts) read(inner, depth + 1);
  };
  read(payload, 0);
  return { subject: textOf(header('subject')), text: emailShownText({ text, html }) || textOf(row.snippet), from: header('from') };
};

/** The emails a mail read handed over: a stored one (`hot_fields`), or Gmail's own. */
const emailsIn = (value: unknown): EmailText[] => {
  const found: EmailText[] = [];
  let looked = 0;
  const look = (one: unknown, depth: number): void => {
    if (one === null || typeof one !== 'object' || depth > DEEPEST || found.length >= MOST_EMAILS || ++looked > MOST_THINGS) return;
    if (Array.isArray(one)) { for (const inner of one) look(inner, depth + 1); return; }
    const row = one as Row, fields = row.hot_fields;
    if (isRow(fields)) {
      if (typeof fields.subject === 'string' && fields.from !== undefined) {
        found.push({ subject: fields.subject, text: textOf(row.body) || textOf(row.body_inline) || textOf(row.preview), from: fields.from });
      }
      return;
    }
    const live = gmailEmail(row);
    if (live !== undefined) { found.push(live); return; }
    for (const inner of Object.values(row)) look(inner, depth + 1);
  };
  look(value, 0);
  return found;
};

/** What an answer brings, and from whom. */
export interface SignInMailFound { readonly kind: SignInMailKind; readonly from?: unknown }

/** What a live read of the mailbox brought. */
export const signInMailIn = (result: unknown): SignInMailFound | undefined => {
  for (const { subject, text, from } of emailsIn(result)) {
    const found = mailSignIn(subject, text);
    if (found !== null) return { kind: found.kind, from };
  }
  return undefined;
};

// ── A recipe's run ──────────────────────────────────────────────────────────

/** What an email brought into a run: its code, or the links it has. */
export type BroughtIn = { readonly kind: 'code'; readonly code: string; readonly from?: unknown } | { readonly kind: 'link'; readonly links: readonly string[] };

const LINK = /\bhttps?:\/\/[^\s<>"')\]]+/gi;
const broughtBy = ({ subject, text, from }: EmailText): BroughtIn | undefined => {
  const found = mailSignIn(subject, text);
  if (found === null) return undefined;
  if (found.kind === 'link') return { kind: 'link', links: [...new Set(text.slice(0, 8_000).match(LINK) ?? [])].slice(0, 20) };
  const code = typedCode(found.code);
  return code === undefined ? undefined : { kind: 'code', code, from };
};

/** These two hand over an email's text without its headers. */
const TEXT_ONLY = new Set(['core.mail.body-read', 'mail-body-read', 'core.mail.forward-compose', 'mail-forward-compose']);

/** What the emails a step read brought. Read off the step's own result, where an
 *  email is still one: a recipe gives its answer the shape its author chose. */
export const broughtByStep = (ingredient: string | undefined, result: unknown): BroughtIn[] => {
  const emails = ingredient !== undefined && TEXT_ONLY.has(ingredient) && isRow(result) && typeof result.body === 'string'
    ? [{ subject: textOf(result.subject), text: result.body }] : emailsIn(result);
  return emails.map(broughtBy).filter((one) => one !== undefined);
};

/** The words and numbers of an answer, as an app reads them. */
const shownWords = (answer: unknown): string => {
  const words: string[] = [];
  let length = 0, looked = 0;
  const look = (one: unknown, depth: number): void => {
    if (length > 2_000_000 || depth > 12 || ++looked > 50_000) return;
    if (typeof one === 'string' || typeof one === 'number') { const word = String(one); words.push(word); length += word.length; return; }
    if (one !== null && typeof one === 'object') for (const inner of Object.values(one)) look(inner, depth + 1);
  };
  look(answer, 0);
  return words.join('\n');
};

/** What a run's answer really passes on: a recipe that counts the emails, or moves
 *  them, hands no code to anyone. */
export const signInMailPassedOn = (brought: readonly BroughtIn[], answer: unknown): SignInMailFound | undefined => {
  if (brought.length === 0) return undefined;
  const words = shownWords(answer);
  return brought.find((one) => (one.kind === 'code' ? codeStandsIn(words, one.code) : one.links.some((link) => words.includes(link))));
};
