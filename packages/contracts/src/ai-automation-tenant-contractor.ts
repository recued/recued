/** D-410 slice 12e, its third part — asking the contractor (§7.5, §12 slice 12e; ruling 34).
 *
 *  Once a tenant's repair is with the owner, Recued's own email asks the contractor the automation's setting names for
 *  its kind for a day, the owner approving each email (ruling 34's "Ask me each time": never learned). Its words are
 *  Recued's, made from the case (ruling 34's "Address, problem, name"): the unit and its building's address as Rental
 *  Book holds them, what is wrong, where, since when and when someone can get in as the tenant's email was read, and the
 *  tenant's name; never the tenant's phone number or email address, so a detail the tenant wrote one into is left out of
 *  it, and its ask says so. The contractor answers in its thread; the day they give is told to the tenant in their case,
 *  in Recued's own words, a notice decided at the case as an invoice reminder is (its cell, learned once approved three
 *  times), and asked every time when the contractor named a cost or asked the owner something. Nothing a contractor
 *  writes is put to a tenant in their words: only the day and time read from it, each checked as a day and a time.
 *
 *  Spec: D-410 §12 (slice 12e). */
import {
  AI_AUTOMATION_TENANT_VISIT, aiAutomationAddressOf, aiAutomationContractorRequestSettles, aiAutomationReplyTerms,
  aiAutomationTenantVisitSettles, type AiAutomationPreparedCall,
} from './ai-automation.js';
import { aiAutomationAskText, aiAutomationAskRows, type AiAutomationAskRow, type GridDecision } from './ai-automation-grid.js';
import type { AiAutomationLearnAtom } from './ai-automation-learning.js';
import type { TenantContractorNews, TenantRequestBeforeNewEmail } from './ai-automation-playbook.js';
import {
  TENANT_REPAIR_DETAILS, TENANT_REPAIR_DETAIL_WORDS, isTenantVisitDay, type AiAutomationContractor, type TenantRepairDetail,
  type TenantVisit,
} from './ai-automation-tenant-request.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** A reading or a name as an email says it: trimmed, without the full stop it may end in; none when empty. */
const textOf = (value: unknown): string | undefined => {
  const text = typeof value === 'string' ? value.trim().replace(/[\s.]+$/u, '') : '';
  return text === '' ? undefined : text;
};

const capitalised = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

// ────────────────────────────────────────────────────────────────
// Never the tenant's phone or email (ruling 34's "Address, problem, name")
// ────────────────────────────────────────────────────────────────

const EMAIL_IN_TEXT = /[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[^\s@<>()"',;:.]+/u;
/** Nine digits or more in a run, as a phone number is written, with up to three spaces, dots, hyphens or brackets between
 *  any two and a + before ("(020) 7946-0000"). A date (eight digits) is not one; a date and a time together may read as
 *  one, and is left out with it. */
const PHONE_IN_TEXT = /\+?\d(?:[\s().-]{0,3}\d){8,}/u;

/** Whether text holds an email address or a phone number: a detail that does is left out of a contractor's email. */
export const aiAutomationTenantTextHoldsContact = (text: string): boolean =>
  EMAIL_IN_TEXT.test(text) || PHONE_IN_TEXT.test(text);

// ────────────────────────────────────────────────────────────────
// A visit's day, in words
// ────────────────────────────────────────────────────────────────

/** A visit's day as a tenant and the owner read it (`Thursday 17 December 2026`), the same wherever it is read; undefined
 *  for anything that is not a day on the calendar. */
export const aiAutomationTenantVisitDayWords = (date: string): string | undefined => {
  if (!isTenantVisitDay(date)) return undefined;
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, day))).replace(',', '');
};

/** A visit in words: its day, and its time or window (`Thursday 17 December 2026, between 09:00 and 11:00`). */
export const aiAutomationTenantVisitWords = (visit: TenantVisit): string | undefined => {
  const day = aiAutomationTenantVisitDayWords(visit.date);
  if (day === undefined) return undefined;
  if (visit.time === undefined) return day;
  const [from, to] = visit.time.split('-');
  return to === undefined ? `${day}, at ${from!}` : `${day}, between ${from!} and ${to}`;
};

