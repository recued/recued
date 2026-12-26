/** D-335 slice F — the pure vocabulary of passes for Browser Toolkit writes
 *  (`browser-pass.ts`): the key is who × recipe × site, the site an http(s) origin and
 *  nothing else, an offer read back defensively, and what a suggestion lists. */

import { describe, expect, it } from 'vitest';

import {
  browserCodePassKey,
  browserPassOffersRequest,
  BROWSER_PASS_ALWAYS_OPTION_ID,
  BROWSER_PASS_JOB_OPTION_ID,
  BROWSER_PASS_SESSION_OPTION_ID,
  browserPassKindOfOption,
  browserPassOffersJob,
  browserPassOptions,
  isBrowserPassOptionId,
  browserPassElementOf,
  browserPassKeyHash,
  browserPassOccasionOf,
  browserPassSiteOf,
  browserPassActsOf,
  browserPassBrowserOfRow,
  describeBrowserPass,
  isBrowserPassLive,
  readBrowserPassOffer,
  type BrowserPassKey,
  type BrowserPassRow,
} from '../browser-pass.js';

const KEY: BrowserPassKey = { principal: { kind: 'owner_chat' }, recipe: 'click-web-element', site: 'https://github.com' };

describe('D-335 slice F — a pass key', () => {
  it('is who × recipe × site: changing any one is another key', () => {
    const hashes = new Set([
      browserPassKeyHash(KEY),
      browserPassKeyHash({ ...KEY, recipe: 'type-into-web-page' }),
      browserPassKeyHash({ ...KEY, site: 'https://gist.github.com' }),
      browserPassKeyHash({ ...KEY, principal: { kind: 'ai_app', contract_id: 'ct-1' } }),
      browserPassKeyHash({ ...KEY, principal: { kind: 'ai_app', contract_id: 'ct-2' } }),
    ]);
    expect(hashes.size).toBe(5);
    // Stable, and blind to anything else a stored key carries.
    expect(browserPassKeyHash({ ...KEY, extra: 1 } as BrowserPassKey)).toBe(browserPassKeyHash(KEY));
  });

  it('names a site by its http(s) origin, nothing else', () => {
    expect(browserPassSiteOf('https://github.com/owner/repo/pull/1?tab=files#top')).toBe('https://github.com');
    expect(browserPassSiteOf('http://127.0.0.1:8080/x')).toBe('http://127.0.0.1:8080');
    for (const other of ['file:///etc/passwd', 'chrome://settings', 'javascript:alert(1)', 'github.com', '', 7, undefined]) {
      expect(browserPassSiteOf(other), String(other)).toBeUndefined();
    }
  });

  it('describes what a pass lets happen', () => {
    expect(describeBrowserPass(KEY)).toBe('Click on github.com');
    expect(describeBrowserPass({ ...KEY, recipe: 'type-into-web-page' })).toBe('Type into pages on github.com');
    expect(describeBrowserPass({ ...KEY, recipe: 'open-web-page', site: 'http://127.0.0.1:8080' }))
      .toBe('Open pages on 127.0.0.1:8080');
    expect(describeBrowserPass({ ...KEY, recipe: 'post-to-linkedin' })).toBe('Run post-to-linkedin on github.com');
    // Slice J — a sequence's pass, as Contracts lists it and as the ask says what it covers.
    expect(describeBrowserPass({ ...KEY, recipe: 'act-on-web-page' })).toBe('Act on pages on github.com');
    expect(browserPassActsOf({ ...KEY, recipe: 'act-on-web-page' })).toBe('sequences of steps on github.com');
  });

  it('keeps its answers\' ids within Telegram\'s callback room', () => {
    for (const id of [BROWSER_PASS_SESSION_OPTION_ID, BROWSER_PASS_ALWAYS_OPTION_ID, BROWSER_PASS_JOB_OPTION_ID]) {
      expect(new TextEncoder().encode(id).length).toBeLessThanOrEqual(23);
    }
  });
});

