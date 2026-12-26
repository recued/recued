import { describe, it, expect } from 'vitest';
import { AI_RESULT_FIELDS } from '@recued/contracts';
import { extractJSON, joinAnswerParts, parseContractedOutput, parseJSONArray, parseJSONObject } from '../parse.js';

describe('extractJSON', () => {
  it('returns null for empty input', () => {
    expect(extractJSON('')).toBeNull();
    expect(extractJSON('   ')).toBeNull();
  });

  it('returns bare object as-is', () => {
    expect(extractJSON('{"a": 1}')).toBe('{"a": 1}');
  });

  it('strips ```json code fence', () => {
    expect(extractJSON('```json\n{"a": 1}\n```')).toBe('{"a": 1}');
  });

  it('strips unlabeled code fence', () => {
    expect(extractJSON('```\n{"a": 1}\n```')).toBe('{"a": 1}');
  });

  it('finds embedded object with preamble text', () => {
    expect(extractJSON('Here is the result: {"a": 1} hope that helps')).toBe('{"a": 1}');
  });

  it('handles nested braces inside strings', () => {
    const result = extractJSON('{"a": "hello {world}", "b": 2}');
    expect(result).toBe('{"a": "hello {world}", "b": 2}');
  });

  it('handles escaped quotes in strings', () => {
    const result = extractJSON('{"a": "He said \\"hi\\"", "b": 1}');
    expect(result).toContain('He said');
  });

  it('returns null when no balanced object found', () => {
    expect(extractJSON('{ unclosed')).toBeNull();
    expect(extractJSON('no braces at all')).toBeNull();
  });
});

describe('parseJSONObject', () => {
  it('returns null for invalid JSON', () => {
    expect(parseJSONObject('not json')).toBeNull();
  });

  it('returns null for array (not object)', () => {
    expect(parseJSONObject('[1, 2, 3]')).toBeNull();
  });

  it('returns null for string (not object)', () => {
    expect(parseJSONObject('"just a string"')).toBeNull();
  });

  it('parses plain object', () => {
    expect(parseJSONObject('{"a": 1}')).toEqual({ a: 1 });
  });

  it('parses object in code fence', () => {
    expect(parseJSONObject('```json\n{"ok": true}\n```')).toEqual({ ok: true });
  });
});

/** 2026-12-22 — deepseek-flash, looking something up for a goal: both of its tries were one closing brace short in each call,
 *  the turn failed, and nothing was looked up. Two more of 593 saved answers held a raw line break in a text. */
describe('an answer with a slip in its marks', () => {
  const search = (query: string) => ({ tool: 'web.search', args: { body: { query, limit: 8 } } });
  const whole = JSON.stringify({ response: 'Looking.', tool_calls: [search('gym insurance'), search('seguro gimnasio')] });

  it('a call one closing brace short, before the next one and before the end of the list', () => {
    // As it was written, the rest of the answer after it included.
    expect(parseJSONObject('{"response":"Looking.","tool_calls":[{"tool":"web.search","args":{"body":{"query":"gym insurance","limit":8}},'
      + '{"tool":"web.search","args":{"body":{"query":"seguro gimnasio","limit":8}}]}],"nothing_outstanding":false}')).toEqual(JSON.parse(whole));
    expect(parseJSONObject('{"response":"Looking.","events":[],"tool_calls":[{"tool":"a","args":{"body":{"q":1}} , \n {"tool":"b","args":{"q":2}}]}'))
      .toEqual({ response: 'Looking.', events: [], tool_calls: [{ tool: 'a', args: { body: { q: 1 } } }, { tool: 'b', args: { q: 2 } }] });
    expect(parseJSONArray('[{"id":1,"found":{"a":1},{"id":2,"found":{"a":2}}]')).toEqual([{ id: 1, found: { a: 1 } }, { id: 2, found: { a: 2 } }]);
  });

  it('a line break or a tab in a text, written as it is', () => {
    expect(parseJSONObject('{"response":"One.\n\nTwo:\t\\"so\\" \\\\\n","n":1}')).toEqual({ response: 'One.\n\nTwo:\t"so" \\\n', n: 1 });
    expect(parseJSONObject('{"response":"One.\\\nTwo"}')).toEqual({ response: 'One.\nTwo' });
    expect(parseJSONObject('{"response":"One\nTwo","tool_calls":[{"tool":"a","args":{"q":"x"}]}')).toEqual({ response: 'One\nTwo', tool_calls: [{ tool: 'a', args: { q: 'x' } }] });
  });

  it('⛔ an answer cut short is no answer, wherever it ends', () => {
    for (const text of [whole, whole.replaceAll('8}}}', '8}}'), whole.replace('Looking.', 'Look\ning.')]) {
      expect(parseJSONObject(text), text).toEqual(expect.objectContaining({ tool_calls: [search('gym insurance'), search('seguro gimnasio')] }));
      // The whole of it ends at its last mark; every shorter one leaves the first `{` open.
      for (let end = 0; end < text.length; end++) expect(parseJSONObject(text.slice(0, end)), text.slice(0, end)).toBeNull();
    }
  });

  it('⛔ no other slip is guessed at', () => {
    for (const text of [
      '{"tool_calls":[{"tool":"a","args":{"x":1}}},{"tool":"b","args":{"x":2}}]}', // one brace too many
      '{"tool_calls":[{"tool":"a","args":{"x":{"y":1},{"tool":"b","args":{"x":2}}]}', // two short
      '{"tool_calls":[{"tool":"a","args":{"x":1,{"tool":"b","args":{"x":2}}]}', // none written
      '{"args":{"x":{"y":1},{"z":2}}', // no list around it
      '{"tool_calls":[{"tool":"a","args":{"x":[1,2}}]}', // a bracket of the other kind
      '{"response":"a",,"n":1}', '{"response":"a" "n":1}', '{"response":}',
    ]) expect(parseJSONObject(text), text).toBeNull();
  });
});

