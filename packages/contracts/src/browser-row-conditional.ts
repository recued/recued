import { BROWSER_ITEM_ARRAY_INDEX, parseBrowserItemPath } from './browser-item-path.js';

export type BrowserRowScalar = string | number | boolean | null;
type BrowserRowPath = { path: string[]; span?: { start: number; end: number } };
export type BrowserRowOperand = (BrowserRowPath | { value: BrowserRowScalar } | { lookup: BrowserRowLookup })
  & { asText?: true; asNumber?: true };
type BrowserRowOperator = '+' | '-' | '*' | '/' | '%';
export interface BrowserRowArithmetic {
  operator: BrowserRowOperator;
  left: BrowserRowValueExpression;
  right: BrowserRowValueExpression;
}
export type BrowserRowValueExpression = BrowserRowOperand | BrowserRowArithmetic | { round: BrowserRowValueExpression };
const comparisons = {
  '===': 'equal', '==': 'equal', '!==': 'different', '!=': 'different',
  '<': 'less', '<=': 'less_or_equal', '>': 'greater', '>=': 'greater_or_equal',
} as const;
export type BrowserRowPredicate =
  | { kind: (typeof comparisons)[keyof typeof comparisons]; left: BrowserRowValueExpression; right: BrowserRowValueExpression }
  | { kind: 'truthy'; operand: BrowserRowValueExpression }
  | { kind: 'all' | 'any'; predicates: BrowserRowPredicate[] };
export type BrowserRowBranch = BrowserRowValueExpression | BrowserRowConditional | BrowserRowFallback;
export interface BrowserRowConditional {
  test: BrowserRowPredicate;
  then: BrowserRowBranch;
  else: BrowserRowBranch;
}
export interface BrowserRowFallback {
  kind: 'falsy' | 'nullish';
  choices: BrowserRowOperand[];
  otherwise: BrowserRowOperand;
}
export type BrowserRowExpression = BrowserRowBranch;

const quoted = /^(?:"(?:[^"\\\r\n]|\\["\\])*"|'(?:[^'\\\r\n]|\\['\\])*')/;
const bracketMember = '\\[' + quoted.source.slice(1) + '\\]|' + BROWSER_ITEM_ARRAY_INDEX.source.slice(1);
const member = new RegExp('^(?:\\.[A-Za-z0-9_]+|' + bracketMember + ')+');
const lookupMember = new RegExp('^(?:\\??\\.(?:[A-Za-z0-9_]+|' + quoted.source.slice(1) + ')|(?:\\?\\.)?(?:' + bracketMember + '))+');
const field = new RegExp('^item' + member.source.slice(1));
const lookupCall = /^lookup\s*\(\s*/u;
const lookupSourceToken = /^(?:(?:\$[A-Za-z][A-Za-z0-9_]{0,39}|data:\$?[A-Za-z0-9_-]{1,40})(?:\.[A-Za-z][A-Za-z0-9_]{0,39})?|@[0-9]{1,2})/u;
const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/;
const blockArm = /^\}\}([^{}]*|\s*\{\{[^{}]+\}\}\s*)\{\{\s*(else|end)\b/u;
const arithmeticOperator = /^[+\-*/%]/u;
const roundCall = /^(?:Math\.)?round\s*\(/u;
const maxDepth = 8;
const containsScalarTest = (test: BrowserRowPredicate): boolean => test.kind === 'truthy'
  || 'predicates' in test && test.predicates.some(containsScalarTest);
export const BROWSER_LOOKUP_MAX_SOURCES = 16;

type LookupAppend = BrowserRowPath & { separator: string };
type LookupField = string | number;
type LookupKey = { key: LookupField; match: string[]; matchSpan?: { start: number; end: number }; append?: LookupAppend[] }
  | { keys: LookupField[]; matches: BrowserRowPath[] };

export type BrowserRowLookup = {
  source: string;
  sourceStart: number;
  /** An empty path asks whether a key matched or selects the indexed row. */
  path: string[];
  fallback?: { kind: 'falsy' | 'nullish'; value: BrowserRowScalar };
} & (LookupKey | { index: number });

export type BrowserJsonLookup = { source: string; sourceStart: number; path: string[] }
  & ({ index: number } | { key: string; equals: Exclude<BrowserRowScalar, null> });

export const browserRowLookupMatches = (lookup: BrowserRowLookup): BrowserRowPath[] =>
  'index' in lookup ? [] : 'matches' in lookup ? lookup.matches : [
    { path: lookup.match, ...(lookup.matchSpan ? { span: lookup.matchSpan } : {}) },
    ...(lookup.append ?? []),
  ];

const scalarLiteral = new RegExp(quoted.source + '|^(?:true|false|null)\\b|' + number.source);
const literalValue = (literal: string): BrowserRowScalar | undefined => {
  if (literal.startsWith('"') || literal.startsWith("'")) return literal.slice(1, -1).replace(/\\(.)/g, '$1');
  if (['null', 'true', 'false'].includes(literal)) return literal === 'null' ? null : literal === 'true';
  const value = Number(literal);
  if (Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value))) return value;
};

const lookupTuple = <T>(take: (pattern: RegExp) => string | undefined, read: () => T | undefined): T[] | undefined => {
  const parts: T[] = [];
  for (let i = 0; i < 8; i++) {
    const part = read();
    if (part === undefined) return;
    parts.push(part);
    if (take(/^\]/u)) return parts;
    if (!take(/^,/u)) return;
  }
};

