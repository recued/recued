import { describe, expect, it } from 'vitest';

import type { CollectionSearchGroup, WorkEntitySearchGroup } from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';

import {
  renderUniversalSearch,
  SEARCH_DID_YOU_MEAN_ACTION,
  SEARCH_DID_YOU_MEAN_QUERY_ATTR,
  SEARCH_OPEN_RECIPE_ACTION,
  SEARCH_OPEN_PACK_ACTION,
  SEARCH_MARKETPLACE_ACTION,
  SEARCH_OPEN_MARKET_PACK_ACTION,
} from '../data/universal-search.js';

const NOW = 1_800_000_000_000;
const base = { actionAttr: 'data-act' };

describe('chat messages in universal search', () => {
  const chat = { session_id: 'chat/one', message_id: 'old #message', ts: NOW, role: 'user' as const,
    title: '<img> Planning', snippet: 'The needle is in this older message <img src=x>.' };
  const state = { query: 'needle', matches: [], pages: 1, incomplete: false, loading: false };
  it('counts chat-only hits and provides an escaped exact-message link with its title, role and matching text', () => {
    const html = renderUniversalSearch({ ...base, query: 'needle', groups: [], marketplaceOffered: true,
      chatSearch: { ...state, matches: [chat], next_cursor: { ts: NOW, message_id: chat.message_id } },
      didYouMean: { query: 'need', corrections: [{ typed: 'needle', word: 'need', records: 1 }] } });
    expect(html).toContain('1+ in 1 place');
    expect(html).toContain('href="#chat/session/chat%2Fone/answer/old%20%23message"');
    expect(html).toContain('&lt;img&gt; Planning'); expect(html).toContain('You ·');
    expect(html).toContain('<mark>needle</mark>'); expect(html).not.toContain('<img');
    expect(html).not.toContain('No matches'); expect(html).not.toContain('Did you mean');
    expect(html).not.toContain(`data-act="${SEARCH_MARKETPLACE_ACTION}"`);
  });
  it('does not report an empty search or offer the cloud while chat scans are pending, failed or incomplete', () => {
    for (const extra of [{ loading: true }, { error: 'Chat search unavailable' },
      { next_cursor: { ts: NOW, message_id: 'm1' } }, { incomplete: true }]) {
      const html = renderUniversalSearch({ ...base, query: 'needle', groups: [], marketplaceOffered: true,
        chatSearch: { ...state, ...extra } });
      expect(html).toContain('Chat message search results');
      expect(html).not.toContain('No matches in the searched sources');
      expect(html).not.toContain(`data-act="${SEARCH_MARKETPLACE_ACTION}"`);
    }
    const html = renderUniversalSearch({ ...base, query: 'needle', groups: [], marketplaceOffered: true,
      chatSearch: { ...state, unsupported: true } });
    expect(html).toContain('Update your Recued server to search chat messages here.');
    expect(html).not.toContain(`data-act="${SEARCH_MARKETPLACE_ACTION}"`);
  });
});

