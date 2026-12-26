/** An email address or URL the owner writes reaches the model aliased, whether
 *  or not it is on file, and comes back as written.
 *
 *  ⛔ D-167 step 3d aliased only values with a ledger anchor, so "email adam
 *  (adam-not-in-db@aaa.com) the doc https://docs.example.org/d/1AbC/edit" went to
 *  the model as typed: the address, and a document id in the URL's path. Owner
 *  decision 2026-10-24: both shapes are unambiguous, so both are aliased — the
 *  address as `mN@dN.invalid`, a URL on a host the ledger does not hold WHOLE as
 *  `pii.UrlN`.
 *
 *  Through the real egress and restore seam (`wrapExecuteAiCallForPii`). */

import { type AIOutput, type IngredientManifest } from '@recued/contracts';
import { piiEgress } from '@recued/gateway';
import { describe, expect, it } from 'vitest';

import { outlinePage } from '../bridges/page-outline.js';
import { CANONICAL_PII_ENTITY_PRIVACY_TAGS } from '../canonical-pii-schemas.js';
import { createMetaFieldPrivacyResolver } from '../meta-field-privacy-resolver.js';
import { wrapExecuteAiCallForPii, type PiiEgressPlan } from '../chat-pii-egress.js';
import type { ExecuteChatAiCall } from '../chat-orchestrator.js';

const MANIFEST = {} as IngredientManifest;
const ADDRESS = 'adam-not-in-db@aaa.com';
const DOC = 'https://docs.example.org/d/1AbC9xYz/edit?usp=sharing';

const makePlan = (): PiiEgressPlan => ({
  active: true,
  ledger: piiEgress.createSessionLedgerStore().getOrCreate('s'),
  resolver: createMetaFieldPrivacyResolver({
    getEntitySchemas: () => [],
    getEntityPrivacyTags: () => CANONICAL_PII_ENTITY_PRIVACY_TAGS,
  }),
  summary: { value: { mode: 'alias', scope_kind: 'session', counts: {} } },
});

it('preserves privacy aliases in prepared searches and restores the submitted literal', async () => {
  const tool = 'recued-core/act-on-web-page', page = 'p-observedPage';
  const args = { page, steps: [{ do: 'type', ref: 'e3', value: ADDRESS }, { do: 'click', ref: 'e4' }] };
  const executor: ExecuteChatAiCall = async (_manifest, input) => {
    const wire = String(input['llm.prompt']);
    expect(wire).not.toContain(ADDRESS);
    const model = JSON.parse(wire);
    const progress = model.browser_context.pages[0].search_progress;
    expect(progress.queries).toEqual([{ query: 'm1@d1.invalid' }]);
    expect(progress.next_call.args.steps[0].value).toBe('m1@d1.invalid');
    return { body: { response: '', events: [], tool_calls: [progress.next_call] } satisfies AIOutput };
  };
  const result = await wrapExecuteAiCallForPii(executor, makePlan())(MANIFEST, { 'llm.prompt': JSON.stringify({
    user_message: 'Search for "' + ADDRESS + '".',
    browser_context: { pages: [{ page, search_progress: { queries: [{ query: ADDRESS }], next_call: { tool, args } } }] },
  }) });
  expect((result.body as AIOutput).tool_calls).toEqual([{ tool, args }]);
});

it('aliases values in a browser JSON draft before it reaches the formatting reviewer', async () => {
  const real: ExecuteChatAiCall = async (_manifest, input) => {
    const wire = String(input['llm.prompt']);
    expect(wire).not.toContain(DOC);
    expect(wire).not.toContain(ADDRESS);
    expect(JSON.parse(wire).browser_json_draft).toEqual({
      url: 'pii.Url1', rows: [{ owner: 'm1@d1.invalid', offers: [] }],
    });
    return { body: { changes: [] } };
  };
  await wrapExecuteAiCallForPii(real, makePlan())(MANIFEST, { 'llm.prompt': JSON.stringify({
    user_message: 'Use null for blocked offers and empty arrays for empty results.',
    browser_json_draft: { url: DOC, rows: [{ owner: ADDRESS, offers: [] }] },
  }) });
});

