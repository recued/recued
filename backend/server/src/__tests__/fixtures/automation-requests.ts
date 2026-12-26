import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { expect, vi } from 'vitest';
import type { AutomationPreviewInput, AutomationReview, AutomationTiming } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../storage/work-entity-store.js';
import { createInvoiceClaims } from '../../ai-automation/invoice-claims.js';
import { createInvoiceMonitor } from '../../ai-automation/invoice-monitor.js';
import type { VerifiedBook } from '../../ai-automation/verified-invoices.js';
import { createAutomationRequests, type AutomationRequestDeps } from '../../ai-automation/automation-requests.js';

/** The owner, clock and Recued task list behind the private task check tests, shared by
 *  `automation-requests.test.ts` (ships in the public tree) and `automation-requests-shipped.test.ts` (reads
 *  Marketplace packs and recipes, so the public export leaves it out). Test files share this module within a
 *  worker, so each one runs `afterEach(cleanUp)` itself. */
export const zone = 'America/Los_Angeles';
export const start = Date.parse('2026-12-15T10:00-08:00');
export const friday = Date.parse('2026-12-18T09:00-08:00');
export const once = { kind: 'once', date: '2026-12-18', time: '09:00' } as const;
export const source_id = 'recued.task';
const clean: Array<() => void> = [];
export const cleanUp = () => { while (clean.length) clean.pop()!(); };

export const fixture = (book?:VerifiedBook, owner:AutomationRequestDeps['owner']=()=>{}) => {
  const dir = mkdtempSync(join(tmpdir(), 'automation-review-'));
  clean.push(() => rmSync(dir, { recursive: true, force: true }));
  let time = start, currentZone = zone;
  let locked = false, readable = true;
  let allowed = true;
  const key = randomBytes(32);
  const boot = () => {
    const db = new Database(join(dir, 'work.sqlite'));
    clean.push(() => { if (db.open) db.close(); });
    ensureWorkEntitySchema(db);
    db.exec('CREATE TABLE IF NOT EXISTS chat_messages (message_id TEXT PRIMARY KEY, session_id TEXT, role TEXT)');
    const work = createWorkEntityStore(db);
    if (!work.getSource(source_id)) work.registerSource({ id: source_id, top_tier_kind: 'task',
      source_kind: 'builtin', source_label: 'Recued', write_capable: true, registered_at: time });
    const readTask = vi.spyOn(work, 'readTask');
    const listTasks = vi.spyOn(work, 'listTasks');
    const service = createAutomationRequests({
      ...(book && {monitors:{work,allowed:k=>k==='invoices' && !!book.identity(),
        invoices:createInvoiceMonitor(book,createInvoiceClaims(db,book,()=>undefined,()=>false))}}),
      db, work, workspace: 'owner', key: () => locked ? null : key, suggestions: () => true,
      owner, allow: () => allowed, zone: () => currentZone, now: () => time, mayRead: () => !locked && readable,
    });
    return { db, work, service, readTask, listTasks };
  };
  const first = boot();
  const rows = ['Send the quote', 'Order samples', 'Book the room'].map(title =>
    first.work.writeTask({ source_id, title, due_at: friday }, start));
  const request = (timing: AutomationTiming = once, id = 'alice'): AutomationPreviewInput => ({
    submission_id: id, request: {
      scope: { kind: 'selected', ids: rows.map(r => r.id) }, destination: 'today', timing, time_zone: zone,
    },
  });
  const preview = (input = request()) => {
    const review = first.service.preview(input);
    expect(review).toMatchObject({ status: 'review', can_activate: true });
    const { id, revision } = review as AutomationReview;
    return { id, revision };
  };
  return { ...first, boot, rows, request, preview, key, at: (value: number) => { time = value; },
    changeZone: (name:string) => { currentZone = name; },
    revoke: () => { readable = false; },
    lock: (value: boolean) => { locked = value; }, enable: (value: boolean) => { allowed = value; } };
};
