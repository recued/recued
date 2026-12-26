/** D-410 slice 2 — what a run nobody watched made or changed, in the owner's words, on a record's page and on the run's
 *  page in Logs, each linking to the other (spec §8, §17). */
import { describe, expect, it } from 'vitest';
import type { RunLedgerEntry } from '@recued/contracts';

import { ledgerEntryOnRecord, ledgerEntryOnRun, ledgerRecordHref, ledgerRunHref, runStartedByWords } from '../data/run-ledger-words.js';
import { recordsRecordAddress } from '../data/records-navigation.js';

const made: RunLedgerEntry = {
  action: 'made', record: { kind: 'records', publisher: 'recued-core', pack_slug: 'invoice-book', entity: 'invoice', id: 'inv_3' },
  operation_id: 'recued-core.invoice-book.invoice.create', run_id: 'run-1', run_kind: 'schedule', at: Date.UTC(2026, 10, 3, 9, 0),
  recipe_id: 'invoice-intake', recipe_name: 'Invoice intake',
};

describe('a ledger entry, in words', () => {
  it('on the record: made or changed, by which recipe, how it ran, and when', () => {
    expect(ledgerEntryOnRecord(made)).toMatch(/^Made by Invoice intake, on a schedule, .+/);
    expect(ledgerEntryOnRecord({ ...made, action: 'changed', run_kind: 'ai_automation', recipe_name: undefined }))
      .toMatch(/^Changed by invoice-intake, by an AI automation, /);
  });

  it('on the run: what it made, linking to the record; a vendor\'s record names itself and has no page here', () => {
    expect(ledgerEntryOnRun(made)).toBe('Made: invoice inv_3');
    expect(ledgerRecordHref(made)).toBe(recordsRecordAddress({ owner: { publisher: 'recued-core', pack_slug: 'invoice-book' }, entity: 'invoice', id: 'inv_3' }));
    const vendor = { ...made, action: 'changed', record: { kind: 'op', catalog_slug: 'xero', resource: 'bill', id: 'B-7' } } as RunLedgerEntry;
    expect(ledgerEntryOnRun(vendor)).toBe('Changed: bill B-7');
    expect(ledgerRecordHref(vendor)).toBeUndefined();
    expect(ledgerRunHref(made)).toBe('#logs/run-1');
  });

  it('D-410 slice 4b — a work record names its kind, and links its page: on Data, an asset\'s on Yours', () => {
    const task = { ...made, run_kind: 'ai_automation', record: { kind: 'work', entity: 'task', id: 't-1' } } as RunLedgerEntry;
    expect(ledgerEntryOnRun(task)).toBe('Made: task t-1');
    expect(ledgerRecordHref(task)).toBe('#data/task/t-1');
    expect(ledgerRecordHref({ ...task, record: { kind: 'work', entity: 'booking', id: 'b 1' } })).toBe('#data/booking/b%201');
    expect(ledgerRecordHref({ ...task, record: { kind: 'work', entity: 'asset', id: 'a-1' } })).toBe('#yours/asset/a-1');
  });

  it('D-410 slice 4b — a work record a case made links to its automation\'s cases in Chat; a run\'s to the run in Logs', () => {
    const task = { ...made, run_id: 'case-1', run_kind: 'ai_automation', dish_id: 'dsh_desk',
      record: { kind: 'work', entity: 'task', id: 't-1' } } as RunLedgerEntry;
    expect(ledgerRunHref(task)).toBe('#chat/cases/dsh_desk');
    // The case is no run in Logs; a run an automation's call started is, and so is a rule's run that made a task.
    const vendor = { ...task, record: { kind: 'op', catalog_slug: 'todoist', resource: 'task', id: 'T-7' }, run_id: 'run-9' } as RunLedgerEntry;
    expect(ledgerRunHref(vendor)).toBe('#logs/run-9');
    expect(ledgerRunHref({ ...task, run_kind: 'rule', run_id: 'run-3' })).toBe('#logs/run-3');
  });

  it('D-410 slice 4b — what started a run: the record by its title, and the automation that made it, then a link to each', () => {
    const record = { kind: 'work', entity: 'task', id: 't-1' } as const;
    const entry = { ...made, run_id: 'case-1', run_kind: 'ai_automation', dish_id: 'dsh_desk', record } as RunLedgerEntry;
    expect(runStartedByWords({ record, made: entry, title: 'Call Ana back', automation_name: 'Front desk' })).toEqual({
      sentence: 'Started by the task “Call Ana back”, which your AI automation “Front desk” made.',
      links: [
        { text: 'Open the task', href: '#data/task/t-1', label: 'Open the task “Call Ana back”' },
        { text: 'Open the automation’s cases', href: '#chat/cases/dsh_desk', label: 'Open the cases of your AI automation “Front desk”' },
      ],
    });
    // No title: its kind. No name, its automation gone: no link, whose cases would open nothing.
    expect(runStartedByWords({ record, made: entry })).toEqual({
      sentence: 'Started by a task, which an AI automation made.',
      links: [{ text: 'Open the task', href: '#data/task/t-1' }],
    });
    const asset = { kind: 'work', entity: 'asset', id: 'a-1' } as const;
    expect(runStartedByWords({ record: asset, made: { ...entry, record: asset } })).toEqual({
      sentence: 'Started by an asset, which an AI automation made.',
      links: [{ text: 'Open the asset', href: '#yours/asset/a-1' }],
    });
  });

  it('D-410 slice 4b — a record deleted since says so, and links where it can be restored, never to a page that would not open', () => {
    const record = { kind: 'work', entity: 'task', id: 't-1' } as const;
    const entry = { ...made, run_id: 'case-1', run_kind: 'ai_automation', dish_id: 'dsh_desk', record } as RunLedgerEntry;
    expect(runStartedByWords({ record, made: entry, title: 'Call Ana back', automation_name: 'Front desk', deleted: true })).toEqual({
      sentence: 'Started by the task “Call Ana back”, which your AI automation “Front desk” made. The task has since been deleted.',
      links: [
        { text: 'Open Recently deleted', href: '#data/recently-deleted/task/t-1' },
        { text: 'Open the automation’s cases', href: '#chat/cases/dsh_desk', label: 'Open the cases of your AI automation “Front desk”' },
      ],
    });
    const note = { kind: 'work', entity: 'note', id: 'local/n-1?copy' } as const;
    expect(runStartedByWords({ record: note, made: { ...entry, record: note }, deleted: true }).links)
      .toEqual([{ text: 'Open Recently deleted', href: '#data/recently-deleted/note/local%2Fn-1%3Fcopy' }]);
    // Recently deleted keeps tasks and notes only.
    const booking = { kind: 'work', entity: 'booking', id: 'b-1' } as const;
    expect(runStartedByWords({ record: booking, made: { ...entry, record: booking }, deleted: true })).toEqual({
      sentence: 'Started by a booking, which an AI automation made. The booking has since been deleted.', links: [] });
  });
});