describe('an address or URL the owner writes, not on file', () => {
  it('⛔ reaches the model aliased, and the reply and the send restore to what the owner wrote', async () => {
    const plan = makePlan();
    const packets: string[] = [];
    const real: ExecuteChatAiCall = async (_manifest, input) => {
      const packet = String(input['llm.prompt']);
      packets.push(packet);
      // The model answers with the aliases it was shown, as it would.
      const { user_message } = JSON.parse(packet) as { user_message: string };
      const address = /m\d+@d\d+\.invalid/.exec(user_message)?.[0] ?? '';
      const link = /pii\.Url\d+/.exec(user_message)?.[0] ?? '';
      return {
        body: {
          response: `Sending ${link} to ${address}.`,
          events: [],
          tool_calls: [{ tool: 'bench/send-email', args: { to: address, body: `The doc: ${link}` } }],
        } satisfies AIOutput,
      };
    };
    const message = `Email adam (${ADDRESS}) the doc ${DOC}.`;
    const result = await wrapExecuteAiCallForPii(real, plan)(
      MANIFEST,
      { 'llm.prompt': JSON.stringify({ user_message: message }) },
    );
    const sent = JSON.parse(packets[0]!) as { user_message: string };
    expect(sent.user_message).toBe('Email adam (m1@d1.invalid) the doc pii.Url1.');
    for (const raw of [ADDRESS, 'aaa.com', 'docs.example.org', '1AbC9xYz']) {
      expect(packets[0]).not.toContain(raw);
    }
    const body = result.body as AIOutput;
    expect(body.response).toBe(`Sending ${DOC} to ${ADDRESS}.`);
    expect(body.tool_calls[0]!.args).toEqual({ to: ADDRESS, body: `The doc: ${DOC}` });
  });

  it('leaves a known person\'s name to the known-value passes, as before', async () => {
    const plan = makePlan();
    let packet = '';
    const real: ExecuteChatAiCall = async (_manifest, input) => {
      packet = String(input['llm.prompt']);
      return { body: { response: 'ok', events: [], tool_calls: [] } satisfies AIOutput };
    };
    // "adam" is no contact: a lone first name is not aliased by shape (no NER).
    await wrapExecuteAiCallForPii(real, plan)(MANIFEST, { 'llm.prompt': JSON.stringify({ user_message: 'Ask adam about it.' }) });
    expect(JSON.parse(packet).user_message).toBe('Ask adam about it.');
  });
});

it('aliases sitemap coverage addresses consistently with their retained browser reads', async () => {
  const shard = 'https://catalog.example.test/shards/Assorted-145.xml';
  const plan = makePlan();
  let wire = '';
  const real: ExecuteChatAiCall = async (_manifest, input) => {
    wire = String(input['llm.prompt']);
    return { body: { response: 'Sitemap checked.', events: [], tool_calls: [] } satisfies AIOutput };
  };
  await wrapExecuteAiCallForPii(real, plan)(MANIFEST, {
    'llm.prompt': JSON.stringify({
      user_message: 'Report the sitemap coverage.',
      prior_tool_calls: [{ tool_name: 'recued-core/act-on-web-page', status: 'ok', result: { document_url: DOC, locations: [shard] } }],
      browser_context: { sitemap_traversal: { index_url: DOC, index_observation_id: 'c1:r1', complete: false, verified_shards: 0,
        unverified_shard_examples: [{ index_position: 1, url: shard, status: 'membership_unverified' }] } },
    }),
  });
  expect(wire).not.toContain('1AbC9xYz');
  expect(wire).not.toContain('Assorted-145.xml');
  const packet = JSON.parse(wire);
  const retained = packet.prior_tool_calls[0].result;
  expect(retained.document_url).toMatch(/^pii\.Url\d+$/);
  expect(retained.locations[0]).toMatch(/^pii\.Url\d+$/);
  expect(packet.browser_context.sitemap_traversal).toEqual({
    index_url: retained.document_url, index_observation_id: 'c1:r1', complete: false, verified_shards: 0,
    unverified_shard_examples: [{ index_position: 1, url: retained.locations[0], status: 'membership_unverified' }],
  });
});

