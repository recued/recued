import { describe, expect, it, vi } from 'vitest';
import { createInMemoryCollection, type Collection } from '@recued/storage';
import {
  createEmailChannel,
  extractAskId,
  parseEmailReply,
  type AskOption,
  type EmailPromptRecord,
  type EmailSender,
  type NotificationMessage,
  type OutboundEmail,
} from '@recued/notification';

const notifyMessage: NotificationMessage = {
  title: 'Build ready',
  text: 'Deploy finished',
  link_url: 'https://recued.test/runs/1',
};

const notifyMessageWithoutTitle: NotificationMessage = {
  text: 'Background sync completed',
};

const askMessage: NotificationMessage = {
  title: 'Decision ready',
  text: 'Approve the plan?',
};

const askOptions: readonly AskOption[] = [
  { id: 'approve', label: 'Approve' },
  { id: 'reject', label: 'Reject' },
  { id: 'more-info', label: 'Need more info' },
];

const emailSender = (): ReturnType<typeof vi.fn<EmailSender>> =>
  vi.fn<EmailSender>(async () => {});

const sentEmail = (
  sendEmail: ReturnType<typeof vi.fn<EmailSender>>,
  index = 0,
): OutboundEmail => {
  const call = sendEmail.mock.calls[index];
  if (call === undefined) {
    throw new Error(`missing sendEmail call ${index}`);
  }
  return call[0];
};

const deferred = <T>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const replySubject = 'Re: Decision ready [#ask-email-reply]';

const parseReply = (body_text: string, subject = replySubject) =>
  parseEmailReply({ subject, body_text }, askOptions);

describe('D-158 P2b-i createEmailChannel identity and notify delivery', () => {
  it('uses the email channel name', () => {
    const channel = createEmailChannel({ sendEmail: emailSender() });

    expect(channel.name).toBe('email');
  });

  it('deliverNotify sends a titled notification with no ask tag and a trailing link line', async () => {
    const sendEmail = emailSender();
    const channel = createEmailChannel({ sendEmail });

    await channel.deliverNotify(notifyMessage);

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sentEmail(sendEmail)).toEqual({
      subject: 'Build ready',
      body_text: 'Deploy finished\n\nhttps://recued.test/runs/1',
    });
    expect(extractAskId(sentEmail(sendEmail).subject)).toBeNull();
    expect(sentEmail(sendEmail).subject).not.toMatch(/\[#ask-/);
  });

  it('deliverNotify uses the default subject when the message has no title', async () => {
    const sendEmail = emailSender();
    const channel = createEmailChannel({ sendEmail });

    await channel.deliverNotify(notifyMessageWithoutTitle);

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sentEmail(sendEmail)).toEqual({
      subject: 'Recued',
      body_text: 'Background sync completed',
    });
  });
});