describe('saved drafts in universal search', () => {
  const draft = { draft_id: 'mad_00000000-0000-4000-8000-000000000001', incarnation: 'test', revision: 1,
    subject: '<img src=x onerror=bad()> Quote', sender_mail_instance: 'work', to: ['person@example.test'],
    bcc: ['private@example.test'], origin_contract_id: null, created_at: NOW, updated_at: NOW };
  it('counts a draft-only match, escapes recipient previews and suppresses unrelated corrections and cloud offers', () => {
    const html = renderUniversalSearch({ ...base, query: 'quote', groups: [], marketplaceOffered: true,
      didYouMean: { query: 'quiet', corrections: [{ typed: 'quote', word: 'quiet', records: 1 }] },
      draftSearch: { query: 'quote', matches: [draft], next_cursor: draft.draft_id, loading: false } });
    expect(html).toContain('1+ in 1 place');
    expect(html).toContain(`data-search-draft-id="${draft.draft_id}"`);
    expect(html).toContain('Bcc: private@example.test');
    expect(html).toContain('&lt;img'); expect(html).not.toContain('<img');
    expect(html).not.toContain('No matches'); expect(html).not.toContain('Did you mean');
    expect(html).not.toContain(`data-act="${SEARCH_MARKETPLACE_ACTION}"`);
  });
  it('says of a draft that it was sent, in place of when it was edited', () => {
    const when = formatClientDateTime(NOW + 60_000, { includeSeconds: false });
    const shown = (sent?: { at: string; revision: number } | null) => renderUniversalSearch({ ...base, query: 'quote', groups: [],
      draftSearch: { query: 'quote', matches: [{ ...draft, sent }], next_cursor: null, loading: false } });
    expect(shown({ at: new Date(NOW + 60_000).toISOString(), revision: 1 })).toContain(`From work · Sent ${when}<`);
    for (const html of [shown(null), shown()]) expect(html).toContain('From work · Edited ');
  });
  it('keeps unfinished or failed draft scans distinct from an empty search', () => {
    for (const state of [{ loading: true }, { loading: false, error: 'Drafts unavailable' }]) {
      const html = renderUniversalSearch({ ...base, query: 'quote', groups: [], marketplaceOffered: true,
        draftSearch: { query: 'quote', matches: [], next_cursor: null, ...state } });
      expect(html).toContain('Saved draft search results');
      expect(html).not.toContain('No matches');
      expect(html).not.toContain(`data-act="${SEARCH_MARKETPLACE_ACTION}"`);
    }
    const html = renderUniversalSearch({ ...base, query: 'quote', groups: [], marketplaceOffered: true,
      draftSearch: { query: 'quote', matches: [], next_cursor: null, loading: false, unsupported: true } });
    expect(html).toContain('Update your Recued server to search saved mail drafts here.');
    expect(html).not.toContain(`data-act="${SEARCH_MARKETPLACE_ACTION}"`);
  });
});

describe('assets in universal search', () => {
  const assets = { query: 'passport', matches: [], total: 0, offset: 0, more: false, loading: false };
  it('counts asset-only hits and suppresses collection-only corrections and cloud offers', () => {
    const html = renderUniversalSearch({ ...base, query: 'passport', groups: [], marketplaceOffered: true,
      didYouMean: { query: 'password', corrections: [{ typed: 'passport', word: 'password', records: 1 }] },
      assetSearch: { ...assets, total: 8, more: true, matches: [{ id: 'ana/passport', name: 'Ana’s passport',
        class_name: 'Passport', status: 'active', stale: false, pending_write: true }] } });
    expect(html).toContain('1+ in 1 place');
    expect(html).toContain('href="#yours/asset/ana%2Fpassport"');
    expect(html).toContain('waiting for source confirmation');
    expect(html).not.toContain('No matches');
    expect(html).not.toContain('Did you mean');
    expect(html).not.toContain(`data-act="${SEARCH_MARKETPLACE_ACTION}"`);
  });

  it('keeps ready collection results usable while assets are pending or unavailable', () => {
    for (const state of [{ loading: true }, { error: 'Connection lost' }]) {
      const html = renderUniversalSearch({ ...base, query: 'passport', groups: [group('inbox', 'mail', [row()])],
        assetSearch: { ...assets, ...state }, absentWords: ['passport'], marketplaceOffered: true });
      expect(html).toContain('data-search-record="r1"');
      expect(html).not.toContain('No matches');
      expect(html).not.toContain(`data-act="${SEARCH_MARKETPLACE_ACTION}"`);
      expect(html).not.toContain('No searched mail, calendar or file record holds');
    }
  });

  it('offers marketplace search only after assets have a confirmed empty result', () => {
    for (const state of [{ loading: true }, { error: 'Connection lost' }, { unsupported: true }]) {
      const html = renderUniversalSearch({ ...base, query: 'passport', groups: [], marketplaceOffered: true, assetSearch: { ...assets, ...state } });
      expect(html).not.toContain(`data-act="${SEARCH_MARKETPLACE_ACTION}"`);
    }
    expect(renderUniversalSearch({ ...base, query: 'passport', groups: [], marketplaceOffered: true, assetSearch: assets }))
      .toContain(`data-act="${SEARCH_MARKETPLACE_ACTION}"`);
  });
});

const group = (
  slug: string, platform: string, matches: unknown[], over: Record<string, unknown> = {},
): CollectionSearchGroup => ({
  slug, platform, matches, more: false,
  source_freshness: { stale: false },
  ...over,
} as unknown as CollectionSearchGroup);