// ────────────────────────────────────────────────────────────────
// The contractor's email (ruling 34)
// ────────────────────────────────────────────────────────────────

/** What a contractor's email is made from: the contractor, the tenancy as Rental Book holds it, and what the case read
 *  of the repair from the tenant's email. */
export interface AiAutomationContractorRequestInput {
  readonly contractor: AiAutomationContractor;
  /** The unit, with its building's name ("Flat 2, Harbour House"), and its building's address, as Rental Book holds them. */
  readonly unit?: string;
  readonly address?: string;
  /** The tenant's name, as Rental Book holds it. */
  readonly tenant?: string;
  /** What the case's pass read, folded by arrival: the repair's details among them. */
  readonly details: Readonly<Record<string, string | boolean>>;
}

/** Why a contractor's email cannot be made, in the owner's words, after "Recued did not offer to email them: ". */
export const AI_AUTOMATION_CONTRACTOR_REQUEST_WORDS = {
  no_email: 'the automation\'s settings hold no email address for them',
  no_unit: 'Rental Book names no home on the tenant\'s contract',
  no_repair: 'the tenant has not said what is wrong',
  repair_holds_contact: 'what the tenant says is wrong holds a phone number or an email address, which Recued never gives'
    + ' a contractor',
} as const;

/** "Rental Book holds no address for Harbour House" (the building, after the unit's own label). */
const noAddressWords = (unit: string): string => {
  const building = unit.split(',').slice(1).join(',').trim();
  return `Rental Book holds no address for ${building !== '' ? building : unit}`;
};

/** ⚠ What every contractor reads (ruling 34, *recommended* words, shown to the owner in each ask): the repair as the
 *  case holds it, each detail on its own line, and the tenant's name; a detail that holds a phone number or an email
 *  address left out (`left_out`), as is one not read. Undefined, saying why, when there is no home to send them to or
 *  nothing wrong to say. Nothing in it reads the clock: an ask answered the next day sends the email the owner read. */
export const aiAutomationContractorRequestEmail = (
  input: AiAutomationContractorRequestInput,
): { readonly subject: string; readonly body: string; readonly left_out: readonly TenantRepairDetail[] } | { readonly not: string } => {
  const unit = textOf(input.unit);
  if (unit === undefined) return { not: AI_AUTOMATION_CONTRACTOR_REQUEST_WORDS.no_unit };
  const address = textOf(input.address);
  if (address === undefined) return { not: noAddressWords(unit) };
  const left_out: TenantRepairDetail[] = [];
  const lines = TENANT_REPAIR_DETAILS.flatMap((name) => {
    const value = textOf(input.details[name]);
    if (value === undefined) return [];
    if (aiAutomationTenantTextHoldsContact(value)) {
      left_out.push(name);
      return [];
    }
    return [`${capitalised(TENANT_REPAIR_DETAIL_WORDS[name])}: ${value}`];
  });
  // What is wrong is the email's point: one not said, or said with a phone number or an email address in it, is none.
  if (textOf(input.details.repair) === undefined) return { not: AI_AUTOMATION_CONTRACTOR_REQUEST_WORDS.no_repair };
  if (left_out.includes('repair')) return { not: AI_AUTOMATION_CONTRACTOR_REQUEST_WORDS.repair_holds_contact };
  const tenant = textOf(input.tenant);
  if (tenant !== undefined && !aiAutomationTenantTextHoldsContact(tenant)) lines.push(`The tenant: ${tenant}`);
  const name = textOf(input.contractor.name);
  return {
    subject: `Repair needed at ${unit}`,
    body: [
      `Hello${name !== undefined ? ` ${name}` : ''},`,
      `Could you come to see to a repair at ${unit}, ${address}?`,
      lines.join('\n'),
      'Please reply with the day you can come, and the time.',
    ].join('\n\n'),
    left_out,
  };
};

