import { describe, expect, it } from 'vitest';

import {
  PII_LIST_SEGMENT,
  deriveAutoPiiFieldInjections,
  isBeyondHiding,
  piiPlaceText,
  tracePiiFlow,
} from '@recued/contracts';
import type {
  PiiEgressFinding,
  PiiPathProfile,
  PiiSourceClassifier,
} from '@recued/contracts';

const classifierFrom = (
  profiles: Record<string, PiiPathProfile>,
): PiiSourceClassifier => (step) => {
  if (typeof step.ingredient === 'string' && profiles[step.ingredient]) {
    return profiles[step.ingredient];
  }
  if (typeof step.op === 'string' && profiles[step.op]) {
    return profiles[step.op];
  }
  return undefined;
};

const trace = (
  steps: unknown[],
  profiles: Record<string, PiiPathProfile> = {},
) => tracePiiFlow({ steps }, classifierFrom(profiles));

const finding = (
  t: ReturnType<typeof tracePiiFlow>,
  stepId: string,
): PiiEgressFinding => {
  const f = t.findings.find((candidate) => candidate.step_id === stepId);
  expect(f).toBeDefined();
  return f as PiiEgressFinding;
};

const uncoveredOf = (f: PiiEgressFinding) =>
  f.uncovered
    .map((u) => ({
      input_key: u.input_key,
      path: u.path,
      kinds: [...u.kinds],
    }))
    .sort((a, b) => `${a.input_key}:${a.path}`.localeCompare(`${b.input_key}:${b.path}`));

const pathsOf = (f: PiiEgressFinding) => uncoveredOf(f).map((u) => u.path);

const tag = (path: string, kind: string) => ({ path, kind });

