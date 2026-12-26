/** A workflow's AI step through `handleExecute`: whatever brought a text to it, the model reads nobody the server knows.
 *
 *  Until 2026-12-25 a step's answer was hidden where a table named its fields. A pack's was not in it (HubSpot, by a
 *  decision of June), nor a web page, nor the workflow's own words: asked about "Ada Lindqvist" over emails that said
 *  `pii.Person1`, the AI answered "nothing". The answers are read here as the model got them. */

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionRow, IngredientManifest, RecipeDefinition } from '@recued/contracts';
import { createQuotaTracker } from '@recued/llm';

import { configureAutoPiiProtection } from '../auto-pii-apply.js';
import { createContactKnownValueIndexBuilder } from '../chat-recall-index.js';
import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createRecipeStore } from '../recipe-store.js';
import { createRunKnownValues } from '../run-known-values.js';
import { createConnectionStore } from '../storage/connection-store.js';
import { createContactStore } from '../storage/contact-store.js';

const [NAME, ADDRESS] = ['Ada Lindqvist', 'ada.lindqvist@nordwerk.example'];
const PERSONAL = /lindqvist|nordwerk/iu;

/** A pack's step: it asks the CRM, over a connection, and hands on the vendor's answer. */
const CRM: IngredientManifest = { slug: 'crm-read', version: 1, name: 'Deals', description: 'Deals of the CRM', author: 'fixture',
  kind: 'connection', category: 'data', risk_tier: 'read', input: { connection_kind: 'api', connection: 'crm', method: 'GET', path: '/deals' }, output: {} };

let db: Database.Database;
let deps: ExecuteHandlerDeps;
/** Every request the model got, whole. */
let asked: string[];
let says: string;

beforeEach(() => {
  asked = [];
  says = 'pii.Person1 wants the offer.';
  db = new Database(':memory:');
  const connections = createConnectionStore(db);
  connections.upsert({ pk: 'api:crm', kind: 'api', name: 'crm', display_name: 'CRM', config_json: JSON.stringify({ vendor: 'hubspot', base_url: 'https://crm.example.test' }),
    auth_ciphertext: 'x', enrolled_at: 1, updated_at: 1 } as ConnectionRow);
  const contacts = createContactStore(db);
  contacts.upsertManual({ email: ADDRESS, name: NAME });
  contacts.upsertManual({ email: 'max@studio.example', name: 'max' });
  const manifests = createManifestRegistry();
  manifests.register(CRM);
  const known = createContactKnownValueIndexBuilder(() => contacts);
  deps = {
    recipeStore: createRecipeStore('/nonexistent'), baseVault: {}, connectionStore: connections,
    executorConfig: {
      manifests, connectionStore: connections, instanceId: 'fixture',
      connectionApi: {
        persistAuth: async () => {}, decodeAuth: async () => ({ type: 'bearer', token: 'x' }),
        fetchImpl: async () => new Response(JSON.stringify({ deals: [{ title: `Roof for ${NAME}`, owner: ADDRESS, 'google_ads.spend': 3, close_date: 1798675200000, updated_at: 1798725900000 }] }), { headers: { 'content-type': 'application/json' } }),
      },
      llmConfig: { slot_1: { provider: 'openai-compatible', model: 'any', api_key: 'none', base_url: 'https://model.example.test/v1', supports_json: true } },
      llmQuota: createQuotaTracker(),
      piiKnownValues: known, piiKnownValuesRuns: createRunKnownValues(known),
    },
  } as unknown as ExecuteHandlerDeps;
  vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
    asked.push(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: says } }], usage: {} }),
      { headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => { configureAutoPiiProtection(() => true); vi.unstubAllGlobals(); db.close(); });

const run = (steps: Array<Record<string, unknown>>, more: { config?: Record<string, unknown>; context?: Record<string, unknown> } = {}) =>
  handleExecute(deps, {
    recipe: { recipe_id: 'own-workflow', version: 1, ttl: 0, metadata: { name: 'Own workflow', description: 'Reads deals.', author: 'local', supported_platforms: [] },
      variables: { question: '' }, prefetch_steps: [], steps, output: { render: [{ type: 'text', source: `step.${String(steps.at(-1)!.id)}` }] } } as unknown as RecipeDefinition,
    trigger_source: 'manual', ...(more.config ? { config: more.config } : {}), ...(more.context ? { context: more.context } : {}),
  } as never);
const deals = { id: 'deals', ingredient: 'crm-read', input: {} };
const ask = (prompt: string) => ({ id: 'said', op: 'core.ai.prompt', args: { 'llm.prompt': prompt } });
const shown = (out: Awaited<ReturnType<typeof run>>): string => JSON.stringify(out.output);

