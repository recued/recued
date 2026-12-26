/** D-417 slice 2 — the kernel adapter's two reads of one stored file, for a recipe that takes one: both need its id,
 *  and words given for an email are text or nothing, never dropped without a word. */

import { describe, expect, it, vi } from 'vitest';

import { createKernelAdapter } from '../kernel.js';

const call = (slug: string, input: Record<string, unknown>) => ({
  slug,
  risk_tier: 'read' as const,
  input,
  output: {},
});

const FILE = {
  found: true, file_id: 'file:1', filename: 'invoice.pdf', mime_type: 'application/pdf', size: 10, folder: null,
  origin: 'mail_attachment', scan_status: 'unscanned', version: 'v1',
};
const EMAIL = {
  subject: 'invoice.pdf', body: 'invoice.pdf', attachments: ['file:1'],
  file: { file_id: 'file:1', filename: 'invoice.pdf', mime_type: 'application/pdf', size: 10 },
  reconciliation_id: null, already_sent: false,
};

describe('kernel adapter — file-describe', () => {
  it('routes the id, trimmed, and returns what the server holds', async () => {
    const fileDescribe = vi.fn(async () => FILE);
    await expect(createKernelAdapter({ fileDescribe })(call('file-describe', { file_id: ' file:1 ', note: 'ignored' })))
      .resolves.toEqual(FILE);
    expect(fileDescribe).toHaveBeenCalledWith({ file_id: 'file:1' });
  });

  /** A recipe whose whole job is one file asks its read to refuse when the file is gone, so an automation is heard of:
   *  `FILE_UNAVAILABLE`, never a `fail_on`'s unreported stop. */
  it('refuses a file that is gone when the recipe asks it to, and otherwise says it is not found', async () => {
    const gone = { ...FILE, found: false };
    const read = (answer: typeof FILE) => createKernelAdapter({ fileDescribe: async () => answer });
    await expect(read(gone)(call('file-describe', { file_id: 'file:1', missing: 'refuse' }))).rejects.toMatchObject({
      code: 'FILE_UNAVAILABLE',
      message: 'No such file is on this server now: it may have been deleted, moved or renamed.',
    });
    await expect(read(FILE)(call('file-describe', { file_id: 'file:1', missing: 'refuse' }))).resolves.toEqual(FILE);
    await expect(read(gone)(call('file-describe', { file_id: 'file:1' }))).resolves.toEqual(gone);
  });

  it('takes refuse or nothing, before it reads', async () => {
    const fileDescribe = vi.fn(async () => FILE);
    await expect(createKernelAdapter({ fileDescribe })(call('file-describe', { file_id: 'file:1', missing: 'skip' })))
      .rejects.toMatchObject({ code: 'BAD_INPUT', message: "file-describe: missing is 'refuse', or left out" });
    expect(fileDescribe).not.toHaveBeenCalled();
  });
});

describe('kernel adapter — mail-file-compose', () => {
  it('routes the file, the words and the one address, each trimmed', async () => {
    const mailFileCompose = vi.fn(async () => EMAIL);
    await expect(createKernelAdapter({ mailFileCompose })(call('mail-file-compose', {
      file_id: ' file:1 ', subject: ' Invoice ', message: ' Please pay. ', recipient: ' books@example.test ',
    }))).resolves.toEqual(EMAIL);
    expect(mailFileCompose).toHaveBeenCalledWith({
      file_id: 'file:1', subject: 'Invoice', message: 'Please pay.', recipient: 'books@example.test',
    });
  });

  it('sends no words for empty or absent ones, and no address when it goes to several', async () => {
    const mailFileCompose = vi.fn(async () => EMAIL);
    const adapter = createKernelAdapter({ mailFileCompose });
    await adapter(call('mail-file-compose', { file_id: 'file:1', subject: '  ', message: '', recipient: null }));
    await adapter(call('mail-file-compose', { file_id: 'file:1', subject: null }));
    expect(mailFileCompose.mock.calls).toEqual([[{ file_id: 'file:1' }], [{ file_id: 'file:1' }]]);
  });

  it('refuses words that are not text, and an address that is not one', async () => {
    const mailFileCompose = vi.fn(async () => EMAIL);
    const adapter = createKernelAdapter({ mailFileCompose });
    for (const field of ['subject', 'message']) {
      await expect(adapter(call('mail-file-compose', { file_id: 'file:1', [field]: ['a'] })))
        .rejects.toMatchObject({ code: 'BAD_INPUT', message: `mail-file-compose: ${field} must be text` });
    }
    for (const recipient of ['  ', ['books@example.test'], 3]) {
      await expect(adapter(call('mail-file-compose', { file_id: 'file:1', recipient })))
        .rejects.toMatchObject({ code: 'BAD_INPUT', message: 'mail-file-compose: recipient must be one address' });
    }
    expect(mailFileCompose).not.toHaveBeenCalled();
  });
});

describe('kernel adapter — file-scan', () => {
  it('routes the files, each trimmed, and an email with none', async () => {
    const fileScan = vi.fn(async (input: { file_ids: readonly string[] }) => ({ clean: true as const, files: input.file_ids.length }));
    const adapter = createKernelAdapter({ fileScan });
    await expect(adapter(call('file-scan', { file_ids: [' file:1 ', 'file:2'] }))).resolves.toEqual({ clean: true, files: 2 });
    await expect(adapter(call('file-scan', { file_ids: [] }))).resolves.toEqual({ clean: true, files: 0 });
    expect(fileScan.mock.calls).toEqual([[{ file_ids: ['file:1', 'file:2'] }], [{ file_ids: [] }]]);
  });

  it('⛔ refuses anything that is not a list of file ids, which must never pass as no files', async () => {
    const fileScan = vi.fn(async () => ({ clean: true as const, files: 0 }));
    for (const file_ids of [undefined, null, '', 'file:1', {}, ['file:1', ''], ['  '], [3], [null]]) {
      await expect(createKernelAdapter({ fileScan })(call('file-scan', { file_ids })))
        .rejects.toMatchObject({ code: 'BAD_INPUT', message: 'file-scan: file_ids must be a list of file ids' });
    }
    expect(fileScan).not.toHaveBeenCalled();
    await expect(createKernelAdapter({})(call('file-scan', { file_ids: ['file:1'] }))).rejects.toMatchObject({ code: 'SERVER_NOT_REACHABLE' });
  });
});

describe('kernel adapter — both reads of one stored file', () => {
  it.each(['file-describe', 'mail-file-compose'])('%s needs the file', async (slug) => {
    const fileDescribe = vi.fn(async () => FILE);
    const mailFileCompose = vi.fn(async () => EMAIL);
    const adapter = createKernelAdapter({ fileDescribe, mailFileCompose });
    for (const input of [{}, { file_id: '  ' }, { file_id: 3 }, { file_id: ['file:1'] }]) {
      await expect(adapter(call(slug, input))).rejects.toMatchObject({ code: 'BAD_INPUT', message: `${slug}: file_id is required` });
    }
    expect(fileDescribe).not.toHaveBeenCalled();
    expect(mailFileCompose).not.toHaveBeenCalled();
  });

  it.each(['file-describe', 'mail-file-compose'])('%s fails closed without its dispatcher', async (slug) => {
    await expect(createKernelAdapter({})(call(slug, { file_id: 'file:1' }))).rejects.toMatchObject({ code: 'SERVER_NOT_REACHABLE' });
  });
});
