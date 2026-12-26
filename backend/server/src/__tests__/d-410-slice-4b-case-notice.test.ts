/** D-410 slice 4b — the owner's notice about a case (`aiAutomationCaseNotice`, `serve/compose-ai-automation.ts`) takes
 *  its words for what the automation read from the table the case's header reads (`SUPPORT_VARIABLE_WORDS`), and still
 *  says what it said before the table was shared: the text readings, in the order they arrived; no yes-or-no reading;
 *  nothing a playbook does not name. A Critical case's notice says why alone.
 *
 *  Its eighth step — each notice's place as each channel reads it (`aiAutomationNoticeDelivery`): the app opens its own
 *  address, the others the public one or none; and each notice kept first, under its own id (`sendAiAutomationNotice`).
 *  The composed server's are in `d-410-slice-3-automation-composed.test.ts`. */
import { SUPPORT_VARIABLE_WORDS } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import { noticeUiLink } from '../history-handler.js';
import {
  aiAutomationCaseLink, aiAutomationCaseNotice, aiAutomationNoticeDelivery, aiAutomationPageLink, aiAutomationUnratedNotice, aiAutomationUnworkedNotice,
  sendAiAutomationNotice,
} from '../serve/compose-ai-automation.js';

const notice = { case_id: 'case_1', chat_session_id: 'chat 1', title: 'Late parcel', rank: 'important' as const };