/** D-410 slice 12e, its ninth part — the repair a contractor's new email is read against (`repair.read`, for
 *  `CONTRACTOR_NEW_EMAIL_VARIABLES`' `other_job`): the home, and what is wrong and where, in the words Recued's email to
 *  them gave (`aiAutomationContractorRequestEmail`), a detail holding a phone number or an email address left out as it
 *  is there. Never the tenant's name, nor since when or when someone can get in: its pass tells one job from another,
 *  and needs no more (*recommended*). Undefined with no home or nothing wrong to give: the email is read as before. */
export const aiAutomationContractorRepairRead = (input: Pick<AiAutomationContractorRequestInput, 'unit' | 'address' | 'details'>): {
  readonly home: string; readonly what: string; readonly where?: string;
} | undefined => {
  const unit = textOf(input.unit);
  const what = textOf(input.details.repair);
  if (unit === undefined || what === undefined || aiAutomationTenantTextHoldsContact(what)) return undefined;
  const address = textOf(input.address);
  const where = textOf(input.details.repair_where);
  return {
    home: address !== undefined ? `${unit}, ${address}` : unit, what,
    ...(where !== undefined && !aiAutomationTenantTextHoldsContact(where) ? { where } : {}),
  };
};

/** A contractor's email as a call decided at its case: to the contractor's address, from the case's mailbox, settling
 *  its repair, so each repair asks its contractor once. Its ask shows the email whole, and what was left out of it. */
export const aiAutomationContractorRequestCall = (input: AiAutomationContractorRequestInput & {
  readonly contract_id: string;
  readonly reported_at: number;
  /** The mailbox it goes from, by its slug: the case's own. */
  readonly from: string;
  /** What Recued adds below it as it goes (§5). */
  readonly ai_line?: string;
}): AiAutomationPreparedCall => {
  const to = aiAutomationAddressOf(input.contractor.email ?? '');
  if (to === '') return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_CONTRACTOR_REQUEST_WORDS.no_email };
  const email = aiAutomationContractorRequestEmail(input);
  if ('not' in email) return { ok: false, reason: 'invalid_args', detail: email.not };
  return {
    ok: true,
    args: { contract_id: input.contract_id, reported_at: input.reported_at, to, from: input.from, subject: email.subject, body: email.body },
    terms: aiAutomationReplyTerms('contractor_request'),
    settles: aiAutomationContractorRequestSettles(input.contract_id, input.reported_at),
    rows: [
      { label: 'Email', value: email.body },
      ...(input.ai_line !== undefined ? [{ label: 'Ends with', value: input.ai_line }] : []),
      { label: 'To', value: `${input.contractor.name.trim()}, ${to}` },
      { label: 'Subject', value: email.subject },
      ...(email.left_out.length > 0 ? [{
        label: 'Left out',
        value: `${email.left_out.map((name) => TENANT_REPAIR_DETAIL_WORDS[name]).join(', ')}: the tenant wrote a phone number or`
          + ' an email address there, which Recued never gives a contractor',
      }] : []),
    ],
  };
};

// ────────────────────────────────────────────────────────────────
// The visit, told to the tenant (ruling 34)
// ────────────────────────────────────────────────────────────────

/** A visit's notice when the tenant's email had no subject to answer under. */
export const AI_AUTOMATION_TENANT_VISIT_SUBJECT = 'Your repair: the contractor\'s visit';

/** ⚠ What every tenant reads (ruling 34, *recommended* words): who comes and when, in Recued's own words from the day and
 *  time the case keeps, and that a day they cannot be in is the owner's to change. Nothing the contractor wrote is in it.
 *  `reply_subject`: the subject of the tenant's email it answers, in whose thread it goes. Undefined for a visit that is
 *  no day. */
