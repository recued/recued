/** D-410 part 5b — a lead's ask, and the owner's answer (§7.3; the owner's choice of 2026-12-05: every case reaching a
 *  lead asks, on the listed terms or off them).
 *
 *  A case that became a lead asks the owner once: its line ("Acme: 20 units, by March, about $5k"), with Create the
 *  lead and Not a lead. Take over sits beside them in the case's Chat (ruling 15) and is not one of them: a take-over
 *  withdraws the automation's held actions, never this question. The ask goes in place of the lead notice, and for a
 *  case asking off the listed terms in place of the surfaced notice too, so the owner hears of it once.
 *
 *  "Create the lead" makes a task in Recued, one per person: the person is the case's sender (never someone a message
 *  names), keyed by their address, hashed as the case keys it. A person with an open lead (a lead's task, live and not
 *  done) has this conversation added to it as a dated update, with its email, rather than a second task: that is how a
 *  customer's second thread joins their lead (§2). A lead the owner finished or deleted is theirs: the next conversation
 *  that reaches a lead makes a new one. The task an answer makes is keyed by its case, so an answer dispatched again
 *  (the block retries a handler that failed, at boot) makes it once; answers about one person run one at a time, so two
 *  answered together make one lead.
 *
 *  "Not a lead" is kept in the case, which is not asked again. Neither answer moves the case toward the owner or away
 *  from them: one off the terms stays theirs. A lead made on its own, for a deal on the terms (ruling 11), waits for
 *  slice 10.
 *
 *  D-410 part 5b, step 2 — or "Create the lead" makes it in the owner's CRM, when the automation's Sales settings name
 *  one (`sales.crm`): the CRM's own create, run as the owner's action on their answer (`lead-crm.ts`). The ask says
 *  where, and whether the CRM emails new leads; its answer goes where the ask said, though the setting changed since.
 *  One per person here too: a person whose lead a case of theirs made in that CRM has it read back, fresh, and a lead
 *  still there takes this conversation rather than a second record; one gone from the CRM is made again. ⚠ A lead the
 *  owner made in the CRM themselves is not found: none of the CRM packs searches its records by address. A create that
 *  failed, or whose outcome is not known, is never sent again: the ask comes again, saying so.
 *
 *  Step 2 (ii) — a create the gate held (Pipedrive's always is) is kept as its run until the owner's yes runs it: the
 *  run settling, its cases keep the record its answer names (`runSettled`), so the person's next conversation reads it
 *  back like any other. */
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  AI_AUTOMATION_LEAD_ASK_KIND, aiAutomationLeadCrmOf, aiAutomationLeadLine, fallbackDisplayName, reminderMailReference,
  SALES_LEAD_NEED_WORDS, SALES_LEAD_VARIABLES, TASK_COMPLETION_NOTE_MAX, TASK_TITLE_MAX, workEntityIdFromIdempotencyKey,
  type AiAutomationLeadCrm, type AiAutomationLeadRecord, type AiAutomationLeadRun, type CollectionRecord, type Task, type TaskCreateInput,
  type TaskMailUpdateRequest,
} from '@recued/contracts';
import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import { TASK_TABLE, WorkEntityValidationError } from '../storage/work-entity-store.js';
import { aiAutomationSenderKey, type AiAutomationCase, type AiAutomationCaseDetails, type AiAutomationStore } from './ai-automation-store.js';
import type { AiAutomationLeadAsk } from './ai-automation-service.js';
import type { AiAutomationLeadCrmRunner, AiAutomationLeadCrmWhy } from './lead-crm.js';

/** The ask's handler kind, registered at every boot: an open ask is answerable after a restart only while it is. In
 *  contracts, where the list of asks reads it (step 4). */
export { AI_AUTOMATION_LEAD_ASK_KIND };

/** The two answers (§7.3). */
export const AI_AUTOMATION_LEAD_OPTIONS = [
  { id: 'create_lead', label: 'Create the lead' },
  { id: 'not_a_lead', label: 'Not a lead' },
] as const;

/** What a lead's task is marked with (`source_extension_blob.kind`), beside the person it is (`person`, their address's
 *  key), and the case and automation that made it. */
export const AI_AUTOMATION_LEAD_TASK_KIND = 'ai_automation_lead';

