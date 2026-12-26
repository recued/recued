import { describe, expect, it } from 'vitest';
import type { PiiPathProfile, PiiSourceClassifier, RecipeDefinition } from '@recued/contracts';

import { summarizeRecipePiiPosture } from '../summarize-pii.js';

type Step = Record<string, unknown>;

const classifierFrom = (
  profiles: Record<string, PiiPathProfile>,
): PiiSourceClassifier => (step) => {
  if (typeof step.ingredient === 'string') return profiles[step.ingredient];
  if (typeof step.op === 'string') return profiles[step.op];
  return undefined;
};

const recipeWith = (
  steps: Step[],
  options: { recipe_id?: string; prefetch_steps?: Step[] } = {},
): RecipeDefinition => ({
  recipe_id: options.recipe_id ?? 'summarize-pii-test',
  version: 1,
  ttl: 300,
  metadata: {
    name: 'Summarize PII test',
    description: 'Fixture for PII posture summary tests.',
    author: 'recued-core',
    supported_platforms: ['test'],
    tags: ['pii', 'test'],
  },
  variables: {},
  prefetch_steps: options.prefetch_steps ?? [],
  steps,
  output: { sidebar: [] },
} as unknown as RecipeDefinition);

const source = (id = 'profile', ingredient = 'profile-source'): Step => ({ id, ingredient });

const aiClassify = (
  id: string,
  input: Record<string, unknown>,
): Step => ({
  id,
  ingredient: 'ai-classify',
  input: {
    'llm.categories': ['review'],
    ...input,
  },
});

/** An AI step that goes through a list and also decides on what would be hidden in it: nothing can be put before it. */
const deciding = (id: string, of: string): Step => ({
  ...aiClassify(id, { 'llm.prompt': '{{item.who}} text' }),
  foreach: `{{step.${of}}}`,
  skip_when: '{{item.who}} equal nobody@example.com',
});

const injectableRecipe = (): RecipeDefinition => recipeWith([
  source(),
  aiClassify('ai', { 'llm.data': '{{step.profile}}' }),
]);

const injectableClassifier = classifierFrom({
  'profile-source': { email: ['email'], name: ['name'] },
});

const HIDDEN = 'Its AI gets stand-ins for your contacts and for every email address and link. You see the real ones.';
const said = (lines: readonly { message: string }[]): string[] => lines.map(({ message }) => message);

