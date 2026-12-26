/** D-403 slice 5 — the owner deletes conversations last active before a date.
 *
 *  The owner, 2026-11-28: *"do slice 5"*. A conversation keeps every message, every prompt sent to a
 *  model for it (`chat_egress`, the biggest part) and every row bound to it, and nothing else ever
 *  deletes one: over months, conversations are the largest of what was left.
 *
 *  Each conversation goes through the owner's own delete (`deleteChatSession`, what `chat.session.delete`
 *  runs): its execution cases, its chain evidence, the row, and what cascades with it. ⛔ A conversation
 *  still in use stays, whatever its date, and is counted apart:
 *  - a scheduled prompt runs in it (the manual delete would remove the schedule; a purge by date never
 *    takes a schedule the owner set);
 *  - a turn is queued or running, a run it watches waits for the owner, or an answer is still being
 *    delivered to a chat app;
 *  - a chat app (Telegram, Slack) is connected to it: the app's conversation;
 *  - it follows an email thread, prepares a reply to one, or the mail door still watches a run of it;
 *  - an AI automation's case in it has a message still waiting for its turn, or a contractor's answer still
 *    waiting for its pass (D-410; the case itself, and its messages, go with the conversation);
 *  - a Records row keeps its chat in it.
 *  The owner's knowledge (`user_memory`) is never touched: what a conversation taught stays. */
import type Database from 'better-sqlite3';

export interface ConversationsPurgeDeps {
  db: Database.Database;
  /** The owner's delete of one conversation (`deleteChatSession`, without its own record); false when it
   *  was already gone. Looked up as a purge runs. */
  deleteConversation: () => ((session_id: string) => Promise<boolean>) | undefined;
}

export interface ConversationsCount {
  items: number;
  /** What their messages and the prompts sent for them take. */
  bytes: number;
  oldest_at?: number;
  newest_at?: number;
  /** Conversations from before the date that something still uses. */
  kept: number;
}

export interface ConversationsPurge {
  available(): boolean;
  count(before: number): ConversationsCount;
  purge(before: number): Promise<{ deleted: number; blocked: number; bytes_freed: number }>;
}

const hasTable = (db: Database.Database, name: string): boolean =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

/** What keeps a conversation, one clause a table, each only where its table exists. */
const IN_USE: ReadonlyArray<[table: string, clause: string]> = [
  ['chat_prompt_schedules', 'EXISTS (SELECT 1 FROM chat_prompt_schedules x WHERE x.session_id = s.session_id)'],
  ['chat_turn_queue', "EXISTS (SELECT 1 FROM chat_turn_queue x WHERE x.session_id = s.session_id AND x.status IN ('queued', 'running', 'cancelling'))"],
  ['chat_held_run_watches', 'EXISTS (SELECT 1 FROM chat_held_run_watches x WHERE x.session_id = s.session_id)'],
  ['chat_deliveries', "EXISTS (SELECT 1 FROM chat_deliveries x WHERE x.session_id = s.session_id AND x.state NOT IN ('sent', 'skipped'))"],
  ['chat_messenger_bindings', 'EXISTS (SELECT 1 FROM chat_messenger_bindings x WHERE x.session_id = s.session_id)'],
  ['mail_thread_reply_prepare', 'EXISTS (SELECT 1 FROM mail_thread_reply_prepare x WHERE x.session_id = s.session_id)'],
  ['mail_follow_up_reply_preparations', 'EXISTS (SELECT 1 FROM mail_follow_up_reply_preparations x WHERE x.chat_session_id = s.session_id)'],
  ['mail_chat_watched_runs', 'EXISTS (SELECT 1 FROM mail_chat_watched_runs x WHERE x.session_id = s.session_id AND x.followed_at IS NULL)'],
  ['ai_automation_messages', "EXISTS (SELECT 1 FROM ai_automation_cases c JOIN ai_automation_messages m ON m.case_id = c.case_id WHERE c.chat_session_id = s.session_id AND m.state = 'waiting')"],
  // D-410 slice 12e, its third part — a tenant's request whose contractor's answer still waits for its pass.
  ['ai_automation_contractor_replies', "EXISTS (SELECT 1 FROM ai_automation_cases c JOIN ai_automation_contractor_replies r ON r.case_id = c.case_id WHERE c.chat_session_id = s.session_id AND r.state = 'waiting')"],
  // D-410 slice 12g, its second part, its third step — a comment case's comment still waiting for its pass.
  ['ai_automation_comments', "EXISTS (SELECT 1 FROM ai_automation_cases c JOIN ai_automation_comments m ON m.case_id = c.case_id WHERE c.chat_session_id = s.session_id AND m.state = 'waiting')"],
  // D-410 slice 4a — a case waiting on its customer, whose reminder or close is still to come.
  ['ai_automation_case_steps', 'EXISTS (SELECT 1 FROM ai_automation_cases c JOIN ai_automation_case_steps f ON f.case_id = c.case_id WHERE c.chat_session_id=s.session_id)'],
  ['ai_automation_cases', 'EXISTS (SELECT 1 FROM ai_automation_cases c WHERE c.chat_session_id = s.session_id AND c.timer_at IS NOT NULL)'],
  ['record_chats', 'EXISTS (SELECT 1 FROM record_chats x WHERE x.chat_session_id = s.session_id)'],
];

