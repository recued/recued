import { describe, expect, it } from 'vitest';
import type { PiiPathProfile, PiiSourceClassifier, RecipeDefinition } from '@recued/contracts';

import { applyAutoPiiProtection } from '../apply-pii.js';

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
  options: {
    recipe_id?: string;
    prefetch_steps?: Step[];
    output?: Record<string, unknown>;
  } = {},
): RecipeDefinition => ({
  recipe_id: options.recipe_id ?? 'auto-pii-test',
  version: 1,
  ttl: 300,
  metadata: {
    name: 'Auto PII test',
    description: 'Fixture for auto-PII application tests.',
    author: 'recued-core',
    supported_platforms: ['test'],
    tags: ['pii', 'test'],
  },
  variables: {},
  prefetch_steps: options.prefetch_steps ?? [],
  steps,
  output: options.output ?? { sidebar: [] },
} as unknown as RecipeDefinition);

const source = (id = 'profile', ingredient = 'profile-source'): Step => ({ id, ingredient });

const aiPrompt = (
  input: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Step => ({
  id: 'ai',
  ingredient: 'ai-prompt',
  input,
  ...extra,
});

const aiClassify = (
  input: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Step => ({
  id: 'ai',
  ingredient: 'ai-classify',
  input: {
    'llm.categories': ['review'],
    ...input,
  },
  ...extra,
});

const stepsOf = (recipe: RecipeDefinition): Step[] => recipe.steps as unknown as Step[];
const stepById = (recipe: RecipeDefinition, id: string): Step =>
  stepsOf(recipe).find((s) => s.id === id) as Step;
const inputOf = (step: Step): Record<string, unknown> => step.input as Record<string, unknown>;
const residualOutcomes = (result: ReturnType<typeof applyAutoPiiProtection>): string[] =>
  result.residual.map((r) => r.outcome);

describe('applyAutoPiiProtection', () => {
  it('merges injected llm.pii_fields into a batch-capable AI step', () => {
    const recipe = recipeWith([
      source(),
      aiClassify({ 'llm.data': '{{step.profile}}' }),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'profile-source': { email: ['email'], name: ['name'] },
    }));

    expect(result.changed).toBe(true);
    expect(result.injections).toEqual([
      { step_id: 'ai', slug: 'ai-classify', fields: { email: 'email', name: 'name' } },
    ]);
    expect(inputOf(stepById(result.recipe, 'ai'))['llm.pii_fields']).toEqual({
      email: 'email',
      name: 'name',
    });
    expect(inputOf(stepById(recipe, 'ai'))['llm.pii_fields']).toBeUndefined();
  });

  it('lets authored llm.pii_fields win on injected path collisions', () => {
    const recipe = recipeWith([
      source(),
      aiClassify({
        'llm.data': '{{step.profile}}',
        'llm.pii_fields': { email: 'content', phone: 'phone' },
      }),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'profile-source': { email: ['email'], name: ['name'] },
    }));

    expect(result.changed).toBe(true);
    expect(inputOf(stepById(result.recipe, 'ai'))['llm.pii_fields']).toEqual({
      email: 'content',
      name: 'name',
      phone: 'phone',
    });
  });

  it('leaves non-record authored llm.pii_fields untouched and records declaration_conflict', () => {
    const recipe = recipeWith([
      source(),
      aiClassify({
        'llm.data': '{{step.profile}}',
        'llm.pii_fields': '{{config.dynamic_tags}}',
      }),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'profile-source': { email: ['email'] },
    }));

    expect(result.changed).toBe(false);
    expect(result.recipe).toBe(recipe);
    expect(inputOf(stepById(result.recipe, 'ai'))['llm.pii_fields']).toBe('{{config.dynamic_tags}}');
    expect(result.residual).toEqual([
      { step_id: 'ai', slug: 'ai-classify', outcome: 'declaration_conflict' },
    ]);
  });

  it('returns the same recipe object when the trace has no applicable findings', () => {
    const recipe = recipeWith([
      source(),
      aiClassify({ 'llm.data': '{{step.profile}}' }),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'profile-source': {},
    }));

    expect(result.changed).toBe(false);
    expect(result.recipe).toBe(recipe);
    expect(result.injections).toEqual([]);
    expect(result.brackets).toEqual([]);
  });

  it('puts one protect step before the AI step and one restore after it, and rewires what reads its answer', () => {
    const recipe = recipeWith([
      source(),
      aiPrompt({ 'llm.prompt': 'Review {{step.profile:currency}}' }),
      { id: 'format', transform: 'template', template: 'Result {{step.ai.answer}}' },
      { id: 'gate', transform: 'any', conditions: ['{{step.ai.answer}} is_empty'] },
      {
        id: 'object_gate',
        transform: 'template',
        template: 'object gate',
        skip_when: { field: '{{step.ai.answer}}', operator: 'is_empty' },
      },
    ], {
      output: {
        primary: '{{step.ai.answer}}',
        sidebar: [
          { type: 'summary', source: 'step.ai' },
          { type: 'summary', source: 'step.ai.answer' },
          { type: 'summary', source: 'step.other.answer' },
          { type: 'summary', source: 'step.aix.answer' },
        ],
      },
    });

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'profile-source': { name: ['name'], email: ['email'] },
    }));

    expect(result.changed).toBe(true);
    expect(result.brackets).toEqual([
      {
        step_id: 'ai',
        slug: 'ai-prompt',
        sources: [
          { ref: 'step.profile', fields: { email: 'email', name: 'name' } },
        ],
        told: [],
        left: [],
        protect_step_id: 'ai_pii_protect',
        restore_step_id: 'ai_pii_restore',
      },
    ]);
    expect(stepsOf(result.recipe).map((s) => s.id)).toEqual([
      'profile',
      'ai_pii_protect',
      'ai',
      'ai_pii_restore',
      'format',
      'gate',
      'object_gate',
    ]);
    expect(stepById(result.recipe, 'ai_pii_protect')).toEqual({
      id: 'ai_pii_protect',
      transform: 'pii-protect',
      data: { profile: '{{step.profile}}' },
      fields: [
        { path: 'profile.email', kind: 'email' },
        { path: 'profile.name', kind: 'name' },
      ],
    });
    expect(inputOf(stepById(result.recipe, 'ai'))['llm.prompt'])
      .toBe('Review {{step.ai_pii_protect.aliased.profile:currency}}');
    expect(stepById(result.recipe, 'ai_pii_restore')).toEqual({
      id: 'ai_pii_restore',
      transform: 'pii-restore',
      data: '{{step.ai}}',
      ledger_handle: '{{step.ai_pii_protect.ledger_handle}}',
    });
    expect(stepById(result.recipe, 'format').template)
      .toBe('Result {{step.ai_pii_restore.restored.answer}}');
    expect(stepById(result.recipe, 'gate').conditions)
      .toEqual(['{{step.ai_pii_restore.restored.answer}} is_empty']);
    expect(stepById(result.recipe, 'object_gate').skip_when)
      .toEqual({ field: '{{step.ai_pii_restore.restored.answer}}', operator: 'is_empty' });
    expect(result.recipe.output).toEqual({
      primary: '{{step.ai_pii_restore.restored.answer}}',
      sidebar: [
        { type: 'summary', source: 'step.ai_pii_restore.restored' },
        { type: 'summary', source: 'step.ai_pii_restore.restored.answer' },
        { type: 'summary', source: 'step.other.answer' },
        { type: 'summary', source: 'step.aix.answer' },
      ],
    });
  });

  // Whatever shape a value has, it stands under a name in the protect step, so each of its places has a path.
  it.each([
    ['a list', { '[].email': ['email'], '[].body': ['content'] }, { 'read.[].email': 'email', 'read.[].body': 'content' }],
    ['a list inside a record', { 'contacts.[].email': ['email'] }, { 'read.contacts.[].email': 'email' }],
    ['an address alone', { '': ['email'] }, { read: 'email' }],
    ['a list of names', { '[]': ['name'] }, { 'read.[]': 'name' }],
    ['a text, or a list of rows', { '': ['email'], '[].email': ['email'] }, { read: 'email', 'read.[].email': 'email' }],
  ] as Array<[string, PiiPathProfile, Record<string, string>]>)('hides %s', (_what, profile, tags) => {
    const result = applyAutoPiiProtection(recipeWith([source('read', 'any-source'), aiPrompt({ 'llm.prompt': 'Look: {{step.read}}' })]),
      classifierFrom({ 'any-source': profile }));

    expect(result.residual).toEqual([]);
    expect(Object.fromEntries((stepById(result.recipe, 'ai_pii_protect').fields as Array<{ path: string; kind: string }>).map(({ path, kind }) => [path, kind]))).toEqual(tags);
    expect(inputOf(stepById(result.recipe, 'ai'))['llm.prompt']).toBe('Look: {{step.ai_pii_protect.aliased.read}}');
  });

  it('holds everything the call reads in one protect step, so a sender is found in the text beside', () => {
    const recipe = recipeWith([
      source('mail', 'mail-source'),
      source('company', 'company-source'),
      aiPrompt({ 'llm.system_prompt': 'You read mail for {{step.company.name}}.', 'llm.prompt': 'From {{step.mail.sender}} at {{step.company.name}}: {{step.mail.body}}' }),
      { id: 'downstream', transform: 'template', template: '{{step.ai.answer}}' },
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'mail-source': { sender: ['name'], body: ['content'] },
      'company-source': { name: ['org'] },
    }));

    expect(stepById(result.recipe, 'ai_pii_protect')).toEqual({
      id: 'ai_pii_protect',
      transform: 'pii-protect',
      data: { company_name: '{{step.company.name}}', mail_sender: '{{step.mail.sender}}', mail_body: '{{step.mail.body}}' },
      fields: [{ path: 'company_name', kind: 'org' }, { path: 'mail_body', kind: 'content' }, { path: 'mail_sender', kind: 'name' }],
    });
    expect(inputOf(stepById(result.recipe, 'ai'))).toEqual({
      'llm.system_prompt': 'You read mail for {{step.ai_pii_protect.aliased.company_name}}.',
      'llm.prompt': 'From {{step.ai_pii_protect.aliased.mail_sender}} at {{step.ai_pii_protect.aliased.company_name}}: {{step.ai_pii_protect.aliased.mail_body}}',
    });
    expect(stepById(result.recipe, 'ai_pii_restore')).toEqual({
      id: 'ai_pii_restore', transform: 'pii-restore', data: '{{step.ai}}', ledger_handle: '{{step.ai_pii_protect.ledger_handle}}',
    });
    expect(stepById(result.recipe, 'downstream').template).toBe('{{step.ai_pii_restore.restored.answer}}');
  });

  // Tagged by the name in it, the whole line went to the AI as one stand-in, and there was nothing left to read.
  it('looks through a text made of what the workflow read, for each name, address and number it read', () => {
    const classifier = classifierFrom({ 'mail-list': { '[].from': ['email'], '[].sender': ['name'], '[].subject': ['content'] } });
    const lines = { id: 'lines', transform: 'map', array: '{{step.mails}}', expression: '{{item.sender}}: {{item.subject}}' };
    const result = applyAutoPiiProtection(recipeWith([source('mails', 'mail-list'), lines, aiPrompt({ 'llm.prompt': '{{step.lines}}' })]), classifier);

    expect(stepById(result.recipe, 'ai_pii_protect')).toEqual({
      id: 'ai_pii_protect',
      transform: 'pii-protect',
      data: { lines: '{{step.lines}}' },
      fields: [{ path: 'lines.[]', kind: 'content' }],
      known: { data: { mails: '{{step.mails}}' }, fields: [{ path: 'mails.[].from', kind: 'email' }, { path: 'mails.[].sender', kind: 'name' }] },
    });
    expect(result.brackets[0]).toMatchObject({ sources: [{ ref: 'step.lines', fields: { '[]': 'content' } }], told: ['mails'] });
    expect(result.residual).toEqual([]);

    // The step's own `llm.pii_fields` could only tag the line, and nothing would tell it the name.
    const contracted = applyAutoPiiProtection(recipeWith([source('mails', 'mail-list'), lines, aiClassify({ 'llm.data': { lines: '{{step.lines}}' } })]), classifier);
    expect(contracted.injections).toEqual([]);
    expect(contracted.brackets[0]!.told).toEqual(['mails']);
  });

  it('an answer that goes on to a second AI step is looked through too', () => {
    const result = applyAutoPiiProtection(recipeWith([
      source('mail', 'mail-source'),
      { id: 'first', ingredient: 'ai-prompt', input: { 'llm.prompt': '{{step.mail.sender}}' } },
      aiPrompt({ 'llm.prompt': 'Translate: {{step.first.result}}' }),
    ]), classifierFrom({ 'mail-source': { sender: ['name'] } }));

    expect(result.residual).toEqual([]);
    // It reads what the restore after the first one gives, not the first one's stand-ins.
    expect(stepById(result.recipe, 'ai_pii_protect')).toMatchObject({
      data: { first_pii_restore_restored_result: '{{step.first_pii_restore.restored.result}}' },
      fields: [{ path: 'first_pii_restore_restored_result', kind: 'content' }],
      known: { fields: [{ path: 'mail.sender', kind: 'name' }] },
    });
  });

  it('an AI step in a loop goes through a list with the names hidden, unless it also decides on them', () => {
    const steps = (extra: Record<string, unknown>) => [source('mails', 'mail-list'),
      aiPrompt({ 'llm.prompt': 'Is {{item.sender}} a customer? {{step.mails.0.sender}} is.' }, { foreach: '{{step.mails}}', ...extra })];
    const classifier = classifierFrom({ 'mail-list': { '[].sender': ['name'], '[].from': ['email'] } });
    const result = applyAutoPiiProtection(recipeWith(steps({ skip_when: '{{item.size}} equal 0' })), classifier);

    expect(stepById(result.recipe, 'ai_pii_protect')).toMatchObject({
      data: { mails_0_sender: '{{step.mails.0.sender}}', mails: '{{step.mails}}' },
      fields: [{ path: 'mails.[].from', kind: 'email' }, { path: 'mails.[].sender', kind: 'name' }, { path: 'mails_0_sender', kind: 'name' }],
    });
    expect(stepById(result.recipe, 'ai')).toMatchObject({ foreach: '{{step.ai_pii_protect.aliased.mails}}',
      input: { 'llm.prompt': 'Is {{item.sender}} a customer? {{step.ai_pii_protect.aliased.mails_0_sender}} is.' } });
    expect(result.residual).toEqual([]);

    for (const extra of [{ skip_when: '{{item.from}} equal boss@example.com' }, { foreach: ['{{step.mails.0}}'] }]) {
      const left = applyAutoPiiProtection(recipeWith(steps(extra)), classifier);
      expect(left.changed, JSON.stringify(extra)).toBe(false);
      expect(residualOutcomes(left)).toEqual(['no_bracketable_source']);
    }
  });

  it('a core.ai step is hidden as it is written, with its `args`', () => {
    const result = applyAutoPiiProtection(recipeWith([source(), { id: 'ai', op: 'core.ai.prompt', args: { 'llm.prompt': 'Hi {{step.profile.name}}' } },
      { id: 'sorted', op: 'core.ai.classify', args: { 'llm.data': '{{step.profile}}', 'llm.categories': ['review'] } }]), classifierFrom({ 'profile-source': { name: ['name'] } }));
    expect(stepById(result.recipe, 'ai').args).toEqual({ 'llm.prompt': 'Hi {{step.ai_pii_protect.aliased.profile_name}}' });
    expect(stepById(result.recipe, 'sorted').args).toMatchObject({ 'llm.pii_fields': { name: 'name' } });
    expect(result.residual).toEqual([]);
  });

  it('a name that is a key of what a step gave is left, and said; the names under it are hidden', () => {
    const recipe = recipeWith([source('mails', 'mail-list'),
      { id: 'by_sender', transform: 'group_by', array: '{{step.mails}}', field: 'sender' }, aiPrompt({ 'llm.prompt': '{{step.by_sender}}' })]);
    const classifier = classifierFrom({ 'mail-list': { '[].sender': ['name'] } });
    const result = applyAutoPiiProtection(recipe, classifier);
    expect(result.residual).toEqual([]);
    expect(result.brackets[0]).toMatchObject({ sources: [{ ref: 'step.by_sender', fields: { '': 'content' } }], told: ['mails', 'by_sender'],
      left: [{ input_key: 'llm.prompt', path: '{key}', kinds: ['name'] }] });
    expect(inputOf(stepById(result.recipe, 'ai'))['llm.prompt']).toBe('{{step.ai_pii_protect.aliased.by_sender}}');

    // Nothing is gained by a second one.
    const again = applyAutoPiiProtection(result.recipe, classifier);
    expect(again.changed).toBe(false);
    expect(residualOutcomes(again)).toEqual(['out_of_reach']);
  });

  it('two names with nothing between them: hidden where the AI step puts them together, else said', () => {
    const steps = (made: Step[], prompt: string) => recipeWith([source(), ...made, aiPrompt({ 'llm.prompt': prompt })]);
    const classifier = classifierFrom({ 'profile-source': { first: ['name'], last: ['name'] } });
    const own = applyAutoPiiProtection(steps([], 'Look at {{step.profile.first}}_{{step.profile.last}}'), classifier);
    expect(own.brackets[0]).toMatchObject({ sources: [{ ref: 'step.profile.first', fields: { '': 'name' } }, { ref: 'step.profile.last', fields: { '': 'name' } }], left: [] });

    const before = applyAutoPiiProtection(steps([{ id: 'full', transform: 'template', template: '{{step.profile.first}}_{{step.profile.last}}' }], '{{step.full}}'), classifier);
    expect(before.changed).toBe(false);
    expect(residualOutcomes(before)).toEqual(['out_of_reach']);
  });

  it('records unsupported_position for AI steps outside the sequential steps array', () => {
    const recipe = recipeWith([], {
      prefetch_steps: [
        source(),
        aiPrompt({ 'llm.prompt': '{{step.profile}}' }),
      ],
    });

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'profile-source': { email: ['email'] },
    }));

    expect(result.changed).toBe(false);
    expect(residualOutcomes(result)).toEqual(['unsupported_position']);
  });

  it('records continuity_reference when context.recipe reads the target AI output', () => {
    const recipe = recipeWith([
      source(),
      aiPrompt({ 'llm.prompt': '{{step.profile}}' }),
    ], {
      output: {
        prior: '{{context.recipe.ai.answer}}',
        sidebar: [],
      },
    });

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'profile-source': { email: ['email'] },
    }));

    expect(result.changed).toBe(false);
    expect(residualOutcomes(result)).toEqual(['continuity_reference']);
  });

  it.each([['the whole of an earlier run', '{{context.recipe}}', 'template'], ['the whole context', '{{context}}', 'template'], ['every result at once', '{{step}}', 'json_stringify']])(
    'leaves an answer that %s hands on', (_what, all, transform) => {
      const result = applyAutoPiiProtection(recipeWith([source(), aiPrompt({ 'llm.prompt': '{{step.profile.email}}' }),
        { id: 'all', transform, [transform === 'template' ? 'template' : 'input']: all }]), classifierFrom({ 'profile-source': { email: ['email'] } }));
      expect(result.changed).toBe(false);
      expect(residualOutcomes(result)).toEqual(['continuity_reference']);
    });

  it('records self_referential_fail_on for string fail_on conditions', () => {
    const recipe = recipeWith([
      source(),
      aiPrompt(
        { 'llm.prompt': '{{step.profile}}' },
        { fail_on: '{{step.ai.answer}} is_empty' },
      ),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'profile-source': { email: ['email'] },
    }));

    expect(result.changed).toBe(false);
    expect(residualOutcomes(result)).toEqual(['self_referential_fail_on']);
  });

  it('records self_referential_fail_on for object-form fail_on conditions', () => {
    const recipe = recipeWith([
      source(),
      aiPrompt(
        { 'llm.prompt': '{{step.profile}}' },
        { fail_on: { field: '{{step.ai.answer}}', operator: 'is_empty' } },
      ),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'profile-source': { email: ['email'] },
    }));

    expect(result.changed).toBe(false);
    expect(residualOutcomes(result)).toEqual(['self_referential_fail_on']);
  });

  it('records self_referential_stop_when — stop_when is checked before the restore too', () => {
    const recipe = recipeWith([
      source(),
      aiPrompt(
        { 'llm.prompt': '{{step.profile}}' },
        { stop_when: '{{step.ai.answer}} is_empty' },
      ),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'profile-source': { email: ['email'] },
    }));

    expect(result.changed).toBe(false);
    expect(residualOutcomes(result)).toEqual(['self_referential_stop_when']);
  });

  // D-316 amendment (owner ruling 2026-10-05): a `content` tag is no longer
  // decorative — on a server it hides the known contacts and every email in
  // the text — so auto-PII adds content-only tags too.
  it('injects a content tag into a batch-capable step whose only finding is content', () => {
    const recipe = recipeWith([
      source('message', 'message-source'),
      aiClassify({ 'llm.data': '{{step.message}}' }),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'message-source': { body: ['content'] },
    }));

    expect(result.changed).toBe(true);
    expect(inputOf(stepById(result.recipe, 'ai'))['llm.pii_fields']).toEqual({ body: 'content' });
    expect(result.residual).toEqual([]);
  });

  it('brackets a content-only finding on a structured source', () => {
    const recipe = recipeWith([
      source('message', 'message-source'),
      aiPrompt({ 'llm.prompt': '{{step.message}}' }),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'message-source': { body: ['content'] },
    }));

    expect(result.changed).toBe(true);
    expect(result.brackets).toHaveLength(1);
    expect(result.brackets[0]!.sources[0]!.fields).toEqual({ body: 'content' });
    const protect = stepsOf(result.recipe).find((s) => s.transform === 'pii-protect')!;
    expect(protect.fields).toEqual([{ path: 'message.body', kind: 'content' }]);
    expect(inputOf(stepById(result.recipe, 'ai'))['llm.prompt']).toBe(`{{step.${String(protect.id)}.aliased.message}}`);
    expect(result.residual).toEqual([]);
  });

  it('a text put whole into the prompt is looked through', () => {
    const result = applyAutoPiiProtection(recipeWith([source('message', 'message-source'), aiPrompt({ 'llm.prompt': 'Summarize: {{step.message.body}}' })]),
      classifierFrom({ 'message-source': { body: ['content'] } }));
    expect(stepById(result.recipe, 'ai_pii_protect').fields).toEqual([{ path: 'message_body', kind: 'content' }]);
    expect(result.residual).toEqual([]);
  });

  it('⛔ a content-only bracket that would leave content untagged is rolled back, never called protected', () => {
    // Beside the letter, a list that is only known in the run: a tag has no place to name.
    const recipe = recipeWith([
      source('message', 'message-source'),
      { id: 'opaque', transform: 'future_transform' },
      aiPrompt({ 'llm.prompt': '{{step.message}} {{step.opaque}}' }),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'message-source': { body: ['content'] },
    }));

    expect(result.changed).toBe(false);
    expect(residualOutcomes(result)).toEqual(['verification_failed']);
  });

  it('records no_bracketable_source for untraced gaps', () => {
    const recipe = recipeWith([
      { id: 'opaque', transform: 'future_transform' },
      aiClassify({ 'llm.data': '{{step.opaque}}' }),
    ]);

    const result = applyAutoPiiProtection(recipe);

    expect(result.changed).toBe(false);
    expect(result.residual).toEqual([
      {
        step_id: 'ai',
        slug: 'ai-classify',
        gap_reason: 'untraced',
        outcome: 'no_bracketable_source',
      },
    ]);
  });

  it('mints deterministic suffix ids when synthesized ids collide with existing steps', () => {
    const recipe = recipeWith([
      source(),
      { id: 'ai_pii_protect', transform: 'count', input: [] },
      aiPrompt({ 'llm.prompt': '{{step.profile}}' }),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'profile-source': { email: ['email'] },
    }));

    expect(result.changed).toBe(true);
    expect(stepById(result.recipe, 'ai_pii_protect_2')).toEqual({
      id: 'ai_pii_protect_2',
      transform: 'pii-protect',
      data: { profile: '{{step.profile}}' },
      fields: [{ path: 'profile.email', kind: 'email' }],
    });
    expect(result.brackets[0]?.protect_step_id).toBe('ai_pii_protect_2');
  });

  it('is deterministic for two applications of the same input', () => {
    const recipe = recipeWith([
      source(),
      aiPrompt({ 'llm.prompt': '{{step.profile}}' }),
    ]);
    const classifier = classifierFrom({
      'profile-source': { email: ['email'], name: ['name'] },
    });

    const first = applyAutoPiiProtection(recipe, classifier);
    const second = applyAutoPiiProtection(recipe, classifier);

    expect(first.recipe).toEqual(second.recipe);
    expect(first.brackets).toEqual(second.brackets);
    expect(first.residual).toEqual(second.residual);
  });

  it('is idempotent when run on an already-applied recipe', () => {
    const recipe = recipeWith([
      source(),
      aiPrompt({ 'llm.prompt': '{{step.profile}}' }),
    ]);
    const classifier = classifierFrom({
      'profile-source': { email: ['email'], name: ['name'] },
    });

    const first = applyAutoPiiProtection(recipe, classifier);
    const second = applyAutoPiiProtection(first.recipe, classifier);

    expect(first.changed).toBe(true);
    expect(second.changed).toBe(false);
    expect(second.recipe).toBe(first.recipe);
    expect(second.brackets).toEqual([]);
  });

  it('rolls back a partially covering bracket that fails verification', () => {
    // A name in the note that no step read by itself: nothing tells what to look for.
    const recipe = recipeWith([
      source('contact', 'contact-source'),
      aiPrompt({ 'llm.prompt': '{{step.contact.email}} {{step.contact.note}}' }),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'contact-source': { email: ['email'], note: ['name', 'content'] },
    }));

    expect(result.changed).toBe(false);
    expect(result.recipe).toBe(recipe);
    expect(residualOutcomes(result)).toEqual(['verification_failed']);
    expect(stepsOf(result.recipe).some((s) => s.transform === 'pii-protect')).toBe(false);
  });

  it('keeps per-input-key source provenance for interpolated prompts', () => {
    const recipe = recipeWith([
      source('contact', 'contact-source'),
      aiPrompt({ 'llm.prompt': 'Contact {{step.contact}} now' }),
    ]);

    const result = applyAutoPiiProtection(recipe, classifierFrom({
      'contact-source': { email: ['email'], name: ['name'] },
    }));

    expect(result.trace.findings[0]?.sources).toEqual([
      {
        input_key: 'llm.prompt',
        ref: 'step.contact',
        profile: { email: ['email'], name: ['name'] },
      },
    ]);
  });
});