export const aiAutomationTenantVisitEmail = (input: {
  readonly tenant?: string;
  readonly contractor: string;
  readonly visit: TenantVisit;
  readonly reply_subject?: string;
}): { readonly subject: string; readonly body: string } | undefined => {
  const when = aiAutomationTenantVisitWords(input.visit);
  if (when === undefined) return undefined;
  const tenant = textOf(input.tenant);
  const contractor = textOf(input.contractor) ?? 'The contractor';
  const subject = textOf(input.reply_subject);
  return {
    subject: subject === undefined ? AI_AUTOMATION_TENANT_VISIT_SUBJECT : /^re:/iu.test(subject) ? subject : `Re: ${subject}`,
    body: [
      `Hello${tenant !== undefined ? ` ${tenant}` : ''},`,
      `${contractor} will come on ${when}, to see to the repair you reported.`,
      'If no one can be in then, please reply to say so, and another day will be arranged.',
    ].join('\n\n'),
  };
};

/** Why a visit's notice asks the owner every time (`tenantVisitCheckOf`), in the words its ask's Why says. */
export const AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS = {
  cost: 'the contractor\'s answer names a cost, which you read before the tenant is told the day',
  asks: 'the contractor\'s answer asks you something, which you read before the tenant is told the day',
  cost_and_asks: 'the contractor\'s answer names a cost and asks you something, which you read before the tenant is told'
    + ' the day',
} as const;

/** D-410 slice 12e, its sixth part — why a visit's notice asks the owner every time when its day came in an email the
 *  contractor wrote new, not in reply to Recued's (`visit_new_email`): only their address ties it to this repair. */
export const AI_AUTOMATION_TENANT_VISIT_NEW_EMAIL_WORDS = 'the contractor gave the day in a new email, not in reply to'
  + ' Recued\'s, so it may be about another job: you read it before the tenant is told the day';

/** D-410 slice 12e, its seventh part — why the notice of a day the case went back to asks the owner every time: they said
 *  the one after it, from the contractor's new email, was not this repair's, and what the contractor said of this one
 *  was weighed when it came (*recommended*). */
export const AI_AUTOMATION_TENANT_VISIT_BACK_WORDS = 'you said the day after it, from the contractor\'s new email, was not'
  + ' this repair\'s: you look at this one again before the tenant is told it';

/** D-410 slice 12e, its seventh part — what a No to the notice of a day from the contractor's new email does, as its
 *  ask's last row says it (*recommended* words): the case goes back to how it was before that day (`visit_not_this`).
 *  `late_told`: the owner was told already that the contractor had not answered, which is not told again. */
export const aiAutomationTenantVisitNotThisWords = (
  before: Pick<TenantRequestBeforeNewEmail, 'state' | 'visit'>, late_told: boolean,
): string => before.visit !== undefined
  ? `Recued does not tell the tenant this day, and the visit goes back to ${aiAutomationTenantVisitWords(before.visit)!},`
    + ' the day the contractor gave before'
  : before.state === 'contractor_asked'
    ? 'Recued does not tell the tenant the day, and waits for the contractor\'s answer about this repair again'
      + (late_told ? '' : ', telling you if they have not answered 2 days after Recued\'s email')
    : 'Recued does not tell the tenant the day, and the repair is yours to arrange, as it was';

/** A visit's notice as a call decided at its case: to the tenant, from the case's mailbox, in their thread, settling the
 *  day it tells, so a day moved is told again. */
