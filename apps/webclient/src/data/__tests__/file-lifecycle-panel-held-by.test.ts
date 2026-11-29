/** D-403 — File management names what else uses a file before a delete (`../file-lifecycle-panel.ts`):
 *  a dish, a draft, a send not done yet. The server marks the file in use while one blocks, and the
 *  panel's own in-use line then says the delete waits. */
import { describe, expect, it } from 'vitest';
import type { FileLifecyclePreview } from '@recued/contracts';

import { renderFileLifecyclePanel } from '../file-lifecycle-panel.js';

const preview = (extra: Partial<FileLifecyclePreview> = {}): FileLifecyclePreview => ({
  record_id: `file:${'a'.repeat(32)}`, filename: 'Invoice.pdf', revision: 'r1', archived: false, deleted: false,
  message_count: 0, conversation_count: 0, queued_count: 0, delivery_count: 0, in_use: false, usages: [], usages_truncated: false,
  ...extra,
});
const render = (p: FileLifecyclePreview): string => renderFileLifecyclePanel({ fileId: p.record_id, preview: p, busy: false }, 'data-action');

describe('D-403 — what else uses a file, in File management', () => {
  it('lists each use outside conversations, in the words the server gave', () => {
    const html = render(preview({ held_by: [{ kind: 'dish', label: 'Dish "Monthly <invoice>"' }, { kind: 'mail_draft', label: 'Mail draft "May"' }] }));
    expect(html).toContain('Also used outside your conversations. Deleting the file leaves each without it:');
    expect(html).toContain('<li>Dish &quot;Monthly &lt;invoice&gt;&quot;</li>');
    expect(html).toContain('<li>Mail draft &quot;May&quot;</li>');
    expect(html).not.toContain('File currently in use');
  });

  it('a use in flight shows as in use, so the delete waits', () => {
    const html = render(preview({ in_use: true, held_by: [{ kind: 'mail_send', label: 'A reviewed send not finished yet', blocks: true }] }));
    expect(html).toContain('<li>A reviewed send not finished yet</li>');
    expect(html).toContain('File currently in use.');
  });

  it('says nothing more for a file nothing else uses, or from an older server', () => {
    expect(render(preview())).not.toContain('data-file-held-by');
  });
});