const row = (over: Record<string, unknown> = {}) => ({
  record_id: 'r1', hot_fields: { subject: 'Kestrel item A pricing' },
  rank: -1, body: 'We would take 200 units at 50 USD a piece.', received_at: NOW,
  ...over,
});

describe('universal search renders groups, never a merged ranking', () => {
  it('keeps the server order and does not interleave rows across groups', () => {
    const html = renderUniversalSearch({
      ...base, query: 'kestrel',
      groups: [group('docs', 'file', [row({ record_id: 'f1' })]),
               group('inbox', 'mail', [row({ record_id: 'm1' })])],
    }, NOW);
    // ⛔ Group order is the server's (hit count). A renderer that re-sorted, or
    // that flattened rows into one list, would be asserting a cross-store
    // relevance comparison the substrate cannot make.
    expect(html.indexOf('docs')).toBeLessThan(html.indexOf('inbox'));
    // ⚠ Count the SECTION class exactly — /rq-group\b/ also matches
    // rq-group-head and rq-group-name, because the hyphen is a word boundary.
    expect(html.match(/class="rq-group"/g)).toHaveLength(2);
  });

  it('summarises the spread rather than a single count', () => {
    const html = renderUniversalSearch({
      ...base, query: 'k',
      groups: [group('a', 'mail', [row(), row()]), group('b', 'file', [row()])],
    }, NOW);
    expect(html).toContain('3 in 2 places');
  });

  // An event's `received_at` is when the warehouse first stored it, not its date. Calendar matches carry one since
  // 2026-11-20 ("Add records" checks it as the record's identity); its row must not read it as the event's age.
  it('labels a mail row with its age and a calendar row with none, though both carry received_at', () => {
    const stored = NOW - 3 * 86_400_000;
    const html = renderUniversalSearch({
      ...base, query: 'kestrel',
      groups: [group('inbox', 'mail', [row({ record_id: 'm1', received_at: stored })]),
               group('work', 'calendar', [row({ record_id: 'e1', hot_fields: { summary: 'Kestrel review' }, received_at: stored })])],
    }, NOW);
    expect(html.match(/class="rq-row-when"/g)).toHaveLength(1);
    expect(html).toContain('<span class="rq-row-when">3d ago</span>');
    expect(html).toContain('Kestrel review');
  });

  it('marks a group that has more, and offers a way in', () => {
    const html = renderUniversalSearch({
      ...base, query: 'k', groups: [group('inbox', 'mail', [row()], { more: true })],
    }, NOW);
    expect(html).toContain('universal-search-open-group');
    expect(html).toContain('More in inbox');
  });
});

describe('work search highlights', () => {
  const workGroup = (over: Partial<WorkEntitySearchGroup['matches'][number]> = {}): WorkEntitySearchGroup => ({
    kind: 'note', offset: 0, more: true, matches: [{ id: 'note/&1', title: 'RENEWAL <img src=x onerror=alert(1)>',
      excerpt: '…Cafe\u0301 renewal 🧾 deadline. <script>unsafe()</script>…', source_id: 'recued.note', source_label: 'Recued',
      updated_at: NOW, stale: true, source_incomplete: true, pending_write: true, ...over }],
  });

  it('highlights original title and excerpt text while escaping markup and preserving the destination and source warnings', () => {
    const html = renderUniversalSearch({ ...base, query: 'renewal cafe deadline', groups: [], workGroups: [workGroup()] }, NOW);
    expect(html).toContain('<mark>RENEWAL</mark> &lt;img');
    expect(html).toContain('…<mark>Cafe\u0301</mark> <mark>renewal</mark> 🧾 <mark>deadline</mark>. &lt;script&gt;unsafe()&lt;/script&gt;…');
    expect(html).not.toMatch(/<(?:img|script)\b/);
    expect(html).toContain('data-search-work-id="note/&amp;1"');
    expect(html).toContain('data-search-work-kind="note"');
    expect(html).toContain('may be out of date');
    expect(html).toContain('source partly synced');
    expect(html).toContain('waiting for source confirmation');
    expect(html).toContain('More notes');
  });

  it('keeps the full server-selected excerpt and does not fabricate body matches for a title-only hit', () => {
    const excerpt = 'Opening ' + 'details '.repeat(21) + 'at the end.';
    const html = renderUniversalSearch({ ...base, query: 'renewal', groups: [], workGroups: [workGroup({ excerpt })] }, NOW);
    expect(html).toContain(`<span class="rq-row-excerpt">${excerpt}</span>`);
    expect(html).toContain('<mark>RENEWAL</mark>');
    const empty = renderUniversalSearch({ ...base, query: 'renewal', groups: [], workGroups: [workGroup({ excerpt: '' })] }, NOW);
    expect(empty).not.toContain('class="rq-row-excerpt"');
  });
});