export const aiAutomationTenantVisitCall = (input: {
  readonly contract_id: string;
  readonly reported_at: number;
  /** The tenant's address: the case's sender, bare. */
  readonly to: string;
  readonly from: string;
  readonly tenant?: string;
  readonly contractor: string;
  readonly visit: TenantVisit;
  readonly reply_subject?: string;
  /** The contractor's answer named a cost or asked something (`tenantVisitCheckOf`): the owner reads it first. */
  readonly check?: keyof typeof AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS;
  /** D-410 slice 12e, its sixth part — the day came in an email the contractor wrote new (`visit_new_email`): the owner
   *  reads it first, whatever else it says. */
  readonly new_email?: boolean;
  /** Its seventh part — the case went back to this day when the owner said the one after it was not this repair's: they
   *  look at it again first. */
  readonly back?: boolean;
  readonly ai_line?: string;
  /** How many of the repair's notices were decided before this one (`aiAutomationTenantVisitSettles`). */
  readonly round?: number;
}): AiAutomationPreparedCall => {
  const to = aiAutomationAddressOf(input.to);
  const email = aiAutomationTenantVisitEmail(input);
  if (to === '' || email === undefined) {
    return { ok: false, reason: 'invalid_args', detail: 'the visit has no day or the tenant no address' };
  }
  const when = aiAutomationTenantVisitWords(input.visit)!;
  return {
    ok: true,
    args: {
      contract_id: input.contract_id, reported_at: input.reported_at, date: input.visit.date,
      ...(input.visit.time !== undefined ? { time: input.visit.time } : {}),
      to, from: input.from, subject: email.subject, body: email.body,
    },
    terms: aiAutomationReplyTerms('visit_notice'),
    settles: aiAutomationTenantVisitSettles(input.contract_id, input.reported_at, input.visit, input.round),
    ...(input.new_email === true ? { send_rule: AI_AUTOMATION_TENANT_VISIT_NEW_EMAIL_WORDS }
      : input.back === true ? { send_rule: AI_AUTOMATION_TENANT_VISIT_BACK_WORDS }
        : input.check !== undefined ? { send_rule: AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS[input.check] } : {}),
    rows: [
      { label: 'Notice', value: email.body },
      ...(input.ai_line !== undefined ? [{ label: 'Ends with', value: input.ai_line }] : []),
      { label: 'To', value: to },
      { label: 'Subject', value: email.subject },
      { label: 'The contractor\'s day', value: when },
    ],
  };
};

/** What a visit's notice is learned as (§4; ruling 24): the notice itself, at its ranks, never its tenant. Its text is
 *  Recued's, from the day the contractor gave: three approved, whoever they went to, teach it. A contractor's email is
 *  never learned (ruling 34's "Ask me each time"). */
export const AI_AUTOMATION_TENANT_VISIT_ATOM: AiAutomationLearnAtom = { op: AI_AUTOMATION_TENANT_VISIT };

// ────────────────────────────────────────────────────────────────
// The owner's asks
// ────────────────────────────────────────────────────────────────

/** The kind of a tenant's request's ask, whose handler is wired at every boot, so one raised before a restart is
 *  answered after. */
export const AI_AUTOMATION_TENANT_REQUEST_ASK_KIND = 'ai_automation.tenant_request';

/** 2026-12-24 — a question that tells its news first, so no notice says the same beside it. */
const withLead = (lead: string, text: string): string => (lead === '' ? text : `${lead}\n\n${text}`);

/** A contractor's email's answers: send it, or the owner arranges the repair themselves (ruling 34). */
export const AI_AUTOMATION_CONTRACTOR_ASK_OPTIONS = [
  { id: 'yes', label: 'Send it' },
  { id: 'no', label: 'No, I will arrange it' },
] as const;

/** Why a contractor's email asks every time, as its grid's ask says it after "your setting: " (ruling 34's "Ask me each
 *  time"): it is never learned, and no cell lets it go on its own. */
export const AI_AUTOMATION_CONTRACTOR_ALWAYS_ASKS = 'you approve each email to a contractor';

/** A visit's notice's answers: send it, or not this one. */
export const AI_AUTOMATION_TENANT_VISIT_ASK_OPTIONS = [
  { id: 'yes', label: 'Send it' },
  { id: 'no', label: 'Not this one' },
] as const;

/** Which of a tenant's request's sends an ask is about. */
export const AI_AUTOMATION_TENANT_REQUEST_SENDS = ['contractor', 'visit'] as const;
export type AiAutomationTenantRequestSend = typeof AI_AUTOMATION_TENANT_REQUEST_SENDS[number];

