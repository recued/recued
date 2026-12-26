/** 2026-12-25 — an AI may have written the email in the compose window, and a text box shows nothing of letters that draw
 *  nothing on a screen. The window says what they say, and takes them out on one press. */
import { describe, expect, it } from 'vitest';
import { EMPTY_MAIL_COMPOSE_VALUES, MAIL_MESSAGE_SCHEMA, formFromCanonicalSchema, type MailComposeDialogState } from '@recued/contracts';
import { renderMailComposeDialog } from '../mail-compose/dialog.js';

const render = (values: Partial<MailComposeDialogState['values']>): string => renderMailComposeDialog({
  definition: formFromCanonicalSchema(MAIL_MESSAGE_SCHEMA),
  state: { mode: 'create', values: { ...EMPTY_MAIL_COMPOSE_VALUES, ...values }, errors: {}, submitting: false, submit_error: null },
  sources: [{ id: 'work', label: 'me@example.com', account_email: 'me@example.com', send_capable: true, draft_capable: true, mail_instance_slug: 'work' }],
});
const unseen = (text: string): string => [...text].map((letter) => String.fromCodePoint(0xe0000 + letter.codePointAt(0)!)).join('');

describe('the compose window', () => {
  it('says what the text and the subject hide, as text and never as a tag of the page', () => {
    const html = render({ subject: `Saturday${unseen('call 555')}`, body: `See you.${unseen('<b>the code</b> is 4829')}` });
    expect(html).toContain('Hidden in the subject: “call 555”.');
    expect(html).toContain('Hidden in the message: “&lt;b&gt;the code&lt;/b&gt; is 4829”.');
    expect(html).toContain('data-action="remove-mail-unseen"');
  });

  it('says nothing of any other text', () => {
    for (const body of ['', 'See you on Saturday. 👩‍💻', 'می‌خواهم کتاب‌ها را ببینم']) expect(render({ body })).not.toContain('mail-unseen');
  });
});