describe('collection search excerpts', () => {
  const excerpt = (query: string, body: string | undefined, extra: Record<string, unknown> = {}) => {
    const html = renderUniversalSearch({ ...base, query,
      groups: [group('inbox', 'mail', [row({ body, ...extra })])],
    }, NOW);
    return { html, excerpt: html.match(/class="rq-row-excerpt">([\s\S]*?)<\/span>/)?.[1] ?? '' };
  };

  it('shows a late matching passage instead of the opening boilerplate', () => {
    const body = 'Routine account background and introductory text. '.repeat(8)
      + 'The renewal deadline is 30 November.';
    const shown = excerpt('renewal', body);
    expect(shown.excerpt).toContain('<mark>renewal</mark> deadline is 30 November.');
    expect(shown.excerpt).toMatch(/^…/);
    expect(shown.excerpt.replace(/<\/?mark>/g, '').length).toBeLessThanOrEqual(162);
    expect(shown.html).toContain('data-search-record="r1"');
  });

  it('prefers a passage containing different query terms over repeated isolated hits', () => {
    const body = 'Renewal renewal renewal. ' + 'Unrelated introductory material. '.repeat(12)
      + 'The RENEWAL deadline is Friday. ' + 'Closing background. '.repeat(12);
    const shown = excerpt('renewal deadline', body);
    expect(shown.excerpt).toContain('<mark>RENEWAL</mark> <mark>deadline</mark> is Friday.');
    expect(shown.excerpt).not.toContain('Renewal renewal renewal');
    expect(shown.excerpt).toMatch(/^….*…$/);
  });

  it('highlights the original Unicode text without splitting combining marks or emoji', () => {
    const body = '😀 Introductory background. '.repeat(10) + 'Meet at the Cafe\u0301 for 續約. 😀';
    const shown = excerpt('CAFÉ 續約', body);
    expect(shown.excerpt).toContain('<mark>Cafe\u0301</mark>');
    expect(shown.excerpt).toContain('<mark>續約</mark>');
    expect(shown.excerpt.replace(/<\/?mark>/g, '')).not.toMatch(/[\uD800-\uDFFF]/u);
  });

  it('escapes matched and surrounding text before adding highlight markup', () => {
    const shown = excerpt('renewal <img.*>', 'A <img src=x onerror=alert(1)> renewal <script>bad()</script>.');
    expect(shown.excerpt).toContain('&lt;<mark>img</mark>');
    expect(shown.excerpt).toContain('<mark>renewal</mark>');
    expect(shown.excerpt).toContain('&lt;script&gt;');
    expect(shown.html).not.toContain('<img');
    expect(shown.html).not.toContain('<script>');
  });

  it('retains a plain opening excerpt when a match is absent from the available body', () => {
    const shown = excerpt('renewal', 'Only the opening of this record is available.', { body_truncated: true, partial_match: true });
    expect(shown.excerpt).toBe('Only the opening of this record is available.…');
    expect(shown.excerpt).not.toContain('<mark>');
    expect(shown.html).toContain('some terms');
    expect(shown.html).toContain('more content');
    expect(excerpt('renewal', undefined, { body_truncated: true }).excerpt).toBe('');
  });

  it('keeps thread-context rows plain rather than implying that they matched the query', () => {
    const shown = excerpt('renewal', 'This renewal arrived as neighbouring context.', { thread_context: true });
    expect(shown.excerpt).toBe('This renewal arrived as neighbouring context.');
    expect(shown.html).toContain('thread context');
  });
});

