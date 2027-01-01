/** D-437 §4.2 — `output.import`: what makes a recipe an import. The recipe reads one part of a vendor's list and shapes its
 *  records, and Recued does the rest. A part is run again after a failure or a restart, so each rule here is one whose
 *  breach would lose records or do something twice.
 *
 *  What a pack's own operation does is known only where the pack is installed: the server starts no import whose steps it
 *  cannot prove to read (`isProvablyReadOnly`). */

import { kernelOpDelivers, kernelOpIsWatcher, kernelOpRiskTier, kernelOpSpendsPerRun, parseOpId, recipeOpIds } from '@recued/contracts';
import type { AddFn } from './helpers.js';

const KNOWN_IMPORT_KEYS: ReadonlySet<string> = new Set(['rows', 'next', 'list', 'last', 'total', 'account', 'save']);
/** One ref to a step's result and nothing around it: the value arrives as it is, not as text. */
const ONE_STEP_REF = /^\{\{\s*step\.[A-Za-z_][A-Za-z0-9_.-]*\s*\}\}$/;
/** The same, or a setting: what the app that hands a list in says about it. */
const ONE_SETTING_OR_STEP_REF = /^\{\{\s*(?:config|step)\.[A-Za-z_][A-Za-z0-9_.-]*\s*\}\}$/;
const NEXT_REF = /^\{\{\s*step\.([A-Za-z_][A-Za-z0-9_-]*)\.next_position\s*\}\}$/;
const POSITION_REF = /^\{\{\s*context\.import\.position\s*\}\}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const stepsOf = (r: Record<string, unknown>): Array<Record<string, unknown>> => (Array.isArray(r.steps) ? r.steps.filter(isRecord) : []);

export const validateImport = (r: Record<string, unknown>, add: AddFn): void => {
  const output = isRecord(r.output) ? r.output : {};
  const parts = stepsOf(r).filter((step) => typeof step.from === 'string' && POSITION_REF.test(step.from));
  if (output.import === undefined) {
    if (parts.length > 0) {
      add('error', 'import_position_without_import', 'output',
        'Recued hands out {{context.import.position}} only to an import: say in output.import what each part gives');
    }
    return;
  }
  const at = 'output.import';
  if (!isRecord(output.import)) {
    add('error', 'output_import_shape', at, 'output.import must be an object with rows and next');
    return;
  }
  const { rows, next, list, last, total, account, save } = output.import;
  for (const key of Object.keys(output.import)) {
    if (!KNOWN_IMPORT_KEYS.has(key)) {
      add('error', 'output_import_unknown_key', `${at}.${key}`, `${key} is not a field of an import: it carries only ${[...KNOWN_IMPORT_KEYS].join(' / ')}`);
    }
  }
  const oneRef = (value: unknown): boolean => typeof value === 'string' && ONE_STEP_REF.test(value);
  if (!oneRef(rows)) add('error', 'output_import_rows', `${at}.rows`, 'rows must be one reference to the step that shaped the records, such as "{{step.customers}}"');
  for (const [key, value] of [['total', total], ['account', account]] as const) {
    if (value !== undefined && !oneRef(value)) add('error', 'output_import_value', `${at}.${key}`, `${key} must be one reference to a step's result`);
  }

  // §5 — the list comes from a vendor, or an app hands it in: `next` says how the one goes on, `list` and `last` the other.
  const reader = typeof next === 'string' ? NEXT_REF.exec(next)?.[1] : undefined;
  if (list !== undefined || last !== undefined) {
    for (const [key, value, says] of [['list', list, 'the name the app gives its list'], ['last', last, 'whether this is the last part']] as const) {
      if (typeof value !== 'string' || !ONE_SETTING_OR_STEP_REF.test(value)) {
        add('error', 'output_import_list', `${at}.${key}`, `${key} must be one reference to ${says}, such as "{{config.${key}}}": a list that an app hands in needs both list and last`);
      }
    }
    if (next !== undefined || parts.length > 0) {
      add('error', 'output_import_list', `${at}.list`, 'an app hands this list in, so nothing reads one: leave out next, and a step\'s "from": "{{context.import.position}}"');
    }
    if (save === undefined) add('error', 'output_import_save', `${at}.save`, 'a list that an app hands in is there to be saved: name the pack\'s batch operation in save');
  } else if (reader === undefined || !parts.some((step) => step.id === reader)) {
    add('error', 'output_import_next', `${at}.next`,
      'next must be {{step.<id>.next_position}} of the step that reads the list, and that step needs "from": "{{context.import.position}}"');
  } else if (parts.length > 1) {
    add('error', 'output_import_next', `${at}.next`, 'an import reads one list: only one step can start from {{context.import.position}}');
  }
  if (save !== undefined && (typeof save !== 'string' || parseOpId(save)?.tier !== 'pack')) {
    add('error', 'output_import_save', `${at}.save`, 'save must name the pack\'s own batch operation, such as "recued-core.month-end-closer.task.batch"');
  }

  if (output.exchange !== undefined) add('error', 'output_import_only_reads', 'output.exchange', 'an import sends nothing: it cannot have an output.exchange');
  for (const key of ['auto_run', 'event_triggers', 'webhook_triggers', 'trigger_steps'] as const) {
    const value = r[key];
    if (value === undefined || (Array.isArray(value) && value.length === 0)) continue;
    add('error', 'output_import_by_itself', key, `an import is started by hand or by an app, never by itself: leave out ${key}`);
  }
  for (const op of recipeOpIds({ ...r, output: undefined })) {   // its steps' own: what it saves with is `save`
    if (parseOpId(op)?.tier !== 'kernel') continue;
    if (kernelOpRiskTier(op) === 'read' && !kernelOpDelivers(op) && !kernelOpIsWatcher(op) && !kernelOpSpendsPerRun(op)) continue;
    add('error', 'output_import_only_reads', at,
      `an import only reads and reshapes, because each part can be run again, and "${op}" does more. Recued saves the records itself, through save`);
  }
  stepsOf(r).forEach((step) => {
    if (step.foreach === undefined || step.foreach === null || typeof step.op !== 'string') return;
    const parsed = parseOpId(step.op);
    if (parsed?.tier !== 'pack' && !/^core\.(?:crm|acct)\./.test(step.op)) return;
    add('warn', 'output_import_call_per_record', `steps.${String(step.id)}`,
      'this calls the vendor once for every record. At a vendor that allows 5,000 calls a day, 100,000 records take 20 days: ask for the fields with the list where it can give them');
  });
};