it('uses the browser read aliases for current choices and restores the selected value', async () => {
  const target = { page: '7:CURRENT', ref: 'e2' };
  const state = { enabled_options: [{ value: DOC, label: ADDRESS, selected: true }], options_complete: true };
  const plan = makePlan();
  const real: ExecuteChatAiCall = async (_manifest, input) => {
    const wire = String(input['llm.prompt']);
    const packet = JSON.parse(wire);
    const item = packet.browser_context.pages[0].interaction_targets.items[0];
    expect(wire).not.toContain(DOC);
    expect(wire).not.toContain(ADDRESS);
    expect(item.target).toEqual(target);
    expect(item.choice_state).toEqual(packet.prior_tool_calls[0].result.choices);
    expect(item.choice_state.enabled_options[0].value).toMatch(/^pii\.Url\d+$/);
    return { body: { response: '', events: [], tool_calls: [{ tool: 'recued-core/act-on-web-page',
      args: { page: target.page, steps: [{ do: 'type', ref: target.ref, value: item.choice_state.enabled_options[0].value }] } }] } satisfies AIOutput };
  };
  const result = await wrapExecuteAiCallForPii(real, plan)(MANIFEST, { 'llm.prompt': JSON.stringify({
    user_message: 'Choose the observed option.',
    prior_tool_calls: [{ tool_name: 'recued-core/inspect-web-page', status: 'ok', result: { choices: state } }],
    browser_context: { pages: [{ page: target.page, interaction_targets: { items: [{ target, choice_state: state }] } }] },
  }) });
  expect((result.body as AIOutput).tool_calls[0]!.args).toEqual({
    page: target.page, steps: [{ do: 'type', ref: target.ref, value: DOC }],
  });
});

it('uses the read aliases for the current media source', async () => {
  const playback = { players: [{ ref: 'e1', label: ADDRESS, loaded_source: DOC, position_seconds: 30 }] };
  const real: ExecuteChatAiCall = async (_manifest, input) => {
    const wire = String(input['llm.prompt']);
    const packet = JSON.parse(wire);
    expect(wire).not.toContain(DOC);
    expect(wire).not.toContain(ADDRESS);
    expect(packet.browser_context.pages[0].media_playback).toEqual(packet.prior_tool_calls[0].result.playback);
    return { body: { response: '', events: [], tool_calls: [] } satisfies AIOutput };
  };
  await wrapExecuteAiCallForPii(real, makePlan())(MANIFEST, { 'llm.prompt': JSON.stringify({
    user_message: 'Verify video playback.',
    prior_tool_calls: [{ tool_name: 'recued-core/inspect-web-page', status: 'ok', result: { playback } }],
    browser_context: { pages: [{ page: '7:CURRENT', media_playback: playback }] },
  }) });
});

it('copies a bounded quantity through a masked prompt even when an earlier URL contains the same digit', async () => {
  const tool = 'recued-core/act-on-web-page', url = 'https://store.example.org/items/1';
  const { text: outline } = outlinePage('<input ref="e2" type="number" name="qty" min="1" max="12" value="1">');
  const executor: ExecuteChatAiCall = async (_manifest, input) => {
    const wire = String(input['llm.prompt']);
    expect(wire).not.toContain(url);
    const [first, second] = JSON.parse(wire).prior_tool_calls;
    expect(first.result.url).toMatch(/^pii\.Url\d+$/);
    expect(second.result.note).toBe(`No email holds "${first.result.url}".`);
    const copied = /qty = (\S+)/.exec(second.result.outline)?.[1]?.replaceAll('"', '');
    const args = { page: 'p-cart', steps: [{ do: 'type', ref: 'e2', value: copied }] };
    return { body: { response: '', events: [], tool_calls: [{ tool, args }] } satisfies AIOutput };
  };
  const result = await wrapExecuteAiCallForPii(executor, makePlan())(MANIFEST, { 'llm.prompt': JSON.stringify({
    user_message: 'Keep the displayed quantity.',
    prior_tool_calls: [
      { tool_name: tool, status: 'ok', result: { url } },
      { tool_name: tool, status: 'ok', result: { outline, note: 'No email holds "1".' } },
    ],
  }) });
  expect((result.body as AIOutput).tool_calls).toMatchObject([{ args: { steps: [{ ref: 'e2', value: '1' }] } }]);
});