/** ⚠ THE LABELS ARE THE HONESTY. An unlabelled weak row is indistinguishable
 *  from one the owner asked for — the entire argument for carrying
 *  `partial_match` / `thread_context` on the wire. */
describe('it surfaces why a weak row is on the page', () => {
  it('labels a partial-term match', () => {
    const html = renderUniversalSearch({
      ...base, query: 'k', groups: [group('inbox', 'mail', [row({ partial_match: true })])],
    }, NOW);
    expect(html).toContain('some terms');
  });

  it('labels a row that matched nothing and rode in on thread adjacency', () => {
    const html = renderUniversalSearch({
      ...base, query: 'k', groups: [group('inbox', 'mail', [row({ thread_context: true })])],
    }, NOW);
    expect(html).toContain('thread context');
  });

  it('says when a record has more content than is shown', () => {
    const html = renderUniversalSearch({
      ...base, query: 'k', groups: [group('inbox', 'mail', [row({ body_truncated: true })])],
    }, NOW);
    expect(html).toContain('more content');
  });

  it('flags a stale source, because absence may just be un-synced', () => {
    const html = renderUniversalSearch({
      ...base, query: 'k',
      groups: [group('inbox', 'mail', [row()], { source_freshness: { stale: true } })],
    }, NOW);
    expect(html).toContain('may be out of date');
  });
});

describe('its empty and error states', () => {
  it('keeps record hits visible while installed capabilities are still loading', () => {
    const html = renderUniversalSearch({
      ...base, query: 'kestrel', capabilitiesLoading: true,
      groups: [group('inbox', 'mail', [row()])],
    }, NOW);
    expect(html).toContain('Kestrel item A pricing');
    expect(html).toContain('Searching installed recipes and packs');
    expect(html).not.toContain('No matches in the searched sources');
  });

  it('keeps capability hits visible while records are still loading', () => {
    const html = renderUniversalSearch({
      ...base, query: 'kestrel', loading: true,
      recipes: [{ recipe_id: 'kestrel', name: 'Kestrel recipe' }],
      marketplaceOffered: true,
    }, NOW);
    expect(html).toContain('Kestrel recipe');
    expect(html).toContain('Searching records');
    expect(html).not.toContain(SEARCH_MARKETPLACE_ACTION);
  });

  it('waits for every local search before claiming nothing matches or offering the cloud', () => {
    for (const pending of [{ loading: true }, { workLoading: true }, { capabilitiesLoading: true }]) {
      const html = renderUniversalSearch({
        ...base, query: 'kestrel', groups: [], marketplaceOffered: true, ...pending,
      }, NOW);
      expect(html).toContain('role="status"');
      expect(html).not.toContain('No matches in the searched sources');
      expect(html).not.toContain(SEARCH_MARKETPLACE_ACTION);
    }
  });

  // ⛔ "No results" alone cannot be told apart from "the search did not run".
  it('names the scope it searched when nothing matched', () => {
    const html = renderUniversalSearch({ ...base, query: 'zzz', groups: [] }, NOW);
    expect(html).toContain('No matches in the searched sources');
    expect(html).toContain('still syncing');
  });

  it('prompts rather than searching on a blank query', () => {
    expect(renderUniversalSearch({ ...base, query: '   ' }, NOW)).toContain('Type to search');
  });

  // A server before 26.10.28 answers `work_entity.search` with `unknown_method`. A retry cannot
  // help, so it is not a failure: the box names what it searched and the search completes.
  it('on a server that cannot search tasks and notes, says what it searched and completes the search', () => {
    const html = renderUniversalSearch({ ...base, query: 'zzz', groups: [], workUnsupported: true, marketplaceOffered: true }, NOW);
    expect(html).toContain('Mail, calendar, files, installed recipes and packs. Update your Recued server to search tasks, notes, projects, commitments and bookings too.');
    expect(html).toContain('No matches in the searched sources');
    expect(html).toContain(SEARCH_MARKETPLACE_ACTION);
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('universal-search-retry');
  });

  it('keeps failed searches retryable without claiming an empty result or offering the cloud', () => {
    for (const error of [{ error: 'server unreachable' }, { workError: 'server unreachable' }, { capabilitiesError: 'server unreachable' }]) {
      const html = renderUniversalSearch({ ...base, query: 'k', ...error, marketplaceOffered: true }, NOW);
      expect(html).toContain('server unreachable');
      expect(html).toContain('universal-search-retry');
      expect(html).not.toContain('No matches in the searched sources');
      expect(html).not.toContain(SEARCH_MARKETPLACE_ACTION);
    }
  });
});