describe('parseContractedOutput — ai-classify', () => {
  it('accepts well-formed output', () => {
    const result = parseContractedOutput('ai-classify',
      '{"category": "greeting", "confidence": 0.9, "reasoning": "says hello"}');
    expect(result).toEqual({ category: 'greeting', confidence: 0.9, reasoning: 'says hello' });
  });

  it('clamps confidence to [0, 1]', () => {
    const over = parseContractedOutput('ai-classify',
      '{"category": "a", "confidence": 1.5, "reasoning": "x"}');
    expect(over?.confidence).toBe(1);

    const under = parseContractedOutput('ai-classify',
      '{"category": "a", "confidence": -0.2, "reasoning": "x"}');
    expect(under?.confidence).toBe(0);
  });

  it('rejects missing category', () => {
    expect(parseContractedOutput('ai-classify',
      '{"confidence": 0.5, "reasoning": "x"}')).toBeNull();
  });

  it('rejects non-numeric confidence', () => {
    expect(parseContractedOutput('ai-classify',
      '{"category": "a", "confidence": "high", "reasoning": "x"}')).toBeNull();
  });
});

describe('parseContractedOutput — ai-score', () => {
  it('accepts valid score output', () => {
    const result = parseContractedOutput('ai-score', JSON.stringify({
      score: 7.5,
      breakdown: [{ criterion: 'quality', score: 8, notes: 'solid' }],
      reasoning: 'Looks good.',
    }));
    expect(result).toBeTruthy();
    expect((result as Record<string, unknown>).score).toBe(7.5);
  });

  it('rejects breakdown items missing criterion', () => {
    const result = parseContractedOutput('ai-score', JSON.stringify({
      score: 5, breakdown: [{ score: 5 }], reasoning: 'r',
    }));
    expect(result).toBeNull();
  });
});

describe('parseContractedOutput — ai-extract', () => {
  it('accepts any object shape', () => {
    const result = parseContractedOutput('ai-extract', '{"name": "Alice", "email": null}');
    expect(result).toEqual({ name: 'Alice', email: null });
  });
});

describe('parseContractedOutput — ai-summarize', () => {
  it('accepts summary + key_points', () => {
    const result = parseContractedOutput('ai-summarize',
      '{"summary": "brief", "key_points": ["a", "b"]}');
    expect(result).toEqual({ summary: 'brief', key_points: ['a', 'b'] });
  });

  it('rejects non-string key_points', () => {
    expect(parseContractedOutput('ai-summarize',
      '{"summary": "s", "key_points": [1, 2]}')).toBeNull();
  });
});