/** ⚠ What a No to each of the case's own asks does, as the ask's last row says it (*recommended* words). Unlike a No to
 *  an invoice's reminder (ruling 12), it hands nothing over: the owner said no to one email, and the case goes on. */
export const AI_AUTOMATION_TENANT_REQUEST_DENY_WORDS: Readonly<Record<AiAutomationTenantRequestSend, string>> = {
  contractor: 'no email goes to the contractor, and the repair is yours to arrange',
  visit: 'Recued does not tell the tenant the day: telling them is yours',
};

/** Why one of a tenant's request's sends asks, as its rows: the grid's, then what a No does. The grid's own "If you
 *  deny" row is a case's (the case becomes the owner's), which these asks' No is not. `deny`: what this No does, when
 *  it is not the send's own (its seventh part: a day from a new email, `aiAutomationTenantVisitNotThisWords`). */
export const aiAutomationTenantRequestAskRows = (
  decision: GridDecision, send: AiAutomationTenantRequestSend, deny?: string,
): AiAutomationAskRow[] => [
  ...aiAutomationAskRows(decision, { inCase: false }),
  { label: 'If you deny', value: deny ?? AI_AUTOMATION_TENANT_REQUEST_DENY_WORDS[send] },
];

/** What a tenant's request's ask carries back to its handler: the case, the action in its log, and which send. */
export interface AiAutomationTenantRequestAskPayload {
  readonly case_id: string;
  readonly action_id: string;
  readonly send: AiAutomationTenantRequestSend;
}

export const parseAiAutomationTenantRequestAskPayload = (value: unknown): AiAutomationTenantRequestAskPayload | null => {
  if (!isRecord(value)) return null;
  const { case_id, action_id, send } = value;
  if (typeof case_id !== 'string' || case_id.trim() === '' || typeof action_id !== 'string' || action_id.trim() === '') return null;
  if (!(AI_AUTOMATION_TENANT_REQUEST_SENDS as readonly unknown[]).includes(send)) return null;
  return { case_id, action_id, send: send as AiAutomationTenantRequestSend };
};

/** A contractor's email's ask: the repair it is about (`aiAutomationTenantRepairAskLead`), the email whole, then why it
 *  asks. */
export const aiAutomationContractorAskMessage = (
  contractor: Pick<AiAutomationContractor, 'name'>, rows: readonly AiAutomationAskRow[], why: readonly AiAutomationAskRow[],
  lead = '',
): { readonly title: string; readonly text: string } => ({
  title: `Email ${contractor.name.trim()} about a repair?`,
  text: withLead(lead, aiAutomationAskText(rows, why)),
});

/** A visit's notice's ask: what the contractor said (`aiAutomationContractorNotice`'s sentence), the notice whole, then
 *  why it asks. */
export const aiAutomationTenantVisitAskMessage = (
  rows: readonly AiAutomationAskRow[], why: readonly AiAutomationAskRow[], lead = '',
): { readonly title: string; readonly text: string } => ({
  title: 'Tell the tenant the day the contractor comes?',
  text: withLead(lead, aiAutomationAskText(rows, why)),
});

// ────────────────────────────────────────────────────────────────
// The owner's notice of what the contractor said (ruling 34)
// ────────────────────────────────────────────────────────────────

/** What became of telling the tenant a day: sent on its own, asked of the owner, not told because the owner holds the
 *  case, sent and perhaps gone (its send failed with no proof it did not go, D-207), or not told, saying why. */
export type AiAutomationTenantVisitTold = 'sent' | 'asked' | 'held' | 'maybe_sent' | { readonly not: string };

/** The owner's notice of a contractor's answer, or of their silence (ruling 34): who, about which repair and where, what
 *  they said, and what Recued did with it. Its place is the automation's own page. */