const readLookup = (take: (pattern: RegExp) => string | undefined, at: () => number,
  includeSpans = false): BrowserRowLookup | undefined => {
  if (!take(lookupCall)) return;
  const sourceStart = at();
  const source = take(lookupSourceToken);
  if (!source || !take(/^,/u)) return;
  const readKey = (): LookupField | undefined => {
    const key = take(quoted);
    if (key) return parseBrowserItemPath('item[' + key + ']')?.[0];
    const index = take(/^(?:0|[1-9]\d*)(?=\s*[,\]])/u);
    if (index !== undefined && Number.isSafeInteger(Number(index))) return Number(index);
  };
  const readMatch = (): BrowserRowPath | undefined => {
    const start = at();
    const name = take(field);
    const path = name ? parseBrowserItemPath(name) : undefined;
    return path?.length ? { path, ...(includeSpans ? { span: { start, end: start + name!.length } } : {}) } : undefined;
  };
  let identity: LookupKey;
  if (take(/^\[/u)) {
    const keys = lookupTuple(take, readKey);
    if (!keys || new Set(keys).size !== keys.length || !take(/^,/u) || !take(/^\[/u)) return;
    const matches = lookupTuple(take, readMatch);
    if (!matches || matches.length !== keys.length) return;
    identity = { keys, matches };
  } else {
    const key = readKey();
    if (key === undefined || !take(/^,/u)) return;
    const match = readMatch();
    if (!match) return;
    const append: LookupAppend[] = [];
    // Join paths with literal separators to match an already stored text key.
    while (take(/^\+/u)) {
      if (append.length === 7) return;
      const token = take(quoted);
      if (token === undefined || !take(/^\+/u)) return;
      const part = readMatch();
      const separator = literalValue(token);
      if (!part || typeof separator !== 'string') return;
      append.push({ ...part, separator });
    }
    identity = { key, match: match.path, ...(match.span ? { matchSpan: match.span } : {}),
      ...(append.length ? { append } : {}) };
  }
  if (!take(/^\)/u)) return;
  const projected = take(lookupMember);
  const path = projected ? parseBrowserItemPath('item' + projected, true) : [];
  if (!path) return;
  return { source, sourceStart, path, ...identity };
};

const rowIndex = (digits?: string): number | undefined => {
  if (digits === undefined) return;
  const index = Number(digits);
  if (Number.isSafeInteger(index)) return index;
};

