/** D-408 slice 3 — a record's "Chat about this" reads "Continue in Chat" once that record's Chat has history, as an
 *  email's does (slice 1). The answer comes from `record_chat.status`, which never links a Chat, so showing a record
 *  never creates one. Anything but a linked Chat with messages reads as no: no Chat yet, an empty one, an older server
 *  (`unknown_method`), a failed or malformed answer. The button then keeps "Chat about this", and either label opens
 *  the same Chat (`record-chat-open.ts`). */
import { recordChatIdentity, type RecordChatRef, type RecordChatRequest, type RecordChatStatus } from '@recued/contracts';
import type { SelectedCalendarEventContext } from '../calendar/event-context.js';

export type RecordChatStatusCaller = (args: RecordChatRequest) => Promise<RecordChatStatus>;

/** The record a calendar event's Chat is kept under: one occurrence in one enrollment of its calendar. Opening the
 *  Chat and asking its status both name it so, or the label would describe another Chat. */
export const calendarEventChatRecord = (context: Pick<SelectedCalendarEventContext, 'slug' | 'recordId' | 'incarnation'>): RecordChatRef =>
  ({ kind: 'calendar_event', slug: context.slug, record_id: context.recordId, ...(context.incarnation ? { incarnation: context.incarnation } : {}) });

export const readRecordChatContinues = async (status: RecordChatStatusCaller, record: RecordChatRef): Promise<boolean> => {
  try {
    const answer: unknown = await status({ record });
    return !!answer && typeof answer === 'object' && (answer as { state?: unknown }).state === 'linked'
      && (answer as { has_messages?: unknown }).has_messages === true;
  } catch { return false; }
};

/** For a reader that shows one record at a time. The record it shows is asked once, after rendering, and only a yes
 *  repaints. Showing another record asks again, and so does `reset`: a reader opening a record again asks again. */
export const createRecordChatContinuation = (deps: { status?: RecordChatStatusCaller; changed(): void }) => {
  let shown: { key: string; continues: boolean } | null = null;
  let disposed = false;
  return {
    continues(record: RecordChatRef): boolean {
      if (!deps.status || disposed) return false;
      const key = recordChatIdentity(record);
      if (shown?.key === key) return shown.continues;
      const asked = { key, continues: false };
      shown = asked;
      void readRecordChatContinues(deps.status, record).then(yes => {
        if (!yes || shown !== asked) return; // `reset` and `dispose` clear `shown`, so neither takes a late answer.
        asked.continues = true;
        deps.changed();
      });
      return false;
    },
    reset(): void { shown = null; },
    dispose(): void { disposed = true; shown = null; },
  };
};
export type RecordChatContinuation = ReturnType<typeof createRecordChatContinuation>;
