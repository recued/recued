import { describe, expect, it } from 'vitest';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';

import {
  arrivalFileIsProgram, arrivalFileKeyOf, arrivalFileNameOf, arrivalFileShapesOf, arrivalFolderShapeOf, fileEventEmitter,
} from '../arrival-file-key.js';
import { createCollectionEmitter } from '../collections/events.js';

// D-417 (F1, F5) — what makes two files that arrived the same kind, and what is never offered or suggested.

describe('D-417 F1 — the shape of a file\'s name', () => {
  it('writes every run of digits and every month\'s name as #, and keeps the extension', () => {
    expect(arrivalFileNameOf('Statement 2026-11.pdf')).toEqual({ shape: 'statement #-#.pdf', extension: true });
    expect(arrivalFileNameOf('Statement 2026-12.pdf')?.shape).toBe('statement #-#.pdf');
    expect(arrivalFileNameOf('Invoice_Nov_2026.PDF')?.shape).toBe('invoice_#_#.pdf');
    expect(arrivalFileNameOf('invoice_november_2026.pdf')?.shape).toBe('invoice_#_#.pdf');
    expect(arrivalFileNameOf('Sept report.docx')?.shape).toBe('# report.docx');
    expect(arrivalFileNameOf('September report.docx')?.shape).toBe('# report.docx');
    expect(arrivalFileNameOf('nov2026.csv')?.shape).toBe('##.csv');
    expect(arrivalFileNameOf('IMG_4821.jpg')?.shape).toBe('img_#.jpg');
    expect(arrivalFileNameOf('invite.ics')?.shape).toBe('invite.ics');
  });

  it('leaves a word that only begins like a month, and the digits of an extension', () => {
    expect(arrivalFileNameOf('Marketing plan.pdf')?.shape).toBe('marketing plan.pdf');
    expect(arrivalFileNameOf('mayday.txt')?.shape).toBe('mayday.txt');
    expect(arrivalFileNameOf('Episode 12.mp3')?.shape).toBe('episode #.mp3');
    expect(arrivalFileNameOf('clip.3gp')?.shape).toBe('clip.3gp');
  });

  it('reads no extension after a dot followed by a number, or before a name that starts with its dot', () => {
    expect(arrivalFileNameOf('report.2026')).toEqual({ shape: 'report.#', extension: false });
    expect(arrivalFileNameOf('.bashrc')).toEqual({ shape: '.bashrc', extension: false });
    expect(arrivalFileNameOf('README')).toEqual({ shape: 'readme', extension: false });
  });

  it('compares a name however a folder spelled its accents, trimmed and lowercased; an empty name has no shape', () => {
    expect(arrivalFileNameOf('Facturacio\u0301n 03.pdf')?.shape).toBe(arrivalFileNameOf('Facturaci\u00f3n 04.pdf')?.shape);
    expect(arrivalFileNameOf('  Receipt 7.PDF ')?.shape).toBe('receipt #.pdf');
    for (const nothing of ['', '   ', undefined, null, 42]) expect(arrivalFileNameOf(nothing)).toBeUndefined();
  });
});

describe('D-417 F1 — a file\'s key', () => {
  const mail = { origin: 'mail_attachment' } as const;

  it('is where it came and its name\'s shape: two months\' statements share one, another place or name does not', () => {
    const key = arrivalFileKeyOf(mail, 'Statement 2026-11.pdf', 'application/pdf');
    expect(key).toBeDefined();
    expect(arrivalFileKeyOf(mail, 'Statement 2026-12.pdf', 'application/octet-stream')).toBe(key);
    expect(arrivalFileKeyOf({ origin: 'messenger_media' }, 'Statement 2026-12.pdf', 'application/pdf')).not.toBe(key);
    expect(arrivalFileKeyOf({ folder: 'scans', inside: '' }, 'Statement 2026-12.pdf', 'application/pdf')).not.toBe(key);
    expect(arrivalFileKeyOf(mail, 'Statement 2026-12.docx', 'application/pdf')).not.toBe(key);
    expect(arrivalFileKeyOf(mail, 'Invoice 2026-12.pdf', 'application/pdf')).not.toBe(key);
  });

  it('keeps a folder apart from a way of coming that bears its name', () => {
    expect(arrivalFileKeyOf({ folder: 'mail_attachment', inside: '' }, 'a.pdf', null)).not.toBe(arrivalFileKeyOf(mail, 'a.pdf', null));
  });

  it('is of the folder a file is in, inside the connected one (slice 3)', () => {
    const at = (path: string) => arrivalFileKeyOf({ folder: 'documents', inside: arrivalFolderShapeOf(path) }, path.split('/').at(-1), null);
    expect(at('Bills/2026/may 1.pdf')).toBe(at('bills/2027/June 2.pdf'));
    // What is saved into Receipts is not of the kind that comes at the top, nor is a folder inside it.
    expect(at('Receipts/scan 1.pdf')).not.toBe(at('scan 1.pdf'));
    expect(at('Receipts/Old/scan 1.pdf')).not.toBe(at('Receipts/scan 1.pdf'));
  });

  it('takes the type of a name with no extension, without its parameters; neither, or no name, is no key', () => {
    const key = arrivalFileKeyOf(mail, 'README', 'text/plain; charset=utf-8');
    expect(key).toBeDefined();
    expect(arrivalFileKeyOf(mail, 'readme', 'Text/Plain')).toBe(key);
    expect(arrivalFileKeyOf(mail, 'README', 'text/markdown')).not.toBe(key);
    expect(arrivalFileKeyOf(mail, 'README', undefined)).toBeUndefined();
    expect(arrivalFileKeyOf(mail, 'README', 'not a type')).toBeUndefined();
    expect(arrivalFileKeyOf(mail, '', 'application/pdf')).toBeUndefined();
  });
});