const readIndexedLookup = (take: (pattern: RegExp) => string | undefined, at: () => number): BrowserRowLookup | undefined => {
  const sourceStart = at();
  const source = take(lookupSourceToken);
  if (!source) return;
  const index = rowIndex(take(BROWSER_ITEM_ARRAY_INDEX)?.slice(1, -1));
  if (index === undefined) return;
  const projection = take(lookupMember);
  const path = projection ? parseBrowserItemPath('item' + projection, true) : [];
  if (path) return { source, sourceStart, index, path };
};

/** A whole-template lookup over a named or retained dataset. The canonical
 * form uses a numbered input so recipes can rebind its reference separately. */
export function parseBrowserRowLookup(template: string): BrowserRowLookup | undefined {
  const text = template.trim();
  if (text.length > 1_024 || !text.startsWith('{{') || !text.endsWith('}}')) return;
  const inner = text.slice(2, -2).trimEnd();
  const end = template.length - template.trimStart().length + 2 + inner.length;
  let remaining = inner.trimStart();
  const take = (pattern: RegExp): string | undefined => {
    const token = pattern.exec(remaining)?.[0];
    if (token) remaining = remaining.slice(token.length).trimStart();
    return token;
  };
  const at = () => end - remaining.length;
  const lookup = lookupCall.test(remaining) ? readLookup(take, at) : readIndexedLookup(take, at);
  if (!lookup || !remaining) return lookup;
  const operator = take(/^(?:\|\||\?\?)/u);
  const token = operator && take(scalarLiteral);
  const value = token ? literalValue(token) : undefined;
  if (value === undefined || remaining) return;
  return { ...lookup, fallback: { kind: operator === '??' ? 'nullish' : 'falsy', value } };
}

/** JSON assembly selects a retained row by index or by an exact key.
 * A whole-template path such as {{ $rows[0][1] }} uses the same indexed lookup. */
export function parseBrowserJsonLookup(template: string): BrowserJsonLookup | undefined {
  const text = template.trim();
  if (text.length > 1_024 || !text.startsWith('{{') || !text.endsWith('}}')) return;
  const inner = text.slice(2, -2).trimEnd();
  const end = template.length - template.trimStart().length + 2 + inner.length;
  let remaining = inner.trimStart();
  const take = (pattern: RegExp) => {
    const token = pattern.exec(remaining)?.[0];
    if (token) remaining = remaining.slice(token.length).trimStart();
    return token;
  };
  const call = take(lookupCall);
  const sourceStart = end - remaining.length;
  const source = take(lookupSourceToken);
  if (!source || call && !take(/^,/u)) return;
  const member = call ? take(quoted) : undefined;
  let selection: { index: number } | { key: string; equals: Exclude<BrowserRowScalar, null> };
  if (member !== undefined) {
    const key = parseBrowserItemPath('item[' + member + ']')?.[0];
    const token = take(/^,/u) && take(scalarLiteral);
    const equals = token ? literalValue(token) : undefined;
    if (!key || equals == null) return;
    selection = { key, equals };
  } else {
    const digits = call ? take(/^(?:0|[1-9]\d*)(?=\s*\))/u) : take(BROWSER_ITEM_ARRAY_INDEX)?.slice(1, -1);
    const index = rowIndex(digits);
    if (index === undefined) return;
    selection = { index };
  }
  if (call && !take(/^\)/u)) return;
  const projection = take(lookupMember);
  const path = projection ? parseBrowserItemPath('item' + projection, true) : [];
  return !remaining && path ? { source, sourceStart, path, ...selection } : undefined;
}

/** Decode one named JSON text input in an authored assembly operand. */
export function parseBrowserJsonDecode(template: string): { source: string; sourceStart: number } | undefined {
  if (template.length > 1_024) return;
  const call = /^\s*\{\{\s*(?:JSON\.parse|json_parse)\s*\(\s*/u.exec(template)?.[0];
  if (!call) return;
  const rest = template.slice(call.length);
  const source = lookupSourceToken.exec(rest)?.[0] ?? /^input\b/u.exec(rest)?.[0];
  if (source && /^\s*\)\s*\}\}\s*$/u.test(rest.slice(source.length))) {
    return { source, sourceStart: call.length };
  }
}