describe('tracePiiFlow', () => {
  it('keeps PII in deciding series evidence and distance matches tainted through nested reads', () => {
    for (const transform of ['held', 'transitions', 'window_change', 'baseline', 'trend', 'within_distance']) {
      const steps = [{ id: 'source', ingredient: 'contact-source' },
        { id: 'series', transform, rows: '{{step.source}}', place: { latitude: 1, longitude: 2 } },
        { id: 'ai', ingredient: 'core-ai-classify', input: { 'llm.data': '{{step.series.evidence.0.email}}' } }];
      expect(finding(trace(steps, { 'contact-source': { '[].email': ['email'] } }), 'ai').verdict).toBe('pii_reaches_llm');
      expect(finding(trace(steps, { 'contact-source': {} }), 'ai').verdict).toBe('clean');
    }
  });
  it('trusts malformed recipes and steps without ids', () => {
    for (const input of [
      null,
      [],
      { steps: 'x' },
      { steps: [{ ingredient: 'contacts' }] },
      { steps: [null, []] },
    ]) {
      expect(tracePiiFlow(input, classifierFrom({
        contacts: { email: ['email'] },
      }))).toEqual({
        findings: [],
        untraced_steps: [],
        pii_untraced: false,
      });
    }
  });

  it('tells the classifier what a step is given, in every shape a step is written in', () => {
    const asked: unknown[] = [];
    tracePiiFlow({
      trigger_steps: [{ id: 'due', op: 'core.watch.time', args: { cron: '0 8 * * *' } }],
      prefetch_steps: [{ id: 'before', op: 'core.work-entity.list', args: { kind: 'asset' } }],
      steps: [
        { id: 'read', ingredient: 'work-entity-list', input: { kind: '{{config.kind}}' } },
        { id: 'each', foreach: '{{step.read.entities}}', op: 'core.work-entity.get', args: { kind: 'task', id: '{{item.id}}' } },
        { id: 'said', op: 'core.ai.summarize', args: { 'llm.data': 'x' } },
        { id: 'bare', ingredient: 'shared-list' },
      ],
    }, ({ ingredient, op, input }) => { asked.push([ingredient ?? op, input]); return undefined; });
    expect(asked).toEqual([
      ['time-watcher', { cron: '0 8 * * *' }],
      ['work-entity-list', { kind: 'asset' }],
      ['work-entity-list', { kind: '{{config.kind}}' }],
      ['work-entity-get', { kind: 'task', id: '{{item.id}}' }],
      ['core-ai-summarize', { 'llm.data': 'x' }],
      ['shared-list', {}],
    ]);
  });

  it('reports a classified source field reaching llm.data directly', () => {
    const t = trace([
      { id: 'contact', ingredient: 'contact-source' },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.contact}}' } },
    ], {
      'contact-source': { email: ['email'] },
    });

    const f = finding(t, 'ai');
    expect(f.verdict).toBe('pii_reaches_llm');
    expect(uncoveredOf(f)).toEqual([
      { input_key: 'llm.data', path: 'email', kinds: ['email'] },
    ]);
  });

  it('§5 — a core-ai-* step is an LLM egress point too (PII tracing parity)', () => {
    // core-ai-classify reaches the LLM exactly like ai-classify, so PII flowing
    // into it must surface the same egress finding (not be silently untraced).
    const t = trace([
      { id: 'contact', ingredient: 'contact-source' },
      { id: 'ai', ingredient: 'core-ai-classify', input: { 'llm.data': '{{step.contact}}' } },
    ], {
      'contact-source': { email: ['email'] },
    });

    const f = finding(t, 'ai');
    expect(f.verdict).toBe('pii_reaches_llm');
    expect(uncoveredOf(f)).toEqual([
      { input_key: 'llm.data', path: 'email', kinds: ['email'] },
    ]);
  });

  it('applies curated AI output profiles only to downstream model consumers', () => {
    const steps = [
      {
        id: 'summary',
        ingredient: 'ai-summarize',
        input: { 'llm.data': { file_ref: 'ref-owner-authorized' } },
      },
      {
        id: 'draft_uncovered',
        ingredient: 'ai-generate',
        input: { 'llm.data': { summary: '{{step.summary.summary}}' } },
      },
      {
        id: 'draft_declared',
        ingredient: 'ai-generate',
        input: {
          'llm.data': { summary: '{{step.summary.summary}}' },
          'llm.pii_fields': { summary: 'content' },
        },
      },
    ];
    const t = trace(steps, {
      'ai-summarize': { summary: ['content'] },
    });

    expect(finding(t, 'summary')).toMatchObject({ verdict: 'clean', kinds: [] });
    expect(finding(t, 'draft_uncovered')).toMatchObject({
      verdict: 'content_reaches_llm',
      uncovered: [{ input_key: 'llm.data', path: 'summary', kinds: ['content'] }],
    });
    expect(finding(t, 'draft_declared').verdict).toBe('protected_declared');
  });

  it('preserves filter sort and slice output profiles', () => {
    const listEmail = `${PII_LIST_SEGMENT}.email`;
    const t = trace([
      { id: 'contacts', ingredient: 'contact-list' },
      { id: 'filtered', transform: 'filter', array: '{{step.contacts}}' },
      { id: 'sorted', transform: 'sort', array: '{{step.contacts}}' },
      { id: 'sliced', transform: 'slice', array: '{{step.contacts}}' },
      { id: 'ai_filtered', ingredient: 'ai-classify', input: { 'llm.data': '{{step.filtered}}' } },
      { id: 'ai_sorted', ingredient: 'ai-classify', input: { 'llm.data': '{{step.sorted}}' } },
      { id: 'ai_sliced', ingredient: 'ai-classify', input: { 'llm.data': '{{step.sliced}}' } },
    ], {
      'contact-list': { [listEmail]: ['email'] },
    });

    expect(pathsOf(finding(t, 'ai_filtered'))).toEqual([listEmail]);
    expect(pathsOf(finding(t, 'ai_sorted'))).toEqual([listEmail]);
    expect(pathsOf(finding(t, 'ai_sliced'))).toEqual([listEmail]);
  });

  it('destroys count math and date_diff values', () => {
    const t = trace([
      { id: 'contact', ingredient: 'contact-source' },
      { id: 'counted', transform: 'count', array: '{{step.contact.email}}' },
      { id: 'scored', transform: 'math', expression: '{{step.contact.email}} * 2' },
      { id: 'aged', transform: 'date_diff', start: '{{step.contact.email}}', end: '{{step.contact.phone}}' },
      {
        id: 'ai',
        ingredient: 'ai-classify',
        input: {
          'llm.data': {
            counted: '{{step.counted}}',
            scored: '{{step.scored}}',
            aged: '{{step.aged}}',
          },
        },
      },
    ], {
      'contact-source': { email: ['email'], phone: ['phone'] },
    });

    expect(finding(t, 'ai').verdict).toBe('clean');
  });

  it('a value that is an address stays one through lowercase; a text made of it is a text with one in it', () => {
    const t = trace([
      { id: 'contact', ingredient: 'contact-source' },
      { id: 'lowered', transform: 'lowercase', input: '{{step.contact.email}}' },
      { id: 'trimmed', transform: 'trim', input: '{{step.contact.email}}' },
      { id: 'rendered', transform: 'template', template: 'email={{step.contact.email}}' },
      { id: 'joined', transform: 'join', array: ['{{step.contact.email}}'] },
      { id: 'ai_interp', ingredient: 'ai-classify', input: { 'llm.data': 'x {{step.contact.email}}' } },
      { id: 'ai_lowered', ingredient: 'ai-classify', input: { 'llm.data': '{{step.lowered}}' } },
      { id: 'ai_trimmed', ingredient: 'ai-classify', input: { 'llm.data': '{{step.trimmed}}' } },
      { id: 'ai_rendered', ingredient: 'ai-classify', input: { 'llm.data': '{{step.rendered}}' } },
      { id: 'ai_joined', ingredient: 'ai-classify', input: { 'llm.data': '{{step.joined}}' } },
    ], {
      'contact-source': { email: ['email'] },
    });

    // The first is hidden whole. The second is looked through, or the AI would read one stand-in for a whole letter.
    for (const [id, kinds] of Object.entries({ ai_lowered: ['email'], ai_trimmed: ['email'],
      ai_interp: ['email', 'content'], ai_rendered: ['email', 'content'], ai_joined: ['email', 'content'] })) {
      expect(uncoveredOf(finding(t, id)), id).toEqual([{ input_key: 'llm.data', path: '', kinds }]);
    }
  });

  it('keeps the taint of the text date_from_text reads, in what it gives back', () => {
    // It returns the input's own words with the time taken out: a subject that
    // named a person still names them.
    const t = trace([
      { id: 'contact', ingredient: 'contact-source' },
      { id: 'when', transform: 'date_from_text', input: '{{step.contact.email}}' },
      { id: 'ai_text', ingredient: 'ai-classify', input: { 'llm.data': '{{step.when.text}}' } },
      { id: 'ai_whole', ingredient: 'ai-classify', input: { 'llm.data': '{{step.when}}' } },
    ], {
      'contact-source': { email: ['email'] },
    });

    for (const [id, path] of [['ai_text', ''], ['ai_whole', 'text']] as const) {
      expect(uncoveredOf(finding(t, id)), id).toEqual([{ input_key: 'llm.data', path, kinds: ['email'] }]);
    }
  });

  it('unions coalesce values without collapsing list element structure', () => {
    const listEmail = `${PII_LIST_SEGMENT}.email`;
    const t = trace([
      { id: 'contacts', ingredient: 'contact-list' },
      { id: 'coalesced', transform: 'coalesce', values: ['{{step.contacts}}', []] },
      { id: 'ai_list', ingredient: 'ai-classify', input: { 'llm.data': '{{step.coalesced}}' } },
      { id: 'ai_length', ingredient: 'ai-classify', input: { 'llm.data': '{{step.coalesced.length}}' } },
    ], {
      'contact-list': { [listEmail]: ['email'] },
    });

    expect(pathsOf(finding(t, 'ai_list'))).toEqual([listEmail]);
    expect(finding(t, 'ai_length').verdict).toBe('clean');
  });

  it('unions switch case templates as whole-value taint', () => {
    const t = trace([
      { id: 'contact', ingredient: 'contact-source' },
      {
        id: 'chosen',
        transform: 'switch',
        cases: {
          email: 'email={{step.contact.email}}',
          phone: 'phone={{step.contact.phone}}',
        },
      },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.chosen}}' } },
    ], {
      'contact-source': { email: ['email'], phone: ['phone'] },
    });

    expect(uncoveredOf(finding(t, 'ai'))).toEqual([
      { input_key: 'llm.data', path: '', kinds: ['email', 'phone', 'content'] },
    ]);
  });

  it('drops omitted fields, remaps renamed fields, and adds set fields', () => {
    const t = trace([
      { id: 'contact', ingredient: 'contact-source' },
      { id: 'omitted', transform: 'omit', source: '{{step.contact}}', fields: ['phone'] },
      { id: 'renamed', transform: 'rename', source: '{{step.contact}}', mapping: { email: 'primary_email' } },
      { id: 'set', transform: 'set', source: '{{step.contact}}', field: 'copy.email', value: '{{step.contact.email}}' },
      { id: 'ai_omit', ingredient: 'ai-classify', input: { 'llm.data': '{{step.omitted}}' } },
      { id: 'ai_rename', ingredient: 'ai-classify', input: { 'llm.data': '{{step.renamed}}' } },
      { id: 'ai_set', ingredient: 'ai-classify', input: { 'llm.data': '{{step.set}}' } },
    ], {
      'contact-source': { email: ['email'], name: ['name'], phone: ['phone'] },
    });

    expect(pathsOf(finding(t, 'ai_omit'))).toEqual(['email', 'name']);
    expect(pathsOf(finding(t, 'ai_rename'))).toEqual(['name', 'phone', 'primary_email']);
    // The run makes ONE field called `copy.email`, which neither a reference nor a tag can walk to: the dot in it is no step.
    expect(pathsOf(finding(t, 'ai_set'))).toEqual(['copy․email', 'email', 'name', 'phone']);
  });

  it('remaps prefixed object keys without laundering their classified values', () => {
    const t = trace([
      { id: 'response', ingredient: 'form-response-source' },
      {
        id: 'values',
        transform: 'prefix_keys',
        source: '{{step.response}}',
        prefix: 'response.',
      },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.values}}' } },
    ], {
      'form-response-source': { email: ['email'], full_name: ['name'] },
    });

    expect(pathsOf(finding(t, 'ai'))).toEqual(['response․email', 'response․full_name']);
    expect(t.untraced_steps).toEqual([]);
  });

  it('fails PII tracing closed when prefix_keys uses a dynamic prefix', () => {
    const t = trace([
      { id: 'response', ingredient: 'form-response-source' },
      {
        id: 'values',
        transform: 'prefix_keys',
        source: '{{step.response}}',
        prefix: '{{config.prefix}}',
      },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.values}}' } },
    ], {
      'form-response-source': { email: ['email'] },
    });

    expect(finding(t, 'ai').verdict).toBe('pii_untraced');
    expect(t.untraced_steps).toEqual([{
      step_id: 'values',
      reason: "prefix_keys 'prefix' is not a static non-empty string",
    }]);
  });

  it('maps expression object projections through only projected refs', () => {
    const t = trace([
      { id: 'contacts', ingredient: 'contact-list' },
      {
        id: 'projected',
        transform: 'map',
        array: '{{step.contacts}}',
        expression: {
          contact: '{{item.email}}',
          display: '{{item.first}} {{item.last}}',
        },
      },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.projected}}' } },
    ], {
      'contact-list': {
        [`${PII_LIST_SEGMENT}.email`]: ['email'],
        [`${PII_LIST_SEGMENT}.first`]: ['name'],
        [`${PII_LIST_SEGMENT}.last`]: ['name'],
        [`${PII_LIST_SEGMENT}.unused`]: ['phone'],
      },
    });

    expect(uncoveredOf(finding(t, 'ai'))).toEqual([
      { input_key: 'llm.data', path: `${PII_LIST_SEGMENT}.contact`, kinds: ['email'] },
      { input_key: 'llm.data', path: `${PII_LIST_SEGMENT}.display`, kinds: ['name', 'content'] },
    ]);
  });

  it('a sum keeps what is written in digits, and nothing of a name', () => {
    const t = trace([
      { id: 'rows', ingredient: 'row-list' },
      { id: 'math', transform: 'map', array: '{{step.rows}}', expression: '{{item.a}} * {{item.b}} / 100' },
      { id: 'name_join', transform: 'map', array: '{{step.rows}}', expression: '{{item.first}}-{{item.last}}' },
      { id: 'ai_math', ingredient: 'ai-classify', input: { 'llm.data': '{{step.math}}' } },
      { id: 'ai_name_join', ingredient: 'ai-classify', input: { 'llm.data': '{{step.name_join}}' } },
    ], {
      'row-list': {
        [`${PII_LIST_SEGMENT}.a`]: ['external_id'],
        [`${PII_LIST_SEGMENT}.b`]: ['account_id'],
        [`${PII_LIST_SEGMENT}.first`]: ['name'],
        [`${PII_LIST_SEGMENT}.last`]: ['name'],
      },
    });

    // `{{item.phone}} * 1` is the phone. A name counts as 0.
    expect(uncoveredOf(finding(t, 'ai_math'))).toEqual([{ input_key: 'llm.data', path: PII_LIST_SEGMENT, kinds: ['external_id', 'account_id'] }]);
    expect(finding(t, 'ai_name_join').verdict).toBe('clean');
  });

  it('preserves generic interpolation with an operator outside map expression context', () => {
    const t = trace([
      { id: 'x', ingredient: 'contact-source' },
      {
        id: 'ai',
        ingredient: 'ai-classify',
        input: { 'llm.data': '{{step.x.first_name}}-{{step.x.last_name}}' },
      },
    ], {
      'contact-source': { first_name: ['name'], last_name: ['name'] },
    });

    expect(uncoveredOf(finding(t, 'ai'))).toEqual([
      { input_key: 'llm.data', path: '{unseen}', kinds: ['name', 'content'] },
    ]);
  });

  // The look through a text takes a name and what stands right beside it for one longer word, and passes over both.
  it.each([
    ['From {{step.who.name}}, today', ['']],
    ['({{step.who.name}})', ['']],
    ['{{step.who.name}}. Thanks', ['']],
    ['From:\n{{step.who.name}}\nto us', ['']],
    ['{{step.who.name}} {{step.who.email}}', ['']],
    ['你好{{step.who.name}}', ['']],
    ['See https://example.com/who?e={{step.who.email}}', ['']],
    // A script without spaces between words: the next one is no part of the name.
    ['{{step.who.name}}您好', ['']],
    ['{{step.who.name}}s', ['{unseen}']],
    ['_{{step.who.name}}_', ['{unseen}']],
    ['@{{step.who.name}}', ['{unseen}']],
    ['tag-{{step.who.name}}', ['{unseen}']],
    ['{{step.who.name}}.csv', ['{unseen}']],
    ['{{step.who.name}}{{step.who.email}}', ['{unseen}']],
    ['{{step.who.name}}.{{step.who.email}}', ['{unseen}']],
    // A web address goes on to the first space, and a name has one.
    ['See https://example.com/who/{{step.who.name}}', ['{unseen}']],
    // Of a text with names in it, only the one at its edge.
    ['{{step.who.note}}x', ['', '{unseen}']],
    // An id may be digits alone, and no number is looked for in a text.
    ['No. {{step.who.id}}', ['', '{unseen}']],
  ])('%j: a name is found in it, or is said to be passed over', (text, paths) => {
    const t = trace([{ id: 'who', ingredient: 'contact-source' }, { id: 'made', transform: 'template', template: text },
      { id: 'ai', ingredient: 'ai-prompt', input: { 'llm.prompt': '{{step.made}}' } }], {
      'contact-source': { name: ['name'], email: ['email'], id: ['external_id'], note: ['name', 'content'] },
    });
    expect(pathsOf(finding(t, 'ai'))).toEqual(paths);
    expect(finding(t, 'ai').uncovered.map((u) => isBeyondHiding(u.path))).toEqual(finding(t, 'ai').uncovered.map((u) => u.path !== ''));
  });

  it.each([
    ['a list joined with a space', { transform: 'join', array: ['{{step.who.name}}', 'x'], separator: ' ' }, ['']],
    ['a list joined with nothing', { transform: 'join', array: ['{{step.who.name}}', 'x'], separator: '' }, ['{unseen}']],
    ['a list joined with a dash', { transform: 'join', array: ['{{step.who.name}}', 'x'], separator: '-' }, ['{unseen}']],
    ['pieces put together, a space among them', { transform: 'concat', values: ['Dear ', '{{step.who.name}}', ', hello'] }, ['']],
    ['pieces put together', { transform: 'concat', values: ['{{step.who.name}}', 'x'] }, ['{unseen}']],
    ['a list from elsewhere put together', { transform: 'concat', values: '{{step.who}}' }, ['{unseen}']],
    ['two fields of each entry', { transform: 'map', array: ['{{step.who}}'], expression: { $concat: { parts: ['{{item.name}}', '{{item.email}}'], separator: ' ' } } }, ['']],
    ['the same with nothing between', { transform: 'map', array: ['{{step.who}}'], expression: { $concat: { parts: ['{{item.name}}', '{{item.email}}'] } } }, ['{unseen}']],
    ['a table as text', { transform: 'to_csv', array: ['{{step.who}}'] }, ['']],
    ['a text with a word replaced by another', { transform: 'replace', input: 'for {{step.who.name}}', pattern: 'for', replacement: ' to ' }, ['']],
    ['a text with a sign taken out', { transform: 'replace', input: '{{step.who.name}}|x', pattern: '|' }, ['', '{unseen}']],
    ['the lines of a text', { transform: 'split', input: 'for {{step.who.name}}', delimiter: '\n' }, ['']],
    ['the words of a text', { transform: 'split', input: 'for {{step.who.name}}', delimiter: ' ' }, ['', '{unseen}']],
    ['a text cut where only the run knows', { transform: 'split', input: 'for {{step.who.name}}', delimiter: '{{step.who.sign}}' }, ['', '{unseen}']],
    ['a text cut short', { transform: 'truncate', input: 'for {{step.who.name}}', max_length: 9 }, ['', '{unseen}']],
    ['the fields of a text', { transform: 'json_parse', input: '{"{{step.who.name}}": 1}' }, ['', '{unseen}']],
    ['a field called by a sender', { transform: 'group_by', array: ['{{step.who}}'], field: 'name' }, ['', '{unseen}']],
  ])('%s', (_what, step, paths) => {
    const t = trace([{ id: 'who', ingredient: 'contact-source' }, { id: 'made', ...step },
      { id: 'ai', ingredient: 'ai-prompt', input: { 'llm.prompt': 'Look: {{step.made}}' } }], {
      'contact-source': { name: ['name'], email: ['email'] },
    });
    expect(pathsOf(finding(t, 'ai'))).toEqual(paths);
  });

  it('a name that names a field is found in a text of it, and nowhere else', () => {
    const t = trace([{ id: 'mails', ingredient: 'mail-list' }, { id: 'by', transform: 'group_by', array: '{{step.mails}}', field: 'from' },
      { id: 'text', transform: 'json_stringify', input: '{{step.by}}' },
      { id: 'as_is', ingredient: 'ai-prompt', input: { 'llm.prompt': '{{step.by}}' } }, { id: 'in_text', ingredient: 'ai-prompt', input: { 'llm.prompt': '{{step.text}}' } }],
    { 'mail-list': { '[].from': ['email'] } });
    expect(pathsOf(finding(t, 'as_is'))).toEqual(['{}.[].from', '{key}']);
    expect(pathsOf(finding(t, 'in_text'))).toEqual(['']);
    expect(['{}.[].from', '{key}', 'a.{key}', 'a.{unseen}', ''].map(isBeyondHiding)).toEqual([false, true, true, true, false]);
    // What a message calls a place: the text itself, and a field by the name it has.
    expect(['lines.[].{unseen}', '{unseen}', 'copy\u2024email', 'who.name'].map(piiPlaceText)).toEqual(['lines.[]', '', 'copy.email', 'who.name']);
  });

  it('a name that only the run knows can be a person: said where a setting writes one', () => {
    const named = (step: Record<string, unknown>) => pathsOf(finding(trace([{ id: 'who', ingredient: 'contact-source' }, { id: 'made', ...step },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.made}}' } }], { 'contact-source': { name: ['name'] } }), 'ai'));
    const rows = [{ size: 1 }], name = '{{step.who.name}}';
    expect(named({ transform: 'map', array: rows, expression: '{{item.size}}', output_field: name })).toEqual(['[].{key}']);
    expect(named({ transform: 'map', array: rows, apply: 'round', field: 'size', output_field: `of ${name}` })).toEqual(['[].{key}']);
    expect(named({ transform: 'group_by', array: rows, field: 'size', group_as: name, aggregate: { n: { operator: 'count' } } })).toEqual(['[].{key}']);
    expect(named({ transform: 'set', source: { size: 1 }, field: name, value: 'x' })).toEqual(['{key}']);
    expect(named({ transform: 'rename', source: { size: 1 }, mapping: { size: name } })).toEqual(['{key}']);
    // The words of a date's format that stand for no part of it are printed as they are.
    expect(named({ transform: 'date_format', date: '2026-12-20', format: `${name}, YYYY` })).toEqual(['']);
  });

  it('a row that is a list becomes a thing with the field a map adds: its places have names then', () => {
    const t = trace([{ id: 'lists', ingredient: 'list-source' }, { id: 'made', transform: 'map', array: '{{step.lists}}', expression: 'x', output_field: 'more' },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.made}}' } }], { 'list-source': { '[].[].email': ['email'] } });
    expect(pathsOf(finding(t, 'ai'))).toEqual(['[].{}.email']);
  });

  it('flatten opens a list in the list, and leaves a thing there as it is, one with a number for a name too', () => {
    const t = trace([{ id: 'who', ingredient: 'contact-source' }, { id: 'made', transform: 'flatten', array: [['{{step.who.name}}'], { 0: '{{step.who.name}}' }] },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.made}}' } }], { 'contact-source': { name: ['name'] } });
    expect(pathsOf(finding(t, 'ai'))).toEqual(['[]', '[].{}']);
    // How deep it goes may be a setting: then the name can stand at each of these.
    const deep = trace([{ id: 'who', ingredient: 'contact-source' }, { id: 'made', transform: 'flatten', array: [[['{{step.who.name}}']]], depth: '{{config.depth}}' },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.made}}' } }], { 'contact-source': { name: ['name'] } });
    expect([...pathsOf(finding(deep, 'ai'))].sort()).toEqual(['[]', '[].0', '[].0.0']);
  });

  it('two lists compared: a person of either stands in its rows, its pairs, and in the choices it hands on to be saved', () => {
    const made = (source: Record<string, unknown>) => trace([{ id: 'who', ingredient: 'contact-list' }, { id: 'made', transform: 'reconcile_rows', array: [], with: [], keys: ['shop'], value_field: 'total', decisions_field: 'notes', ...source },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.made}}' } }], { 'contact-list': { '[].name': ['name'], '[].notes': ['content'] } });
    const pair = (side: string) => ['decided', 'pairs', 'pending'].flatMap((list) => [`${list}.[].${side}.name`, `${list}.[].${side}.notes`]);
    const undo = ['decided', 'pairs', 'pending'].map((list) => `${list}.[].undo`);
    expect([...new Set(pathsOf(finding(made({ array: '{{step.who}}' }), 'ai')))].filter((path) => !path.includes('{')).sort())
      .toEqual([...pair('left'), ...undo, 'missing.[].name', 'missing.[].notes', 'rows.[].name', 'rows.[].notes'].sort());
    expect([...pathsOf(finding(made({ with: '{{step.who}}' }), 'ai'))].sort()).toEqual([...pair('right'), 'rows.[].name', 'rows.[].notes'].sort());
  });

  it('what a step that wakes a workflow has read goes on into the run', () => {
    const recipe = { trigger_steps: [{ id: 'new', ingredient: 'mail-list' }], steps: [
      { id: 'ai', ingredient: 'ai-prompt', input: { 'llm.prompt': '{{trigger.new.0.from}}' } }, { id: 'all', ingredient: 'ai-classify', input: { 'llm.data': '{{trigger}}' } },
      { id: 'own', ingredient: 'mail-list' }, { id: 'after', ingredient: 'ai-classify', input: { 'llm.data': '{{trigger}}' } }] };
    const t = tracePiiFlow(recipe, classifierFrom({ 'mail-list': { '[].from': ['email'] } }));
    expect(pathsOf(finding(t, 'ai'))).toEqual(['']);
    expect(pathsOf(finding(t, 'all'))).toEqual(['new.[].from']);
    // `{{trigger}}` is those steps, and not the ones of the run itself.
    expect(pathsOf(finding(t, 'after'))).toEqual(['new.[].from']);
  });

  it('what a page shows keeps its places: a table, a card, a checklist', () => {
    const shown = (step: Record<string, unknown>) => pathsOf(finding(trace([{ id: 'who', ingredient: 'contact-source' }, { id: 'made', ...step },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.made}}' } }], { 'contact-source': { name: ['name'], email: ['email'] } }), 'ai'));
    expect(shown({ transform: 'to_table', array: ['{{step.who}}'], columns: [{ field: 'name', label: 'Of {{step.who.name}}' }] })).toEqual(['columns.0.label', 'rows.0.email', 'rows.0.name']);
    expect(shown({ transform: 'to_summary', fields: [{ label: 'From', value: '{{step.who.name}}' }] })).toEqual(['fields.0.value']);
    // The condition itself is not shown.
    expect(shown({ transform: 'to_checklist', title: 'Look', items: [{ label: 'Mail', issue: '{{step.who.email}} is_empty', detail_ok: 'to {{step.who.email}}',
      action: { label: 'Write', to: '{{step.who.email}}' } }] })).toEqual(['items.[].actions.[].to', 'items.[].detail']);
  });

  it('keeps map item profiles while date_diff destroys the derived output_field', () => {
    const t = trace([
      { id: 'contacts', ingredient: 'contact-list' },
      {
        id: 'mapped',
        transform: 'map',
        array: '{{step.contacts}}',
        field: 'dob',
        apply: 'date_diff',
        output_field: 'age',
      },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.mapped}}' } },
    ], {
      'contact-list': {
        [`${PII_LIST_SEGMENT}.dob`]: ['content'],
        [`${PII_LIST_SEGMENT}.profile.email`]: ['email'],
      },
    });

    expect(pathsOf(finding(t, 'ai'))).toEqual([
      `${PII_LIST_SEGMENT}.dob`,
      `${PII_LIST_SEGMENT}.profile.email`,
    ]);
    expect(pathsOf(finding(t, 'ai'))).not.toContain(`${PII_LIST_SEGMENT}.age`);
  });

  it('group_by keeps the value it goes by, and without aggregate every row under it', () => {
    const t = trace([
      { id: 'contacts', ingredient: 'contact-list' },
      {
        id: 'grouped',
        transform: 'group_by',
        array: '{{step.contacts}}',
        field: 'email',
        aggregate: { count: { operator: 'count' }, latest: { operator: 'last', field: 'account' } },
      },
      { id: 'by_sender', transform: 'group_by', array: '{{step.contacts}}', field: 'email' },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.grouped}}' } },
      { id: 'ai_by_sender', ingredient: 'ai-classify', input: { 'llm.data': '{{step.by_sender}}' } },
      { id: 'ai_one', ingredient: 'ai-classify', input: { 'llm.data': '{{step.by_sender.someone.0.account}}' } },
    ], {
      'contact-list': {
        [`${PII_LIST_SEGMENT}.email`]: ['email'],
        [`${PII_LIST_SEGMENT}.account`]: ['account_id'],
      },
    });

    expect(uncoveredOf(finding(t, 'ai'))).toEqual([
      { input_key: 'llm.data', path: `${PII_LIST_SEGMENT}.email`, kinds: ['email'] },
      { input_key: 'llm.data', path: `${PII_LIST_SEGMENT}.latest`, kinds: ['account_id'] },
    ]);
    // An object, its keys the addresses themselves.
    expect(uncoveredOf(finding(t, 'ai_by_sender'))).toEqual([
      { input_key: 'llm.data', path: '{}.[].account', kinds: ['account_id'] },
      { input_key: 'llm.data', path: '{}.[].email', kinds: ['email'] },
      { input_key: 'llm.data', path: '{key}', kinds: ['email'] },
    ]);
    expect(uncoveredOf(finding(t, 'ai_one'))).toEqual([{ input_key: 'llm.data', path: '', kinds: ['account_id'] }]);
  });

  it('honors list-boundary reads, item picks, and pluck rewrapping', () => {
    const listEmail = `${PII_LIST_SEGMENT}.email`;
    const t = trace([
      { id: 'x', ingredient: 'contact-list' },
      { id: 'mapped', transform: 'map', array: '{{step.x}}', expression: { email: '{{item.email}}' } },
      { id: 'found', transform: 'find', array: '{{step.x}}' },
      { id: 'min', transform: 'min_by', array: '{{step.x}}' },
      { id: 'max', transform: 'max_by', array: '{{step.x}}' },
      { id: 'emails', transform: 'pluck', array: '{{step.x}}', field: 'email' },
      { id: 'ai_bad_ref', ingredient: 'ai-classify', input: { 'llm.data': '{{step.x.email}}' } },
      { id: 'ai_index_ref', ingredient: 'ai-classify', input: { 'llm.data': '{{step.x.0.email}}' } },
      { id: 'ai_mapped', ingredient: 'ai-classify', input: { 'llm.data': '{{step.mapped}}' } },
      { id: 'ai_found', ingredient: 'ai-classify', input: { 'llm.data': '{{step.found}}' } },
      { id: 'ai_min', ingredient: 'ai-classify', input: { 'llm.data': '{{step.min}}' } },
      { id: 'ai_max', ingredient: 'ai-classify', input: { 'llm.data': '{{step.max}}' } },
      { id: 'ai_pluck', ingredient: 'ai-classify', input: { 'llm.data': '{{step.emails}}' } },
    ], {
      'contact-list': { [listEmail]: ['email'] },
    });

    expect(finding(t, 'ai_bad_ref').verdict).toBe('clean');
    expect(pathsOf(finding(t, 'ai_index_ref'))).toEqual(['']);
    expect(pathsOf(finding(t, 'ai_mapped'))).toEqual([listEmail]);
    expect(pathsOf(finding(t, 'ai_found'))).toEqual(['email']);
    expect(pathsOf(finding(t, 'ai_min'))).toEqual(['email']);
    expect(pathsOf(finding(t, 'ai_max'))).toEqual(['email']);
    expect(pathsOf(finding(t, 'ai_pluck'))).toEqual([PII_LIST_SEGMENT]);
  });

  it('models pii-protect full, partial, omitted, dynamic, and content tags', () => {
    const t = trace([
      { id: 'contact', ingredient: 'contact-source' },
      {
        id: 'full',
        transform: 'pii-protect',
        data: '{{step.contact}}',
        fields: [tag('email', 'email'), tag('name', 'name'), tag('phone', 'phone')],
      },
      {
        id: 'partial',
        transform: 'pii-protect',
        data: '{{step.contact}}',
        fields: [tag('email', 'email')],
      },
      { id: 'omitted', transform: 'pii-protect', data: '{{step.contact}}' },
      { id: 'dynamic', transform: 'pii-protect', data: '{{step.contact}}', fields: '{{step.tags}}' },
      { id: 'note', ingredient: 'note-source' },
      { id: 'content_only', transform: 'pii-protect', data: '{{step.note}}', fields: [tag('note', 'content')] },
      {
        id: 'content_seeded',
        transform: 'pii-protect',
        data: '{{step.note}}',
        fields: [tag('email', 'email'), tag('note', 'content')],
      },
      { id: 'ai_full', ingredient: 'ai-classify', input: { 'llm.data': '{{step.full.aliased}}' } },
      { id: 'ai_partial', ingredient: 'ai-classify', input: { 'llm.data': '{{step.partial.aliased}}' } },
      { id: 'ai_omitted', ingredient: 'ai-classify', input: { 'llm.data': '{{step.omitted.aliased}}' } },
      { id: 'ai_dynamic', ingredient: 'ai-classify', input: { 'llm.data': '{{step.dynamic.aliased}}' } },
      { id: 'ai_content_only', ingredient: 'ai-classify', input: { 'llm.data': '{{step.content_only.aliased}}' } },
      { id: 'ai_content_seeded', ingredient: 'ai-classify', input: { 'llm.data': '{{step.content_seeded.aliased}}' } },
    ], {
      'contact-source': { email: ['email'], name: ['name'], phone: ['phone'] },
      'note-source': { email: ['email'], note: ['email'] },
    });

    expect(finding(t, 'ai_full').verdict).toBe('protected_alias');

    const partial = finding(t, 'ai_partial');
    expect(partial.verdict).toBe('pii_reaches_llm');
    expect(partial.kinds).toEqual(['alias:email', 'name', 'phone']);
    expect(pathsOf(partial)).toEqual(['name', 'phone']);

    expect(finding(t, 'ai_omitted').verdict).toBe('pii_reaches_llm');

    const dynamic = finding(t, 'ai_dynamic');
    expect(dynamic.verdict).toBe('pii_reaches_llm');
    expect(dynamic.untraced).toBe(true);
    expect(t.untraced_steps).toContainEqual({
      step_id: 'dynamic',
      reason: "pii-protect 'fields' is not a static tag array",
    });

    // A `content` tag finds an address by its look; the one beside it has no tag.
    expect(finding(t, 'ai_content_only').verdict).toBe('pii_reaches_llm');
    expect(pathsOf(finding(t, 'ai_content_only'))).toEqual(['email']);
    expect(finding(t, 'ai_content_seeded').verdict).toBe('protected_alias');
  });

  it('models pii-restore as reintroducing original kinds under restored paths', () => {
    const t = trace([
      { id: 'contact', ingredient: 'contact-source' },
      {
        id: 'protected',
        transform: 'pii-protect',
        data: '{{step.contact}}',
        fields: [tag('email', 'email')],
      },
      {
        id: 'restored',
        transform: 'pii-restore',
        data: '{{step.protected.aliased}}',
        ledger_handle: '{{step.protected.ledger_handle}}',
      },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.restored}}' } },
    ], {
      'contact-source': { email: ['email'] },
    });

    expect(uncoveredOf(finding(t, 'ai'))).toEqual([
      { input_key: 'llm.data', path: 'restored', kinds: ['email', 'content'] },
      { input_key: 'llm.data', path: 'restored.email', kinds: ['email'] },
    ]);
  });

  it('models hash_replace bare fields, ineffective path forms, mappings, and hash_restore', () => {
    const t = trace([
      { id: 'contact', ingredient: 'nested-contact' },
      { id: 'hash_bare', transform: 'hash_replace', data: '{{step.contact}}', fields: ['email'] },
      { id: 'hash_path', transform: 'hash_replace', data: '{{step.contact}}', fields: ['contact.email', 'contacts[].email'] },
      { id: 'restored', transform: 'hash_restore', data: '{{step.hash_bare.data}}' },
      { id: 'ai_bare', ingredient: 'ai-classify', input: { 'llm.data': '{{step.hash_bare.data}}' } },
      { id: 'ai_path', ingredient: 'ai-classify', input: { 'llm.data': '{{step.hash_path.data}}' } },
      { id: 'ai_mapping', ingredient: 'ai-classify', input: { 'llm.data': '{{step.hash_bare.mapping}}' } },
      { id: 'ai_restored', ingredient: 'ai-classify', input: { 'llm.data': '{{step.restored}}' } },
    ], {
      'nested-contact': {
        'contact.email': ['email'],
        'contact.name': ['name'],
        [`contacts.${PII_LIST_SEGMENT}.email`]: ['email'],
      },
    });

    expect(finding(t, 'ai_bare').kinds).toEqual(['alias:email', 'name']);
    expect(pathsOf(finding(t, 'ai_bare'))).toEqual(['contact.name']);
    expect(pathsOf(finding(t, 'ai_path'))).toEqual([
      'contact.email',
      'contact.name',
      `contacts.${PII_LIST_SEGMENT}.email`,
    ]);
    expect(uncoveredOf(finding(t, 'ai_mapping'))).toEqual([
      { input_key: 'llm.data', path: '', kinds: ['email', 'name', 'content'] },
    ]);
    // The data itself, with nothing around it.
    expect(pathsOf(finding(t, 'ai_restored'))).toEqual([
      'contact.email',
      'contact.name',
      `contacts.${PII_LIST_SEGMENT}.email`,
    ]);
  });

  it('credits legacy bare pii_fields at any depth and rejects path-form entries', () => {
    const profiles: Record<string, PiiPathProfile> = {
      'contact-list': {
        [`${PII_LIST_SEGMENT}.email`]: ['email'],
        [`${PII_LIST_SEGMENT}.profile.phone`]: ['phone'],
      },
    };

    const covered = trace([
      { id: 'contacts', ingredient: 'contact-list' },
      {
        id: 'ai',
        ingredient: 'ai-classify',
        pii_fields: ['email', 'phone'],
        input: { 'llm.data': '{{step.contacts}}' },
      },
    ], profiles);
    expect(finding(covered, 'ai').verdict).toBe('protected_declared');

    const leaking = trace([
      { id: 'contacts', ingredient: 'contact-list' },
      {
        id: 'ai',
        ingredient: 'ai-classify',
        pii_fields: [`${PII_LIST_SEGMENT}.email`, 'profile.phone'],
        input: { 'llm.data': '{{step.contacts}}' },
      },
    ], profiles);
    expect(finding(leaking, 'ai').verdict).toBe('pii_reaches_llm');
  });

  // A legacy entry over free text is credited as cover, but the step-level hash
  // hides nothing inside text: the validator warns from `legacy_content`.
  it('records the free-text paths a legacy bare-name entry names', () => {
    const profiles: Record<string, PiiPathProfile> = {
      'mail-source': { subject: ['content'], from: ['email'] },
      'mail-list': { [`${PII_LIST_SEGMENT}.subject`]: ['content'], [`${PII_LIST_SEGMENT}.from`]: ['email'] },
    };
    const t = trace([
      { id: 'mail', ingredient: 'mail-source' },
      { id: 'mails', ingredient: 'mail-list' },
      {
        id: 'ai',
        ingredient: 'ai-classify',
        pii_fields: ['subject', 'from'],
        input: { 'llm.data': '{{step.mail}}' },
      },
      {
        // ⛔ The dispatch hashes before the AI executor, so a `content` tag on the
        // same path only ever sees the token: recorded all the same.
        id: 'ai_tagged',
        ingredient: 'ai-classify',
        pii_fields: ['subject'],
        input: { 'llm.data': '{{step.mail}}', 'llm.pii_fields': { subject: 'content', from: 'email' } },
      },
      {
        id: 'ai_batch',
        ingredient: 'ai-classify',
        pii_fields: ['subject', 'from'],
        input: { 'llm.data': '{{step.mails}}', 'llm.id_field': 'message_id' },
      },
    ], profiles);

    expect(finding(t, 'ai').verdict).toBe('protected_declared');
    expect(finding(t, 'ai').legacy_content).toEqual([
      { input_key: 'llm.data', path: 'subject', entry: 'subject' },
    ]);
    expect(finding(t, 'ai_tagged').legacy_content).toEqual([
      { input_key: 'llm.data', path: 'subject', entry: 'subject' },
    ]);
    expect(finding(t, 'ai_batch').legacy_content).toEqual([
      { input_key: 'llm.data', path: `${PII_LIST_SEGMENT}.subject`, entry: 'subject' },
    ]);
  });

  // The hash replaces everything under a named key, so any key along a path covers it:
  // a list the classifier profiles as a plain path (mail `to`), a list path, and an
  // ancestor. ⛔ It used to credit the LAST key only, for a walk that left a list in clear.
  it('credits any named key along the path — the list, its items, an ancestor — for pii_fields and hash_replace alike', () => {
    const profiles: Record<string, PiiPathProfile> = {
      'mail-source': { from: ['email'], to: ['email'], 'contact.email': ['email'], [`cc.${PII_LIST_SEGMENT}`]: ['email'], 'thread.subject': ['content'] },
    };
    const t = trace([
      { id: 'mail', ingredient: 'mail-source' },
      {
        id: 'ai',
        ingredient: 'ai-classify',
        pii_fields: ['to', 'cc', 'contact', 'thread'],
        input: { 'llm.data': '{{step.mail}}' },
      },
      { id: 'hashed', transform: 'hash_replace', data: '{{step.mail}}', fields: ['to', 'cc', 'contact', 'thread'] },
      { id: 'ai_hashed', ingredient: 'ai-classify', input: { 'llm.data': '{{step.hashed.data}}' } },
    ], profiles);

    expect(uncoveredOf(finding(t, 'ai'))).toEqual([{ input_key: 'llm.data', path: 'from', kinds: ['email'] }]);
    expect(finding(t, 'ai').legacy_content).toEqual([
      { input_key: 'llm.data', path: 'thread.subject', entry: 'thread' },
    ]);
    expect(uncoveredOf(finding(t, 'ai_hashed'))).toEqual([{ input_key: 'llm.data', path: 'from', kinds: ['email'] }]);
  });

  it('records nothing when the entries name identifiers, or nothing names the text', () => {
    const profiles: Record<string, PiiPathProfile> = { 'mail-source': { subject: ['content'], from: ['email'] } };
    const t = trace([
      { id: 'mail', ingredient: 'mail-source' },
      { id: 'ai_identifier', ingredient: 'ai-classify', pii_fields: ['from'], input: { 'llm.data': '{{step.mail}}' } },
      { id: 'ai_none', ingredient: 'ai-classify', input: { 'llm.data': '{{step.mail}}' } },
    ], profiles);

    expect(finding(t, 'ai_identifier').legacy_content).toEqual([]);
    expect(finding(t, 'ai_none').legacy_content).toEqual([]);
  });

  it('llm.pii_fields hides its place in llm.data and what is under it, of the functions that take one', () => {
    const t = trace([
      { id: 'record', ingredient: 'record-source' },
      { id: 'contacts', ingredient: 'contact-list' },
      {
        id: 'ai_exact',
        ingredient: 'ai-classify',
        input: { 'llm.data': '{{step.record}}', 'llm.pii_fields': { 'profile.email': 'email' } },
      },
      {
        id: 'ai_root',
        ingredient: 'ai-classify',
        input: { 'llm.data': '{{step.record}}', 'llm.pii_fields': { profile: 'email' } },
      },
      {
        id: 'ai_prompt',
        ingredient: 'ai-prompt',
        input: { 'llm.data': '{{step.record}}', 'llm.pii_fields': { 'profile.email': 'email' } },
      },
      {
        id: 'ai_batch',
        ingredient: 'ai-classify',
        input: {
          'llm.data': '{{step.contacts}}',
          'llm.id_field': 'id',
          'llm.pii_fields': { email: 'email' },
        },
      },
      {
        id: 'ai_no_batch',
        ingredient: 'ai-classify',
        input: {
          'llm.data': '{{step.contacts}}',
          'llm.pii_fields': { email: 'email' },
        },
      },
    ], {
      'record-source': { 'profile.email': ['email'] },
      'contact-list': { [`${PII_LIST_SEGMENT}.email`]: ['email'] },
    });

    expect(finding(t, 'ai_exact').verdict).toBe('protected_declared');
    // An object where an address is declared is replaced whole (`[pii.unaliasable]`).
    expect(finding(t, 'ai_root').verdict).toBe('protected_declared');
    expect(finding(t, 'ai_prompt').verdict).toBe('pii_reaches_llm');
    expect(finding(t, 'ai_batch').verdict).toBe('protected_declared');
    expect(finding(t, 'ai_batch').declared.batch).toBe(true);
    expect(finding(t, 'ai_no_batch').verdict).toBe('pii_reaches_llm');
    expect(finding(t, 'ai_no_batch').declared.batch).toBe(false);
  });

  it('orders verdicts across clean, protected, content, pii, and untraced states', () => {
    const t = trace([
      { id: 'contact', ingredient: 'contact-source' },
      { id: 'content', ingredient: 'content-source' },
      {
        id: 'alias',
        transform: 'pii-protect',
        data: '{{step.contact}}',
        fields: [tag('email', 'email')],
      },
      { id: 'opaque', transform: 'new_transform', input: '{{step.contact}}' },
      { id: 'ai_clean', ingredient: 'ai-classify', input: { 'llm.data': 'literal' } },
      { id: 'ai_alias', ingredient: 'ai-classify', input: { 'llm.data': '{{step.alias.aliased}}' } },
      {
        id: 'ai_declared',
        ingredient: 'ai-classify',
        input: { 'llm.data': '{{step.contact}}', 'llm.pii_fields': { email: 'email' } },
      },
      { id: 'ai_content', ingredient: 'ai-classify', input: { 'llm.data': '{{step.content}}' } },
      { id: 'ai_pii', ingredient: 'ai-classify', input: { 'llm.data': '{{step.contact}}' } },
      { id: 'ai_untraced', ingredient: 'ai-classify', input: { 'llm.data': '{{step.opaque}}' } },
      {
        id: 'ai_pii_with_untraced',
        ingredient: 'ai-classify',
        input: { 'llm.data': { opaque: '{{step.opaque}}', email: '{{step.contact.email}}' } },
      },
    ], {
      'contact-source': { email: ['email'] },
      'content-source': { summary: ['content'] },
    });

    expect(finding(t, 'ai_clean')).toMatchObject({ verdict: 'clean', kinds: [] });
    expect(finding(t, 'ai_alias').verdict).toBe('protected_alias');
    expect(finding(t, 'ai_declared').verdict).toBe('protected_declared');
    expect(finding(t, 'ai_content').verdict).toBe('content_reaches_llm');
    expect(finding(t, 'ai_pii').verdict).toBe('pii_reaches_llm');
    expect(finding(t, 'ai_untraced').verdict).toBe('pii_untraced');

    const concreteLeak = finding(t, 'ai_pii_with_untraced');
    expect(concreteLeak.verdict).toBe('pii_reaches_llm');
    expect(concreteLeak.untraced).toBe(true);
  });

  it('propagates unknown transforms as untraced and resolves foreach item refs', () => {
    const t = trace([
      { id: 'contacts', ingredient: 'contact-list' },
      { id: 'opaque', transform: 'future_transform', input: '{{step.contacts}}' },
      {
        id: 'foreach_set',
        foreach: '{{step.contacts}}',
        transform: 'set',
        source: {},
        field: 'email',
        value: '{{item.email}}',
      },
      { id: 'ai_opaque', ingredient: 'ai-classify', input: { 'llm.data': '{{step.opaque}}' } },
      { id: 'ai_foreach', ingredient: 'ai-classify', input: { 'llm.data': '{{step.foreach_set}}' } },
    ], {
      'contact-list': { [`${PII_LIST_SEGMENT}.email`]: ['email'] },
    });

    expect(t.untraced_steps).toEqual([
      { step_id: 'opaque', reason: "transform 'future_transform' has no PII-flow rule" },
    ]);
    expect(finding(t, 'ai_opaque').verdict).toBe('pii_untraced');
    // A loop gives a list, each entry with its `result` and the `item` it was at.
    expect(uncoveredOf(finding(t, 'ai_foreach'))).toEqual([
      { input_key: 'llm.data', path: '[].item.email', kinds: ['email'] },
      { input_key: 'llm.data', path: '[].result.email', kinds: ['email'] },
    ]);
  });

  it('ignores non-payload llm keys but traces other llm keys', () => {
    const t = trace([
      { id: 'contact', ingredient: 'contact-source' },
      {
        id: 'ai_hint',
        ingredient: 'ai-classify',
        input: { 'llm.model_hint': '{{step.contact.email}}' },
      },
      {
        id: 'ai_data_block',
        ingredient: 'ai-classify',
        input: { 'llm.data_block': '{{step.contact.email}}' },
      },
    ], {
      'contact-source': { email: ['email'] },
    });

    expect(finding(t, 'ai_hint').verdict).toBe('clean');
    expect(uncoveredOf(finding(t, 'ai_data_block'))).toEqual([
      { input_key: 'llm.data_block', path: '', kinds: ['email'] },
    ]);
  });

  it('derives auto llm.pii_fields injections and structured gaps', () => {
    const t = trace([
      { id: 'scalar', ingredient: 'scalar-source' },
      { id: 'prompt_source', ingredient: 'prompt-source' },
      { id: 'whole', ingredient: 'whole-source' },
      { id: 'list_value', ingredient: 'list-value-source' },
      { id: 'batch_list', ingredient: 'batch-list-source' },
      { id: 'content', ingredient: 'content-source' },
      { id: 'opaque', transform: 'future_transform' },
      { id: 'ai_scalar', ingredient: 'ai-classify', input: { 'llm.data': '{{step.scalar}}' } },
      { id: 'ai_prompt', ingredient: 'ai-prompt', input: { 'llm.data': '{{step.prompt_source}}' } },
      { id: 'ai_whole', ingredient: 'ai-classify', input: { 'llm.data': '{{step.whole.email}}' } },
      { id: 'ai_list_value', ingredient: 'ai-classify', input: { 'llm.data': '{{step.list_value}}' } },
      {
        id: 'ai_batch_list',
        ingredient: 'ai-classify',
        input: { 'llm.data': '{{step.batch_list}}', 'llm.id_field': 'id' },
      },
      { id: 'ai_content', ingredient: 'ai-classify', input: { 'llm.data': '{{step.content}}' } },
      { id: 'ai_opaque', ingredient: 'ai-classify', input: { 'llm.data': '{{step.opaque}}' } },
    ], {
      'scalar-source': { email: ['content', 'email'] },
      'prompt-source': { email: ['email'] },
      'whole-source': { email: ['email'] },
      'list-value-source': { [PII_LIST_SEGMENT]: ['email'] },
      'batch-list-source': { [`${PII_LIST_SEGMENT}.x`]: ['email'] },
      'content-source': { summary: ['content'] },
    });

    const plan = deriveAutoPiiFieldInjections(t);
    expect(plan.injections).toEqual(expect.arrayContaining([
      // A text with an address in it, which `content` finds by its look.
      { step_id: 'ai_scalar', slug: 'ai-classify', fields: { email: 'content' } },
      { step_id: 'ai_batch_list', slug: 'ai-classify', fields: { x: 'email' } },
      { step_id: 'ai_list_value', slug: 'ai-classify', fields: { [PII_LIST_SEGMENT]: 'email' } },
      // D-316 amendment (owner ruling 2026-10-05): a content-only finding is
      // injected too — on a server a `content` tag hides the known contacts
      // and every email in the text, so it is no longer decorative.
      { step_id: 'ai_content', slug: 'ai-classify', fields: { summary: 'content' } },
    ]));
    expect(plan.gaps).toEqual(expect.arrayContaining([
      { step_id: 'ai_prompt', slug: 'ai-prompt', reason: 'slug_not_contracted' },
      { step_id: 'ai_whole', slug: 'ai-classify', reason: 'unstructured_payload' },
      { step_id: 'ai_opaque', slug: 'ai-classify', reason: 'untraced' },
    ]));
    expect(plan.gaps.map((g) => g.step_id)).not.toContain('ai_content');
  });

  it.each(['First name', 'Größe', 'from/to', 'a:b', 'who?', 'E-Mail'])('a column called %s is followed like any other', (column) => {
    const rows = { 'sheet-source': { [`rows.[].${column}`]: ['name'] } } as Record<string, PiiPathProfile>;
    const steps = (data: unknown, map: unknown = `{{item.${column}}}`) => [{ id: 'sheet', ingredient: 'sheet-source' },
      { id: 'list', transform: 'map', array: '{{step.sheet.rows}}', expression: map },
      { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': data } }];
    for (const data of [`{{step.sheet.rows.0.${column}}}`, `Write to {{ step.sheet.rows.0.${column} }}.`, '{{step.list}}']) {
      expect(uncoveredOf(finding(trace(steps(data), rows), 'ai')).flatMap(({ kinds }) => kinds), data).toEqual(data.startsWith('Write') ? ['name', 'content'] : ['name']);
    }
    expect(finding(trace(steps(`{{step.sheet.rows.0.${column} too}}`, '{{item.other}}'), rows), 'ai').verdict).toBe('clean');
  });

  it('{{step}} is everything the steps before it gave, each part hidden under its own name', () => {
    const steps = (data: unknown) => [{ id: 'contact', ingredient: 'contact-source' }, { id: 'ai', ingredient: 'ai-classify', input: { 'llm.data': data } },
      { id: 'later', ingredient: 'contact-source' }];
    const profiles = { 'contact-source': { email: ['email'], 'card.full': ['name'] } } as Record<string, PiiPathProfile>;
    for (const all of ['{{step}}', '{{ step }}', '{{step.}}']) {
      const t = trace(steps(all), profiles);
      expect(pathsOf(finding(t, 'ai')), all).toEqual(['contact.card.full', 'contact.email']);
      expect(deriveAutoPiiFieldInjections(t).injections, all)
        .toEqual([{ step_id: 'ai', slug: 'ai-classify', fields: { 'contact.email': 'email', 'contact.card.full': 'name' } }]);
      expect(pathsOf(finding(trace(steps({ known: all }), profiles), 'ai')), all).toEqual(['known.contact.card.full', 'known.contact.email']);
    }
    expect(finding(trace(steps('{{config}}'), profiles), 'ai').verdict).toBe('clean');
  });

  it('de-aliases taint on ai output echo into a later ai step', () => {
    const t = trace([
      { id: 'contact', ingredient: 'contact-source' },
      {
        id: 'protected',
        transform: 'pii-protect',
        data: '{{step.contact}}',
        fields: [tag('email', 'email')],
      },
      { id: 'first_ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.protected.aliased}}' } },
      { id: 'second_ai', ingredient: 'ai-classify', input: { 'llm.data': '{{step.first_ai}}' } },
    ], {
      'contact-source': { email: ['email'] },
    });

    expect(finding(t, 'first_ai').verdict).toBe('protected_alias');
    expect(uncoveredOf(finding(t, 'second_ai'))).toEqual([
      { input_key: 'llm.data', path: '', kinds: ['email', 'content'] },
    ]);
  });
});
