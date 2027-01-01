/** D-427 §3.5 — a start that hands its recipe the file whose arrival started it. */
import { describe, expect, it } from 'vitest';

import { ownerOnlyWriteSteps, type StepWrite } from '../ai-decided-writes.js';
import { configFilledBy, fileSettingsOf, importShortfallOf, isFileArrivalPattern, isProgramsOwnFile } from '../file-start.js';

const variables = {
  file: { type: 'file_ref', label: 'Statement' }, note: { type: 'file_ref', label: ' ' }, many: { type: 'file_ref[]', label: 'Files' },
  account: { type: 'string', label: 'Account' }, currency: 'GBP', owner: null,
};

describe('a start that fills in a file setting', () => {
  it('can fill in a setting that holds one file, by its label or its key', () => {
    expect(fileSettingsOf({ variables })).toEqual([{ key: 'file', label: 'Statement' }, { key: 'note', label: 'note' }]);
    expect(fileSettingsOf({})).toEqual([]);
  });

  it('is on the arrival of a file and nothing else', () => {
    for (const pattern of ['data.file.bank.file.created', 'data.file.*.file.created']) expect(isFileArrivalPattern(pattern), pattern).toBe(true);
    for (const pattern of ['data.file.bank.file.updated', 'data.file.bank.*.created', 'data.file.**', 'data.mail.work.message.created', '**']) {
      expect(isFileArrivalPattern(pattern), pattern).toBe(false);
    }
  });

  it('gives the run the file that arrived, and any other run nothing', () => {
    expect(configFilledBy('file', { platform: 'file', record_id: 'file:1' })).toEqual({ file: 'file:1' });
    expect(configFilledBy(undefined, { platform: 'file', record_id: 'file:1' })).toBeUndefined();
    expect(configFilledBy('file', { platform: 'mail', record_id: 'm1' })).toBeUndefined();
    expect(configFilledBy('file', undefined)).toBeUndefined();
  });
});

describe('a file a program made for itself', () => {
  it('is known by its name, or by a folder it lies in', () => {
    for (const filename of ['.DS_Store', '~$budget.xlsx', '.~lock.budget.ods#', 'january.csv.crdownload', 'x7.csv.part', '~WRL0001.TMP', 'Thumbs.db', 'desktop.ini']) {
      expect(isProgramsOwnFile({ filename }), filename).toBe(true);
    }
    // Safari's download under way: a folder that holds the file.
    expect(isProgramsOwnFile({ filename: 'january.csv', path: '2027/january.csv.download/january.csv' })).toBe(true);
  });

  it('is not one a person puts there', () => {
    for (const filename of ['january.csv', 'Statement 2026-12.pdf', 'part 2.xlsx', 'download.csv', 'a.b.c.docx', '~notes.txt', 'desktop.ini.txt']) {
      expect(isProgramsOwnFile({ filename, path: `Bills.2027/${filename}` }), filename).toBe(false);
    }
    for (const file of [undefined, {}, { filename: null }]) expect(isProgramsOwnFile(file)).toBe(false);
  });
});

describe('what an import left out of its file', () => {
  const whole = { rows_read: 3, written: 1, replayed: 1, updated: 0, skipped: 1, failed: 0, not_attempted: 0, unparsed: 0, columns_missing: [] };
  const nothing = { rows: 3, not_recorded: 0, unreadable: 0, columns_missing: [] };

  it('is nothing for one that took every line, those already there among them, one that only checked, and any other result', () => {
    // An older server says nothing of missing columns.
    for (const result of [whole, { ...whole, columns_missing: undefined }, { ...whole, failed: 3, dry_run: true }, { rows_read: 3 }, { failed: 2 }, [], 'text', null, undefined]) {
      expect(importShortfallOf(result), JSON.stringify(result)).toBeUndefined();
    }
  });

  it('is each thing nobody would hear of', () => {
    expect(importShortfallOf({ ...whole, failed: 1, not_attempted: 1 })).toEqual({ ...nothing, not_recorded: 2 });
    expect(importShortfallOf({ ...whole, unparsed: 2 })).toEqual({ ...nothing, unreadable: 2 });
    // Recorded without its amounts, and no line failed.
    expect(importShortfallOf({ ...whole, columns_missing: ['Amount'] })).toEqual({ ...nothing, columns_missing: ['Amount'] });
  });
});

describe('what the file says counts as words from outside (D-416)', () => {
  const writeOf = (step: Readonly<Record<string, unknown>>): StepWrite | undefined =>
    step.op === 'read' ? { risk: 'read', reach: 'owner' } : step.op === 'keep' ? { risk: 'write', reach: 'owner' } : undefined;
  const free = (event: string | undefined, file: string, key = '{{step.opened.name}}') => [...ownerOnlyWriteSteps({ variables, steps: [
    { id: 'opened', op: 'read', args: { record: file } }, { id: 'kept', op: 'keep', args: { key, value: '{{step.opened.name}}' } },
  ] }, new Set(), writeOf, event !== undefined ? { event } : undefined)];
  const FILE = 'data.file.bank.file.created';

  it('a write whose record the arrived file picks asks, however the recipe names the setting', () => {
    for (const named of ['{{config.file}}', 'files/{{ config.note }}', '{{config}}', '{{config.{{step.which}}}}']) {
      expect(free(FILE, named), named).toEqual([]);
    }
    // The file only fills the write in, or the step reads another setting.
    expect(free(FILE, '{{config.file}}', 'last')).toEqual(['kept']);
    expect(free(FILE, '{{config.account}}')).toEqual(['kept']);
  });

  it('in a run no file started, a file the owner saved is their own', () => {
    for (const event of [undefined, 'data.mail.work.message.created']) expect(free(event, '{{config.file}}')).toEqual(['kept']);
    // Started by something the pattern leaves open: it may have been a file.
    expect(free('**', '{{config.file}}')).toEqual([]);
  });
});