export const aiAutomationContractorNotice = (input: {
  /** The case's title, as every case notice names it. */
  readonly title: string;
  readonly news: TenantContractorNews;
  /** The contractor's name, as the automation's setting names them; absent, "The contractor". */
  readonly contractor?: string;
  /** The tenant's unit, as Rental Book names it. */
  readonly unit?: string;
  readonly visit?: TenantVisit;
  readonly check?: keyof typeof AI_AUTOMATION_TENANT_VISIT_CHECK_WORDS;
  readonly told?: AiAutomationTenantVisitTold;
  /** D-410 slice 12e, its sixth part — they wrote it in a new email, not in reply to Recued's: only their address ties
   *  it to this repair. */
  readonly new_email?: boolean;
}): { readonly title: string; readonly text: string } => {
  const who = textOf(input.contractor) ?? 'The contractor';
  const unit = textOf(input.unit);
  const repair = `the repair “${input.title}”${unit !== undefined ? ` in ${unit}` : ''}`;
  const when = input.visit === undefined ? undefined : aiAutomationTenantVisitWords(input.visit);
  const checked = (input.check === undefined ? ''
    : input.check === 'cost' ? ' They name a cost: read their email.'
      : input.check === 'asks' ? ' They ask you something: read their email.'
        : ' They name a cost and ask you something: read their email.')
    + (input.new_email === true && (input.news === 'booked' || input.news === 'moved' || input.news === 'declined')
      ? ' They wrote it in a new email, not in reply to Recued\'s: read it to be sure it is about this repair.' : '');
  const whom = who === 'The contractor' ? 'the contractor' : who;
  const told = input.told === undefined ? ''
    : input.told === 'sent' ? ' Recued told the tenant.'
      : input.told === 'asked' ? ' Recued asks you before it tells the tenant.'
        : input.told === 'held' ? ' The case is yours: tell the tenant yourself.'
          : input.told === 'maybe_sent' ? ' Recued\'s email telling the tenant may have gone, and Recued could not tell: look in'
            + ' the mailbox\'s sent mail before you tell them yourself.'
            : ` Recued did not tell the tenant: ${input.told.not}.`;
  const text = ((): string => {
    switch (input.news) {
      case 'booked':
        return `${who} can come on ${when ?? 'a day Recued could not read'}, for ${repair}.${checked}${told}`;
      case 'moved':
        return `${who} moved the visit for ${repair} to ${when ?? 'a day Recued could not read'}.${checked}${told}`;
      case 'declined':
        return `${who} cannot do ${repair}: it is yours to arrange.${checked}`;
      case 'no_day':
        // Its sixth part — a new email of theirs, giving no day, may be another job's.
        if (input.new_email === true) {
          return `${who} wrote in a new email, not in reply to Recued's, giving no day: read it to see whether it is about`
            + ` ${repair}.`;
        }
        return `${who} answered about ${repair}, giving no day.${checked !== '' ? checked : ' Read their email.'}`;
      case 'unread':
        if (input.new_email === true) {
          return `Recued could not read a new email from ${whom}, not in reply to Recued's: read it in the mailbox to see`
            + ` whether it is about ${repair}.`;
        }
        return `Recued could not read ${whom}'s answer about ${repair}: read it in the mailbox.`;
      case 'unchecked':
        return `An answer from ${who === 'The contractor' ? 'the contractor' : who}'s address about ${repair} did not pass its`
          + ' sender check, so it may not be theirs: nothing was done with it.';
      case 'other_sender':
        return `An answer about ${repair} came from an address that is not ${who === 'The contractor' ? 'the contractor' : who}'s:`
          + ' read it in the mailbox. Nothing was done with it.';
      case 'earlier':
        return `${who} answered about an earlier repair in “${input.title}”: read it in the mailbox.`;
      case 'request_done':
        return `${who} answered about ${repair}, which is done: read it, and tell them if it is no longer needed.`;
      case 'late':
        return `${who} has not answered about ${repair} in 2 days: call them, or ask someone else.`;
      case 'check_address':
        return `${who} named a different address in a new email. It may cover more than one job. Check which details apply to`
          + ` ${repair}. Recued left the repair and any visit unchanged.`;
      case 'other_job':
        // Its ninth part — a new email of theirs read as about another job: nothing was booked or given back by it.
        return `${who} wrote in a new email, not in reply to Recued's, about what Recued read as another job, not ${repair}:`
          + ' nothing was done with it. Read it in case it is about this one.';
    }
  })();
  return {
    title: input.news === 'late' ? 'AI automation: no answer from the contractor'
      : input.news === 'other_job' || input.news === 'check_address' ? 'AI automation: an email from the contractor' : 'AI automation: the contractor answered',
    text,
  };
};