/** Assembly operands can concatenate only explicit array references. */
export function parseBrowserJsonConcat(text: string): Array<{ source: string; sourceStart: number }> | undefined {
  if (text.length > 1_024 || !text.includes('.concat')) return;
  let remaining = text.trimStart();
  const parts: Array<{ source: string; sourceStart: number }> = [];
  const take = (pattern: RegExp): boolean => {
    const token = pattern.exec(remaining)?.[0];
    if (token === undefined) return false;
    remaining = remaining.slice(token.length).trimStart();
    return true;
  };
  const operand = () => {
    let source = lookupSourceToken.exec(remaining)?.[0];
    if (!source || parts.length === BROWSER_LOOKUP_MAX_SOURCES) return false;
    // A bare name followed by the method can be lexed as a namespace.
    if (source.endsWith('.concat') && remaining.slice(source.length).trimStart().startsWith('(')) {
      source = source.slice(0, -'.concat'.length);
    }
    parts.push({ source, sourceStart: text.length - remaining.length });
    remaining = remaining.slice(source.length).trimStart();
    return true;
  };
  if (!operand()) return;
  while (remaining) {
    if (!take(/^\.concat\s*\(/u) || !operand()) return;
    while (take(/^,/u)) if (!operand()) return;
    if (!take(/^\)/u)) return;
  }
  if (parts.length > 1) return parts;
}