describe('parseContractedOutput — ai-sentiment', () => {
  it('accepts positive/neutral/negative', () => {
    for (const sentiment of ['positive', 'neutral', 'negative']) {
      const result = parseContractedOutput('ai-sentiment',
        `{"sentiment": "${sentiment}", "score": 0.5, "signals": ["s1"]}`);
      expect(result).toBeTruthy();
    }
  });

  it('rejects unknown sentiment label', () => {
    expect(parseContractedOutput('ai-sentiment',
      '{"sentiment": "angry", "score": 0.5, "signals": []}')).toBeNull();
  });

  it('clamps score to [-1, 1]', () => {
    const result = parseContractedOutput('ai-sentiment',
      '{"sentiment": "positive", "score": 2, "signals": []}');
    expect((result as Record<string, unknown>).score).toBe(1);
  });
});

describe('parseContractedOutput — ai-compare', () => {
  it('accepts full shape', () => {
    const result = parseContractedOutput('ai-compare', JSON.stringify({
      differences: ['a differs'],
      similarities: ['both red'],
      recommendation: 'pick A',
    }));
    expect(result).toBeTruthy();
  });
});

describe('parseContractedOutput — ai-generate / ai-rewrite', () => {
  it('ai-generate needs content', () => {
    expect(parseContractedOutput('ai-generate', '{"content": "hi"}')).toEqual({ content: 'hi' });
    expect(parseContractedOutput('ai-generate', '{}')).toBeNull();
  });

  it('ai-rewrite needs rewritten', () => {
    expect(parseContractedOutput('ai-rewrite', '{"rewritten": "new"}')).toEqual({ rewritten: 'new' });
    expect(parseContractedOutput('ai-rewrite', '{"content": "wrong field"}')).toBeNull();
  });
});

describe('parseContractedOutput — ai-translate', () => {
  it('accepts full shape with clamped confidence', () => {
    const result = parseContractedOutput('ai-translate', JSON.stringify({
      translated: 'bonjour', source_language: 'en', confidence: 0.95,
    }));
    expect(result).toEqual({ translated: 'bonjour', source_language: 'en', confidence: 0.95 });
  });
});

describe('parseContractedOutput — unknown slug', () => {
  it('returns null', () => {
    expect(parseContractedOutput('ai-unknown', '{"anything": true}')).toBeNull();
  });
});

describe('parseContractedOutput — malformed responses', () => {
  it('returns null for non-JSON prose', () => {
    expect(parseContractedOutput('ai-classify', 'I think it is greeting')).toBeNull();
  });

  it('handles model responses with preamble', () => {
    const result = parseContractedOutput('ai-classify',
      'Sure! Here you go:\n```json\n{"category": "greeting", "confidence": 0.9, "reasoning": "hi"}\n```');
    expect(result).toBeTruthy();
  });
});

// ────────────────────────────────────────────────────────────────
// extractJSON — edge cases in the balanced-brace scanner
// ────────────────────────────────────────────────────────────────

describe('extractJSON — scanner edge cases', () => {
  it('treats backslash-x as an escape (next char skipped — not a quote)', () => {
    // The "\\{" has a literal backslash followed by {. Inside a string,
    // the backslash marks the next char as escaped. The } must still close.
    const input = '{"a": "path\\\\to\\\\thing", "b": 1}';
    expect(extractJSON(input)).toBe('{"a": "path\\\\to\\\\thing", "b": 1}');
  });

  it('skips braces that appear inside strings (scanner does not count them)', () => {
    const input = '{"msg": "has } inside", "n": 1}';
    expect(extractJSON(input)).toBe('{"msg": "has } inside", "n": 1}');
  });

  it('ignores characters inside strings that are not braces or quotes', () => {
    // Characters like colons/commas inside strings hit the inString continue
    // path without affecting depth.
    const input = '{"msg": "a: b, c"}';
    expect(extractJSON(input)).toBe('{"msg": "a: b, c"}');
  });

  it.each([['ends there', ''], ['goes on in words', ' and that is all']])('⛔ takes the first of two whole answers when the text %s', (_name, after) => {
    // deepseek-flash, 2026-12-22: two envelopes in one message, the second written without the first one's results.
    expect(parseJSONObject(`{"response":"","tool_calls":[{"tool":"goal.add_task","args":{"title":"a } b"}}]}\n\n{"response":"Done"}${after}`))
      .toEqual({ response: '', tool_calls: [{ tool: 'goal.add_task', args: { title: 'a } b' } }] });
    expect(parseJSONArray(`[{"tool":"a"}]\n[{"tool":"b"}]${after}`)).toEqual([{ tool: 'a' }]);
  });
});

