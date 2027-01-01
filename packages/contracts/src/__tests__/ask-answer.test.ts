/** 2026-12-26 — one rule for the second click (the owner): one click for a plain yes, just this once; a second one where a
 *  wrong click would last. The answers are the ones each ask really offers, from their own builders. */
import { describe, expect, it } from 'vitest';

import {
  ALLOW_SESSION_OPTION_ID, BROWSER_SECRET_ALWAYS_OPTION, BROWSER_SECRET_OFFER_OPTION, BROWSER_SECRET_STOP_OPTION, LASTING_ANSWER_IDS,
  NEVER_ASK_OPERATION_OPTION_ID, RELAX_OPERATION_TO_ASK_OPTION_ID, UPDATE_APPROVALS_ASK_AGAIN, UPDATE_APPROVALS_KEEP, askConfirmLabel,
  askConfirmWords, askOptionIntent, browserPassOptions, chainRuleAskOption, kindGrantOption, optionsForBrowserPass, riskConfirmWords,
  runQuestionOptions, triggerPreapprovalOption, type AskAnswer,
} from '../index.js';

const LASTS = 'This allows more than this one time. Confirm only if you mean it.';
const UNDONE = 'This cannot be undone. Confirm only if you mean it.';
const NOT_ALWAYS = 'This can’t always be undone. Confirm only if you mean it.';
const ACCESS = 'This changes account settings or access. Confirm only if you mean it.';
const YES: AskAnswer = { id: 'approve', label: 'Approve' };
const NO: AskAnswer = { id: 'deny', label: 'Deny' };

const WRITE = 'Write actions change data outside Recued';
const body = (clause: string): string => `"Send a note" is waiting for your approval.\n${clause}, so Recued held it for you.\n\nApprove?`;
/** The answers of an ask that take a second click, and what each says before it. */
const second = (options: readonly AskAnswer[], ask: { title?: string; text: string } = { title: 'Approve: Send a note', text: body(WRITE) }) =>
  options.flatMap((option) => {
    const words = askConfirmWords({ ...ask, options }, option);
    return words === undefined ? [] : [[option.id, words]];
  });

describe('an answer that allows more than this one time', () => {
  it.each<[string, readonly AskAnswer[], readonly string[]]>([
    ['a web page', [YES, ...browserPassOptions('youtube.com', { request: true, job: true }), NO],
      ['allow_site_job', 'allow_site_session', 'allow_site_always', 'allow_request']],
    ['a sender\'s sign-in codes', [YES, ...browserPassOptions('bank.example', { code_from: 'security@bank.example' }), NO], ['allow_site_always']],
    ['a trigger', [YES, triggerPreapprovalOption('webhook'), NO], ['allow_trigger']],
    ['a chat', [YES, kindGrantOption(), NO], ['allow_kind']],
    ['a learned rule', [YES, chainRuleAskOption(), NO], ['allow_learned']],
    ['the exact call', [YES, { id: ALLOW_SESSION_OPTION_ID, label: 'Allow this session' }, NO], ['allow_session']],
    ['an operation\'s own setting', [YES, { id: NEVER_ASK_OPERATION_OPTION_ID, label: 'Never ask for this op again' },
      { id: RELAX_OPERATION_TO_ASK_OPTION_ID, label: 'Relax to ask (grantable)' }, NO], ['approve_never_ask_op', 'approve_relax_to_ask']],
    ['a run', runQuestionOptions(true), ['run_always']],
    ['a code from an email', [{ id: BROWSER_SECRET_OFFER_OPTION, label: 'Type it in' },
      { id: BROWSER_SECRET_ALWAYS_OPTION, label: 'Always allow codes from this sender here' },
      { id: BROWSER_SECRET_STOP_OPTION, label: 'Stop the task' }], ['browser_secret_always']],
    ['approvals after an update', [{ id: UPDATE_APPROVALS_KEEP, label: 'Keep letting it run' },
      { id: UPDATE_APPROVALS_ASK_AGAIN, label: 'Ask me again' }], ['keep']],
  ])('%s: that answer takes a second click, its other answers one', (_ask, options, lasting) => {
    expect(second(options)).toEqual(options.filter(({ id }) => lasting.includes(id)).map(({ id }) => [id, LASTS]));
    expect(lasting.every((id) => options.some((option) => option.id === id))).toBe(true);
  });

  // D-430 — the third reaches files that are not there yet, and says so.
  it('an upload to a site: each of its three takes a second click', () => {
    const answers = optionsForBrowserPass({ host: 'youtube.com', channel_session_id: 'mcp:app-1',
      job: { channel_session_id: 'job:1', expires_at: 2 }, key: { principal: { kind: 'ai_app', contract_id: 'ct-1' }, recipe: 'act-on-web-page',
        site: 'https://youtube.com', upload: { kind: 'folder', source: 'Videos', directory: '', revision: 'a'.repeat(64) } } });
    expect(second([YES, ...answers, NO])).toEqual([['allow_upload_job', LASTS], ['allow_upload_folder', LASTS], ['allow_upload_any',
      'This app will be able to upload any file it can read, now or in the future, to this site without asking again. You can end this in Contracts.']]);
  });

  it('is known by its id, never by its words: a pack\'s "Always" and a renewal\'s "Keep it" are anybody\'s', () => {
    expect(second([{ id: 'often', label: 'Always, please' }, { id: UPDATE_APPROVALS_KEEP, label: 'Keep it' }, { id: 'cancel', label: 'Cancel it' }]))
      .toEqual([]);
  });

  it('names each lasting answer once', () => {
    expect(new Set(LASTING_ANSWER_IDS).size).toBe(LASTING_ANSWER_IDS.length);
  });
});

