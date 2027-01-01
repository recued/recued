/**
 * D-444 §10.2 — the question to the owner about an email with no clear answer.
 *
 * "Not approved", "Approved once finance agrees", a question back: where a template asks for one word and a reply says
 * anything else, nothing starts on a guess. The fact writer leaves the value empty and marks the fact (`owner`,
 * `waiting`); here the owner is asked which of the allowed answers it is, each of them a button, and what they choose goes
 * to the writer (`answerByOwner`).
 *
 * Not asked, as there is nothing to decide: an email that answers none, an automatic reply, a mere thank-you, and the talk
 * that goes on after an answer. An open question is taken back once its sender answered clearly, or the template reads no
 * more mail. Why is kept on the fact (`not_asked`), which the Mail facts screen shows.
 *
 * ⛔ A mark is set only over the one that was read, and an open question is taken back before its fact is marked: of an
 * answer and a change, one wins, and an answer that was given stands. The question's id is on the fact before it is
 * raised, so its answer finds the fact wherever the email moved meanwhile; one that was never raised (a restart between
 * the two) is raised again.
 *
 * Spec: D-444 §10.2–§10.4.
 */

import { randomUUID } from 'node:crypto';

import {
  canonicalMailFactText,
  getMailFactBuiltinType,
  mailTemplateAnswerWords,
  mailTemplateOwnerChoices,
  type CollectionRecord,
  type MailFactNotAskedReason,
  type MailFactOwnerAsk,
  type MailTemplate,
} from '@recued/contracts';
import { emailReplyText, type NotificationBlock, type PendingAsk } from '@recued/notification';

import type { MailCollection } from '../collections/mail/mail-collection.js';
import { storedReplyAutomation } from '../collections/mail/reply-automation.js';
import type { MailFactStore, StoredMailFact } from '../storage/mail-fact-store.js';
import type { MailFactWriter } from './fact-writer.js';
import { isReplySubject } from './rules-pass.js';

export const MAIL_FACT_ANSWER_ASK_KIND = 'mail_fact.answer';
const ANSWER_OPTION = 'answer:';
const NONE_OPTION = { id: 'none', label: 'None of these' } as const;

/** What the question shows of the email: enough to choose by, with the whole one a click away. */
const SHOWN_CHARS = 500;
const SUBJECT_CHARS = 120;
/** How much of a conversation is looked through for an answer. */
const CONVERSATION_MAX = 200;
/** A question that could not be raised — its mailbox not started yet, the vault sealed — is tried again after this. */
const LOOK_AGAIN_MS = 60_000;

export interface MailFactOwnerAsksDeps {
  readonly store: Pick<
    MailFactStore,
    'factsAskingOwner' | 'factAskedBy' | 'setFactOwner' | 'factsForEmail' | 'getTemplate' | 'getCustomType'
  >;
  readonly answerByOwner: MailFactWriter['answerByOwner'];
  readonly notifier: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'listOpenAsks' | 'getAsk' | 'registerAskHandler'>;
  readonly mailbox: (slug: string) => Pick<MailCollection, 'get' | 'findReplyOriginal' | 'inThreads'> | undefined;
  readonly bodyOf: (record: CollectionRecord) => Promise<string | null | undefined>;
  /** A fact's question changed: the screens that show it read again. */
  readonly onChanged?: () => void;
  /** Whether the server may ask now (its vault open, not paused). Asked again a minute later when not. */
  readonly canRun?: () => boolean;
  readonly now?: () => number;
  readonly log?: (message: string, detail: unknown) => void;
}

export interface MailFactOwnerAsks {
  /** Takes the answers. Once at boot, before the block recovers what was answered while nobody listened. */
  register(): void;
  /** Facts or templates changed, or the server started: ask what is to be asked, take back what is not. */
  look(): Promise<void>;
  /** Resolves once nothing of it runs any more. */
  dispose(): Promise<void>;
}

type OpenFact = StoredMailFact & { readonly owner: Extract<MailFactOwnerAsk, { state: 'waiting' | 'asked' }> };