describe('D-417 slice 3 — what a file\'s event says of its kind', () => {
  it('writes the folder a file is in as a name is written, and none at the top as empty', () => {
    expect(arrivalFolderShapeOf('scan.pdf')).toBe('');
    expect(arrivalFolderShapeOf('Bills/2026-11/scan.pdf')).toBe('bills/#-#');
    expect(arrivalFolderShapeOf('Facturacio\u0301n/November/scan.pdf')).toBe('facturaci\u00f3n/#');
    // A folder's name has no extension to keep.
    expect(arrivalFolderShapeOf('Backup.v2/scan.pdf')).toBe('backup.v#');
  });

  it('says the shape of the name, none for a file without one, and the folder only for a folder\'s file', () => {
    expect(arrivalFileShapesOf({ filename: 'Statement 2026-11.pdf', origin: 'mail_attachment' })).toEqual({ name_shape: 'statement #-#.pdf' });
    expect(arrivalFileShapesOf({ filename: 'may.pdf', path: 'Bills/2026/may.pdf' })).toEqual({ name_shape: '#.pdf', folder_shape: 'bills/#' });
    expect(arrivalFileShapesOf({ filename: '' })).toEqual({ name_shape: null });
    expect(arrivalFileShapesOf({})).toEqual({ name_shape: null });
  });

  it('adds both to every event that carries the file\'s fields, beside them, and to no other', () => {
    const bus = createWarehouseEventBus();
    const seen: WarehouseEvent[] = [];
    bus.subscribe('data.file.**', (event) => { seen.push(event); });
    const emitter = fileEventEmitter(createCollectionEmitter({ bus, platform: 'file', slug: 'documents', entityType: 'file', now: () => 5 }));
    const record = { filename: 'May 1.pdf', path: 'Bills/May 1.pdf', size: 3 };
    emitter.created('a', { record, in_drain: true });
    emitter.updated('a', { size: 2 }, ['size'], { record });
    emitter.created('b');
    emitter.deleted('a', { size: 3 });
    expect(seen.map(({ event_kind, record: said, in_drain }) => [event_kind, said, in_drain ?? false])).toEqual([
      ['created', { ...record, name_shape: '# #.pdf', folder_shape: 'bills' }, true],
      ['updated', { ...record, name_shape: '# #.pdf', folder_shape: 'bills' }, false],
      ['created', undefined, false],
      ['deleted', undefined, false],
    ]);
    expect(seen[1]).toMatchObject({ prev: { size: 2 }, changed_fields: ['size'] });
    // The file's own fields are as they were.
    expect(record).toEqual({ filename: 'May 1.pdf', path: 'Bills/May 1.pdf', size: 3 });
  });
});

describe('D-417 F5 — programs and scripts', () => {
  it('are read from the extension, the last one whatever comes before it, or from the type', () => {
    for (const name of ['setup.exe', 'install.MSI', 'run.sh', 'Invoice.pdf.exe', 'tool.ps1', 'Budget.xlsm', 'app.dmg',
      'helper.js']) {
      expect(arrivalFileIsProgram(name, 'application/octet-stream'), name).toBe(true);
    }
    expect(arrivalFileIsProgram('download', 'application/x-msdownload')).toBe(true);
    expect(arrivalFileIsProgram('script', 'text/x-python; charset=utf-8')).toBe(true);
  });

  it('are not the documents and pictures that arrive', () => {
    for (const [name, type] of [['Statement 2026-11.pdf', 'application/pdf'], ['photo.jpg', 'image/jpeg'],
      ['invite.ics', 'text/calendar'], ['notes.txt', 'text/plain'],
      ['Budget.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']] as const) {
      expect(arrivalFileIsProgram(name, type), name).toBe(false);
    }
  });
});