describe('D-402 slice H4d — a pass for a recipe that names its browsers says which browser', () => {
  const HOME: BrowserPassKey = { ...KEY, browser: 'inst-home' };
  it('by the owner\'s name, one no longer paired said to be, and nothing for a key that names none', () => {
    expect(describeBrowserPass(HOME, { name: 'Home', paired: true })).toBe('Click on github.com in “Home”');
    expect(describeBrowserPass(HOME, { name: 'Old laptop', paired: false }))
      .toBe('Click on github.com in “Old laptop” (no longer paired)');
    expect(describeBrowserPass(HOME, { paired: false })).toBe('Click on github.com in a browser no longer paired');
    expect(describeBrowserPass(HOME)).toBe('Click on github.com in one of your browsers');
    expect(describeBrowserPass({ ...HOME, recipe: 'act-on-web-page' }, { name: 'Home' })).toBe('Act on pages on github.com in “Home”');
    // A key that names no browser (a Browser Toolkit pass, every pass before H4c) reads as it did.
    expect(describeBrowserPass(KEY, { name: 'Home', paired: true })).toBe('Click on github.com');
    // A sentence says the browser apart, so what a pass covers stays as it was.
    expect(browserPassActsOf(HOME)).toBe('clicks on github.com');
  });

  it('a row\'s browser, as the phrase reads it', () => {
    expect(browserPassBrowserOfRow({ browser_name: 'Home', browser_paired: false })).toEqual({ name: 'Home', paired: false });
    expect(browserPassBrowserOfRow({})).toEqual({});
  });

  it('an offer keeps the browser\'s name beside the browser its key names, and only there', () => {
    const offer = { key: HOME, host: 'github.com', channel_session_id: 'chat:s', browser_name: 'Home' };
    expect(readBrowserPassOffer(JSON.parse(JSON.stringify(offer)))).toEqual(offer);
    expect(readBrowserPassOffer({ ...offer, key: KEY })).toEqual({ key: KEY, host: 'github.com', channel_session_id: 'chat:s' });
    expect(readBrowserPassOffer({ ...offer, browser_name: 7 })).toEqual({ key: HOME, host: 'github.com', channel_session_id: 'chat:s' });
  });
});

