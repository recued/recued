import { serializeShellRoute } from '../shell/route.js';
import type { EmailJob } from './email-automation-examples.js';

/** Only the job and an optional inbox name travel with the link. */
export const emailSetupHref = (job: EmailJob = 'support', mailbox?: string): string =>
  serializeShellRoute('automation', 'new', 'email', job, mailbox);

export const emailSetupTarget = (segments: readonly string[]) => {
  const [start, type, job = 'support', mailbox] = segments;
  if (start !== 'new' || type !== 'email' || segments.length > 4
    || (job !== 'support' && job !== 'sales' && job !== 'booking')) return undefined;
  return { job: job as EmailJob, mailbox };
};

/** D-444 §10 — "Get a one-word answer by email", with the automation whose flow it was opened from. */
export const oneWordHref = (dish_id?: string): string => serializeShellRoute('automation', 'new', 'answers', dish_id);

export const oneWordTarget = ([start, type, dish_id, ...more]: readonly string[]) =>
  start === 'new' && type === 'answers' && more.length === 0 ? { dish_id } : undefined;

/** An optional shortcut beside the draft. Never submit text or redirect the conversation. */
export const emailSetupSuggestion = (draft: string): EmailJob | undefined => {
  if (!/\b(?:automate|automation|automatically|set up|help me|every time|whenever)\b/i.test(draft)) return;
  // A single personal appointment or a quotation in a document is ordinary Chat work.
  const recurring = /\b(?:customers?|clients?|inbox|emails|automate|automation|automatically|every time|whenever)\b/i.test(draft);
  if (recurring && /\b(?:appointments?|bookings?|schedule visits?)\b/i.test(draft)) return 'booking';
  if (recurring && /\b(?:quotes?|quotations?|price requests?)\b/i.test(draft)) return 'sales';
  if (/\b(?:e-?mails?|inbox|customer (?:questions?|replies|support|messages?))\b/i.test(draft)
    && /\b(?:answer|respond|reply|replies|handle|draft|automate|automation)\b/i.test(draft)) return 'support';
};
