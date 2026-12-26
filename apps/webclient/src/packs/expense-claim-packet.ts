import { csvCell, currencyDecimals, type ClaimReceipt, type ExpenseClaim } from '@recued/contracts';
import { strToU8, zipSync } from 'fflate';
import { readStoredFileDownload, type FilePreviewCallers } from '../files/file-preview.js';

export const claimAmount = (minor: number | bigint, currency: string) => {
  const places = currencyDecimals(currency);
  const digits = String(minor).padStart(places + 1, '0');
  return places ? digits.slice(0, -places) + '.' + digits.slice(-places) : digits;
};

// A packet never uses a user-supplied path, filename, or file extension.
const receiptPath = (receipt: ClaimReceipt, index: number) => {
  const extension = new Map([
    ['application/pdf', 'pdf'], ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'], ['image/heic', 'heic'],
  ]).get(receipt.mime_type);
  if (!extension) throw new Error('Unsupported receipt type.');
  return 'receipts/' + String(index + 1).padStart(3, '0') + '.' + extension;
};

export function claimCsv(claim: ExpenseClaim, packet = false) {
  const rows = [
    ['Claim', 'Payer', 'Purpose', 'Purchase date', 'Merchant', 'Category', 'Amount', 'Currency', 'Receipt in packet'],
    ...claim.lines.map((line, i) => [claim.id, claim.payer, claim.purpose, line.date, line.merchant, line.category,
      claimAmount(line.amount_minor, claim.currency), claim.currency, packet && line.receipt ? receiptPath(line.receipt, i) : '']),
  ];
  return strToU8(rows.map(row => row.map(value => csvCell(value)).join(',')).join('\r\n') + '\r\n');
}

/** Attach only the original files pinned by the owner at draft time. The
 * shared Files reader verifies the record, size, chunks and full digest.
 * Never silently turn a partial download into a complete-looking claim. */
export async function claimPacket(claim: ExpenseClaim, read: FilePreviewCallers['read'], signal?: AbortSignal) {
  const money = (minor: number) => claimAmount(minor, claim.currency) + ' ' + claim.currency;
  const files: Record<string, Uint8Array> = {
    'claim.csv': claimCsv(claim, true),
    'summary.txt': strToU8([
      'Reimbursement claim ' + claim.id, claim.purpose, 'Payer ' + claim.payer,
      'Expense month ' + claim.period, 'Status ' + claim.status, ...(claim.submitted_on ? ['Submitted ' + claim.submitted_on] : []),
      'Total ' + money(claim.total_minor), 'Paid ' + money(claim.paid_minor),
      'Balance ' + money(claim.total_minor - claim.paid_minor),
      'Receipts attached ' + claim.lines.filter(line => line.receipt).length + ' of ' + claim.count,
    ].join('\r\n') + '\r\n'),
  };
  for (const [i, { receipt }] of claim.lines.entries()) {
    signal?.throwIfAborted();
    if (!receipt) continue;
    const file = await readStoredFileDownload({
      record_id: receipt.record_id, content_hash: receipt.blob_hash, size: receipt.size_bytes,
    }, { read }, signal);
    signal?.throwIfAborted();
    if (!file || file.filename !== receipt.filename || file.mime_type !== receipt.mime_type)
      throw new Error('The receipt changed after this claim was saved.');
    files[receiptPath(receipt, i)] = file.bytes;
  }
  return zipSync(files, { level: 0 });
}