describe('D-335 slice F — an offer read back', () => {
  const offer = { key: KEY, host: 'github.com', channel_session_id: 'chat:s' };
  it('reads a whole offer, and only its fields', () => {
    expect(readBrowserPassOffer({ ...offer, extra: true })).toEqual(offer);
    expect(readBrowserPassOffer({ ...offer, key: { ...KEY, principal: { kind: 'ai_app', contract_id: 'ct-1', x: 1 } } }))
      .toEqual({ ...offer, key: { ...KEY, principal: { kind: 'ai_app', contract_id: 'ct-1' } } });
  });

  it('D-402 slice H4c — keeps the browser a key names, and reads nothing when that browser is not an id', () => {
    const inHome = { ...offer, key: { ...KEY, browser: 'inst-home' } };
    expect(readBrowserPassOffer(JSON.parse(JSON.stringify(inHome)))).toEqual(inHome);
    expect(browserPassKeyHash(readBrowserPassOffer(inHome)!.key)).not.toBe(browserPassKeyHash(KEY));
    for (const browser of ['', 7, null, {}]) {
      expect(readBrowserPassOffer({ ...offer, key: { ...KEY, browser } }), JSON.stringify(browser)).toBeUndefined();
    }
  });

  it('reads nothing from an offer this version cannot trust', () => {
    for (const bad of [
      undefined, null, [], 'offer',
      { ...offer, key: { ...KEY, site: 'https://github.com/owner' } },
      { ...offer, key: { ...KEY, site: 'file:///x' } },
      { ...offer, key: { ...KEY, recipe: '' } },
      { ...offer, key: { ...KEY, principal: { kind: 'ai_app' } } },
      { ...offer, key: { ...KEY, principal: { kind: 'everyone' } } },
      { ...offer, host: '' },
      { key: KEY, host: 'github.com' },
    ]) {
      expect(readBrowserPassOffer(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });

  it('counts an answer on its conversation and UTC day', () => {
    expect(browserPassOccasionOf(offer, Date.parse('2026-11-04T23:59:59Z')))
      .toBe(`chat:s|${Math.floor(Date.parse('2026-11-04T00:00:00Z') / 86_400_000)}`);
  });
});

describe('D-335 slice F — what an approval was for', () => {
  it('an element as the page named it', () => {
    expect(browserPassElementOf({ site: 'github.com', title: 'PR', role: 'button', label: 'Merge', protected: false }, undefined))
      .toBe('button “Merge”');
    expect(browserPassElementOf({ site: 'github.com', title: 'PR', role: 'button', label: '', protected: false }, undefined))
      .toBe('button');
    expect(browserPassElementOf({ site: 'github.com', unread: 'no Browser Bridge is connected' }, undefined)).toBeUndefined();
  });

  it('an opened address without its query or fragment, which can carry the owner\'s data', () => {
    expect(browserPassElementOf(undefined, 'https://github.com/search?q=salary+ada#top')).toBe('https://github.com/search');
    expect(browserPassElementOf(undefined, 'mailto:ada@example.com')).toBeUndefined();
  });
});

describe('D-335 slice F — a live pass', () => {
  const base: BrowserPassRow = { pass_id: 'p', key_hash: 'h', key: KEY, host: 'github.com', kind: 'session',
    channel_session_id: 'chat:s', created_at: 0, expires_at: 100, uses: 0 };
  it('a session pass: its conversation, before it ends; an always pass: until ended', () => {
    expect(isBrowserPassLive(base, 99, 'chat:s')).toBe(true);
    expect(isBrowserPassLive(base, 100, 'chat:s')).toBe(false);
    expect(isBrowserPassLive(base, 1, 'chat:t')).toBe(false);
    expect(isBrowserPassLive(base, 1, undefined)).toBe(false);
    const always = { ...base, kind: 'always' as const, channel_session_id: undefined, expires_at: undefined };
    expect(isBrowserPassLive(always, 1e15, 'chat:t')).toBe(true);
    expect(isBrowserPassLive({ ...always, revoked_at: 5 }, 6, 'chat:t')).toBe(false);
  });
});

// D-402 (2026-11-23; the owner, on the job as the boundary for an approval: "yes go ahead") — an AI app's write in a job
//   it started offers "Allow on <site> until this job ends": a session pass whose conversation is the job.
describe('D-402 — "until this job ends", on an AI app\'s ask in a job', () => {
  const APP_KEY: BrowserPassKey = { principal: { kind: 'ai_app', contract_id: 'ct-1' }, recipe: 'click-web-element', site: 'https://github.com' };
  const JOB = { channel_session_id: 'job:j-1', expires_at: 3_600_000 };
  const offer = { key: APP_KEY, host: 'github.com', channel_session_id: 'mcp:tok-1', job: JOB };

  it('is offered first, narrowest, only when asked for, and answers "job"', () => {
    expect(browserPassOptions('github.com', { job: true }).map((option) => option.id))
      .toEqual([BROWSER_PASS_JOB_OPTION_ID, BROWSER_PASS_SESSION_OPTION_ID, BROWSER_PASS_ALWAYS_OPTION_ID]);
    expect(browserPassOptions('github.com', { job: true })[0]!.label).toBe('Allow on github.com until this job ends');
    expect(browserPassOptions('github.com').map((option) => option.id)).not.toContain(BROWSER_PASS_JOB_OPTION_ID);
    expect(isBrowserPassOptionId(BROWSER_PASS_JOB_OPTION_ID)).toBe(true);
    expect(browserPassKindOfOption(BROWSER_PASS_JOB_OPTION_ID)).toBe('job');
  });

  it('an offer keeps an AI app\'s job, never the owner\'s chats\', and drops one it cannot read, the rest standing', () => {
    expect(readBrowserPassOffer(offer)).toEqual(offer);
    expect(browserPassOffersJob(readBrowserPassOffer(offer)!)).toBe(true);
    const chat = { key: KEY, host: 'github.com', channel_session_id: 'chat:s' };
    expect(readBrowserPassOffer({ ...chat, job: JOB })).toEqual(chat);
    // And one made in memory, never read back, offers no job for the owner's chats either.
    expect(browserPassOffersJob({ ...chat, job: JOB })).toBe(false);
    for (const job of [{ ...JOB, channel_session_id: 'mcp:tok-1' }, { ...JOB, channel_session_id: 'job:' },
      { ...JOB, expires_at: Number.NaN }, { ...JOB, expires_at: '3600000' }, 'job:j-1', null]) {
      const read = readBrowserPassOffer({ ...offer, job });
      expect(read, JSON.stringify(job)).toEqual({ key: APP_KEY, host: 'github.com', channel_session_id: 'mcp:tok-1' });
      expect(browserPassOffersJob(read!)).toBe(false);
    }
  });
});

describe('D-423 P3b — a pass for a sender\'s sign-in codes on a site', () => {
  const FROM = 'no-reply@bank.example', CODES = browserCodePassKey(KEY, FROM);
  const offer = { key: CODES, host: 'github.com', channel_session_id: 'chat:s' };

  it('is who × sender × site, for whichever recipe types the code: never the site\'s own pass', () => {
    expect(browserCodePassKey({ ...KEY, recipe: 'act-on-web-page' }, FROM)).toEqual(CODES);
    expect(new Set([KEY, { ...KEY, recipe: CODES.recipe }, CODES, browserCodePassKey(KEY, 'codes@other.example'),
      browserCodePassKey({ ...KEY, browser: 'inst-home' }, FROM)].map(browserPassKeyHash)).size).toBe(5);
  });

  it('is one answer, "always", which says whose codes; nothing for a session, a job or a chat', () => {
    expect(browserPassOptions('github.com', { code_from: FROM, request: true, job: true })).toEqual([{ id: BROWSER_PASS_ALWAYS_OPTION_ID, label: `Always allow codes from ${FROM} here` }]);
    expect(browserPassOffersRequest(offer)).toBe(false);
    expect(browserPassOffersJob({ ...offer, key: browserCodePassKey({ ...KEY, principal: { kind: 'ai_app', contract_id: 'ct-1' } }, FROM), channel_session_id: 'mcp:t',
      job: { channel_session_id: 'job:1', expires_at: 2 } })).toBe(false);
    expect(describeBrowserPass(CODES)).toBe(`Type sign-in codes from ${FROM} on github.com`);
    expect(browserPassActsOf(CODES)).toBe(`typing sign-in codes from ${FROM} on github.com`);
  });

  it('keeps the end of a long address on the button, within Slack\'s 75', () => {
    const label = (address: string) => browserPassOptions('b.example', { code_from: address })[0]!.label;
    expect(label(`${'security-notifications-'.repeat(3)}@bank.example`)).toMatch(/^Always allow codes from security-notifications-\S*…@bank\.example here$/);
    expect(label(`a@${'b'.repeat(80)}.example`)).toMatch(/^Always allow codes from …b+\.example here$/);
    for (const address of [FROM, `${'x'.repeat(90)}@bank.example`, `a@${'b'.repeat(80)}.example`]) expect(label(address).length).toBeLessThanOrEqual(75);
  });

  it('an offer keeps the sender, and one whose sender cannot be read is no offer: it would allow the site', () => {
    expect(readBrowserPassOffer(JSON.parse(JSON.stringify(offer)))).toEqual(offer);
    for (const code_from of ['', 7, null]) expect(readBrowserPassOffer({ ...offer, key: { ...CODES, code_from } })).toBeUndefined();
  });
});