function parseRowTemplate(template: string, includeSpans: boolean, offset: number, allowLeaf: boolean): BrowserRowExpression | undefined {
  const text = template.trim();
  if (text.length > 1_024 || !text.startsWith('{{') || !text.endsWith('}}')) return;
  const inner = text.slice(2, -2);
  let remaining = inner.trim();
  const sourceEnd = offset + template.length - template.trimStart().length + 2 + inner.length - inner.trimStart().length + remaining.length;
  const take = (pattern: RegExp): string | undefined => {
    const match = pattern.exec(remaining)?.[0];
    if (match) remaining = remaining.slice(match.length).trimStart();
    return match;
  };
  const accept = (token: string): boolean => {
    if (!remaining.startsWith(token)) return false;
    remaining = remaining.slice(token.length).trimStart();
    return true;
  };
  const readScalar = (): BrowserRowOperand | undefined => {
    const start = sourceEnd - remaining.length;
    const reference = take(field);
    if (reference) {
      const path = parseBrowserItemPath(reference);
      return path && { path, ...(includeSpans ? { span: { start, end: start + reference.length } } : {}) };
    }
    if (lookupCall.test(remaining)) {
      const lookup = readLookup(take, () => sourceEnd - remaining.length, includeSpans);
      return lookup && { lookup };
    }
    if (lookupSourceToken.test(remaining)) {
      const lookup = readIndexedLookup(take, () => sourceEnd - remaining.length);
      return lookup && { lookup };
    }
    const literal = take(scalarLiteral);
    const value = literal ? literalValue(literal) : undefined;
    if (value !== undefined) return { value };
  };
  const operand = (): BrowserRowOperand | undefined => {
    const conversion = take(/^(?:String|Number|to_number)\s*\(/u);
    const value = readScalar();
    if (!value || conversion && !accept(')')) return;
    if (!conversion) return value;
    return conversion.startsWith('String') ? { ...value, asText: true } : { ...value, asNumber: true };
  };
  let tests = 0, operations = 0;
  const checkpoint = () => ({ remaining, tests, operations });
  const restore = (point: ReturnType<typeof checkpoint>): void => {
    remaining = point.remaining;
    tests = point.tests;
    operations = point.operations;
  };
  function arithmetic(depth: number, minimum = 1): BrowserRowValueExpression | undefined {
    if (depth > maxDepth) return;
    const grouped = accept('(');
    const rounded = !grouped && take(roundCall) !== undefined;
    let left = grouped || rounded ? arithmetic(depth + 1) : operand();
    if (!left || (grouped || rounded) && !accept(')')) return;
    if (rounded) {
      if (++operations > 16) return;
      left = { round: left };
    }
    for (;;) {
      const operator = arithmeticOperator.exec(remaining)?.[0] as BrowserRowOperator | undefined;
      if (!operator) return left;
      const precedence = operator === '+' || operator === '-' ? 1 : 2;
      if (precedence < minimum) return left;
      if (++operations > 16) return;
      accept(operator);
      const right = arithmetic(depth, precedence + 1);
      if (!right) return;
      left = { operator, left, right };
    }
  }
  const atom = (depth: number): BrowserRowPredicate | undefined => {
    if (depth > maxDepth) return;
    const start = checkpoint();
    if (accept('(')) {
      const grouped = disjunction(depth + 1);
      if (grouped && accept(')') && !/^[+\-*/%<>=!]/u.test(remaining)) return grouped;
      restore(start);
    }
    if (++tests > 16) return;
    const left = arithmetic(depth);
    if (!left) return;
    const operator = take(/^(?:!==|===|!=|==|<=|>=|<|>)/u) as keyof typeof comparisons | undefined;
    if (!operator) return { kind: 'truthy', operand: left };
    const right = arithmetic(depth);
    if (right) return { kind: comparisons[operator], left, right };
  };
  const chain = (read: (depth: number) => BrowserRowPredicate | undefined, depth: number,
    token: RegExp, kind: 'all' | 'any'): BrowserRowPredicate | undefined => {
    const first = read(depth);
    if (!first) return;
    const predicates = [first];
    while (take(token)) {
      const next = read(depth);
      if (!next) return;
      predicates.push(next);
    }
    return predicates.length === 1 ? first : { kind, predicates };
  };
  const conjunction = (depth: number) => chain(atom, depth, /^(?:&&|and\b)/, 'all');
  const disjunction = (depth: number) => chain(conjunction, depth, /^(?:\|\||or\b)/, 'any');
  function branches(test: BrowserRowPredicate, depth: number, separator: RegExp): BrowserRowConditional | undefined {
    const then = branch(depth + 1);
    if (!then || !take(separator)) return;
    const otherwise = branch(depth + 1);
    if (otherwise) return { test, then, else: otherwise };
  }
  const readBlockArm = () => {
    const match = blockArm.exec(remaining);
    if (!match) return;
    const raw = match[1]!;
    const arm = raw.trimStart().startsWith('{{') ? parseRowTemplate(raw, includeSpans, sourceEnd - remaining.length + 2, true)
      : { value: raw };
    if (!arm) return;
    remaining = remaining.slice(match[0].length).trimStart();
    return { arm, delimiter: match[2] };
  };
  function ifExpression(depth: number, allowBlock = false): BrowserRowConditional | undefined {
    if (depth > maxDepth) return;
    const start = checkpoint();
    if (accept('(')) {
      const test = disjunction(0);
      if (test && accept(',')) {
        const call = branches(test, depth, /^,/);
        return call && accept(')') ? call : undefined;
      }
      // An opening parenthesis may group the predicate of a worded conditional.
      restore(start);
    }
    const test = disjunction(0);
    if (!test) return;
    if (allowBlock && remaining.startsWith('}}')) {
      const then = readBlockArm();
      if (then?.delimiter !== 'else') return;
      let otherwise: BrowserRowBranch | undefined;
      if (take(/^if\b/u)) otherwise = ifExpression(depth + 1, true);
      else {
        const last = readBlockArm();
        if (last?.delimiter === 'end') otherwise = last.arm;
      }
      if (otherwise) return { test, then: then.arm, else: otherwise };
      return;
    }
    if (!take(/^then\b/)) return;
    const result = branches(test, depth, /^else\b/);
    if (result) take(/^end\b/);
    return result;
  }
  function branch(depth: number): BrowserRowBranch | undefined {
    if (depth > maxDepth) return;
    if (take(/^if\b/)) return ifExpression(depth);
    const start = checkpoint();
    const test = disjunction(0);
    if (test && take(/^\?(?!\?)/u)) return branches(test, depth, /^:/);
    restore(start);
    const value = arithmetic(depth);
    if (value) return value;
    restore(start);
    if (accept('(')) {
      const grouped = branch(depth + 1);
      return grouped && accept(')') ? grouped : undefined;
    }
  }
  if (take(/^if\b/)) {
    const row = ifExpression(0, true);
    return !remaining ? row : undefined;
  }
  const start = checkpoint();
  const test = disjunction(0);
  if (test && take(/^\?(?!\?)/u)) {
    const row = branches(test, 0, /^:/);
    return !remaining ? row : undefined;
  }
  // A chain containing bare scalars is a test inside a conditional.
  // A standalone scalar fallback keeps its original scalar result.
  if (test && remaining === '' && !containsScalarTest(test)) {
    return { test, then: { value: true }, else: { value: false } };
  }
  restore(start);
  const row = branch(0);
  if (row && !remaining && (allowLeaf || 'test' in row || 'operator' in row || 'round' in row || 'asNumber' in row || 'asText' in row)) return row;
  restore(start);
  let choice = operand();
  const operator = take(/^(?:\|\||\?\?)/);
  if (!choice || !operator) return;
  const choices: BrowserRowOperand[] = [];
  do {
    choices.push(choice);
    if (choices.length >= 16) return;
    choice = operand();
    if (!choice) return;
  } while (accept(operator));
  if (!remaining) return { kind: operator === '||' ? 'falsy' : 'nullish', choices, otherwise: choice };
}

/** Parse a whole row template with bounded operands and conditional branches. */
export const parseBrowserRowExpression = (template: string, includeSpans = false): BrowserRowExpression | undefined =>
  parseRowTemplate(template, includeSpans, 0, false);

export const parseBrowserRowConditional = (template: string): BrowserRowConditional | undefined => {
  const expression = parseBrowserRowExpression(template);
  if (expression && 'test' in expression) return expression;
};

const predicateOperands = (test: BrowserRowPredicate): BrowserRowOperand[] => 'predicates' in test
  ? test.predicates.flatMap(predicateOperands) : test.kind === 'truthy' ? browserRowOperands(test.operand)
    : [...browserRowOperands(test.left), ...browserRowOperands(test.right)];

export const browserRowOperands = (row: BrowserRowBranch): BrowserRowOperand[] => 'test' in row
  ? [...predicateOperands(row.test), ...browserRowOperands(row.then), ...browserRowOperands(row.else)]
  : 'choices' in row ? [...row.choices, row.otherwise]
    : 'round' in row ? browserRowOperands(row.round)
      : 'operator' in row ? [...browserRowOperands(row.left), ...browserRowOperands(row.right)] : [row];

export function browserRowLookups(template: string): BrowserRowLookup[] {
  const whole = parseBrowserRowLookup(template);
  if (whole) return [whole];
  const row = parseBrowserRowExpression(template);
  return row ? browserRowOperands(row).flatMap(operand => 'lookup' in operand ? [operand.lookup] : []) : [];
}

/** Exact source ranges of the operands of a parsed conditional. Fallback
 * branches keep their own missing-value semantics. */
export const browserRowConditionalReferences = (template: string): Array<{ path: string[]; start: number; end: number }> | undefined => {
  const row = parseBrowserRowExpression(template, true);
  if (!row || 'choices' in row) return;
  return browserRowOperands(row).flatMap(operand => {
    if ('path' in operand && operand.span) return [{ path: operand.path, ...operand.span }];
    if ('lookup' in operand) return browserRowLookupMatches(operand.lookup)
      .flatMap(({ path, span }) => span ? [{ path, ...span }] : []);
    return [];
  });
};