describe('summarizeRecipePiiPosture', () => {
  it('says what a step hides beside the contacts', () => {
    expect(summarizeRecipePiiPosture(injectableRecipe(), injectableClassifier)).toEqual({
      headline: HIDDEN,
      auto_protected: [{ step_id: 'ai', message: "Step 'ai': its AI gets stand-ins for email (email), name (name)." }],
      warnings: [],
      infos: [],
    });
  });

  it('says of whom the AI gets the name as written, and why no more can be hidden', () => {
    const recipe = recipeWith([source('people', 'people-source'), deciding('ai', 'people')]);
    expect(summarizeRecipePiiPosture(recipe, classifierFrom({ 'people-source': { '[].who': ['name'] } }))).toEqual({
      headline: HIDDEN,
      auto_protected: [],
      warnings: [],
      infos: [{ step_id: 'ai', message: "Step 'ai': of somebody who is not among your contacts, its AI gets llm.prompt (name) as written, because the step also decides by it." }],
    });
  });

  it('an address stays with nobody: it is hidden whoever has it', () => {
    const recipe = recipeWith([source('emails', 'emails-source'), deciding('ai', 'emails')]);
    expect(summarizeRecipePiiPosture(recipe, classifierFrom({ 'emails-source': { '[].who': ['email'] } })))
      .toEqual({ headline: HIDDEN, auto_protected: [], warnings: [], infos: [] });
  });

  it('says what a protect step hides: values on their own, and what a text made of them is looked through for', () => {
    const summary = summarizeRecipePiiPosture(recipeWith([
      source('mails', 'mails-source'),
      { id: 'lines', transform: 'map', array: '{{step.mails}}', expression: '{{item.sender}}: {{item.subject}}' },
      aiClassify('ai', { 'llm.prompt': '{{step.mails.0.sender}} wrote last. {{step.lines}}' }),
    ]), classifierFrom({
      'mails-source': { '[].sender': ['name'], '[].subject': ['content'] },
    }));

    expect(summary).toEqual({
      headline: HIDDEN,
      auto_protected: [{
        step_id: 'ai',
        message: "Step 'ai': its AI gets stand-ins for mails.0.sender (name); and in lines.[] for your contacts, every email address, "
          + "and the names, addresses and numbers that 'mails' read.",
      }],
      warnings: [],
      infos: [],
    });
  });

  it.each([
    ['{{item.sender}}_{{item.subject}}', { '[].sender': ['name'] }, ''],
    ['{{item.sender}}_{{item.subject}}', { '[].sender': ['name'], '[].subject': ['name'] }, ''],
    ['{{item.sender}}: {{item.id}}', { '[].sender': ['name'], '[].id': ['external_id'] }, ' An id in a text may stay as it is.'],
    [{ who: '{{item.sender}}_{{item.id}}', sender: '{{item.sender}}' }, { '[].sender': ['name'], '[].id': ['external_id'] },
      ' One that is the name of a field, is cut in two, or has a letter, a digit or a sign such as _ right beside it, stays as it is. An id in a text may stay as it is.'],
  ] as const)('%j: says what the AI may still read', (expression, fields, left) => {
    const summary = summarizeRecipePiiPosture(recipeWith([source('mails', 'mails-source'), { id: 'lines', transform: 'map', array: '{{step.mails}}', expression },
      aiClassify('ai', { 'llm.prompt': '{{step.lines}}' })]), classifierFrom({ 'mails-source': fields }));
    // Nothing in it that the step's own tags could hide: a line says why.
    if (left === '') {
      expect(summary.auto_protected).toEqual([]);
      expect(said(summary.infos)[0]).toContain('as written, because it is the name of a field, is cut in two, or has a letter, a digit or a sign such as _ right beside it.');
    } else expect(said(summary.auto_protected)[0]!.replace(/^.*? read\./u, '')).toBe(left);
  });

  it('an id is called one', () => {
    const summary = summarizeRecipePiiPosture(recipeWith([source('deal', 'deal-source'), aiClassify('ai', { 'llm.data': '{{step.deal}}' })]),
      classifierFrom({ 'deal-source': { number: ['external_id'], account: ['account_id'] } }));
    expect(said(summary.auto_protected)).toEqual(["Step 'ai': its AI gets stand-ins for account (id), number (id)."]);
  });

  it('while hiding is turned off, says so, and what each step hands its AI', () => {
    const recipe = recipeWith([
      source('profile', 'profile-source'),
      aiClassify('data', { 'llm.data': '{{step.profile}}' }),
      source('email', 'email-source'),
      aiClassify('text', { 'llm.prompt': '{{step.email}} text' }),
    ]);

    expect(summarizeRecipePiiPosture(recipe, classifierFrom({
      'profile-source': { email: ['email'] },
      'email-source': { '': ['email'] },
    }), { autoProtection: false })).toEqual({
      headline: 'Its AI gets names, addresses and numbers as they are: hiding them is turned off in Settings.',
      auto_protected: [],
      warnings: [
        { step_id: 'data', message: "Step 'data': its AI gets llm.data.email (email) as written." },
        { step_id: 'text', message: "Step 'text': its AI gets llm.prompt (email) as written." },
      ],
      infos: [],
    });
  });

  // D-316 amendment (owner ruling 2026-10-05): the line says what a `content` tag hides, never that the whole field is.
  it('a text is looked through for the contacts, never hidden whole', () => {
    const line = (fields: PiiPathProfile): string[] => said(summarizeRecipePiiPosture(recipeWith([
      source('message', 'message-source'),
      aiClassify('ai', { 'llm.data': '{{step.message}}' }),
    ]), classifierFrom({ 'message-source': fields })).auto_protected);

    expect(line({ body: ['content'] })).toEqual(["Step 'ai': its AI gets stand-ins in body for your contacts and every email address."]);
    expect(line({ from: ['email'], body: ['content'] }))
      .toEqual(["Step 'ai': its AI gets stand-ins for from (email); and in body for your contacts and every email address."]);
  });

  it('a text the step\'s own tags cannot reach is hidden from as every text is: nothing more to say', () => {
    expect(summarizeRecipePiiPosture(recipeWith([
      source('messages', 'messages-source'),
      { ...deciding('ai', 'messages'), ingredient: 'ai-prompt' },
    ]), classifierFrom({
      'messages-source': { '[].who': ['content'] },
    }))).toEqual({ headline: HIDDEN, auto_protected: [], warnings: [], infos: [] });
  });

  it('keeps declaration-only findings out of the headline', () => {
    const declarationOnly = summarizeRecipePiiPosture(recipeWith([
      {
        id: 'legacy',
        transform: 'hash_replace',
        pii_fields: ['profile.email'],
      },
    ]));

    expect(declarationOnly).toEqual({
      headline: '',
      auto_protected: [],
      warnings: [
        {
          step_id: 'legacy',
          message:
            "step 'legacy' pii_fields entries [profile.email] are path-form — "
            + 'hash_replace matches bare field names at any depth, so these never match anything '
            + "and protect nothing; declare the bare names instead (e.g. 'email')",
        },
      ],
      infos: [],
    });
  });

  it('is deterministic for two calls with the same recipe and classifier', () => {
    const recipe = recipeWith([
      source('profile', 'profile-source'),
      aiClassify('auto', { 'llm.data': '{{step.profile}}' }),
      source('email', 'email-source'),
      aiClassify('manual', { 'llm.prompt': '{{step.email}} text' }),
    ]);
    const classifier = classifierFrom({
      'profile-source': { email: ['email'], name: ['name'] },
      'email-source': { '': ['email'] },
    });

    const first = summarizeRecipePiiPosture(recipe, classifier);
    const second = summarizeRecipePiiPosture(recipe, classifier);

    expect(first).toEqual(second);
  });

  it('redacts unrecognizable legacy pii_fields entries from declaration warnings', () => {
    const summary = summarizeRecipePiiPosture(recipeWith([
      {
        id: 'legacy',
        transform: 'hash_replace',
        pii_fields: [
          'alice@example.com',
          'customer.ssn.123-45-6789',
          'contacts[].email',
        ],
      },
    ]));

    const message = summary.warnings[0]?.message ?? '';
    expect(message).toContain('contacts[].email');
    expect(message).toContain('2 entries not shown (not a recognizable field path)');
    expect(message).not.toContain('alice@example.com');
    expect(message).not.toContain('123-45-6789');
  });
});