describe('D-410 slice 4b — a case\'s notice reads what was read in the words its header shows', () => {
  it('a surfaced case: its text readings as they arrived, in the shared words; no yes or no, nothing unnamed', () => {
    const message = aiAutomationCaseNotice({
      ...notice, kind: 'surfaced', because: 'the customer is angry',
      variables: {
        about: 'Order 1042', angry: true, problem: 'The parcel is late', notes_cover_it: false, mood: 'upset',
        tried: 'Contacted the courier', confirmed_fixed: false, fix_offered: 'A refund',
      },
    });
    expect(message).toEqual({
      title: 'AI automation: a case needs you',
      text: '“Late parcel” needs you: the customer is angry. The case is yours now: the automation only drafts in it '
        + 'until you hand it back.\nWhat it read: about: Order 1042; the problem: The parcel is late; '
        + 'already tried: Contacted the courier; the fix offered: A refund.',
    });
    // The words it used before the header shared them, so the notice reads as it did.
    expect(SUPPORT_VARIABLE_WORDS).toMatchObject({
      problem: 'the problem', about: 'about', tried: 'already tried', fix_offered: 'the fix offered',
    });
  });

  // 2026-12-24 — a tenant's own sentence, read whole, was said as "It's getting worse..".
  it('what was read ends as its writer ended it, in one full stop; a lead\'s line too', () => {
    const read = (variables: Record<string, string>) => aiAutomationCaseNotice({
      ...notice, kind: 'surfaced', because: 'it asks', variables }).text.split('\n').at(-1);
    expect(read({ problem: 'The tap drips. It\'s getting worse.' })).toBe('What it read: the problem: The tap drips. It\'s getting worse.');
    expect(read({ problem: 'The tap drips.', about: 'the kitchen. ' })).toBe('What it read: the problem: The tap drips; about: the kitchen.');
    expect(read({ problem: 'Can you help?' })).toBe('What it read: the problem: Can you help?');
    expect(aiAutomationCaseNotice({ ...notice, kind: 'lead', because: 'read', variables: { need: 'Oak desks.', scope: '20 units.' } }).text)
      .toContain('is a lead: Oak desks, 20 units. The automation keeps answering');
  });

  it('an email from a tenant\'s address that nothing confirmed: whose, why it was a stranger\'s, and where to change that', () => {
    const tap = { ...notice, title: 'Kitchen tap', kind: 'surfaced' as const, because: 'your notes do not cover what the customer asks',
      variables: { problem: 'the tap drips' } };
    const head = '“Kitchen tap” needs you: your notes do not cover what the customer asks. The case is yours now: the automation only'
      + ' drafts in it until you hand it back.\nWhat it read: the problem: the tap drips.\n';
    expect(aiAutomationCaseNotice({ ...tap, unconfirmed_tenant: { name: 'Leo Park', unpinned: true } }).text).toBe(head
      + 'It came from the address of your tenant Leo Park, but this mailbox\'s sender check is not pinned. Recued could not confirm'
      + ' the sender, so it was handled as a stranger\'s. Pin the check in Connections → Mail, on the mailbox\'s page.');
    expect(aiAutomationCaseNotice({ ...tap, unconfirmed_tenant: {} }).text).toBe(head
      + 'It came from the address of one of your tenants, but Recued could not confirm the sender, so it was handled as a stranger\'s.');
    expect(aiAutomationCaseNotice({ ...notice, kind: 'critical', because: 'the automation rated it Critical', unconfirmed_tenant: { name: 'Leo Park' } }).text)
      .toBe('“Late parcel” is a Critical case: the automation rated it Critical.\nIt came from the address of your tenant Leo Park, but'
        + ' Recued could not confirm the sender, so it was handled as a stranger\'s.');
  });

  it('D-410 slice 12e, its seventh part: a surfaced case its step did not hand over never says it is the owner\'s now', () => {
    expect(aiAutomationCaseNotice({
      ...notice, title: 'Bathroom tap', kind: 'surfaced', because: 'the tenant corrected what they said of the repair you have',
      // What the case holds now, the correction in it, for the owner to tell the contractor if it matters.
      not_handed_over: 'answering', variables: { repair: 'the tap drips', repair_where: 'the bathroom, not the kitchen',
        repair_kind: 'plumbing', essential: false, repair_corrects: true },
    })).toEqual({
      title: 'AI automation: a case needs you',
      text: '“Bathroom tap” needs you: the tenant corrected what they said of the repair you have. The automation keeps'
        + ' answering in it; take the case over to answer it yourself.\nWhat it read: what is wrong: the tap drips; where: the'
        + ' bathroom, not the kitchen; kind of repair: plumbing.',
    });
    expect(aiAutomationCaseNotice({
      ...notice, title: 'Bathroom tap', kind: 'surfaced', not_handed_over: 'closed',
      because: 'the tenant says the repair is done: tell the contractor it is no longer needed',
    })).toEqual({
      title: 'AI automation: a case needs you',
      text: '“Bathroom tap” needs you: the tenant says the repair is done: tell the contractor it is no longer needed.',
    });
  });

  it('D-410 slice 11: a surfaced case its email also made Critical says so first, with why, under a Critical title', () => {
    expect(aiAutomationCaseNotice({
      ...notice, title: 'Saturday pickup', rank: 'critical', kind: 'surfaced', because: 'your notes do not cover what the customer asks',
      critical_because: 'its email failed its sender check',
    })).toEqual({
      title: 'AI automation: a Critical case',
      text: '“Saturday pickup” is a Critical case: its email failed its sender check.\n“Saturday pickup” needs you: your notes'
        + ' do not cover what the customer asks. The case is yours now: the automation only drafts in it until you hand it back.',
    });
    // A lead keeps its title, the Critical line first.
    expect(aiAutomationCaseNotice({
      ...notice, title: 'Desk order', kind: 'lead', rank: 'critical', because: 'x', critical_because: 'the automation rated it Critical',
      variables: { need: 'Oak desks' },
    })).toEqual({
      title: 'AI automation: a new lead',
      text: '“Desk order” is a Critical case: the automation rated it Critical.\n“Desk order” is a lead: Oak desks. The automation'
        + ' keeps answering from your notes; take the case over to answer it yourself.',
    });
  });

  it('D-410 part 5a: a sales case\'s text readings in sales\' words, its yes or no left out', () => {
    expect(aiAutomationCaseNotice({
      ...notice, title: 'Desk order', kind: 'surfaced', because: 'the customer asks for terms your notes do not offer',
      variables: { need: 'Oak desks', off_terms: true, scope: '20 units', timeframe: 'By March' },
    }).text).toBe('“Desk order” needs you: the customer asks for terms your notes do not offer. The case is yours now: '
      + 'the automation only drafts in it until you hand it back.\nWhat it read: what they want: Oak desks; '
      + 'how many or how much: 20 units; by when: By March.');
  });

  it('D-410 part 5a: a lead says its line, in the lead\'s order, and that the automation keeps answering', () => {
    expect(aiAutomationCaseNotice({
      ...notice, title: 'Desk order', kind: 'lead', rank: 'normal', because: 'the lead\'s required readings were read',
      variables: { budget: 'about $5k', off_terms: false, need: 'Oak desks', problem: 'none', scope: '20 units', timeframe: 'By March' },
    })).toEqual({
      title: 'AI automation: a new lead',
      text: '“Desk order” is a lead: Oak desks, 20 units, By March, about $5k. The automation keeps answering from your '
        + 'notes; take the case over to answer it yourself.',
    });
    // Never that the case is the owner's: a lead is not handed over.
    expect(aiAutomationCaseNotice({ ...notice, title: 'Desk order', kind: 'lead', because: 'x', variables: { need: 'Oak desks' } }).text)
      .not.toMatch(/yours now|needs you/);
  });

  it('D-410 part 5a: a lead with nothing of its line read says so without one', () => {
    expect(aiAutomationCaseNotice({ ...notice, title: 'Desk order', kind: 'lead', because: 'x', variables: { off_terms: false } }).text)
      .toBe('“Desk order” is a lead. The automation keeps answering from your notes; take the case over to answer it yourself.');
    expect(aiAutomationCaseNotice({ ...notice, title: 'Desk order', kind: 'lead', because: 'x' }).text)
      .toBe('“Desk order” is a lead. The automation keeps answering from your notes; take the case over to answer it yourself.');
  });

  it('D-410 slice 12e, its second part: a repair says what is wrong and for whom, each detail, what is missing and the contractor', () => {
    const setting = { contractors: { plumbing: { name: 'Joe\'s Plumbing', phone: '020 7946 0000' } } };
    expect(aiAutomationCaseNotice({
      ...notice, title: 'Kitchen tap', kind: 'repair', rank: 'normal', because: 'the tenant said all of the repair',
      variables: { repair: 'the kitchen tap leaks', repair_where: 'the kitchen', repair_since: 'Monday', repair_kind: 'plumbing',
        essential: false },
      repair: { tenant: 'Sam Lee', unit: 'Flat 2, Harbour House', setting },
    })).toEqual({
      title: 'AI automation: a repair to arrange',
      text: '“Kitchen tap” is a repair to arrange, for Sam Lee in Flat 2, Harbour House: the kitchen tap leaks.\nWhere: the'
        + ' kitchen. Since when: Monday.\nNot said yet: when someone can get in.\nYour contractor for plumbing: Joe\'s Plumbing,'
        + ' 020 7946 0000.\nThe automation keeps answering the tenant from your notes; take the case over to answer it yourself.',
    });
    // Made Critical by its email: said first, under the repair's own title, as a lead's is, since the case is not handed
    // over. Rental Book unread: nobody named.
    expect(aiAutomationCaseNotice({
      ...notice, title: 'Gas smell', kind: 'repair', rank: 'critical', because: 'the home cannot go without it',
      critical_because: 'the automation rated it Critical', variables: { repair: 'a smell of gas in the hall', essential: true },
      repair: {},
    })).toEqual({
      title: 'AI automation: a repair to arrange',
      text: '“Gas smell” is a Critical case: the automation rated it Critical.\n“Gas smell” is a repair to arrange: a smell of gas'
        + ' in the hall.\nNot said yet: where, since when and when someone can get in.\nThe home cannot go without it.\nThe'
        + ' automation keeps answering the tenant from your notes; take the case over to answer it yourself.',
    });
  });

  it('a surfaced case with no text reading has no line for it; a Critical case says why alone', () => {
    expect(aiAutomationCaseNotice({ ...notice, kind: 'surfaced', because: 'it asked twice', variables: { angry: true } }).text)
      .toBe('“Late parcel” needs you: it asked twice. The case is yours now: the automation only drafts in it until you '
        + 'hand it back.');
    expect(aiAutomationCaseNotice({
      ...notice, kind: 'critical', rank: 'critical', because: 'its sender is new', variables: { problem: 'The parcel is late' },
    })).toEqual({
      title: 'AI automation: a Critical case',
      text: '“Late parcel” is a Critical case: its sender is new.',
    });
  });
});