/** 2026-12-22 — deepseek-flash, working on a goal: the object is closed after its thoughts, and the rest comes as the next
 *  one. Read by their first part, seven such answers were asked for again, and an eighth ended its turn with nothing done. */
describe('joinAnswerParts', () => {
  const read = (text: string): Record<string, unknown> => joinAnswerParts(text, parseJSONObject(text)!);
  const SEARCH = { tool: 'mail.search', args: { query: 'Acme' } }; const READ = { tool: 'goal.record', args: {} };
  it('what it says or calls in a later part', () => {
    expect(read(`{"reasoning":"Two offers."}\n{"response":"Both are ready.","events":[],"tool_calls":${JSON.stringify([SEARCH])}}`))
      .toEqual({ reasoning: 'Two offers.', response: 'Both are ready.', events: [], tool_calls: [SEARCH] });
    expect(read('{"reasoning":"Found."}\n\n{"response":"3 to 4 weeks.","nothing_outstanding":true}')).toEqual({ reasoning: 'Found.', response: '3 to 4 weeks.', nothing_outstanding: true });
    // Begun again, after a slip it noticed itself.
    expect(read(`{"reasoning":"a","response":"","events":[]},{"kind":"x"}]}\n\nWait [sic], let me redo it: {"reasoning":"b","response":"c","tool_calls":${JSON.stringify([SEARCH])}}</end>`))
      .toEqual({ reasoning: 'a', response: '', events: [], tool_calls: [SEARCH] });
  });
  it('only its calls, as a list or one by one', () => {
    expect(read(`{"reasoning":"a"}</p>\n<p name="response">I read [your] mail.</p>\n<p name="tool_calls">${JSON.stringify([SEARCH, READ])}]}</p>`)).toEqual({ reasoning: 'a', tool_calls: [SEARCH, READ] });
    expect(read(`{"reasoning":"a","tool_calls":null}\n${JSON.stringify(SEARCH)}\n${JSON.stringify(READ)}`)).toEqual({ reasoning: 'a', tool_calls: [SEARCH, READ] });
  });
  it.each([
    ['the first of two whole answers', `{"response":"Done"}\n{"response":"Done again"}`, { response: 'Done' }],
    ['one with calls of its own', `{"response":"","tool_calls":${JSON.stringify([READ])}}{"tool_calls":${JSON.stringify([SEARCH])}}`, { response: '', tool_calls: [READ] }],
    ['one that calls nothing and says so', `{"response":"Done","tool_calls":[]}${JSON.stringify(SEARCH)}`, { response: 'Done', tool_calls: [] }],
    ['one that says nothing is outstanding', `{"response":"Done","nothing_outstanding":true}{"tool_calls":${JSON.stringify([SEARCH])}}`, { response: 'Done', nothing_outstanding: true }],
    ['what is no Chat answer', `{"name":"Acme"}{"name":"Bolt","tool_calls":${JSON.stringify([SEARCH])}}`, { name: 'Acme' }],
    ['one with words after it', '{"reasoning":"a","response":"Done"} [1] {x}', { reasoning: 'a', response: 'Done' }],
  ])('⛔ leaves as it is %s', (_name, text, whole) => { expect(read(text)).toEqual(whole); });
  it('gives up on a text of brackets', () => {
    const started = performance.now(); expect(read(`{"reasoning":"a"}${'['.repeat(100_000)}`)).toEqual({ reasoning: 'a' }); expect(performance.now() - started).toBeLessThan(2_000);
  });
});

// ────────────────────────────────────────────────────────────────
// parseContractedOutput — validator rejection paths
// ────────────────────────────────────────────────────────────────