it('reuses the original browser read aliases for the page and linked rows and restores the selected URL', async () => {
  const tool = 'recued-core/act-on-web-page';
  const page = 'p-observedPage', detail = 'https://reports.example.org/detail?case=a%2Fb&rev=7#total';
  const row = { ref: 'e4', text: 'Invoice "7"', url: detail };
  const listing = { page, document_handle: '7:CURRENT', observation_id: 'c1:r1', url: DOC,
    linked_row_choices: { rows: [row] } };
  let sent = '', receipt = '';
  const real: ExecuteChatAiCall = async (_manifest, input) => {
    sent = JSON.stringify(input);
    const packet = JSON.parse(String(input['llm.prompt']));
    const view = packet.prior_tool_calls[0].result;
    const shown = packet.browser_context.pages[0];
    expect(view.url).toMatch(/^pii\.Url\d+$/);
    expect(view.href).toMatch(/^pii\.Url\d+$/);
    expect(shown).toEqual({ ...listing, url: view.url,
      linked_row_choices: { rows: [{ ...row, url: view.href }] } });
    return { body: { response: '', events: [], tool_calls: [{ tool, args: { page: shown.page, steps: [
      { do: 'read', url: shown.linked_row_choices.rows[0].url }, { do: 'read', url: shown.url },
    ] } }] } satisfies AIOutput };
  };
  const result = await wrapExecuteAiCallForPii(real, makePlan(), value => { receipt = value; })(MANIFEST, {
    'llm.prompt': JSON.stringify({
      user_message: 'Read the invoice and return to the listing.',
      prior_tool_calls: [{ tool_name: tool, status: 'ok', result: { url: DOC, href: detail } }],
      browser_context: { pages: [listing] },
    }),
  });
  expect(receipt).toBe(sent);
  expect(sent).not.toContain('1AbC9xYz');
  expect(sent).not.toContain('case=a%2Fb');
  expect((result.body as AIOutput).tool_calls[0]!.args).toEqual({
    page, steps: [{ do: 'read', url: detail }, { do: 'read', url: DOC }],
  });
});

it('masks new page and row URLs without renumbering a link already protected on a later tab', async () => {
  const detail = 'https://invoices.example.org/item?ref=ac%2F19';
  const first = { page: 'p-first', url: DOC, linked_row_choices: { rows: [{ ref: 'e3', url: detail }] } };
  const later = { page: 'p-next', interaction_targets: { items: [{ href: 'https://catalog.example.org/promotions' }] } };
  const send = async (pages: unknown[]) => {
    let wire = '';
    const real: ExecuteChatAiCall = async (_manifest, input) => {
      wire = String(input['llm.prompt']);
      return { body: { response: '', events: [], tool_calls: [] } satisfies AIOutput };
    };
    await wrapExecuteAiCallForPii(real, makePlan())(MANIFEST, {
      'llm.prompt': JSON.stringify({ user_message: 'Keep the literal pii.Url1.', browser_context: { pages } }),
    });
    return JSON.parse(wire).browser_context.pages;
  };
  const [original] = await send([later]);
  const [listing, next] = await send([first, { ...later, url: detail }]);
  const link = next.interaction_targets.items[0].href;
  expect(link).toBe(original.interaction_targets.items[0].href);
  expect(listing.linked_row_choices.rows[0].url).toBe(next.url);
  for (const value of [link, listing.url, next.url]) expect(value).toMatch(/^pii\.Url\d+$/);
  expect(new Set(['pii.Url1', link, listing.url, next.url]).size).toBe(4);
});

it('keeps new page aliases out of the session when validation stops the request', async () => {
  const plan = makePlan();
  let sent = false;
  const real: ExecuteChatAiCall = async () => {
    sent = true;
    return { body: { response: '', events: [], tool_calls: [] } satisfies AIOutput };
  };
  const call = wrapExecuteAiCallForPii(real, plan, undefined, undefined, input => {
    const page = JSON.parse(String(input['llm.prompt'])).browser_context.pages[0];
    expect(page.url).toMatch(/^pii\.Url\d+$/);
    throw new Error('Declined by validator');
  });
  await expect(call(MANIFEST, { 'llm.prompt': JSON.stringify({
    user_message: 'Inspect this tab.', browser_context: { pages: [{ page: 'p-first', url: DOC }] },
  }) })).rejects.toThrow('Declined by validator');
  expect(sent).toBe(false);
  expect(plan.ledger.byKindRealValue.size).toBe(0);
});