const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

export const createConversationsPurge = (deps: ConversationsPurgeDeps): ConversationsPurge => {
  const { db } = deps;
  const inUse = (): string => {
    const clauses = IN_USE.filter(([table]) => hasTable(db, table)).map(([, clause]) => clause);
    // A contractor or visit can need fresh approval with no playbook timer. Older stores lack this column.
    if (db.prepare("SELECT 1 FROM pragma_table_info('ai_automation_cases') WHERE name='reapproval'").get()) {
      clauses.push("EXISTS (SELECT 1 FROM ai_automation_cases c WHERE c.chat_session_id=s.session_id AND c.state='open' AND c.reapproval IS NOT NULL)");
    }
    return clauses.length ? `(${clauses.join(' OR ')})` : '0';
  };
  /** A conversation's bytes: its messages and the prompts sent for them. */
  const bytesOf = (): string => `(SELECT coalesce(sum(length(m.content_encrypted) + coalesce(length(m.candidates_encrypted), 0)
      + coalesce(length(m.tool_calls_blob), 0) + coalesce(length(m.metadata_blob), 0) + coalesce(length(m.attachments_blob), 0)
      + coalesce(length(m.provenance_blob), 0)), 0) FROM chat_messages m WHERE m.session_id = s.session_id)
    ${hasTable(db, 'chat_egress') ? `+ (SELECT coalesce(sum(length(e.prompt_encrypted)), 0) FROM chat_egress e
      JOIN chat_messages m2 ON m2.message_id = e.message_id WHERE m2.session_id = s.session_id)` : ''}`;
  const select = (before: number) => db.prepare(`SELECT s.session_id, s.last_active_at, ${inUse()} AS held, ${bytesOf()} AS bytes
    FROM chat_sessions s WHERE s.last_active_at < ? ORDER BY s.last_active_at, s.session_id`)
    .all(before) as Array<{ session_id: string; last_active_at: number; held: number; bytes: number }>;
  /** The same test for one conversation, as it is deleted: a message or a use since the count keeps it. */
  const stillOld = (sessionId: string, before: number): boolean => !!db.prepare(`SELECT 1 FROM chat_sessions s
    WHERE s.session_id = ? AND s.last_active_at < ? AND NOT ${inUse()}`).get(sessionId, before);

  return {
    available: () => hasTable(db, 'chat_sessions') && hasTable(db, 'chat_messages') && deps.deleteConversation() !== undefined,
    count(before) {
      let items = 0; let bytes = 0; let kept = 0;
      let oldest: number | undefined; let newest: number | undefined;
      for (const row of select(before)) {
        if (row.held) { kept++; continue; }
        items++; bytes += row.bytes;
        oldest ??= row.last_active_at;
        newest = row.last_active_at;
      }
      return { items, bytes, kept, ...(oldest !== undefined ? { oldest_at: oldest } : {}), ...(newest !== undefined ? { newest_at: newest } : {}) };
    },
    async purge(before) {
      const remove = deps.deleteConversation();
      if (!remove) throw new Error('conversations cannot be deleted on this server');
      let deleted = 0; let blocked = 0; let freed = 0;
      for (const row of select(before)) {
        if (row.held) continue;
        if (!stillOld(row.session_id, before)) { blocked++; continue; }
        if (await remove(row.session_id)) { deleted++; freed += row.bytes; } else blocked++;
        await yieldToLoop();
      }
      return { deleted, blocked, bytes_freed: freed };
    },
  };
};