describe('an answer after the thinking its provider let through', () => {
  const DEEPSEEK = '<｜end▁of▁thinking｜>';
  const draft = '{"response":"Done.","tool_calls":[{"tool":"goal.keep_result","args":{"title":"Offers"}}]}';
  const answer = '{"response":"Done.","tool_calls":[{"tool":"goal.keep_result","args":{"title":"Offers"}},{"tool":"goal.end_turn","args":{"next":"wait"}}]}';

  it.each([DEEPSEEK, '</think>'])('is what stands after %s, not the draft before it', (mark) => {
    expect(parseJSONObject(`${draft}\n\nWait — I must include end_turn last.${mark}${answer}`)).toEqual(JSON.parse(answer));
    expect(parseJSONObject(`${draft}\nOnce more.${mark}\n\`\`\`json\n${answer}\n\`\`\``)).toEqual(JSON.parse(answer));
    expect(parseJSONArray(`[{"id":1}] No, both.${mark}[{"id":1},{"id":2}]`)).toEqual([{ id: 1 }, { id: 2 }]);
    expect(parseJSONObject(`${draft} No.${mark}{"response":"Second draft"} No.${mark}${answer}`)).toEqual(JSON.parse(answer));
  });

  it('is read though the draft before it is broken', () => {
    expect(parseJSONObject(`{"response":"Done."," "} } ...]}\nI emitted an invalid structure.${DEEPSEEK}${answer}`)).toEqual(JSON.parse(answer));
  });

  it('may be in parts itself', () => {
    const parts = `${draft}\nAgain, clean.${DEEPSEEK}{"reasoning":"Two are left."}{"response":"Done.","tool_calls":[]}`;
    expect(joinAnswerParts(parts, parseJSONObject(parts)!)).toEqual({ reasoning: 'Two are left.', response: 'Done.', tool_calls: [] });
  });

  it('is none when it was cut short: the draft does not run in its place', () => {
    expect(parseJSONObject(`${draft}\nAgain.${DEEPSEEK}${answer.slice(0, -20)}`)).toBeNull();
  });

  it('is the whole text when that only speaks of the mark', () => {
    for (const said of [`It ends its thinking with ${DEEPSEEK}.`, `After ${DEEPSEEK} {"a":1} is the answer.`]) {
      const whole = JSON.stringify({ response: said });
      expect(parseJSONObject(whole)).toEqual({ response: said });
      expect(parseJSONObject(`\`\`\`json\n${whole}\n\`\`\``)).toEqual({ response: said });
    }
    expect(parseJSONObject(`${draft} That was all.${DEEPSEEK} Done.`)).toEqual(JSON.parse(draft));
  });
});

describe('parseContractedOutput — ai-classify rejection paths', () => {
  it('rejects missing reasoning', () => {
    expect(parseContractedOutput('ai-classify',
      '{"category": "a", "confidence": 0.5}')).toBeNull();
  });
});

describe('parseContractedOutput — ai-score rejection paths', () => {
  it('rejects missing score', () => {
    expect(parseContractedOutput('ai-score', JSON.stringify({
      breakdown: [{ criterion: 'c', score: 1 }], reasoning: 'r',
    }))).toBeNull();
  });

  it('rejects non-array breakdown', () => {
    expect(parseContractedOutput('ai-score', JSON.stringify({
      score: 5, breakdown: 'not an array', reasoning: 'r',
    }))).toBeNull();
  });

  it('rejects missing reasoning', () => {
    expect(parseContractedOutput('ai-score', JSON.stringify({
      score: 5, breakdown: [{ criterion: 'c', score: 5 }],
    }))).toBeNull();
  });

  it('rejects breakdown item with non-numeric score', () => {
    expect(parseContractedOutput('ai-score', JSON.stringify({
      score: 5, breakdown: [{ criterion: 'c', score: 'high' }], reasoning: 'r',
    }))).toBeNull();
  });

  it('rejects breakdown item that is an array (non-object)', () => {
    expect(parseContractedOutput('ai-score', JSON.stringify({
      score: 5, breakdown: [['not', 'an', 'object']], reasoning: 'r',
    }))).toBeNull();
  });
});

describe('parseContractedOutput — ai-summarize rejection paths', () => {
  it('rejects missing summary', () => {
    expect(parseContractedOutput('ai-summarize',
      '{"key_points": ["a"]}')).toBeNull();
  });
});