it('keeps an observed destination aliased in the current read batch and restores the chosen URL', async () => {
  const page = '7:CURRENT';
  const tool = 'recued-core/act-on-web-page';
  const args = { page, steps: [{ do: 'read', url: DOC, form: 'text' }] };
  const real: ExecuteChatAiCall = async (_manifest, input) => {
    const wire = String(input['llm.prompt']);
    const packet = JSON.parse(wire);
    const checked = packet.browser_context.pages[0].linked_read;
    expect(wire).not.toContain(DOC);
    expect(checked.args.steps[0].url).toMatch(/^pii\.Url\d+$/);
    expect(checked.args.steps[0].url).toBe(packet.prior_tool_calls[0].result.destination);
    return { body: { response: '', events: [], tool_calls: [{ tool, args: checked.args }] } satisfies AIOutput };
  };
  const result = await wrapExecuteAiCallForPii(real, makePlan())(MANIFEST, { 'llm.prompt': JSON.stringify({
    user_message: 'Read the linked report.',
    prior_tool_calls: [{ tool_name: 'recued-core/inspect-web-page', status: 'ok', result: { destination: DOC } }],
    browser_context: { pages: [{ page, linked_read: { tool, args } }] },
  }) });
  expect((result.body as AIOutput).tool_calls[0]!.args).toEqual(args);
});

it('keeps captured anchor addresses and the focused recovery bound to the same reversible alias', async () => {
  const tool = 'recued-core/act-on-web-page';
  const args = { steps: [{ do: 'read', url: DOC, form: 'outline' }] };
  const item = { tag: 'a', ref: 'e2', label: 'Linked report', href: DOC, actions: ['click'] };
  const next_call = { tool, args };
  const real: ExecuteChatAiCall = async (_manifest, input) => {
    const wire = String(input['llm.prompt']);
    const packet = JSON.parse(wire);
    const recovery = packet.browser_recovery;
    const alias = recovery.next_call.args.steps[0].url;
    expect(wire).not.toContain(DOC);
    expect(alias).toMatch(/^pii\.Url\d+$/);
    expect(packet.prior_tool_calls[0].result.interaction_targets.items[0].href).toBe(alias);
    expect(packet.prior_tool_calls[1].result.browser_attention.document_recovery.next_call.args.steps[0].url).toBe(alias);
    expect(packet.browser_context.pages[0].interaction_targets.items[0].href).toBe(alias);
    return { body: { response: '', events: [], tool_calls: [recovery.next_call] } satisfies AIOutput };
  };
  const result = await wrapExecuteAiCallForPii(real, makePlan())(MANIFEST, { 'llm.prompt': JSON.stringify({
    user_message: 'Read the linked report.',
    browser_recovery: { state: 'linked_read_available', failed_step: 1, next_call },
    prior_tool_calls: [
      { tool_name: 'recued-core/inspect-web-page', status: 'ok', result: { interaction_targets: { items: [item] } } },
      { tool_name: tool, status: 'ok', result: { browser_attention: { document_recovery: { next_call } } } },
    ],
    browser_context: { pages: [{ page: '7:DOCUMENT', interaction_targets: { items: [item] } }] },
  }) });
  expect((result.body as AIOutput).tool_calls).toEqual([next_call]);
});

it('aliases retained listing facts and restores a copied detail destination', async () => {
  const page = '7:CURRENT';
  const tool = 'recued-core/act-on-web-page';
  const capture = { source_call: 1, observation_id: 'c1:r1', url: ADDRESS, rows: [{ text: ADDRESS, path: '/report', url: DOC }] };
  const real: ExecuteChatAiCall = async (_manifest, input) => {
    const wire = String(input['llm.prompt']);
    const packet = JSON.parse(wire);
    const [shown] = packet.browser_context.pages[0].linked_collections.observations;
    expect(wire).not.toContain(DOC);
    expect(wire).not.toContain(ADDRESS);
    expect(shown).toEqual(packet.prior_tool_calls[0].result.list);
    expect(shown.rows[0].url).toMatch(/^pii\.Url\d+$/);
    return { body: { response: '', events: [], tool_calls: [{ tool,
      args: { page, steps: [{ do: 'read', url: shown.rows[0].url, form: 'text' }] } }] } satisfies AIOutput };
  };
  const result = await wrapExecuteAiCallForPii(real, makePlan())(MANIFEST, { 'llm.prompt': JSON.stringify({
    user_message: 'Read the linked report.',
    prior_tool_calls: [{ tool_name: 'recued-core/inspect-web-page', status: 'ok', result: { list: capture } }],
    browser_context: { pages: [{ page, linked_collections: { observations: [capture] } }] },
  }) });
  expect((result.body as AIOutput).tool_calls[0]!.args).toEqual({ page, steps: [{ do: 'read', url: DOC, form: 'text' }] });
});