describe('D-410 slice 4b — a notice\'s place, as each channel reads it', () => {
  const message = { title: 'AI automation: a Critical case', text: '“Late parcel” is a Critical case: its sender is new.' };
  const chat = aiAutomationCaseLink('chat 1');

  it('the places: a case\'s Chat, an automation\'s own page, each one id encoded', () => {
    expect(chat).toBe('#chat/session/chat%201');
    expect(aiAutomationPageLink('dish/1')).toBe('#automation/dishes/dish%2F1');
  });

  it('kept: the app opens its own address; elsewhere the public one, and the history keeps that', () => {
    const delivery = aiAutomationNoticeDelivery({ message, place: chat, publicBaseUrl: 'https://desk.example/', activity_id: 'n-1' });
    expect(delivery).toEqual({
      message: { ...message, link_url: 'https://desk.example/#chat/session/chat%201' },
      history_link: 'https://desk.example/#chat/session/chat%201',
      extras: { persisted_activity_id: 'n-1', ui_link_url: chat },
    });
    // The history gives the app its own address back (`notification.recent`).
    expect(noticeUiLink(delivery.history_link, 'https://desk.example/')).toBe(chat);
  });

  it('⛔ no public address: no link for the other channels, never the bare one; the history keeps the app\'s', () => {
    for (const publicBaseUrl of [null, '', undefined]) {
      const delivery = aiAutomationNoticeDelivery({
        // A bare address handed in is dropped too: every text channel would append it as a line.
        message: { ...message, link_url: chat }, place: chat, ...(publicBaseUrl !== undefined ? { publicBaseUrl } : {}), activity_id: 'n-1',
      });
      expect(delivery.message).toEqual(message);
      expect(delivery.history_link).toBe(chat);
      expect(noticeUiLink(delivery.history_link, null)).toBe(chat);
    }
  });

  it('not kept: no extras, so nothing claims a history row that is not there', () => {
    expect(aiAutomationNoticeDelivery({ message, place: chat, publicBaseUrl: 'https://desk.example' }))
      .toEqual({ message: { ...message, link_url: 'https://desk.example/#chat/session/chat%201' }, history_link: 'https://desk.example/#chat/session/chat%201' });
  });

  it('emails that could not be started: which ones, and that they are the owner\'s to answer', () => {
    expect(aiAutomationUnworkedNotice([{ subject: 'Opening hours' }], 'Front desk')).toEqual({ title: 'AI automation: an email has no reply',
      text: 'Your AI automation “Front desk” could not start work on “Opening hours”, so it has no reply. It is yours to answer.' });
    expect(aiAutomationUnworkedNotice([{}]).text)
      .toBe('Your AI automation could not start work on an email, so it has no reply. It is yours to answer.');
    expect(aiAutomationUnworkedNotice([{ subject: 'Opening hours' }, {}, { subject: 'A cake for Friday' }], 'Front desk')).toEqual({
      title: 'AI automation: emails have no reply',
      text: ['Your AI automation “Front desk” could not start work on 3 emails, so they have no reply. They are yours to answer:',
        '- “Opening hours”', '- “A cake for Friday”', 'and 1 more'].join('\n') });
    expect(aiAutomationUnworkedNotice([{}, {}]).text)
      .toBe('Your AI automation could not start work on 2 emails, so they have no reply. They are yours to answer.');
  });

  it('messages not rated: the automation named when its name can be read, and the advice follows it', () => {
    expect(aiAutomationUnratedNotice(1, 'Front desk')).toEqual({
      title: 'AI automation: messages not rated',
      text: 'One message could not be rated by the model your AI automation “Front desk” uses, so it was handled as '
        + 'Critical. Check the model it is set to use.',
    });
    expect(aiAutomationUnratedNotice(3).text).toBe('3 messages could not be rated by the model your AI automation uses, so '
      + 'they were handled as Critical. Check the model the automation is set to use.');
  });
});

