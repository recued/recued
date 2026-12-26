import { describe, expect, it, vi } from 'vitest';
import type { ExpenseClaim } from '@recued/contracts';
import { sha256Hex } from '@recued/crypto/hash';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { claimAmount, claimCsv, claimPacket } from '../packs/expense-claim-packet.js';

const receipt = { record_id: 'file:abc', filename: '../../report.pdf', mime_type: 'application/pdf',
  size_bytes: 5, blob_hash: sha256Hex(strToU8('proof')) };
const claim: ExpenseClaim = {
  id: 'test', period: '2026-12', revision: 3, status: 'submitted', submitted_on: '2026-12-02',
  payer: '=test()', purpose: 'Visits, north', currency: 'KWD', total_minor: 1401, paid_minor: 400, count: 2,
  lines: [
    { merchant: ' @merchant', category: 'Meals', amount_minor: 1400, currency: 'KWD', date: '2026-12-01', token: 'private', receipt },
    { merchant: 'Cafe', category: 'Meals', amount_minor: 1, currency: 'KWD', date: '2026-12-01', token: 'private' },
  ],
  repayments: [{ amount_minor: 400, paid_on: '2026-12-03', reference: 'private-bank-reference' }],
};
const original = { ...receipt, bytes_b64: btoa('proof'), content_hash: receipt.blob_hash, chunk_hash: receipt.blob_hash, offset: 0, next_offset: null };

describe('Claim packet', () => {
  it('joins the ledger to numbered evidence, quotes unsafe text and leaves private record details out', async () => {
    const read = vi.fn(async () => original);
    const archive = unzipSync(await claimPacket(claim, read));
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ record_id: receipt.record_id, expected_hash: receipt.blob_hash }));
    expect(Object.keys(archive).sort()).toEqual(['claim.csv', 'receipts/001.pdf', 'summary.txt']);
    expect(strFromU8(archive['receipts/001.pdf']!)).toBe('proof');
    const csv = strFromU8(archive['claim.csv']!);
    expect(csv).toContain(`'=test(),"Visits, north",2026-12-01,' @merchant,Meals,1.400,KWD,receipts/001.pdf`);
    expect(csv).toContain('Cafe,Meals,0.001,KWD,\r\n');
    expect(strFromU8(archive['summary.txt']!)).toContain('Balance 1.001 KWD');
    for (const bytes of Object.values(archive)) expect(strFromU8(bytes)).not.toMatch(/private|file:abc|report\.pdf/);
    expect(strFromU8(claimCsv(claim))).not.toContain('receipts/');
    expect(claimAmount(512, 'JPY')).toBe('512');
    expect(claimAmount(Number.MAX_SAFE_INTEGER, 'USD')).toBe('90071992547409.91');
  });

  it('rejects a renamed original or new bytes, even with a matching chunk digest', async () => {
    await expect(claimPacket(claim, async () => ({ ...original, filename: 'new.pdf' }))).rejects.toThrow(/changed/);
    await expect(claimPacket(claim, async () => ({ ...original, bytes_b64: btoa('other'), chunk_hash: sha256Hex('other') })))
      .rejects.toThrow(/match/);
  });
});