it('presents a table capture destination under the same reversible alias as the source read', async () => {
  const tool = 'recued-core/act-on-web-page';
  const capture = { do: 'table', url: DOC, expected_unique_headers: ['Catalog ID', 'Region'] };
  const real: ExecuteChatAiCall = async (_manifest, input) => {
    const wire = String(input['llm.prompt']);
    expect(wire).not.toContain(DOC);
    const packet = JSON.parse(wire);
    const [table] = packet.browser_table_inputs.observed_without_rows;
    expect(table.url).toMatch(/^pii\.Url\d+$/u);
    expect(table.capture.url).toBe(table.url);
    expect(packet.prior_tool_calls[0].result.url).toBe(table.url);
    return { body: { response: '', events: [], tool_calls: [{ tool, args: { steps: [table.capture] } }] } satisfies AIOutput };
  };
  const result = await wrapExecuteAiCallForPii(real, makePlan())(MANIFEST, { 'llm.prompt': JSON.stringify({
    user_message: 'Capture the observed catalog table.',
    prior_tool_calls: [{ tool_name: 'recued-core/inspect-web-page', status: 'ok', result: { url: DOC } }],
    browser_table_inputs: { observed_without_rows: [{ url: DOC, capture }] },
  }) });
  expect((result.body as AIOutput).tool_calls).toEqual([{ tool, args: { steps: [capture] } }]);
});

it('reuses the table link alias in the unread destination and restores its exact read URL', async () => {
  const tool = 'recued-core/act-on-web-page';
  const source = 'https://catalog.example/observed';
  const read = { do: 'read', url: DOC, form: 'outline' };
  const real: ExecuteChatAiCall = async (_manifest, input) => {
    const wire = String(input['llm.prompt']);
    expect(wire).not.toContain(source);
    expect(wire).not.toContain(DOC);
    const packet = JSON.parse(wire);
    const [link] = packet.browser_table_inputs.unread_links;
    const observed = packet.prior_tool_calls[0].result;
    expect(link.source_url).toBe(observed.url);
    expect(link.read.url).toMatch(/^pii\.Url\d+$/u);
    expect(link.read.url).toBe(observed.navigation_links[0].url);
    return { body: { response: '', events: [], tool_calls: [{ tool, args: { steps: [link.read] } }] } satisfies AIOutput };
  };
  const result = await wrapExecuteAiCallForPii(real, makePlan())(MANIFEST, { 'llm.prompt': JSON.stringify({
    user_message: 'Read the remaining catalog pages.',
    prior_tool_calls: [{ tool_name: 'recued-core/read-web-table', status: 'ok', result: { url: source,
      navigation_links: [{ label: 'Following results', url: DOC }] } }],
    browser_table_inputs: { unread_links: [{ source_url: source, label: 'Following results', read }] },
  }) });
  expect((result.body as AIOutput).tool_calls).toEqual([{ tool, args: { steps: [read] } }]);
});

it.each(['captured_matches_needed', 'captured_matches_ready'])('reuses the observed source aliases in %s', async state => {
  const source = 'https://catalog.example/observed';
  const unavailable = [{ url: DOC, status: 403, source_url: source }];
  const sources = [{ url: source, prefix: 'source_1_' }];
  const real: ExecuteChatAiCall = async (_manifest, input) => {
    const wire = String(input['llm.prompt']);
    expect(wire).not.toContain(source);
    expect(wire).not.toContain(DOC);
    const packet = JSON.parse(wire);
    const recovery = packet.browser_recovery;
    expect(recovery.sources).toEqual([{ url: packet.prior_tool_calls[0].result.url, prefix: 'source_1_' }]);
    expect(recovery.unavailable).toEqual(packet.browser_table_inputs.unavailable);
    expect(recovery.unavailable[0].url).toMatch(/^pii\.Url\d+$/u);
    expect(recovery.unavailable[0].status).toBe(403);
    return { body: { response: '', tool_calls: [], events: [] } satisfies AIOutput };
  };
  await wrapExecuteAiCallForPii(real, makePlan())(MANIFEST, { 'llm.prompt': JSON.stringify({
    user_message: 'Reconcile every observed record.',
    prior_tool_calls: [{ tool_name: 'recued-core/read-web-table', status: 'ok', result: { url: source,
      navigation_links: [{ label: 'Following results', url: DOC }] } }],
    browser_table_inputs: { unavailable },
    browser_recovery: { state, key_count: 5, keys: ['Catalog ID'], sources, unavailable },
  }) });
});
