import { savedTextUrls, trackedNoteTaskId, type NoteTaskStatus } from '@recued/contracts';
import { e } from '../template.js';

const recordAddress = /#data\/(?:(?:mail|calendar)\/record|contact|task|note)\//u;

export const renderTrackedTaskLink = (href: string, id: string, status: NoteTaskStatus | undefined, index: number): string => {
  if (status === 'unavailable') return `<span data-note-tracked-task="${e(id)}">Task unavailable</span>`;
  const label = status === 'done' ? 'Task · Done' : status === 'open' ? 'Task · Open' : 'Task';
  return `<a href="${e(href)}" data-note-tracked-task="${e(id)}" data-note-note-link="${index}" data-note-focus="tracked-task:${e(id)}:${index}">${label}</a>`;
};

/** Keep saved notes as text, adding links without interpreting markup. */
export const renderTaskNotes = (
  body: string, reader: 'task' | 'note' = 'task', tracked: Readonly<Record<string, NoteTaskStatus>> = {},
): string => {
  let html = '', cursor = 0, index = 0;
  const occurrences = new Map<string, number>();
  for (const { href, start, end } of savedTextUrls(body)) {
    if (reader === 'note' && !recordAddress.test(href)) continue;
    const trackedId = reader === 'note' ? trackedNoteTaskId(href) : undefined;
    if (trackedId && body.slice(start - '[Task]('.length, start) === '[Task](' && body[end] === ')') {
      html += e(body.slice(cursor, start - '[Task]('.length)) + renderTrackedTaskLink(href, trackedId, tracked[trackedId], index++);
      cursor = end + 1;
      continue;
    }
    try { const url = new URL(href, 'https://recued.invalid/'); if (!['http:', 'https:'].includes(url.protocol)) continue; }
    catch { continue; }
    const occurrence = occurrences.get(href) ?? 0; occurrences.set(href, occurrence + 1);
    html += e(body.slice(cursor, start)) + `<a href="${e(href)}" target="_blank" rel="noopener noreferrer" data-${reader}-note-link="${index}" data-${reader}-focus="note-link:${e(href)}:${occurrence}">${e(href)}</a>`;
    cursor = end; index++;
  }
  return html + e(body.slice(cursor));
};
