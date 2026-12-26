/** An optional setting that nobody gave a value for, in each way a run can meet one: what it is, how the recipe reads it, the
 *  run's settings, and the steps that go before. */
export const GIVEN = { given: { label: 'Given', type: 'string', optional: true } };

export const NOBODY_GAVE_ONE: Array<[string, string, Record<string, unknown>, unknown[]]> = [
  ['never filled in', '{{config.given}}', {}, []],
  ['left empty', '{{config.given}}', { given: '' }, []],
  ['nothing', '{{config.given}}', { given: null }, []],
  ['only spaces, which a step trims', '{{step.tidy}}', { given: '  ' }, [{ id: 'tidy', transform: 'trim', input: '{{config.given}}' }]],
];