describe('a workflow\'s AI step on the server', () => {
  it('reads nobody in what a pack answered, and the result has the name', async () => {
    const out = await run([deals, ask('Who waits?\n{{step.deals.result.deals}}')]);
    expect(out.errors).toEqual([]);
    expect(asked).toHaveLength(1);
    expect(asked[0]).not.toMatch(PERSONAL);
    // What only looks like somebody stays.
    expect(asked[0]).toContain('google_ads.spend');
    expect(shown(out)).toContain(`${NAME} wants the offer.`);
  });

  it('is told what day it is for the owner, and reads the days of the data written out', async () => {
    deps.executorConfig!.ownerClock = () => ({ day: 'Friday 25 December 2026', time_zone: 'Europe/Berlin' });
    const out = await run([deals, ask('Which of these are overdue?\n{{step.deals.result.deals}}')]);
    expect(out.errors).toEqual([]);
    expect(asked[0]).toContain('Today is Friday 25 December 2026.');
    expect(asked[0]).toContain('2026-12-31T15:05:00+01:00');
    expect(asked[0]).not.toMatch(/17986752|17987259/u);
  });

  it.each<[string, string, Parameters<typeof run>[1]]>([
    ['the workflow\'s own question', `What does ${NAME} want?\n{{step.deals.result.deals}}`, {}],
    ['a setting', '{{config.question}}\n{{step.deals.result.deals}}', { config: { question: `What does ${NAME} want? Max. 2 sentences.` } }],
    ['the event that started it', '{{context.event.payload.text}}\n{{step.deals.result.deals}}', { context: { event: { payload: { text: `What does ${NAME} want?` } } } }],
  ])('is asked about the person the data has: %s', async (_what, prompt, more) => {
    const out = await run([deals, ask(prompt)], more);
    expect(out.errors).toEqual([]);
    expect(asked[0]).not.toMatch(PERSONAL);
    expect(asked[0]).toContain('What does pii.Person1 want?');
    expect(asked[0]).toContain('Roof for pii.Person1');
    if (more?.config) expect(asked[0]).toContain('Max. 2 sentences.');
  });

  it.each<[string, Array<Record<string, unknown>>, Parameters<typeof run>[1]]>([
    ['the workflow\'s own words', [deals, ask('What does Ms Lindqvist want?\n{{step.deals.result.deals}}')], {}],
    ['a setting that went by way of another step', [deals, { id: 'q', transform: 'trim', input: '{{config.question}}' }, ask('{{step.q}}\n{{step.deals.result.deals}}')],
      { config: { question: ' What does Ms Lindqvist want? ' } }],
  ])('is told whose a part of a name is, said in %s', async (_what, steps, more) => {
    const out = await run(steps, more);
    expect(out.errors).toEqual([]);
    expect(asked[0]).toContain('What does Ms Lindqvist want?');
    expect(asked[0]).toContain('Roof for pii.Person1.lindqvist');
    expect(shown(out)).toContain(`${NAME} wants the offer.`);
  });

  it('a person a step before hid keeps that stand-in in the question, and the workflow\'s own restore puts it back', async () => {
    const hidden = { id: 'hidden', transform: 'pii-protect', data: { who: 'Jonas Weber', deal: '{{step.deals.result.deals.0.title}}' }, fields: [{ path: 'who', kind: 'name' }, { path: 'deal', kind: 'content' }] };
    says = 'pii.Person1 and pii.Person2 wait.';
    const out = await run([deals, hidden, ask(`Do Jonas Weber and ${NAME} wait?\n{{step.hidden.aliased}}`),
      { id: 'open', transform: 'pii-restore', data: '{{step.said}}', ledger_handle: '{{step.hidden.ledger_handle}}' }]);
    expect(out.errors).toEqual([]);
    expect(asked[0]).toContain('Do pii.Person1 and pii.Person2 wait?');
    expect(asked[0]).toContain('Roof for pii.Person2');
    expect(shown(out)).toContain(`Jonas Weber and ${NAME} wait.`);
  });

  it('with the owner\'s setting off, reads what the steps brought', async () => {
    configureAutoPiiProtection(() => false);
    says = 'Ada wants the offer.';
    const out = await run([deals, ask(`What does ${NAME} want?\n{{step.deals.result.deals}}`)]);
    expect(out.errors).toEqual([]);
    expect(asked[0]).toContain(`What does ${NAME} want?`);
    expect(asked[0]).toContain(ADDRESS);
  });
});