/** D-410 slice 12e, its sixth part — the owner's notice of an email a contractor wrote new, not in reply to Recued's, when
 *  Recued asked them about two or more of the owner's repairs still open: Recued cannot tell which it is about, so it
 *  does nothing with it (*recommended*), and the owner reads it. `contractor`: their name as the automation's setting
 *  gives it, else their address. Its place is the automation's own page. */
export const aiAutomationContractorUnplacedNotice = (input: {
  readonly contractor: string;
  /** Each repair, as its case's title names it, and the tenant's unit as Rental Book names it. */
  readonly repairs: ReadonlyArray<{ readonly title: string; readonly unit?: string }>;
}): { readonly title: string; readonly text: string } => {
  const repairs = input.repairs.map((each) => {
    const unit = textOf(each.unit);
    return `“${each.title}”${unit !== undefined ? ` in ${unit}` : ''}`;
  });
  const list = repairs.length <= 1 ? repairs.join('') : `${repairs.slice(0, -1).join(', ')} and ${repairs.at(-1)!}`;
  return {
    title: 'AI automation: the contractor wrote',
    text: `${textOf(input.contractor) ?? 'A contractor'} wrote in a new email, not in reply to Recued's, and Recued asked them`
      + ` about ${String(repairs.length)} of your repairs: ${list}. Recued cannot tell which it is about, so it did nothing`
      + ' with it: read it in the mailbox.',
  };
};

/** The owner's notice of one of Recued's emails for a tenant's request that failed (ruling 34): the contractor's, or the
 *  day told to the tenant, once the owner approved it. ⛔ "Not sent" only on proof (D-207): one that may have gone says
 *  so, and that the owner looks in the mailbox's sent mail before sending it again. */
export const aiAutomationTenantSendFailedNotice = (input: {
  readonly title: string;
  readonly send: AiAutomationTenantRequestSend;
  readonly contractor?: string;
  readonly unit?: string;
  /** Not sent, with why (the provider's refusal, or no claim); absent: it may have gone. */
  readonly not_sent?: string;
}): { readonly title: string; readonly text: string } => {
  const who = textOf(input.contractor) ?? 'the contractor';
  const unit = textOf(input.unit);
  const repair = `the repair “${input.title}”${unit !== undefined ? ` in ${unit}` : ''}`;
  const why = input.not_sent === undefined ? undefined : textOf(input.not_sent);
  const text = input.send === 'contractor'
    ? input.not_sent !== undefined
      ? `Recued's email asking ${who} for a day for ${repair} was not sent${why !== undefined ? ` (${why})` : ''}: email them yourself.`
      : `Recued's email asking ${who} for a day for ${repair} may have gone, and Recued could not tell: look in the mailbox's`
        + ' sent mail before you email them yourself.'
    : input.not_sent !== undefined
      ? `Recued's email telling the tenant the day ${who} comes for ${repair} was not sent${why !== undefined ? ` (${why})` : ''}:`
        + ' tell them yourself.'
      : `Recued's email telling the tenant the day ${who} comes for ${repair} may have gone, and Recued could not tell: look in`
        + ' the mailbox\'s sent mail before you tell them yourself.';
  return { title: input.not_sent !== undefined ? 'AI automation: an email was not sent' : 'AI automation: an email may have gone', text };
};
