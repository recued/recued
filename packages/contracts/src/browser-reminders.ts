// The bundled notification worker uses this narrow entry point.
export { parseReminderLink, reminderDetailLink } from './reminder.js';

/** Web Push registration from a paired browser. The keys belong to this subscription. */
export interface BrowserReminderSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
  application_server_key: string;
}

/** The lock screen receives generic copy. Only the opaque record ID travels. */
export interface BrowserReminderPushMessage {
  reminder_id: string;
}

export type BrowserPushKind = 'reminder' | 'approval';
export type BrowserPushMessage = BrowserReminderPushMessage | { approval_ref: string };

/** An ask ID also opens its public reply page. Only its fingerprint travels through browser push. */
export async function browserApprovalReference(askId: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`browser-approval:${askId}`));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function parseBrowserApprovalLink(link: unknown): string | null {
  if (typeof link !== 'string') return null;
  return /^#approvals\/browser\/([0-9a-f]{64})$/u.exec(link)?.[1] ?? null;
}