describe('D-410 slice 4b — a notice is kept, then sent (`sendAiAutomationNotice`)', () => {
  const message = { title: 'AI automation: a Critical case', text: '“Late parcel” is a Critical case: its sender is new.' };
  const chat = aiAutomationCaseLink('chat 1');
  const pub = 'https://desk.example/#chat/session/chat%201';
  const sent = { message, place: chat, target: 'case_1' };
  /** The owner's notices and their history as fakes, each step in `order`. */
  const parts = (opts: { keep?: 'fails' | 'nowhere'; base?: () => string | null } = {}) => {
    const order: string[] = [];
    const rows: Array<{ activity_id: string; action: string; target?: string; detail?: string }> = [];
    const logActivity = vi.fn(async (row: { activity_id: string; action: string; target?: string; detail?: string }) => {
      order.push('kept');
      if (opts.keep === 'fails') throw new Error('disk full');
      rows.push(row);
    });
    const notify = vi.fn(async (..._args: unknown[]) => { order.push('sent'); });
    const deps = {
      notify,
      ...(opts.keep !== 'nowhere' ? { auditLog: { logActivity } } : {}),
      publicBaseUrl: opts.base ?? (() => 'https://desk.example'),
    };
    return { deps, order, rows, notify };
  };

  it('kept first, under its own id; then the app given its own address, the others the public one', async () => {
    const t = parts();
    await expect(sendAiAutomationNotice(t.deps, sent)).resolves.toBeUndefined();
    expect(t.order).toEqual(['kept', 'sent']);
    const row = t.rows[0]!;
    expect(row).toMatchObject({ activity_id: expect.stringMatching(/^ai-automation-notice:./u), action: 'notification_fired', target: 'case_1' });
    expect(JSON.parse(row.detail!)).toEqual({ ...message, link_url: pub });
    expect(t.notify.mock.calls).toEqual([[{ ...message, link_url: pub }, { persisted_activity_id: row.activity_id, ui_link_url: chat }]]);
    // Each notice its own row: the history keeps one row per id, so a second notice kept under the first's would replace it.
    await expect(sendAiAutomationNotice(t.deps, sent)).resolves.toBeUndefined();
    expect(t.rows[1]!.activity_id).not.toBe(row.activity_id);
  });

  it('⛔ one that could not be kept still goes, without the app\'s link: nothing names a row that is not there', async () => {
    const t = parts({ keep: 'fails' });
    await expect(sendAiAutomationNotice(t.deps, sent)).resolves.toBeUndefined();
    expect(t.order).toEqual(['kept', 'sent']);
    expect(t.notify.mock.calls).toEqual([[{ ...message, link_url: pub }]]);
  });

  it('with nowhere to keep it: sent, without the app\'s link', async () => {
    const t = parts({ keep: 'nowhere' });
    await expect(sendAiAutomationNotice(t.deps, sent)).resolves.toBeUndefined();
    expect(t.notify.mock.calls).toEqual([[{ ...message, link_url: pub }]]);
  });

  it('a public address that cannot be read is none: no link for the others; the history keeps the app\'s', async () => {
    const t = parts({ base: () => { throw new Error('no address yet'); } });
    await expect(sendAiAutomationNotice(t.deps, sent)).resolves.toBeUndefined();
    const row = t.rows[0]!;
    expect(JSON.parse(row.detail!)).toEqual({ ...message, link_url: chat });
    expect(t.notify.mock.calls).toEqual([[message, { persisted_activity_id: row.activity_id, ui_link_url: chat }]]);
  });
});
