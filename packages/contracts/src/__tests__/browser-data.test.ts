import { describe, expect, it } from 'vitest';
import { browserActReadsOnly, parseBrowserActSteps } from '../browser-act.js';
import { BROWSER_DATA_MAX_OPERATIONS, parseBrowserDataStep } from '../browser-data.js';
import { browserRowConditionalReferences, parseBrowserRowExpression, parseBrowserRowLookup } from '../browser-row-conditional.js';

describe('browser data step contract', () => {
  it('uses the final result when return repeats only the step name', () => {
    const step = { do: 'data', source: '$rows', as: 'summary', pipeline: [{ transform: 'count' }] };
    const canonical = parseBrowserDataStep(step);
    expect(canonical).toMatchObject({ ok: true, step });
    const repeated = { ...step, return: ['summary'] };
    expect(parseBrowserDataStep(repeated)).toEqual(canonical);
    expect(parseBrowserActSteps([repeated])).toEqual(parseBrowserActSteps([step]));
    const bind = { do: 'data', source: '$rows', as: 'summary' };
    expect(parseBrowserDataStep({ ...bind, return: ['summary'] })).toEqual(parseBrowserDataStep(bind));

    const named = { ...repeated, pipeline: [{ transform: 'count', id: 'summary' }] };
    expect(parseBrowserDataStep(named)).toMatchObject({ ok: true, step: named });
    const multiple = { ...step, pipeline: [{ transform: 'count', id: 'total' }] };
    expect(parseBrowserDataStep({ ...multiple, return: ['summary', 'total'] })).toMatchObject({ ok: false });
    expect(parseBrowserDataStep({ ...step, return: ['unbound'] })).toMatchObject({ ok: false });
    expect(parseBrowserDataStep({ ...repeated, select: ['total'] })).toMatchObject({ ok: false });
  });

  it('normalizes array concatenation into explicit assembly dependencies', () => {
    const value = { rows: '$head.head.concat($tail.result, $head.head).concat($other)',
      note: 'Keep $tail.result.concat($other) as text' };
    const parsed = parseBrowserDataStep({ do: 'data', pipeline: [{ transform: 'json_stringify', input: value }] });
    expect(parsed).toEqual({ ok: true, step: { do: 'data', pipeline: [{
      transform: 'json_stringify', input: { rows: '@0.concat(@1, @0).concat(@2)', note: value.note },
      lookup_sources: ['$head.head', '$tail.result', '$other'],
    }] } });
    if (!parsed.ok) throw Error(parsed.error);
    expect(parseBrowserDataStep(parsed.step)).toEqual(parsed);
    expect(parseBrowserDataStep({ do: 'data', pipeline: [{ transform: 'json_stringify',
      input: { rows: '@0.concat(@1)' }, lookup_sources: ['$head'] }] })).toMatchObject({ ok: false });
  });

  it('canonicalizes whole-dataset assembly and table row input aliases', () => {
    const source = 'data:11111111-1111-1111-1111-111111111111';
    const bindings = { start: '$input', selected: '$chosen', context: { data_ref: source } };
    const assemble = { transform: 'project', id: 'report', object: bindings, expression: '{{item}}' };
    const rows = { transform: 'table.rows', array: '$chosen', columns: ['Name'], id: 'report_rows' };
    const parse = (project: object, projection: object = rows) => parseBrowserDataStep({ do: 'data', source,
      pipeline: [{ transform: 'slice', start: 0, end: 2, id: 'chosen' }, project, projection] });
    const canonical = parse(assemble);
    expect(canonical).toMatchObject({ ok: true, step: { pipeline: [
      { transform: 'slice', start: 0, end: 2, id: 'chosen' }, assemble, rows,
    ] } });
    expect(parse({ transform: 'project', id: 'report', expression: bindings })).toEqual(canonical);
    expect(parse({ transform: 'project', id: 'report', object: bindings, input: { data_ref: source } })).toEqual(canonical);
    expect(parse(assemble, { transform: 'table.rows', input: '$chosen', columns: ['Name'], id: 'report_rows' })).toEqual(canonical);
    if (!canonical.ok) throw new Error(canonical.error);
    expect(parseBrowserDataStep(canonical.step)).toEqual(canonical);

    expect(parse({ transform: 'project', object: bindings, input: { data_ref: 'data:22222222-2222-2222-2222-222222222222' } }))
      .toMatchObject({ ok: false, error: expect.stringContaining('the exact data.source') });
    expect(parse(assemble, { ...rows, input: '$input' }))
      .toMatchObject({ ok: false, error: expect.stringContaining('table.rows chooses array or input') });
    const ordinary = { transform: 'project', expression: { source: '$chosen', label: '{{item.label}}' } };
    expect(parse(ordinary)).toMatchObject({ ok: true, step: { pipeline: [expect.anything(), ordinary, rows] } });
  });

  it('canonicalizes direct project input paths using the bounded item path grammar', () => {
    const project = (expression: unknown, transform: 'map' | 'project' = 'project') => parseBrowserDataStep({
      do: 'data', pipeline: [{ transform, expression }],
    });
    const expression = { label: '{{input.Label}}', details: ['{{ input["Displayed price"] }}', '{{input}}'] };
    const canonical = project({ label: '{{item.Label}}', details: ['{{item["Displayed price"]}}', '{{item}}'] });
    expect(canonical.ok).toBe(true);
    expect(project(expression)).toEqual(canonical);
    expect(project(expression, 'map')).toMatchObject({ ok: false });
    for (const invalid of ['{{input.constructor}}', '{{input.Price()}}', '{{input.Price}}{{item.Label}}']) {
      expect(project({ label: invalid })).toMatchObject({ ok: false });
    }
  });

  it('normalizes mixed project assemblies and keeps row templates and explicit inputs', () => {
    const manifest = { rows: '$rows', metadata: { complete: false, source: [['Archive', 0, null]] } };
    const count = { transform: 'count', id: 'total' };
    const parse = (project: object) => parseBrowserDataStep({ do: 'data', pipeline: [count, { transform: 'project', ...project }] });
    const canonical = parse({ object: manifest, expression: '{{item}}' });
    expect(canonical).toMatchObject({ ok: true, step: { pipeline: [count, { object: manifest, expression: '{{item}}' }] } });
    expect(parse({ object: manifest })).toEqual(canonical);
    expect(parse({ expression: manifest })).toEqual(canonical);
    if (!canonical.ok) throw new Error(canonical.error);
    expect(parseBrowserDataStep(canonical.step)).toEqual(canonical);

    const computed = { rows: '$rows', metadata: { labels: ['{{item.label}}'] } };
    expect(parse({ expression: computed })).toMatchObject({ ok: true, step: { pipeline: [count,
      { transform: 'project', expression: computed },
    ] } });
    expect(parse({ object: computed })).toMatchObject({ ok: true, step: { pipeline: [count,
      { transform: 'project', object: computed, expression: '{{item}}' },
    ] } });
    expect(parse({ object: manifest, input: '$total' })).toMatchObject({
      ok: false, error: expect.stringContaining('the exact data.source'),
    });
    expect(parse({ expression: { rows: '$rows', label: '{{item.bad' } })).toMatchObject({ ok: false });
  });

  it('binds each lookup operand once and keeps exact current row references', () => {
    const expression = " {{if lookup($left, 'ID', item.Record)['Visible state'] !== "
      + "lookup(data:$right, 'Other ID', item['Exact ID']).Status "
      + "then lookup($left, 'ID', item.Record).Value else '' end}} ";
    const plan = { do: 'data', pipeline: [{ transform: 'map', expression }] };
    const parsed = parseBrowserDataStep(plan);
    expect(parsed).toMatchObject({ ok: true, step: { pipeline: [{
      expression: expression.replaceAll('$left', '@0').replace('data:$right', '@1'), lookup_sources: ['$left', '$right'],
    }] } });
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parseBrowserDataStep(parsed.step)).toEqual(parsed);
    expect(browserRowConditionalReferences(expression)?.map(ref => expression.slice(ref.start, ref.end)))
      .toEqual(['item.Record', "item['Exact ID']", 'item.Record']);
    expect(parseBrowserDataStep({ ...plan, pipeline: [{
      transform: 'map', expression: expression.replaceAll('$left', '@2'), lookup_sources: ['$left'],
    }] })).toMatchObject({ ok: false, error: expect.stringContaining('lookup requires an exact retained reference') });
  });

  it('binds compound lookup keys and retains both match references in a conditional', () => {
    const lookup = 'lookup($registry, ["Org", "Ticket ID"], [item.Org, item["Ticket ID"]]).State';
    const expression = ' {{ if ' + lookup + ' === "open" then ' + lookup + ' else "" end }} ';
    const plan = { do: 'data', pipeline: [{ transform: 'map', expression }] };
    const parsed = parseBrowserDataStep(plan);
    expect(parsed).toMatchObject({ ok: true, step: { pipeline: [{
      expression: expression.replaceAll('$registry', '@0'), lookup_sources: ['$registry'],
    }] } });
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parseBrowserDataStep(parsed.step)).toEqual(parsed);
    expect(browserRowConditionalReferences(expression)?.map(ref => expression.slice(ref.start, ref.end)))
      .toEqual(['item.Org', 'item["Ticket ID"]', 'item.Org', 'item["Ticket ID"]']);
    for (const bad of [expression.replace('item.Org, ', ''), expression.replace('"Org", "Ticket ID"', '"Org", "Org"')]) {
      expect(parseBrowserDataStep({ ...plan, pipeline: [{ transform: 'map', expression: bad }] })).toMatchObject({ ok: false });
    }
  });

  it('binds indexed reads in row branches to their declared datasets', () => {
    const expression = '{{if item.primary then $fees[0]["Amount USD"] else data:$other[1].fee}}';
    const parse = (value: string) => parseBrowserDataStep({ do: 'data', pipeline: [{ transform: 'map', expression: value }] });
    const parsed = parse(expression);
    expect(parsed).toMatchObject({ ok: true, step: { pipeline: [{
      expression: '{{if item.primary then @0[0]["Amount USD"] else @1[1].fee}}',
      lookup_sources: ['$fees', '$other'],
    }] } });
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parseBrowserDataStep(parsed.step)).toEqual(parsed);
    expect(parse(expression.replace('[1].fee', '[item.index].fee'))).toMatchObject({ ok: false });
    expect(parse(expression.replace('[1].fee', '[1].constructor'))).toMatchObject({ ok: false });
    expect(browserRowConditionalReferences(expression)?.map(ref => expression.slice(ref.start, ref.end))).toEqual(['item.primary']);
  });

  it('gives a usable compound lookup form when a template supplies a computed key', () => {
    const parse = (state: string) => parseBrowserDataStep({ do: 'data', pipeline: [
      { transform: 'map', expression: { state } },
    ] });
    expect(parse('{{lookup($registry, item.Org + "|" + item.ID).State || ""}}')).toMatchObject({
      ok: false, error: expect.stringContaining('{{lookup($rows,["org","id"],[item.org,item.id]).field}}'),
    });
    expect(parse('{{lookup($registry,["Org","ID"],[item.Org,item.ID]).State || ""}}')).toMatchObject({ ok: true });
  });

  it('canonicalizes a lookup against a stored text key and tracks the constituent paths', () => {
    const match = 'lookup($rows,"key",item["Org Name"] + "|" + item[0]).State';
    const expression = '{{if ' + match + ' === "active" then ' + match + ' else "" end}}';
    const parse = (value: string) => parseBrowserDataStep({ do: 'data', pipeline: [{ transform: 'map', expression: value }] });
    const checked = parse(expression);
    expect(checked).toMatchObject({ ok: true, step: { pipeline: [{
      expression: expression.replaceAll('$rows', '@0'), lookup_sources: ['$rows'],
    }] } });
    if (!checked.ok) throw new Error(checked.error);
    expect(parseBrowserDataStep(checked.step)).toEqual(checked);
    expect(browserRowConditionalReferences(expression)?.map(ref => expression.slice(ref.start, ref.end)))
      .toEqual(['item["Org Name"]', 'item[0]', 'item["Org Name"]', 'item[0]']);
    for (const operand of ['item.Org + item.id', 'item.Org + "|" + item.constructor', 'item.Org + "|" + fetch(item.id)']) {
      expect(parse('{{lookup($rows,"key",' + operand + ').State}}')).toMatchObject({ ok: false });
    }
  });

  it('parses optional lookup projections without changing quoted keys or allowing prototype access', () => {
    const parse = (path: string) => parseBrowserDataStep({ do: 'data', pipeline: [
      { transform: 'map', expression: '{{lookup($rows,"id",item.id)' + path + ' ?? ""}}' },
    ] });
    expect(parse('?.[1]?.["a?.b"]')).toMatchObject({ ok: true, step: { pipeline: [
      { expression: '{{lookup(@0,"id",item.id)?.[1]?.["a?.b"] ?? ""}}', lookup_sources: ['$rows'] },
    ] } });
    expect(parse('?.["constructor"]')).toMatchObject({ ok: false });
    const compound = 'lookup($rows,["group","id"],[item.group,item.id])';
    const dotted = '{{' + compound + '?.\'state.with spaces\' ?? ""}}';
    expect(parseBrowserRowLookup(dotted)).toEqual(parseBrowserRowLookup('{{' + compound + '?.["state.with spaces"] ?? ""}}'));
    expect(parseBrowserRowLookup(dotted)?.path).toEqual(['state.with spaces']);
    expect(parse('.\'constructor\'')).toMatchObject({ ok: false });
  });

  it('reports the actual oversized pipeline and accepts the same transforms in two named stages', () => {
    const operations = Array.from({ length: 24 }, () => ({ transform: 'trim' }));
    const program = { do: 'data', pipeline: operations };
    expect(parseBrowserDataStep(program)).toMatchObject({
      ok: false, error: expect.stringMatching(/24 transforms.*at most 20 transforms.*source:"\$name"/u),
    });
    expect(parseBrowserActSteps([
      { ...program, as: 'cleaned', pipeline: operations.slice(0, 20) },
      { ...program, source: '$cleaned', pipeline: operations.slice(20) },
    ])).toMatchObject({ ok: true });
  });

  it('accepts collect then pure computation, while preserving the boundary against later browser actions', () => {
    const collect = { do: 'collect', items: 'article', fields: { name: 'b' }, max_pages: 1 };
    const data = { do: 'data', pipeline: [{ transform: 'count' }] };
    const parsed = parseBrowserActSteps([collect, data]);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(browserActReadsOnly(parsed.steps)).toBe(true);
    expect(parseBrowserActSteps([collect, data, { do: 'click', text: 'Next' }])).toMatchObject({ ok: false });
    expect(parseBrowserActSteps([{ do: 'table', ref: 'e2' }, data])).toMatchObject({ ok: true });
    expect(parseBrowserActSteps([{ ...data, page: '1:DOC' }])).toMatchObject({ ok: false });
    expect(parseBrowserActSteps([{ do: 'table', ref: 'e2', selector: 'table' }])).toMatchObject({ ok: false });
  });
  it('rejects side effects, ambiguous output names, malformed references and excessive plans', () => {
    for (const value of [
      { pipeline: [{ transform: 'wait' }] }, { pipeline: [{ transform: 'map', apply: 'pii-restore' }] },
      { pipeline: [{ transform: 'count', id: 'input' }] }, { pipeline: [{ transform: 'count', id: 'n' }, { transform: 'count', id: 'n' }] },
      { pipeline: [{ transform: 'count' }], return: ['absent'] }, { source: 'guessed', pipeline: [{ transform: 'count' }] },
      { describe: ['count'], pipeline: [{ transform: 'count' }] }, { pipeline: new Array(21).fill({ transform: 'count' }) },
      JSON.parse('{"pipeline":[{"transform":"set","field":"x","value":{"__proto__":1}}]}'),
    ]) expect(parseBrowserDataStep({ do: 'data', ...value })).toMatchObject({ ok: false });
    expect(parseBrowserDataStep({ do: 'data', describe: [] })).toMatchObject({ ok: true });
    expect(parseBrowserDataStep({ do: 'data', source: 'latest', pipeline: [{ transform: 'count' }] })).toMatchObject({ ok: true, step: { source: 'latest' } });
  });

  it('canonicalizes explicit namespaced aliases without changing exact handles or literal text', () => {
    const source = 'data:' + 'a'.repeat(36);
    const input = { reference: { data_ref: 'data:earlier_result' }, literal: 'data:earlier_result' };
    const step = { do: 'data', source, pipeline: [{ transform: 'json_stringify', input }] };
    expect(parseBrowserDataStep(step)).toMatchObject({ ok: true, step: { source, pipeline: [{
      input: { reference: '$earlier_result', literal: input.literal },
    }] } });
    expect(parseBrowserDataStep({ ...step, source: 'data:$earlier_result' })).toMatchObject({ ok: true, step: { source: '$earlier_result' } });
    expect(parseBrowserDataStep({ ...step, source: 'data:input' })).toMatchObject({ ok: false });
  });

  it('canonicalizes wrapped pipeline operands without changing exact capture references', () => {
    const source = 'data:' + 'a'.repeat(36);
    const program = { do: 'data', source, pipeline: [
      { transform: 'table.project', array: { data_ref: source }, columns: ['Status'], id: 'selected' },
      { transform: 'table.concat', array: { data_ref: '$input' }, other: { data_ref: '$selected' }, schema: 'strict' },
    ] };
    const parsed = parseBrowserDataStep(program);
    expect(parsed).toMatchObject({ ok: true, step: { source, pipeline: [
      program.pipeline[0], { ...program.pipeline[1], array: '$input', other: '$selected' },
    ] } });
    expect(parsed.ok && parseBrowserDataStep(parsed.step)).toEqual(parsed);
  });

  it('rejects misleading code/text projections with a usable repair while retaining data templates and arithmetic', () => {
    const parse = (expression: unknown) => parseBrowserDataStep({ do: 'data', pipeline: [{ transform: 'map', expression }] });
    expect(parse('{"family": {{item.group}}, "count": {{item.count}}}')).toMatchObject({ ok: false, error: expect.stringContaining('actual JSON object') });
    for (const expression of ['parseInt({{item.text}}.split(" ")[0])', '{{item.text}}.replace("x", "")',
      { code: 'Math.floor({{item.amount}})' }, '{{item.text.replace("x", "")}}']) {
      expect(parse(expression)).toMatchObject({ ok: false, error: expect.stringContaining('JavaScript') });
    }
    for (const expression of [{ name: '{{item.text}}', count: '{{item.count}}' }, ['{{item.text}}', '{{item.count}}'],
      { name: '{{item["Student Name"]}}' },
      'Label ({{item.id}})', 'docs/{{item.id}}', '[{{item.id}}]', '{{item.amount}} / 100', 'floor({{item.amount}} / 100)', '{"literal":1}']) {
      expect(parse(expression)).toMatchObject({ ok: true });
    }
  });
  it('gives a weekday projection repair for a refused date expression', () => {
    const parse = (operation: Record<string, unknown>) => parseBrowserDataStep({ do: 'data', pipeline: [operation] });
    const refused = parse({ transform: 'map', expression: { weekday: '{{new Date(item.calendar_date).getDay()}}' } });
    expect(refused).toMatchObject({ ok: false, error: expect.stringMatching(/Act table.*date_format.*format:"dddd"/) });
    expect(parse({ transform: 'map', apply: 'date_format', field: 'Calendar date', format: 'dddd', output_field: 'weekday' }))
      .toMatchObject({ ok: true });
  });

  it('binds integer rounding to the existing row paths and lookup sources', () => {
    const template = '  {{Math.round(Number(lookup($rates, "Key", item.id).Rate) * item["Quoted amount"])}}  ';
    const parse = (expression: string) => parseBrowserDataStep({ do: 'data', pipeline: [{ transform: 'map', expression }] });
    expect(parse(template)).toMatchObject({ ok: true, step: { pipeline: [{
      expression: template.replace('$rates', '@0'), lookup_sources: ['$rates'],
    }] } });
    for (const value of [template, template.replace('Math.round', 'round')]) {
      expect(parseBrowserRowExpression(value)).toMatchObject({
        round: { operator: '*', right: { path: ['Quoted amount'] } },
      });
      expect(browserRowConditionalReferences(value)?.map(ref => value.slice(ref.start, ref.end)))
        .toEqual(['item.id', 'item["Quoted amount"]']);
    }
    for (const expression of ['{{Math.round(item.value, 2)}}', '{{Math.floor(item.value)}}',
      '{{Math.round(Number(item.value.replace(",", "")))}}', '{{Math.round(item.value); item.value}}']) {
      expect(parse(expression)).toMatchObject({ ok: false });
    }
    expect(parse('{{' + 'round('.repeat(9) + 'item.value' + ')'.repeat(9) + '}}')).toMatchObject({ ok: false });
  });

  it('observes exact scalar test references without turning standalone fallbacks into Booleans', () => {
    const condition = '  {{if item["Registry Access"] and (item.state != "closed")}}Open{{else}}{{end}}  ';
    const inputs = browserRowConditionalReferences(condition);
    expect(inputs?.map(ref => [ref.path, condition.slice(ref.start, ref.end)])).toEqual([
      [['Registry Access'], 'item["Registry Access"]'], [['state'], 'item.state'],
    ]);
    expect(parseBrowserRowExpression('{{item.field || item.backup}}')).toEqual({
      kind: 'falsy', choices: [{ path: ['field'] }], otherwise: { path: ['backup'] },
    });
    expect(parseBrowserRowExpression('{{item.field && item.backup}}')).toBeUndefined();
    expect(parseBrowserDataStep({ do: 'data', pipeline: [{ transform: 'map',
      expression: '{{if item.contents.split(",")}}open{{else}}{{end}}' }] })).toMatchObject({ ok: false });
  });

  it('keeps operand paths and lookup bindings inside typed branches', () => {
    const expression = '  {{if item.ready}} {{Number(lookup($new, ["Item", "Date"], [item.name, item.date]).Amount) - to_number(item["Prior Amount"])}} {{else}}{{null}}{{end}} ';
    const step = { do: 'data', pipeline: [{ transform: 'map', expression }] };
    const parsed = parseBrowserDataStep(step);
    expect(parsed).toMatchObject({ ok: true, step: { pipeline: [{
      expression: expression.replace('$new', '@0'), lookup_sources: ['$new'],
    }] } });
    const references = browserRowConditionalReferences(expression);
    expect(references?.map(ref => expression.slice(ref.start, ref.end)))
      .toEqual(['item.ready', 'item.name', 'item.date', 'item["Prior Amount"]']);
    const invalid = '{{if item.ready then item.value.replace(",", "") - 1 else null}}';
    expect(parseBrowserDataStep({ ...step, pipeline: [{ transform: 'map', expression: invalid }] })).toMatchObject({ ok: false });
  });

  it('canonicalizes unambiguous branch and array append inputs while keeping text concatenation', () => {
    const parse = (op: Record<string, unknown>) => parseBrowserDataStep({ do: 'data', pipeline: [op] });
    const field = { transform: 'filter', field: 'Access', operator: 'not_equal' };
    expect(parse({ ...field, input: '$joined', value_from: '$joined.right_Access' })).toMatchObject({
      ok: true, step: { pipeline: [{ ...field, array: '$joined', other_field: 'right_Access' }] },
    });
    expect(parse({ ...field, input: '$joined', array: '$input' })).toMatchObject({
      ok: false, error: expect.stringContaining('filter chooses array or input'),
    });
    for (const [op, canonical] of [
      [{ array: '$second' }, { other: '$second' }],
      [{ other: '$second' }, { other: '$second' }],
      [{ array: '$first', other: '$second' }, { array: '$first', other: '$second' }],
      [{ input: '$first', other: '$second' }, { array: '$first', other: '$second' }],
    ]) {
      expect(parse({ transform: 'concat', id: 'combined', ...op })).toMatchObject({
        ok: true, step: { pipeline: [{ transform: 'array.concat', id: 'combined', ...canonical }] },
      });
    }
    const ref = 'data:00000000-0000-0000-0000-000000000002';
    expect(parse({ transform: 'array.concat', input: ref, other: '$second' })).toMatchObject({
      ok: true, step: { pipeline: [{ transform: 'array.concat', array: { data_ref: ref }, other: '$second' }] },
    });
    for (const [input, array] of [['$amounts', '$amounts'], [ref, { data_ref: ref }]]) {
      expect(parse({ transform: 'currency_convert', input })).toMatchObject({
        ok: true, step: { pipeline: [{ transform: 'currency_convert', array }] },
      });
    }
    expect(parse({ transform: 'currency_convert', input: '$amounts', array: ref })).toMatchObject({
      ok: false, error: expect.stringContaining('currency_convert chooses array or input'),
    });
    for (const transform of ['concat', 'array.concat']) {
      expect(parse({ transform, input: '$first', array: '$also_first', other: '$second' })).toMatchObject({
        ok: false, error: expect.stringContaining('chooses array or input'),
      });
    }
    expect(parse({ transform: 'concat', values: ['a', 'b'] })).toMatchObject({
      ok: true, step: { pipeline: [{ transform: 'concat', values: ['a', 'b'] }] },
    });
  });

  it('binds exact references only in typed dataset operands', () => {
    const ref = 'data:00000000-0000-0000-0000-000000000002';
    const parse = (op: Record<string, unknown>) => parseBrowserDataStep({ do: 'data', pipeline: [op] });
    for (const [authored, canonical, key] of [
      ['concat', 'array.concat', 'other'],
      ['array.concat', 'array.concat', 'other'],
      ['table.concat', 'table.concat', 'other'],
      ['table.join', 'table.join', 'other'],
      ['table.diff', 'table.diff', 'other'],
      ['enrich_by', 'enrich_by', 'with'],
    ] as const) {
      expect(parse({ transform: authored, [key]: ref })).toMatchObject({
        ok: true, step: { pipeline: [{ transform: canonical, [key]: { data_ref: ref } }] },
      });
    }
    expect(parse({ transform: 'concat', values: [ref, 'literal'] })).toMatchObject({
      ok: true, step: { pipeline: [{ transform: 'concat', values: [ref, 'literal'] }] },
    });
    expect(parse({ transform: 'json_stringify', input: { label: ref } })).toMatchObject({
      ok: true, step: { pipeline: [{ transform: 'json_stringify', input: { label: ref } }] },
    });
  });

  it('binds an exact filtered enrichment source and keeps comparison values literal', () => {
    const ref = 'data:00000000-0000-0000-0000-000000000002';
    const where = [{ field: 'Revision', operator: 'equal', value: '$retired' }];
    const parse = (withRows: unknown) => parseBrowserDataStep({ do: 'data', pipeline: [{
      transform: 'enrich_by', with: withRows, key: 'ID', fields: { state: 'State' },
    }] });
    for (const withRows of [{ source: ref, where }, [{ source: { data_ref: ref }, where }]]) {
      const result = parse(withRows);
      expect(result).toMatchObject({ ok: true, step: { pipeline: [{ with: { source: { data_ref: ref }, where } }] } });
      if (!result.ok) throw new Error(result.error);
      expect(parseBrowserDataStep(result.step)).toEqual(result);
    }
    expect(parse([{ source: 'publisher', where: [] }])).toMatchObject({
      ok: true, step: { pipeline: [{ with: [{ source: 'publisher', where: [] }] }] },
    });
    expect(parse({ source: ref, where: [{ ...where[0], operator: 'contains' }] })).toMatchObject({ ok: false });
  });

  it('lowers ranking conditions to a bounded filter on the same input branch', () => {
    const first = { transform: 'slice', end: 3, id: 'published' };
    const rank = { transform: 'max_by', field: 'Credit', value_type: 'number', id: 'winner' };
    const condition = { field: 'Ends', operator: 'less_or_equal', value_from: '$published.Closes' };
    const next = { transform: 'coalesce', values: ['$winner.Credit'] };
    const scoped = { ...rank, array: '$published', mode: 'any', conditions: [condition] };
    const parsed = parseBrowserDataStep({ do: 'data', pipeline: [first, scoped, next] });
    expect(parsed).toMatchObject({ ok: true, step: { pipeline: [first,
      { transform: 'filter', array: '$published', mode: 'any', conditions: [
        { field: 'Ends', operator: 'less_or_equal', other_field: 'Closes' },
      ] }, rank, next] } });
    expect(parsed.ok && parseBrowserDataStep(parsed.step)).toEqual(parsed);
    expect(parseBrowserDataStep({ do: 'data', pipeline: [{ ...scoped, conditions: [] }] })).toMatchObject({ ok: false });
    expect(parseBrowserDataStep({ do: 'data', pipeline: [{ ...scoped, value_type: 'text' }] })).toMatchObject({ ok: false });
    expect(parseBrowserDataStep({ do: 'data', pipeline: [...Array.from({ length: BROWSER_DATA_MAX_OPERATIONS - 2 }, () => ({ transform: 'slice', end: 4 })), first, scoped] }))
      .toMatchObject({ ok: false, error: expect.stringContaining('expanded plan') });
  });

  it('identifies unsupported transform names and explains the registered deduplication operations', () => {
    const refused = (transform: string) => parseBrowserDataStep({ do: 'data', pipeline: [{ transform }] });
    expect(refused('deduplicate')).toMatchObject({ ok: false,
      error: expect.stringContaining('unsupported transform "deduplicate". Use "unique" with field or keys') });
    expect(refused('drop_rows')).toMatchObject({ ok: false, error: expect.stringContaining('unsupported transform "drop_rows"') });
    expect(refused('unstructured display value')).toMatchObject({ ok: false,
      error: expect.not.stringContaining('unstructured display value') });
  });

  it('attaches only bounded known transform discovery to data authoring failures, including unknown names', () => {
    const failed = parseBrowserActSteps([{ do: 'data', pipeline: [{ transform: 'map', expression: '{{item.parts[item.index]}}' }, { transform: 'map' }, { transform: 'count' }] }]);
    expect(failed).toMatchObject({ ok: false, data_schema_step: { do: 'data', describe: ['map', 'count'] } });
    expect(parseBrowserActSteps([{ do: 'data', pipeline: [{ transform: 'made-up' }] }])).toMatchObject({ ok: false, data_schema_step: { do: 'data', describe: [] } });
    expect(parseBrowserActSteps([{ do: 'wait', gone: '#unknown' }])).not.toHaveProperty('data_schema_step');
  });
});