describe('it escapes what the warehouse holds', () => {
  it('escapes a hostile subject and query rather than rendering markup', () => {
    const html = renderUniversalSearch({
      ...base, query: '<img src=x onerror=alert(1)>',
      groups: [group('inbox', 'mail', [row({ hot_fields: { subject: '<script>alert(1)</script>' } })])],
    }, NOW);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;');
  });

  it('falls back to the record id, never to a body slice, for a title', () => {
    // ⛔ A body fragment as a title reads as content the owner can act on when
    // it is really the first N characters of something else.
    const html = renderUniversalSearch({
      ...base, query: 'k',
      groups: [group('inbox', 'mail', [row({ record_id: 'mail:xyz', hot_fields: {} })])],
    }, NOW);
    expect(html).toContain('mail:xyz');
  });
});

/** Installed recipes are the owner's CAPABILITIES, not their records. */
describe('the capabilities group', () => {
  const recipe = (over = {}) => ({
    recipe_id: 'recued-core/invoice-book',
    name: 'Invoice book',
    description: 'Track what customers owe you.',
    publisher_id: 'recued-core',
    ...over,
  });

  it('renders as its own group, not merged into a collection', () => {
    const html = renderUniversalSearch({
      ...base, query: 'invoice',
      groups: [group('inbox', 'mail', [row()])],
      recipes: [recipe()],
    }, NOW);
    expect(html).toContain('Things this server can do');
    expect(html).toContain('Invoice book');
    expect(html).toContain(SEARCH_OPEN_RECIPE_ACTION);
  });

  // ⚠ A search is usually for a THING the owner has. Capabilities above records
  // would answer a question that was not asked.
  it('renders AFTER the record groups', () => {
    const html = renderUniversalSearch({
      ...base, query: 'invoice',
      groups: [group('inbox', 'mail', [row()])],
      recipes: [recipe()],
    }, NOW);
    expect(html.indexOf('rq-group-recipes')).toBeGreaterThan(html.indexOf('class="rq-group"'));
  });

  it('counts capabilities as a place in the summary', () => {
    const html = renderUniversalSearch({
      ...base, query: 'invoice',
      groups: [group('inbox', 'mail', [row()])],
      recipes: [recipe()],
    }, NOW);
    expect(html).toContain('2 in 2 places');
  });

  it('is a result on its own when no record matched', () => {
    const html = renderUniversalSearch({
      ...base, query: 'invoice', groups: [], recipes: [recipe()],
    }, NOW);
    expect(html).not.toContain('No matches in the searched sources');
    expect(html).toContain('Invoice book');
  });

  it('escapes a hostile recipe name', () => {
    const html = renderUniversalSearch({
      ...base, query: 'x', groups: [],
      recipes: [recipe({ name: '<script>alert(1)</script>' })],
    }, NOW);
    expect(html).not.toContain('<script>');
  });
});