describe('parseContractedOutput — ai-sentiment rejection paths', () => {
  it('rejects missing score', () => {
    expect(parseContractedOutput('ai-sentiment',
      '{"sentiment": "positive", "signals": []}')).toBeNull();
  });

  it('rejects non-string-array signals', () => {
    expect(parseContractedOutput('ai-sentiment',
      '{"sentiment": "positive", "score": 0.5, "signals": [1, 2]}')).toBeNull();
  });

  it('clamps score to -1 on the negative side', () => {
    const r = parseContractedOutput('ai-sentiment',
      '{"sentiment": "negative", "score": -5, "signals": []}');
    expect((r as Record<string, unknown>).score).toBe(-1);
  });
});

describe('parseContractedOutput — ai-compare rejection paths', () => {
  it('rejects non-string-array differences', () => {
    expect(parseContractedOutput('ai-compare', JSON.stringify({
      differences: [1, 2], similarities: [], recommendation: 'x',
    }))).toBeNull();
  });

  it('rejects non-string-array similarities', () => {
    expect(parseContractedOutput('ai-compare', JSON.stringify({
      differences: [], similarities: [42], recommendation: 'x',
    }))).toBeNull();
  });

  it('rejects missing recommendation', () => {
    expect(parseContractedOutput('ai-compare', JSON.stringify({
      differences: [], similarities: [],
    }))).toBeNull();
  });
});

describe('parseContractedOutput — ai-translate rejection paths', () => {
  it('rejects missing translated', () => {
    expect(parseContractedOutput('ai-translate', JSON.stringify({
      source_language: 'en', confidence: 0.9,
    }))).toBeNull();
  });

  it('rejects missing source_language', () => {
    expect(parseContractedOutput('ai-translate', JSON.stringify({
      translated: 'bonjour', confidence: 0.9,
    }))).toBeNull();
  });

  it('rejects missing confidence', () => {
    expect(parseContractedOutput('ai-translate', JSON.stringify({
      translated: 'bonjour', source_language: 'en',
    }))).toBeNull();
  });

  it('clamps confidence above 1 and below 0', () => {
    const over = parseContractedOutput('ai-translate', JSON.stringify({
      translated: 't', source_language: 'en', confidence: 5,
    }));
    expect((over as Record<string, unknown>).confidence).toBe(1);
    const under = parseContractedOutput('ai-translate', JSON.stringify({
      translated: 't', source_language: 'en', confidence: -0.5,
    }));
    expect((under as Record<string, unknown>).confidence).toBe(0);
  });
});

describe('parseContractedOutput — non-object JSON input', () => {
  it('returns null when the root payload is a JSON array', () => {
    expect(parseContractedOutput('ai-classify', '[1, 2, 3]')).toBeNull();
  });

  it('returns null when the extractor finds no object at all', () => {
    expect(parseContractedOutput('ai-classify', 'not json and no braces')).toBeNull();
  });
});

/** The recipe validator's `ai_result_field_unknown` rule trusts this: a contracted
 *  result carries exactly its `AI_RESULT_FIELDS`, never a field the model added.
 *  If a parser starts keeping another field, list it there too, or the validator
 *  warns on every read of it. */
describe('a contracted result carries exactly its AI_RESULT_FIELDS', () => {
  const VALID: Record<keyof typeof AI_RESULT_FIELDS, Record<string, unknown>> = {
    'ai-classify': { category: 'a', confidence: 0.5, reasoning: 'r' },
    'ai-score': { score: 7, breakdown: [{ criterion: 'c', score: 7 }], reasoning: 'r' },
    'ai-summarize': { summary: 's', key_points: ['k'] },
    'ai-sentiment': { sentiment: 'positive', score: 0.5, signals: ['s'] },
    'ai-generate': { content: 'c' },
    'ai-translate': { translated: 't', source_language: 'en', confidence: 0.9 },
    'ai-rewrite': { rewritten: 'r' },
  };

  it.each(Object.keys(VALID) as Array<keyof typeof AI_RESULT_FIELDS>)('%s', (slug) => {
    // `confidence` is what two shipped recipes read off `ai-score` and never got.
    const parsed = parseContractedOutput(slug, JSON.stringify({ ...VALID[slug], confidence: 0.8, extra: 'x' }));
    expect(parsed).not.toBeNull();
    expect(Object.keys(parsed ?? {}).sort()).toEqual([...AI_RESULT_FIELDS[slug]].sort());
  });
});
