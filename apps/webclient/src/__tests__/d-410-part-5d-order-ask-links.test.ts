/** D-410 part 5d, step 4a — an order's ask to send its document links that document (§7.6): its page in Data's Saved
 *  files with its preview open, built from the id the server wrote, never from its text. */
import { describe, expect, it } from 'vitest';
import type { ServerPendingAsk } from '@recued/contracts';
import { aiAutomationAskLinks } from '../approvals/pending-chat-plans-store.js';

const FILE = `file:${'a'.repeat(32)}`;
type Automation = NonNullable<ServerPendingAsk['ai_automation']>;
const links = (automation: Automation) => aiAutomationAskLinks({ ai_automation: automation });

describe('D-410 part 5d, step 4a — what an order\'s ask links', () => {
  it('a send\'s: the document it would send, its preview open; an order\'s case has no Chat to link', () => {
    expect(links({ case_id: 'case_1', order: true, why: [], record: { kind: 'file', record_id: FILE } })).toEqual({
      recordHref: `#data/files/record/received/file%3A${'a'.repeat(32)}/preview`,
    });
  });

  it('making it links nothing; an email is linked as before', () => {
    expect(links({ case_id: 'case_1', order: true, why: [] })).toEqual({});
    expect(links({ case_id: 'case_1', chat_session_id: 'chat 1', why: [], record: { kind: 'email', slug: 'work', record_id: 'mail:abc' } }))
      .toEqual({ caseHref: '#chat/session/chat%201', recordHref: '#data/mail/record/work/mail%3Aabc' });
  });
});