describe('D-158 P2b-i createEmailChannel ask delivery', () => {
  it('deliverAsk sends a tagged prompt body with every option label and the reply instruction', async () => {
    const sendEmail = emailSender();
    const channel = createEmailChannel({ sendEmail });

    await channel.deliverAsk('ask-email-1', askMessage, askOptions);

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const email = sentEmail(sendEmail);
    expect(extractAskId(email.subject)).toBe('ask-email-1');
    expect(email.subject).toMatch(/\[#ask-email-1\]$/);
    expect(email.body_text).toContain('Approve the plan?');
    for (const option of askOptions) {
      expect(email.body_text).toContain(`- ${option.label}`);
    }
    expect(email.body_text).toContain(
      'To answer, reply to this email with just one of these options:',
    );
    expect(email.body_text).toContain(
      'Reply with only the option text and nothing else',
    );
  });

  it('deliverAsk sends only once for the same ask_id and sends again for a different ask_id', async () => {
    const sendEmail = emailSender();
    const channel = createEmailChannel({ sendEmail });

    await channel.deliverAsk('ask-repeat', askMessage, askOptions);
    await channel.deliverAsk('ask-repeat', { text: 'Changed prompt' }, [
      { id: 'changed', label: 'Changed' },
    ]);
    await channel.deliverAsk('ask-other', askMessage, askOptions);

    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(extractAskId(sentEmail(sendEmail, 0).subject)).toBe('ask-repeat');
    expect(extractAskId(sentEmail(sendEmail, 1).subject)).toBe('ask-other');
  });

  it('deliverAsk reserves the ask_id before awaiting sendEmail', async () => {
    const gate = deferred<void>();
    const sendEmail = vi.fn<EmailSender>(() => gate.promise);
    const channel = createEmailChannel({ sendEmail });

    const first = channel.deliverAsk('ask-concurrent', askMessage, askOptions);
    const second = channel.deliverAsk('ask-concurrent', askMessage, askOptions);

    expect(sendEmail).toHaveBeenCalledTimes(1);

    gate.resolve(undefined);
    await expect(Promise.all([first, second])).resolves.toEqual([
      undefined,
      undefined,
    ]);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('deliverAsk rejects on send failure and releases the ask_id for retry', async () => {
    const sendEmail = vi.fn<EmailSender>();
    sendEmail
      .mockRejectedValueOnce(new Error('smtp rejected'))
      .mockResolvedValueOnce(undefined);
    const channel = createEmailChannel({ sendEmail });

    await expect(
      channel.deliverAsk('ask-retry', askMessage, askOptions),
    ).rejects.toThrow(/smtp rejected/);
    await channel.deliverAsk('ask-retry', askMessage, askOptions);

    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(extractAskId(sentEmail(sendEmail, 0).subject)).toBe('ask-retry');
    expect(extractAskId(sentEmail(sendEmail, 1).subject)).toBe('ask-retry');
  });
});

describe('D-158 P2b-i createEmailChannel closeAsk', () => {
  it('resolves without sending email', async () => {
    const sendEmail = emailSender();
    const channel = createEmailChannel({ sendEmail });

    await expect(channel.closeAsk('ask-close')).resolves.toBeUndefined();

    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe('D-158 P3 — which asks the email channel sent outlives the process', () => {
  const records = () => createInMemoryCollection<EmailPromptRecord>();
  const keys = async (store: Collection<EmailPromptRecord>) =>
    (await store.listByPrefix('email:')).map(({ key }) => key);

  it('an ask emailed before a restart is not emailed again, and its record goes when it closes', async () => {
    const store = records();
    const first = emailSender();
    await createEmailChannel({ sendEmail: first, promptRecords: store }).deliverAsk('ask-1', askMessage, askOptions);
    expect(first).toHaveBeenCalledTimes(1);
    expect(await keys(store)).toEqual(['email:ask-1']);

    // The restart: a new channel over the same records. The boot sweep delivers every open ask again.
    const second = emailSender();
    const after = createEmailChannel({ sendEmail: second, promptRecords: store });
    await after.deliverAsk('ask-1', askMessage, askOptions);
    expect(second).not.toHaveBeenCalled();

    await after.closeAsk('ask-1');
    expect(await keys(store)).toEqual([]);
    expect(second).not.toHaveBeenCalled();
  });

  it('an ask whose email failed keeps no record, so a restart still sends it', async () => {
    const store = records();
    const failing = vi.fn<EmailSender>(async () => { throw new Error('smtp rejected'); });
    await expect(createEmailChannel({ sendEmail: failing, promptRecords: store })
      .deliverAsk('ask-1', askMessage, askOptions)).rejects.toThrow(/smtp rejected/);
    expect(await keys(store)).toEqual([]);

    const second = emailSender();
    await createEmailChannel({ sendEmail: second, promptRecords: store }).deliverAsk('ask-1', askMessage, askOptions);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('⛔ CONTROL: with no records a restart emails the ask again', async () => {
    await createEmailChannel({ sendEmail: emailSender() }).deliverAsk('ask-1', askMessage, askOptions);
    const second = emailSender();
    await createEmailChannel({ sendEmail: second }).deliverAsk('ask-1', askMessage, askOptions);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('reads only its own keys from a store it shares', async () => {
    const store = records();
    // `slack:` is as long as `email:`: a reader of every key would take this one for ask-1.
    await store.set('slack:ask-1', { sent_at: 1 });
    await store.set('telegram:ask-1', { sent_at: 1 });
    const sendEmail = emailSender();
    await createEmailChannel({ sendEmail, promptRecords: store }).deliverAsk('ask-1', askMessage, askOptions);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('⛔ records that cannot be read, kept or removed cost only what they did before: the ask still goes out once', async () => {
    const broken: Collection<EmailPromptRecord> = {
      ...records(),
      listByPrefix: async () => { throw new Error('locked'); },
      set: async () => { throw new Error('locked'); },
      delete: async () => { throw new Error('locked'); },
    };
    const sendEmail = emailSender();
    const channel = createEmailChannel({ sendEmail, promptRecords: broken });
    await channel.deliverAsk('ask-1', askMessage, askOptions);
    await channel.deliverAsk('ask-1', askMessage, askOptions);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    await expect(channel.closeAsk('ask-1')).resolves.toBeUndefined();
  });
});

describe('D-158 P2b-i extractAskId', () => {
  it('extracts bracket-hash ask tags from original and reply subjects', () => {
    expect(extractAskId('Decision ready [#ask-alpha-123]')).toBe(
      'ask-alpha-123',
    );
    expect(extractAskId('Re: Decision ready [#ask-alpha-123]')).toBe(
      'ask-alpha-123',
    );
  });

  it('returns null when the subject has no ask tag', () => {
    expect(extractAskId('Decision ready')).toBeNull();
  });
});

describe('D-158 P2b-i parseEmailReply', () => {
  it('maps exact option ids and labels to inbound email replies', () => {
    expect(parseReply('approve')).toEqual({
      ask_id: 'ask-email-reply',
      option: 'approve',
      via: 'email',
    });
    expect(parseReply('Need more info')).toEqual({
      ask_id: 'ask-email-reply',
      option: 'more-info',
      via: 'email',
    });
  });

  it('matches different case and trailing sentence punctuation', () => {
    expect(parseReply('Approve.')).toEqual({
      ask_id: 'ask-email-reply',
      option: 'approve',
      via: 'email',
    });
  });

  it('does not treat negated or extra-word replies as an approve option', () => {
    expect(parseReply('do not approve')).toBeNull();
    expect(parseReply('I cannot approve this')).toBeNull();
    expect(parseReply('I approve')).toBeNull();
  });

  it('returns null when the reply matches no option', () => {
    expect(parseReply('maybe later')).toBeNull();
  });

  it('ignores quoted original text below attribution and angle-quoted lines', () => {
    expect(
      parseReply(
        'Approve\n\nOn Thu, May 21, 2026 at 9:00 AM Recued wrote:\n' +
          'To answer, reply with one option:\n' +
          '- Approve\n' +
          '- Reject\n' +
          '- Need more info',
      ),
    ).toEqual({
      ask_id: 'ask-email-reply',
      option: 'approve',
      via: 'email',
    });

    expect(
      parseReply(
        'Reject\n\n> To answer, reply with one option:\n' +
          '> - Approve\n' +
          '> - Reject\n' +
          '> - Need more info',
      ),
    ).toEqual({
      ask_id: 'ask-email-reply',
      option: 'reject',
      via: 'email',
    });
  });

  it('ignores the original below Outlook\'s rule of underscores, in any language (found live, 2026-12-05)', () => {
    // Outlook quotes with no `>`: a rule, then the original's headers, then the original. Its "From:" is English only.
    const outlook = (typed: string, headers: readonly string[]): string => [typed, '_'.repeat(32), ...headers, '',
      'Approve the plan?', '', 'To answer, reply with one option:', '- Approve', '- Reject', '- Need more info'].join('\n');
    const english = ['From: Recued <owner@example.com>', 'Sent: Saturday, December 5, 2026 12:21 PM',
      'To: boss@example.org <boss@example.org>', `Subject: ${replySubject.slice('Re: '.length)}`];
    const german = ['Von: Recued <owner@example.com>', 'Gesendet: Samstag, 5. Dezember 2026 12:21',
      'An: boss@example.org <boss@example.org>', `Betreff: ${replySubject.slice('Re: '.length)}`];
    // As typed on Outlook on the web: lower case, the rule on the very next line.
    expect(parseReply(outlook('approve', english))?.option).toBe('approve');
    expect(parseReply(outlook('Reject', german))?.option).toBe('reject');
    // A language whose headers no reader knows: the rule alone marks the original.
    const russian = ['От: Recued <owner@example.com>', 'Отправлено: суббота, 5 декабря 2026 г. 12:21',
      'Кому: boss@example.org', `Тема: ${replySubject.slice('Re: '.length)}`];
    expect(parseReply(outlook('Need more info', russian))?.option).toBe('more-info');
    expect(parseReply(outlook('approve', english).replace(/\n/g, '\r\n'))?.option).toBe('approve');
    // The rule ends the typed text; it makes no answer of words that are none.
    expect(parseReply(outlook('do not approve', english))).toBeNull();
    expect(parseReply(outlook('', german))).toBeNull();
  });

  it('reads an answer as the email chat reads a request: a phone\'s footer, a signature, other mail apps (2026-12-05)', () => {
    const quote = '> Approve the plan?\n>\n> To answer, reply with one option:\n> - Approve\n> - Reject\n> - Need more info';
    const option = (body: string) => parseReply(body)?.option;
    // Apple Mail on an iPhone: its footer, then the quote with the attribution inside it.
    expect(option(`Approve\n\nSent from my iPhone\n\n> On Dec 5, 2026, at 05:21, Recued <alerts@example.com> wrote:\n${quote}`))
      .toBe('approve');
    // Outlook for iOS: its footer above its rule and the original's headers.
    expect(option(['Reject', '', 'Get Outlook for iOS', '_'.repeat(32), 'From: Recued <alerts@example.com>',
      'Sent: Saturday, December 5, 2026 5:21:00 AM', 'To: boss@example.org', 'Subject: Decision ready', '',
      'Approve the plan?', '- Approve', '- Reject', '- Need more info'].join('\n'))).toBe('reject');
    // A signature after "-- ".
    expect(option(`Need more info\n-- \nAnn Smith\n+1 555 0100\n\nOn Sat, Dec 5, 2026 at 5:21 AM Recued <alerts@example.com> wrote:\n\n${quote}`))
      .toBe('more-info');
    // Gmail wraps a long sender's attribution in two, and leaves a blank line before the quote.
    expect(option(`Approve\n\nOn Sat, Dec 5, 2026 at 5:21 AM Recued notifications for the owner <\nalerts@notify.example.com> wrote:\n\n${quote}`))
      .toBe('approve');
    // Another language's attribution.
    expect(option(`Approve\n\nLe sam. 5 déc. 2026 à 05:21, Recued <alerts@example.com> a écrit :\n${quote}`)).toBe('approve');
    // Typed below the quote.
    expect(option(`On Sat, Dec 5, 2026 at 5:21 AM Recued <alerts@example.com> wrote:\n${quote}\n\nApprove`)).toBe('approve');
    // Still exactly one option: an answer above the quote and another below it are none.
    expect(parseReply(`Approve\n\nOn Sat, Dec 5, 2026 at 5:21 AM Recued <alerts@example.com> wrote:\n${quote}\n\nReject`)).toBeNull();
  });

  it('returns null when the subject has no ask tag', () => {
    expect(parseReply('Approve', 'Re: Decision ready')).toBeNull();
  });
});