describe('the packs group', () => {
  const pack = (over = {}) => ({
    slug: 'fleet-money', name: 'Fleet money',
    description: 'Run assigned jobs and worker payments.',
    publisher: 'recued-core', ...over,
  });

  it('renders packs above loose recipes — the coarser answer first', () => {
    const html = renderUniversalSearch({
      ...base, query: 'money', groups: [],
      packs: [pack()],
      recipes: [{ recipe_id: 'r/x', name: 'Settlements' }],
    }, NOW);
    expect(html.indexOf('rq-group-packs')).toBeLessThan(html.indexOf('rq-group-recipes'));
  });

  it('opens the pack detail, which owns install and grants', () => {
    const html = renderUniversalSearch({ ...base, query: 'money', groups: [], packs: [pack()] }, NOW);
    expect(html).toContain(SEARCH_OPEN_PACK_ACTION);
    expect(html).toContain('Fleet money');
  });

  /** ⛔ THE ABSORPTION RULE. A member surfacing on its own must say where it came
   *  from — otherwise the owner sees a bare recipe name with no route back to the
   *  thing that installed it. Suppressing every bundled member instead would be
   *  tidier and would LOSE the hit entirely: measured on the shipped corpus,
   *  `fleet-money` carries "Settlements" and the pack's own text never says it. */
  it('attributes a member whose pack did NOT match', () => {
    const html = renderUniversalSearch({
      ...base, query: 'settlements', groups: [], packs: [],
      recipes: [{ recipe_id: 'r/s', name: 'Settlements', bundle: 'recued-core/fleet-money' }],
    }, NOW);
    expect(html).toContain('Settlements');
    expect(html).toContain('from recued-core/fleet-money');
  });

  it('counts packs as their own place in the summary', () => {
    const html = renderUniversalSearch({
      ...base, query: 'money', groups: [group('inbox', 'mail', [row()])],
      packs: [pack()], recipes: [{ recipe_id: 'r/x', name: 'Settlements' }],
    }, NOW);
    expect(html).toContain('3 in 3 places');
  });

  it('a pack alone is a result, not an empty state', () => {
    const html = renderUniversalSearch({ ...base, query: 'money', groups: [], packs: [pack()] }, NOW);
    expect(html).not.toContain('No matches in the searched sources');
  });
});

/** ⛔⛔ THE MARKETPLACE PATH IS THE ONLY THING HERE THAT LEAVES THE MACHINE.
 *  Everything else in this surface is local, so the tests that matter are about
 *  WHEN it appears and whether the owner can tell it apart from what they own. */
describe('the marketplace path (cold start)', () => {
  const market = (over = {}) => ({
    slug: 'invoice-book', name: 'Invoice book',
    description: 'Track what customers owe you.',
    publisher_id: 'recued-core', ...over,
  });

  it('offers nothing when the owner HAS results — never competes with their own', () => {
    const html = renderUniversalSearch({
      ...base, query: 'invoice',
      groups: [group('inbox', 'mail', [row()])],
      marketplaceOffered: true,
    }, NOW);
    expect(html).not.toContain(SEARCH_MARKETPLACE_ACTION);
  });

  it('offers only on an empty own-result, and NAMES the cloud', () => {
    const html = renderUniversalSearch({
      ...base, query: 'invoicing', groups: [], marketplaceOffered: true,
    }, NOW);
    expect(html).toContain(SEARCH_MARKETPLACE_ACTION);
    expect(html).toContain('marketplace');
    // ⚠ The owner is about to send their query off this machine. A button
    // reading "search more" would hide that; this must say so.
    expect(html).toContain('sends your search to the Recued marketplace');
  });

  it('does not offer at all when no marketplace caller is wired', () => {
    const html = renderUniversalSearch({ ...base, query: 'invoicing', groups: [] }, NOW);
    expect(html).not.toContain(SEARCH_MARKETPLACE_ACTION);
  });

  it('⛔ every marketplace row says NOT INSTALLED', () => {
    const html = renderUniversalSearch({
      ...base, query: 'invoicing', groups: [],
      marketplaceOffered: true, marketplace: [market()],
    }, NOW);
    // The one unforgivable outcome is an owner acting on a capability they
    // believe is already theirs — heading, badge and destination all carry it.
    expect(html).toContain('Available to install');
    expect(html).toContain('not installed');
    expect(html).toContain(SEARCH_OPEN_MARKET_PACK_ACTION);
  });

  it('replaces the offer once results are back', () => {
    const html = renderUniversalSearch({
      ...base, query: 'invoicing', groups: [],
      marketplaceOffered: true, marketplace: [market()],
    }, NOW);
    expect(html).not.toContain(SEARCH_MARKETPLACE_ACTION);
  });

  it('shows the call in flight, and an error if it fails', () => {
    expect(renderUniversalSearch({
      ...base, query: 'x', groups: [], marketplaceOffered: true, marketplaceLoading: true,
    }, NOW)).toContain('Asking the marketplace');
    expect(renderUniversalSearch({
      ...base, query: 'x', groups: [], marketplaceOffered: true,
      marketplaceError: 'marketplace unreachable',
    }, NOW)).toContain('marketplace unreachable');
  });

  it('escapes a hostile marketplace name', () => {
    const html = renderUniversalSearch({
      ...base, query: 'x', groups: [], marketplaceOffered: true,
      marketplace: [market({ name: '<script>alert(1)</script>' })],
    }, NOW);
    expect(html).not.toContain('<script>');
  });
});