describe('a yes to what cannot be undone, or changes account settings or access', () => {
  it.each([
    ['its title\'s end', 'Approve: Remove an event — cannot be undone', body(WRITE), UNDONE],
    ['its title\'s end', 'Approve: Pause a campaign — can’t always be undone', body(WRITE), NOT_ALWAYS],
    ['its title\'s end', 'Approve: Add a member — changes account settings or access', body(WRITE), ACCESS],
    ['an older server\'s title', 'Approve event-delete (destructive)', 'Approve?', UNDONE],
    ['an older server\'s title', 'Approve member-add (admin)', 'Approve?', ACCESS],
    ['its second line, where the title names nothing', 'Approve an action',
      body('Destructive actions permanently remove data and cannot be undone'), UNDONE],
    ['its second line, where the title names nothing', 'Approve an action', body('Destructive actions can’t always be undone'), NOT_ALWAYS],
    ['its second line, where the title names nothing', undefined, body('Admin actions change account settings or access'), ACCESS],
  ])('read from %s, asks once more; the no does not', (_where, title, text, words) => {
    expect(second([YES, NO], { ...(title === undefined ? {} : { title }), text })).toEqual([['approve', words]]);
  });

  it('a held batch\'s Release lets every call go, so it asks; its Hold lets none go', () => {
    expect(second([{ id: 'release', label: 'Release' }, { id: 'hold', label: 'Hold' }],
      { title: 'Release or hold: Remove an event, 2 actions — cannot be undone', text: 'Approve?' })).toEqual([['release', UNDONE]]);
  });

  it('says both where a yes to it would also last', () => {
    expect(second([YES, triggerPreapprovalOption('schedule'), NO], { title: 'Approve: Remove an event — cannot be undone', text: 'Approve?' })).toEqual([
      ['approve', UNDONE],
      ['allow_trigger', 'This cannot be undone, and you allow it more than this one time. Confirm only if you mean it.'],
    ]);
  });

  it('one click for a write, and for words that only look like it', () => {
    for (const ask of [
      { title: 'Approve: Send a note', text: body(WRITE) },
      { title: 'Approve mail-send (write)', text: 'Approve?' },
      // A correction that keeps its history changes data in Recued, and can be corrected again.
      { title: 'Approve: Correct a payment', text: body('Write actions change your data in Recued') },
      { title: 'Approve: Explain what — cannot be undone — means', text: 'Approve?' },
      // The reason is the caller's own text, and lands further down.
      { title: 'Approve: Send a note', text: `${body(WRITE)}\nReason: Destructive actions permanently remove data, so Recued held it for you.` },
      // Not a held action's ask: anybody's text.
      { title: 'A question', text: 'Hello.\nDestructive actions are fun, so Recued held it for you.' },
    ]) expect(second([YES, NO], ask), ask.title).toEqual([]);
  });

  it('a run\'s own approval carries its kind', () => {
    expect(['read', 'write', 'admin', 'destructive'].map(riskConfirmWords)).toEqual([undefined, undefined, ACCESS, NOT_ALWAYS]);
  });
});

it('the button keeps its whole label on the second click', () => {
  expect(askConfirmLabel('Always allow youtube.com')).toBe('Confirm: Always allow youtube.com');
});

it('an answer reads as a yes, a no, or neither', () => {
  const intents = (...options: readonly AskAnswer[]) => options.map(askOptionIntent);
  expect(intents(YES, { id: 'release', label: 'Release' }, { id: BROWSER_SECRET_OFFER_OPTION, label: 'Type it in' }))
    .toEqual(['approve', 'approve', 'approve']);
  expect(intents(NO, { id: 'no', label: 'Discard' })).toEqual(['reject', 'reject']);
  expect(intents({ id: 'hold', label: 'Hold' }, { id: 'later', label: 'Remind me later' })).toEqual(['neutral', 'neutral']);
});