const text = (row: CollectionRecord, name: string): string => {
  const value = row.hot_fields[name];
  return typeof value === 'string' ? value.trim() : '';
};
const fromOf = (row: CollectionRecord): string => text(row, 'from').toLowerCase();
const cut = (words: string, max: number): string => (words.length <= max ? words : `${words.slice(0, max).trimEnd()}…`);
const orListed = (items: readonly string[]): string =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`;

/** Who wrote it: a name anyone can write, so the address stands with it. */
const senderOf = (row: CollectionRecord): string => {
  const name = text(row, 'sender_name');
  return name === '' || name.toLowerCase() === fromOf(row) ? fromOf(row) : `${name} (${fromOf(row)})`;
};

const sameOptions = (ask: PendingAsk, options: readonly { readonly id: string; readonly label: string }[]): boolean =>
  ask.options.length === options.length && options.every(({ id, label }, i) => ask.options[i]!.id === id && ask.options[i]!.label === label);

export const createMailFactOwnerAsks = (deps: MailFactOwnerAsksDeps): MailFactOwnerAsks => {
  const { store, notifier } = deps;
  const now = deps.now ?? Date.now;

  /** What the email's sender wrote in it, without the email it answers. */
  const ownWords = async (row: CollectionRecord): Promise<string> => {
    const body = (await deps.bodyOf(row)) ?? '';
    return isReplySubject(text(row, 'subject')) || text(row, 'in_reply_to') !== '' ? emailReplyText(body, text(row, 'subject')) : body;
  };

  /** Another email of this conversation that has the answer, received after `since`. */
  const answeredIn = (
    fact: OpenFact,
    row: CollectionRecord,
    template: MailTemplate,
    since: number,
    could: (other: CollectionRecord) => boolean,
  ): CollectionRecord | undefined => {
    const thread = text(row, 'thread_id');
    const others = thread === '' ? [] : deps.mailbox(fact.email.slug)?.inThreads([thread], since, CONVERSATION_MAX) ?? [];
    return others.find((other) => other.record_id !== row.record_id && could(other)
      && store.factsForEmail({ slug: fact.email.slug, record_id: other.record_id })
        .some((one) => one.template_id === template.template_id && (one.variables[template.ask_owner!] ?? null) !== null));
  };

  /** Why a reply needs no question, if it needs none. */
  const nothingToAsk = async (fact: OpenFact, row: CollectionRecord, template: MailTemplate): Promise<MailFactNotAskedReason | null> => {
    const answers = text(row, 'in_reply_to');
    if (answers === '' && !isReplySubject(text(row, 'subject'))) return 'not_a_reply';
    if (storedReplyAutomation(row.hot_fields.reply_automation) === 'automatic') return 'automatic';
    if ('only_thanks' in fact.owner) return 'only_thanks';
    // The talk after an answer: what it replies to asks for none of the words. Where that email is not here, who knows.
    if (answeredIn(fact, row, template, 0, (other) => other.received_at <= row.received_at) === undefined) return null;
    const original = answers === '' ? null : deps.mailbox(fact.email.slug)?.findReplyOriginal(answers) ?? null;
    if (original === null) return null;
    const asked = canonicalMailFactText(await ownWords(original)).toLowerCase();
    const spec = getMailFactBuiltinType(fact.type) ?? store.getCustomType(fact.type);
    const words = [
      ...mailTemplateAnswerWords(template).map(({ word }) => word),
      ...(spec ? mailTemplateOwnerChoices(template, spec).map(({ label }) => label) : []),
    ];
    return words.some((word) => asked.includes(canonicalMailFactText(word).toLowerCase())) ? null : 'after_the_answer';
  };

  const questionAbout = async (
    fact: OpenFact,
    row: CollectionRecord,
    template: MailTemplate,
    choices: readonly { readonly value: string; readonly label: string }[],
  ): Promise<string> => {
    const wrote = (await ownWords(row)).replace(/\r/g, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    const subject = `“${cut(text(row, 'subject') || '(no subject)', SUBJECT_CHARS)}”`;
    const answers = orListed(choices.map(({ label }) => label));
    const signed = fact.owner.value === undefined ? undefined : choices.find(({ value }) => value === fact.owner.value)?.label;
    return [
      wrote === ''
        ? `${senderOf(row)} answered ${subject}. Recued found no words in the answer: open the email to see it.`
        : `${senderOf(row)} answered ${subject}:\n\n“${cut(wrote, SHOWN_CHARS)}”`,
      signed !== undefined
        ? `The answer is ${signed}, but there is text with it that Recued does not know. If that is only a signature, choose ${signed}: next time Recued knows it.`
        : mailTemplateAnswerWords(template).length > 0
          ? `You asked for one word: ${answers}. Which one is it?`
          : `Which one is it: ${answers}?`,
      'Nothing starts until you choose.',
    ].join('\n\n');
  };

  /** One fact: its question raised, left open or ended. `false` when it must be looked at again. */
  const settle = async (read: StoredMailFact, open: ReadonlyMap<string, PendingAsk>): Promise<boolean> => {
    const fact = read as OpenFact;
    const { owner } = fact;
    // Where AI reads it first, its answer, or that it has none, looks again.
    if (fact.ai?.state === 'waiting') return true;
    const end = async (reason: MailFactNotAskedReason, note: string): Promise<boolean> => {
      if (owner.state === 'asked' && open.has(owner.ask_id) && await notifier.cancelAsk(owner.ask_id, { note }) !== 'cancelled') return true;
      if (store.setFactOwner(fact.fact_id, owner, { state: 'not_asked', at: now(), reason })) deps.onChanged?.();
      return true;
    };

    const template = fact.template_id === null ? null : store.getTemplate(fact.template_id);
    const spec = getMailFactBuiltinType(fact.type) ?? store.getCustomType(fact.type);
    const choices = template?.active === true && spec ? mailTemplateOwnerChoices(template, spec) : [];
    if (template === null || choices.length === 0) return end('template_off', 'Recued does not read these answers any more.');

    const box = deps.mailbox(fact.email.slug);
    if (box === undefined) return false;
    const row = box.get(fact.email.record_id);
    // Its facts go with it.
    if (row === null) return true;
    if (answeredIn(fact, row, template, row.received_at, (other) => fromOf(other) === fromOf(row)) !== undefined) {
      return end('answered_since', `${senderOf(row)} has given a clear answer since.`);
    }

    const options = [...choices.map(({ value, label }) => ({ id: `${ANSWER_OPTION}${value}`, label })), NONE_OPTION];
    if (owner.state === 'asked') {
      const ask = open.get(owner.ask_id) ?? await notifier.getAsk(owner.ask_id);
      // Answered, and its handler at work; or open, with the answers as they are now.
      if (ask !== null && (ask.status === 'answered' || (ask.status === 'open' && sameOptions(ask, options)))) return true;
      if (ask?.status === 'open'
        && await notifier.cancelAsk(ask.ask_id, { note: 'The answers to choose from have changed: Recued asks again.' }) !== 'cancelled') return true;
    } else {
      const reason = await nothingToAsk(fact, row, template);
      if (reason !== null) return end(reason, '');
    }

    const question = await questionAbout(fact, row, template, choices);
    const ask_id = `ask_${randomUUID()}`;
    const { value, signature } = owner;
    if (!store.setFactOwner(fact.fact_id, owner, {
      state: 'asked', at: now(), ask_id, ...(value !== undefined ? { value } : {}), ...(signature !== undefined ? { signature } : {}),
    })) return true;
    await notifier.ask(
      {
        title: 'Which answer is this?',
        text: question,
        link_url: `#data/mail/record/${encodeURIComponent(fact.email.slug)}/${encodeURIComponent(fact.email.record_id)}`,
      },
      options,
      { kind: MAIL_FACT_ANSWER_ASK_KIND, payload: { ask_id, from: fromOf(row) } },
      undefined,
      { reserved_ask_id: ask_id },
    );
    deps.onChanged?.();
    return true;
  };

  let disposed = false;
  let running: Promise<void> | null = null;
  let wanted = false;
  let later: ReturnType<typeof setTimeout> | undefined;

  const once = async (): Promise<void> => {
    let again = deps.canRun?.() === false;
    if (!again) try {
      const open = new Map((await notifier.listOpenAsks())
        .filter((ask) => ask.handler_kind === MAIL_FACT_ANSWER_ASK_KIND)
        .map((ask) => [ask.ask_id, ask]));
      for (const fact of store.factsAskingOwner()) {
        if (disposed) return;
        try {
          if (!await settle(fact, open)) again = true;
        } catch (error) {
          again = true;
          deps.log?.('the owner could not be asked about an answer', error);
        }
      }
      // Its email is gone, or was read again and has the answer now.
      for (const ask_id of open.keys()) {
        if (store.factAskedBy(ask_id) === null) await notifier.cancelAsk(ask_id, { note: 'There is nothing to choose any more.' });
      }
    } catch (error) {
      again = true;
      deps.log?.('the questions about answers could not be looked at', error);
    }
    clearTimeout(later);
    if (!again || disposed) return;
    later = setTimeout(() => { void look(); }, LOOK_AGAIN_MS);
    (later as { unref?: () => void }).unref?.();
  };

  const look = (): Promise<void> => {
    wanted = true;
    running ??= (async () => {
      try {
        while (wanted && !disposed) {
          wanted = false;
          await once();
        }
      } finally {
        running = null;
      }
    })();
    return running;
  };

  return {
    register: () => {
      notifier.registerAskHandler(MAIL_FACT_ANSWER_ASK_KIND, ({ ask_id, from }, { option }) => {
        if (typeof ask_id !== 'string' || (option !== NONE_OPTION.id && !option.startsWith(ANSWER_OPTION))) return;
        deps.answerByOwner({
          ask_id,
          value: option === NONE_OPTION.id ? null : option.slice(ANSWER_OPTION.length),
          ...(typeof from === 'string' ? { from } : {}),
        });
      });
    },
    look,
    dispose: async () => {
      disposed = true;
      clearTimeout(later);
      await running;
    },
  };
};