describe('did you mean', () => {
  const dym = {
    query: 'Castellanos invoice',
    corrections: [{ typed: 'Castelanos', word: 'Castellanos', records: 2 }],
  };

  it('offers the corrected query as a button that runs it, the corrected word in bold', () => {
    const html = renderUniversalSearch({
      ...base, query: 'Castelanos invoice', groups: [], didYouMean: dym,
    }, NOW);
    expect(html).toContain(`data-act="${SEARCH_DID_YOU_MEAN_ACTION}"`);
    expect(html).toContain(`${SEARCH_DID_YOU_MEAN_QUERY_ATTR}="Castellanos invoice"`);
    expect(html).toContain('<strong>Castellanos</strong> invoice</button>?');
  });

  it('shows beside results as well as on an empty page — what is listed still answers what was typed', () => {
    const withRows = renderUniversalSearch({
      ...base, query: 'Castelanos invoice', groups: [group('inbox', 'mail', [row()])], didYouMean: dym,
    }, NOW);
    expect(withRows).toContain('Did you mean');
    expect(withRows).toContain('1 in 1 place');
    const empty = renderUniversalSearch({
      ...base, query: 'Castelanos invoice', groups: [], didYouMean: dym,
    }, NOW);
    expect(empty).toContain('Did you mean');
    expect(empty).toContain('No matches in the searched sources');
  });

  it('is absent without a suggestion', () => {
    expect(renderUniversalSearch({ ...base, query: 'Castellanos', groups: [] }, NOW))
      .not.toContain('Did you mean');
  });

  it('⛔ escapes the query, and a corrected word cannot land inside an entity', () => {
    const html = renderUniversalSearch({
      ...base, query: 'Tom & anp Jery <b>', groups: [],
      didYouMean: {
        query: 'Tom & amp Jerry <b>',
        corrections: [
          { typed: 'anp', word: 'amp', records: 1 },
          { typed: 'Jery', word: 'Jerry', records: 1 },
        ],
      },
    }, NOW);
    // `amp` is bold where it stands, never inside the `&amp;` the escape made.
    expect(html).toContain('Tom &amp; <strong>amp</strong> <strong>Jerry</strong> &lt;b&gt;</button>');
    expect(html).not.toContain('<b>');
  });
});

describe('words the stores dropped', () => {
  it('⛔ says beside the results that they match only the other words', () => {
    const html = renderUniversalSearch({
      ...base, query: 'Castelanos invoice', groups: [group('inbox', 'mail', [row()])], absentWords: ['Castelanos'],
    }, NOW);
    expect(html).toContain('No searched mail, calendar or file record holds “Castelanos”, so those collection results match only your other words.');
    // Before the count, which would otherwise read as an answer to the whole query.
    expect(html.indexOf('No searched mail, calendar or file record holds')).toBeLessThan(html.indexOf('1 in 1 place'));
  });

  it('lists several words, and escapes them', () => {
    const html = renderUniversalSearch({
      ...base, query: 'x', groups: [group('inbox', 'mail', [row()])], absentWords: ['Zylberstein', '<b>Kestral'],
    }, NOW);
    expect(html).toContain('No searched mail, calendar or file record holds “Zylberstein” or “&lt;b&gt;Kestral”, so those collection results');
    expect(html).not.toContain('<b>Kestral');
  });

  it('says nothing on an empty page, which already says nothing matched', () => {
    const html = renderUniversalSearch({ ...base, query: 'Zylberstein', groups: [], absentWords: ['Zylberstein'] }, NOW);
    expect(html).not.toContain('No searched mail, calendar or file record holds');
    expect(html).toContain('No matches in the searched sources');
  });

  it('says nothing beside installed recipes alone — they are matched by another rule', () => {
    const html = renderUniversalSearch({
      ...base, query: 'Zylberstein invoice', groups: [],
      recipes: [{ recipe_id: 'r', name: 'Invoice chaser' }], absentWords: ['Zylberstein'],
    }, NOW);
    expect(html).not.toContain('No searched mail, calendar or file record holds');
  });
});