/** A person's open lead: a lead's task, live and not done. */
export interface AiAutomationOpenLead {
  readonly id: string;
  readonly title: string;
}

export interface AiAutomationLeadsDeps {
  /** The database the owner's tasks are in: a person's open lead is read from it. */
  readonly db: Database.Database;
  readonly store: Pick<AiAutomationStore, 'caseById' | 'details' | 'step' | 'messagesOf' | 'crmLeadOf' | 'caseIdsByLeadRun'>;
  readonly block: Pick<NotificationBlock, 'ask' | 'registerAskHandler'>;
  /** Makes a Recued task (`taskCreate`); with an idempotency key, once. */
  readonly createTask: (input: TaskCreateInput) => Promise<{ readonly task: Task }>;
  readonly readTask: (id: string) => Task | null;
  /** A dated update on a Recued task, from an email (`createTaskUpdates(…).add`). Absent: a conversation that joins a
   *  person's open lead is kept on its case only. */
  readonly addTaskUpdate?: (input: TaskMailUpdateRequest) => unknown;
  /** A stored email, and its mailbox's enrollment: the email a lead's update carries. */
  readonly mailRow: (ref: { readonly slug: string; readonly record_id: string }) => CollectionRecord | null;
  readonly mailboxIncarnation?: (slug: string) => string | null;
  /** The person's name in the owner's contacts (`getByAnyEmail`): what the owner wrote, or an address book or CRM
   *  gave. A stored email keeps only its sender's address, so the contacts are where a name is. Absent, or none there:
   *  the lead goes by their address. */
  readonly contactName?: (address: string) => string | null | undefined;
  /** The ask's link to the case's Chat, as each channel reads it (`aiAutomationNoticeDelivery`). Absent: no link. */
  readonly withLink?: (message: NotificationMessage, chat_session_id: string) => NotificationMessage;
  /** D-410 part 5b, step 2 — the CRM an automation's leads go to now (`sales.crm`), read as each ask is raised. */
  readonly crmOf?: (dish_id: string) => { readonly create: string; readonly emails_new_leads: boolean } | undefined;
  /** D-410 part 5b, step 2 — makes and reads leads in the owner's CRM. Absent: every lead is a task in Recued. */
  readonly crm?: AiAutomationLeadCrmRunner;
  readonly now?: () => number;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** A contact's name as a lead reads it: on one line, at most 120 characters. None when it says no more than the
 *  address a lead with no name shows already: empty, an address, or the address's own first part, which is what a
 *  contact made from mail is named until someone names them (`fallbackDisplayName`: a sender's From name does not
 *  reach the contacts today). */
export const aiAutomationLeadName = (value: string | null | undefined, address: string): string | undefined => {
  const name = (value ?? '').replace(/\s+/gu, ' ').trim().slice(0, 120).trim();
  return name !== '' && !name.includes('@') && name.toLowerCase() !== fallbackDisplayName(address).toLowerCase()
    ? name : undefined;
};

/** Where Create the lead puts the lead, as its ask says it. */
export type AiAutomationLeadWhere =
  /** A task in Recued: the person's open lead, when they have one. */
  | { readonly kind: 'task'; readonly open: AiAutomationOpenLead | null }
  /** D-410 part 5b, step 2 — the owner's CRM: its name, what its record is called, whether it emails new leads, and
   *  whether the person has a lead there already, made from another of their cases. */
  | {
    readonly kind: 'crm'; readonly vendor: string; readonly record: AiAutomationLeadCrm['record'];
    readonly emails_new_leads: boolean; readonly has_lead: boolean;
  };

/** D-410 part 5b, step 2 — why a CRM made no lead: the run's (`lead-crm.ts`), or a CRM this server makes no leads in. */
export type AiAutomationLeadWhy = AiAutomationLeadCrmWhy | { readonly kind: 'no_crm' };

/** D-410 part 5b, step 2 — why an ask comes again: the CRM did not make the lead; the person's lead there could not be
 *  read, so none was made beside it; or whether the CRM made it is not known. */
export type AiAutomationLeadAgain =
  | { readonly kind: 'failed'; readonly vendor: string; readonly record: AiAutomationLeadCrm['record']; readonly why: AiAutomationLeadWhy }
  | { readonly kind: 'unread'; readonly vendor: string; readonly record: AiAutomationLeadCrm['record']; readonly why: AiAutomationLeadWhy }
  | { readonly kind: 'unknown'; readonly vendor: string; readonly record: AiAutomationLeadCrm['record'] };

/** Why, in the owner's words: what stopped it, and what to do about it when there is something to do. The CRM's own
 *  reason is not kept (`AiAutomationLeadCrmWhy`), so a refusal says only that it was one. */
const whyWords = (vendor: string, why: AiAutomationLeadWhy): string => {
  switch (why.kind) {
    case 'not_installed': return `the ${vendor} pack is not installed; install it, then create the lead again`;
    case 'sign_in': return `${vendor} refused your connection's sign-in; check it in Settings, then create the lead again`;
    case 'busy': return `${vendor} asked Recued to slow down; create the lead again in a few minutes`;
    case 'refused': return `${vendor} refused it`;
    case 'unreachable': return `${vendor} did not answer, or answered with an error; create the lead again in a while`;
    case 'unclear': return `${vendor}'s answer did not hold it, nor say it is gone; create the lead again in a while`;
    case 'held': return 'reading it asks you first';
    case 'no_crm': return 'this server makes no leads in it';
    case 'other': return why.said;
  }
};

/** A line ending in a sentence's end: words cut short keep their "…". */
const sentence = (text: string): string => (text.endsWith('…') ? text : `${text.replace(/[.\s]+$/u, '')}.`);

/** The ask's words (§7.3): who and the lead's line first, as the spec's example reads ("Acme: 20 units, by March, about
 *  $5k"), then how the case stands, then what Create the lead does. Who is the person's name in the owner's contacts;
 *  one with none is not named by their address, which no channel needs. An ask that comes again says why first. */
export const aiAutomationLeadAskMessage = (
  ask: Pick<AiAutomationLeadAsk, 'title' | 'variables' | 'handed_over'>, where: AiAutomationLeadWhere, name?: string,
  again?: AiAutomationLeadAgain,
): NotificationMessage => {
  const line = aiAutomationLeadLine(ask.variables);
  const head = name !== undefined
    ? (line !== '' ? `${name}: ${line}.` : `${name} is a lead.`)
    : `“${ask.title}” is a lead${line !== '' ? `: ${line}` : ''}.`;
  const whereLine = name !== undefined
    ? `“${ask.title}” is a lead, read from mail that passed its sender check.`
    : 'Read from mail that passed its sender check.';
  const stands = ask.handed_over === 'now'
    ? 'It asks for terms your notes do not offer, so the case is yours now: the automation only drafts in it until you '
      + 'hand it back.'
    : ask.handed_over === 'already'
      ? 'The case is yours: the automation only drafts in it.'
      : 'The automation keeps answering from your notes; take the case over in its Chat to answer it yourself.';
  const they = name ?? 'They';
  const has = name !== undefined ? 'has' : 'have';
  const makes = where.kind === 'task'
    ? (where.open !== null
      ? `${they} ${has} an open lead already, the task “${where.open.title}”: Create the lead adds this conversation to it.`
      : `Create the lead makes a task in Recued for ${name ?? 'them'}.`)
    : where.has_lead
      ? `${they} ${has} a ${where.record} in ${where.vendor} already: Create the lead keeps this conversation with it, or `
        + `makes a new one if it is gone from ${where.vendor}`
        + `${where.emails_new_leads ? ` (${where.vendor} emails new ${where.record}s)` : ''}.`
      : `Create the lead makes a ${where.record} in ${where.vendor} for ${name ?? 'them'}`
        + (where.emails_new_leads
          ? `; ${where.vendor} emails new ${where.record}s, so ${name ?? 'they'} ${name !== undefined ? 'gets' : 'get'} an email.`
          : '.');
  const why = again === undefined ? []
    : again.kind === 'failed'
      ? [sentence(`${again.vendor} did not make the ${again.record}: ${whyWords(again.vendor, again.why)}`)]
      : again.kind === 'unread'
        ? [sentence(`Recued could not read ${name !== undefined ? `${name}'s` : 'their'} ${again.record} in ${again.vendor}, so it `
          + `made no other: ${whyWords(again.vendor, again.why)}`)]
        : [`Recued cannot tell whether ${again.vendor} made the ${again.record}: look in ${again.vendor} before you create it `
          + 'again.'];
  const title = again === undefined ? 'AI automation: a new lead'
    : again.kind === 'unknown' ? 'AI automation: check a lead' : 'AI automation: the lead was not made';
  return { title, text: [...why, head, `${whereLine} ${stands}`, makes].join('\n') };
};

/** A lead's task, as the person's lead reads in the owner's tasks: their name or address, what was read in the lead's
 *  order in the owner's words, the address to write to, and the conversation it came from. */
export const aiAutomationLeadTask = (input: {
  readonly details: Pick<AiAutomationCaseDetails, 'sender' | 'variables'>;
  readonly name?: string;
  readonly title?: string;
}): { readonly title: string; readonly body: string } => ({
  title: `Lead: ${input.name ?? input.details.sender}`.slice(0, TASK_TITLE_MAX),
  body: [
    ...SALES_LEAD_VARIABLES.flatMap((variable) => {
      const value = input.details.variables[variable];
      return typeof value === 'string' && value.trim() !== '' ? [`${capital(SALES_LEAD_NEED_WORDS[variable])}: ${value.trim()}`] : [];
    }),
    `Email: ${input.details.sender}`,
    ...(input.title !== undefined && input.title.trim() !== ''
      ? [`From “${input.title.trim()}”, a conversation your AI automation worked.`] : []),
  ].join('\n'),
});

/** The task an answer makes for its case: one per case, whatever retries it. A key takes no `_`. */
const leadKeyOf = (case_id: string): string => `ai-automation-lead:${case_id}`.replaceAll('_', '-');

/** The update an answer adds to a person's open lead, one per case: a request id the update store takes (a UUID's
 *  shape), the same however often the answer runs. */
const joinRequestIdOf = (case_id: string): string => {
  const hex = createHash('sha256').update(`ai-automation-lead-join:${case_id}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

/** D-410 part 5b, step 2 — the run that makes this case's lead in a CRM, one per attempt: the same however often an
 *  answer runs, so a create is sent once; a new one for each ask the owner answers after one did not make it. */
export const aiAutomationLeadRunIdOf = (case_id: string, attempt: number): string =>
  `ai-automation-lead-${createHash('sha256').update(`${case_id}\n${String(attempt)}`).digest('hex').slice(0, 32)}`;

/** The attempt an ask's answer is: the first ask's is 0. */
const attemptOf = (value: unknown): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < 1_000 ? value : 0;

export const createAiAutomationLeads = (deps: AiAutomationLeadsDeps) => {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);
  /** The person's open lead, newest first. Read when used: the owner's tasks are made after this module may be. */
  const openLeadOf = (person: string): AiAutomationOpenLead | null =>
    (deps.db.prepare(`SELECT id, title FROM ${TASK_TABLE} WHERE deleted_at IS NULL AND sync_state='live' AND done=0
      AND json_valid(source_extension_blob) AND json_extract(source_extension_blob,'$.kind')=?
      AND json_extract(source_extension_blob,'$.person')=? ORDER BY created_at DESC, id DESC LIMIT 1`)
      .get(AI_AUTOMATION_LEAD_TASK_KIND, person) as AiAutomationOpenLead | undefined) ?? null;

  // Answers about one person, one at a time: two answered together find the first one's lead, and make one.
  const chains = new Map<string, Promise<unknown>>();
  const onePerPerson = <T>(person: string, work: () => Promise<T>): Promise<T> => {
    const run = (chains.get(person) ?? Promise.resolve()).then(work, work);
    const tail = run.catch(() => undefined);
    chains.set(person, tail);
    void tail.then(() => { if (chains.get(person) === tail) chains.delete(person); });
    return run;
  };

  const nameOf = (address: string): string | undefined => aiAutomationLeadName(deps.contactName?.(address), address);

  /** This conversation added to the person's open lead: a dated update carrying the case's newest email. Best-effort:
   *  the case keeps the lead either way. */
  const join = async (lead: AiAutomationOpenLead, held: AiAutomationCase, details: AiAutomationCaseDetails, title?: string): Promise<void> => {
    if (deps.addTaskUpdate === undefined) return;
    const task = deps.readTask(lead.id);
    const [newest] = deps.store.messagesOf(held.case_id, 1);
    const row = newest === undefined ? null : deps.mailRow({ slug: newest.slug, record_id: newest.record_id });
    const email = newest === undefined || row === null
      ? undefined : reminderMailReference(newest.slug, row, deps.mailboxIncarnation?.(newest.slug) ?? null);
    if (task === null || email === undefined) return;
    const line = aiAutomationLeadLine(details.variables);
    const named = title !== undefined && title.trim() !== '' ? `“${title.trim()}”` : 'Another conversation';
    try {
      await deps.addTaskUpdate({
        request_id: joinRequestIdOf(held.case_id), task_id: task.id, task_created_at: task.created_at,
        note: `${named}${line !== '' ? `: ${line}` : ''}`.slice(0, TASK_COMPLETION_NOTE_MAX), email,
      });
    } catch (error) {
      log('ai automation lead update not added', { case_id: held.case_id, error: error instanceof Error ? error.name : 'error' });
    }
  };

  /** The task this case's lead is: the one its answer made already, the person's open lead, or a new one. An answer
   *  runs again only when it failed after making its task and before its case kept it (the block runs it again at
   *  boot): the task it made is used, and one the owner put in the trash since is not made again (null). ⚠ One the
   *  owner also emptied from the trash is: the store forgets the key of a task it no longer holds. */
  const leadTaskOf = async (held: AiAutomationCase, title?: string): Promise<{ readonly id: string } | null> => {
    const key = leadKeyOf(held.case_id);
    const ours = workEntityIdFromIdempotencyKey('task', key);
    const made = ours === null ? null : deps.readTask(ours);
    if (made !== null) {
      if (made.deleted_at == null && made.sync_state === 'live') return made;
      log('ai automation lead removed by the owner', { case_id: held.case_id });
      return null;
    }
    // Sealed with the vault: while it is locked this throws, and the block dispatches the answer again at boot.
    const details = await deps.store.details(held.case_id);
    if (details === null) return null;
    const open = openLeadOf(held.sender_key);
    if (open !== null) {
      await join(open, held, details, title);
      return open;
    }
    const name = nameOf(details.sender);
    try {
      const { task } = await deps.createTask({
        ...aiAutomationLeadTask({ details, ...(name !== undefined ? { name } : {}), ...(title !== undefined ? { title } : {}) }),
        idempotency_key: key,
        source_extension_blob: {
          kind: AI_AUTOMATION_LEAD_TASK_KIND, person: held.sender_key, case_id: held.case_id, automation_id: held.dish_id,
        },
      });
      return task;
    } catch (error) {
      // A task under this answer's key the store will not make again, which it no longer reads as one (in the trash).
      if (error instanceof WorkEntityValidationError && error.field === 'idempotency_key') {
        log('ai automation lead removed by the owner', { case_id: held.case_id });
        return null;
      }
      throw error;
    }
  };

  /** Where an ask raised now puts its lead: the automation's CRM, when it names one Recued declares and this server
   *  can make leads in, else a task in Recued. */
  const destinationOf = (dish_id: string): { readonly create: string; readonly crm: AiAutomationLeadCrm; readonly emails_new_leads: boolean }
    | undefined => {
    if (deps.crm === undefined) return undefined;
    const setting = deps.crmOf?.(dish_id);
    const crm = setting === undefined ? undefined : aiAutomationLeadCrmOf(setting.create);
    return setting === undefined || crm === undefined ? undefined
      : { create: setting.create, crm, emails_new_leads: setting.emails_new_leads };
  };

  /** The lead's ask: raised once per case that became a lead, and again, with why, for one whose CRM did not make it. */
  const raise = async (lead: AiAutomationLeadAsk, opts: { readonly attempt?: number; readonly again?: AiAutomationLeadAgain } = {}): Promise<void> => {
    const person = aiAutomationSenderKey(lead.sender);
    const destination = destinationOf(lead.dish_id);
    const where: AiAutomationLeadWhere = destination !== undefined
      ? {
        kind: 'crm', vendor: destination.crm.vendor, record: destination.crm.record, emails_new_leads: destination.emails_new_leads,
        has_lead: deps.store.crmLeadOf(person, destination.create, lead.case_id) !== null,
      }
      : { kind: 'task', open: openLeadOf(person) };
    const message = aiAutomationLeadAskMessage(lead, where, nameOf(lead.sender), opts.again);
    await deps.block.ask(
      lead.chat_session_id !== '' ? deps.withLink?.(message, lead.chat_session_id) ?? message : message,
      AI_AUTOMATION_LEAD_OPTIONS,
      {
        kind: AI_AUTOMATION_LEAD_ASK_KIND,
        payload: {
          case_id: lead.case_id, title: lead.title,
          ...(destination !== undefined ? { crm: destination.create } : {}),
          ...(opts.attempt !== undefined && opts.attempt > 0 ? { attempt: opts.attempt } : {}),
        },
      },
    );
  };

  /** The ask again, for a case whose CRM did not make its lead (or may have): a new attempt, saying why. */
  const askAgain = async (held: AiAutomationCase, title: string | undefined, attempt: number, why: AiAutomationLeadAgain): Promise<void> => {
    const details = await deps.store.details(held.case_id);
    if (details === null) return;
    log('ai automation lead not made', { case_id: held.case_id, why: why.kind });
    await raise({
      case_id: held.case_id, dish_id: held.dish_id, chat_session_id: held.chat_session_id ?? '', title: title ?? '',
      rank: held.rank, sender: details.sender, variables: details.variables, because: 'asked again',
      ...(held.life.handed_over ? { handed_over: 'already' as const } : {}),
    }, { attempt, again: why });
  };

  /** D-410 part 5b, step 2 — this case's lead in the owner's CRM: the person's lead there, still there, or a new one. */
  const leadInCrm = async (
    held: AiAutomationCase, create: string, crm: AiAutomationLeadCrm, runner: AiAutomationLeadCrmRunner, attempt: number,
    title?: string,
  ): Promise<void> => {
    const made = (lead: { readonly record: AiAutomationLeadRecord } | { readonly run: AiAutomationLeadRun }): void => {
      deps.store.step(held.case_id, { kind: 'lead_answer', at: now(), answer: 'created', ...lead });
      log('ai automation lead made', { case_id: held.case_id, crm: crm.vendor });
    };
    const theirs = deps.store.crmLeadOf(held.sender_key, create, held.case_id);
    if (theirs?.record !== undefined) {
      // Read back, fresh: a lead the owner deleted in the CRM is theirs, and the next conversation makes a new one.
      const reading = await runner.read({ pack: crm.pack, read: crm.read, id: theirs.record.id });
      if (reading.kind === 'there') return made({ record: theirs.record });
      if (reading.kind === 'failed') {
        return askAgain(held, title, attempt + 1, { kind: 'unread', vendor: crm.vendor, record: crm.record, why: reading.why });
      }
    } else if (theirs?.run !== undefined) {
      // Made, or waiting at the gate, or not known: theirs. Only one that did not finish leaves room for another.
      const standing = await runner.status(theirs.run.run_id);
      if (standing !== 'failed' && standing !== 'none') return made({ run: theirs.run });
    }
    // Sealed with the vault: while it is locked this throws, and the block dispatches the answer again at boot.
    const details = await deps.store.details(held.case_id);
    if (details === null) return;
    const name = nameOf(details.sender);
    const outcome = await runner.create({
      run_id: aiAutomationLeadRunIdOf(held.case_id, attempt), op: crm.op, pack: crm.pack, created_id: crm.created_id,
      args: crm.args({
        ...(name !== undefined ? { name } : {}), email: details.sender,
        description: aiAutomationLeadTask({ details, ...(name !== undefined ? { name } : {}), ...(title !== undefined ? { title } : {}) }).body,
      }),
    });
    const made_at = now();
    switch (outcome.kind) {
      case 'created':
        return made(outcome.id !== undefined
          ? { record: { create, id: outcome.id, made_at } } : { run: { create, run_id: outcome.run_id, made_at } });
      case 'held':
        return made({ run: { create, run_id: outcome.run_id, made_at } });
      case 'failed':
        return askAgain(held, title, attempt + 1, { kind: 'failed', vendor: crm.vendor, record: crm.record, why: outcome.why });
      case 'unknown':
        return askAgain(held, title, attempt + 1, { kind: 'unknown', vendor: crm.vendor, record: crm.record });
    }
  };

  /** The owner's answer, as the block dispatches it. A case that is gone, or an answer that is not one, does nothing;
   *  nor does one its case kept already, dispatched again, though the owner has deleted the task it made since. */
  const answer = async (payload: Record<string, unknown>, option: string): Promise<void> => {
    const case_id = typeof payload.case_id === 'string' ? payload.case_id : undefined;
    const title = typeof payload.title === 'string' ? payload.title : undefined;
    if (case_id === undefined || (option !== 'create_lead' && option !== 'not_a_lead')) return;
    const held = deps.store.caseById(case_id);
    if (held === null) {
      log('ai automation lead answered for a case that is gone', { case_id });
      return;
    }
    if (held.life.lead !== undefined) return;
    if (option === 'not_a_lead') {
      deps.store.step(case_id, { kind: 'lead_answer', at: now(), answer: 'not_a_lead' });
      log('ai automation lead: not a lead', { case_id });
      return;
    }
    await onePerPerson(held.sender_key, async () => {
      // Read again in turn: an answer before it may have kept this one.
      const current = deps.store.caseById(case_id);
      if (current === null || current.life.lead !== undefined) return;
      // D-410 part 5b, step 2 — the ask said the owner's CRM: there, whatever the setting says now.
      if (typeof payload.crm === 'string') {
        const crm = aiAutomationLeadCrmOf(payload.crm);
        if (crm === undefined || deps.crm === undefined) {
          return askAgain(current, title, attemptOf(payload.attempt) + 1, {
            kind: 'failed', vendor: crm?.vendor ?? 'The CRM', record: crm?.record ?? 'lead', why: { kind: 'no_crm' },
          });
        }
        return leadInCrm(current, payload.crm, crm, deps.crm, attemptOf(payload.attempt), title);
      }
      const task = await leadTaskOf(current, title);
      if (task === null) return;
      deps.store.step(case_id, { kind: 'lead_answer', at: now(), answer: 'created', task_id: task.id });
      log('ai automation lead made', { case_id, task_id: task.id });
    });
  };

  /** Step 2 (ii) — a run settled after it waited for the owner (the resumer's, heard through the chat's settled runs). A
   *  lead's create the gate held, which its cases keep as their run, made the record: each of them keeps the record in
   *  its place, made when the run was sent. A run that was refused, failed, or whose answer names no record leaves the
   *  run kept, standing as its anchor says. In the person's turn: an answer reading their lead meanwhile finds the run
   *  or the record, never keeps the run once its record is kept. */
  const runSettled = async (settled: { readonly run_id: string; readonly result: unknown }): Promise<void> => {
    const [first] = deps.store.caseIdsByLeadRun(settled.run_id);
    const held = first === undefined ? null : deps.store.caseById(first);
    if (held === null) return;
    await onePerPerson(held.sender_key, async () => {
      // Read again in turn: an answer before it may have kept the run on another of the person's cases.
      const case_ids = deps.store.caseIdsByLeadRun(settled.run_id);
      const run = case_ids[0] === undefined ? undefined : deps.store.caseById(case_ids[0])?.life.lead_run;
      const crm = run === undefined ? undefined : aiAutomationLeadCrmOf(run.create);
      if (crm === undefined) return;
      const response = settled.result as {
        readonly success?: unknown; readonly output?: { readonly render?: ReadonlyArray<{ readonly data?: unknown }> };
      } | null | undefined;
      if (response?.success !== true) return;
      const id = crm.created_id(response.output?.render?.[0]?.data);
      if (id === undefined) {
        log('ai automation lead: its run settled with no record named', { run_id: settled.run_id, crm: crm.vendor });
        return;
      }
      for (const case_id of case_ids) deps.store.step(case_id, { kind: 'lead_made', at: now(), run_id: settled.run_id, id });
      log('ai automation lead made, its run settled', { run_id: settled.run_id, crm: crm.vendor, cases: case_ids.length });
    });
  };

  return {
    /** Wire the answer: once at boot, so an ask raised before a restart is answerable after it. */
    register(): void {
      deps.block.registerAskHandler(AI_AUTOMATION_LEAD_ASK_KIND, (payload, given) => answer(payload, given.option));
    },
    /** The lead's ask, once per case that became a lead (the service raises it after its step). */
    async ask(lead: AiAutomationLeadAsk): Promise<void> {
      await raise(lead);
    },
    answer,
    openLeadOf,
    runSettled,
  };
};

export type AiAutomationLeads = ReturnType<typeof createAiAutomationLeads>;
