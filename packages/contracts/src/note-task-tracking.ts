import type { Note } from './work-entities.js';

export const NOTE_TASK_BATCH_LIMIT = 50;
const taskLink = /[ \t]+\[Task\]\(#data\/task\/(note-item-[0-9a-f]{64})\)(?=[ \t]*$)/u;
const listLine = /^([-+*]|\d{1,9}[.)])([ \t]+)(.*)$/u;
const itemLine = /^\[([ xX])\][ \t]+(.+)$/u;

const indentAt = (spaces: string, offset = 0): number => {
  for (const character of spaces) offset += character === '\t' ? 4 - offset % 4 : 1;
  return offset;
};

export interface NoteChecklistItem {
  readonly line: number;
  readonly text: string;
  readonly checked: boolean;
  readonly task_id?: string;
}

/** Positions refer to saved source lines. Keep the recognition narrow enough
 * to leave quoted examples and code untouched. */
export const readNoteChecklist = (body: string): NoteChecklistItem[] => {
  const items: NoteChecklistItem[] = [];
  const listIndents: number[] = [];
  let fence: { marker: string; base: number } | undefined;
  let literalEnd: string | undefined;
  for (const [line, text] of body.split(/\r\n|\n|\r/u).entries()) {
    const spaces = /^[ \t]*/u.exec(text)![0];
    const indent = indentAt(spaces), block = text.slice(spaces.length);
    if (!block) continue;
    if (fence) {
      if (indent >= fence.base) {
        const close = /^(`{3,}|~{3,})[ \t]*$/u.exec(block);
        if (indent <= fence.base + 3 && close?.[1]?.startsWith(fence.marker)) fence = undefined;
        continue;
      }
      fence = undefined;
    }
    if (literalEnd) {
      if (text.toLowerCase().includes(literalEnd)) literalEnd = undefined;
      continue;
    }
    while (listIndents.length && indent < listIndents.at(-1)!) listIndents.pop();
    const base = listIndents.at(-1) ?? 0;
    if (indent > base + 3) continue;
    const fenced = /^(`{3,}|~{3,})(.*)$/u.exec(block);
    if (fenced && (fenced[1]![0] !== '`' || !fenced[2]!.includes('`'))) {
      fence = { marker: fenced[1]!, base };
      continue;
    }
    const literal = /^(<!--|<(pre|script|style|textarea)(?:\s|>|$))/iu.exec(block);
    if (literal) {
      const end = literal[2] ? `</${literal[2].toLowerCase()}>` : '-->';
      if (!text.toLowerCase().includes(end)) literalEnd = end;
      continue;
    }
    const list = listLine.exec(block);
    if (!list) continue;
    const markerEnd = indent + list[1]!.length;
    const padding = indentAt(list[2]!, markerEnd) - markerEnd;
    listIndents.push(markerEnd + (padding <= 4 ? padding : 1));
    if (padding > 4) continue;
    const match = itemLine.exec(list[3]!);
    if (!match) continue;
    const contents = match[2]!;
    const link = taskLink.exec(contents);
    const title = (link ? contents.slice(0, link.index) : contents).trim();
    if (title) items.push({ line, text: title, checked: match[1] !== ' ', ...(link ? { task_id: link[1]! } : {}) });
  }
  return items;
};

export const trackedNoteTaskId = (href: string): string | undefined =>
  /^#data\/task\/(note-item-[0-9a-f]{64})$/u.exec(href)?.[1];

export type NoteTaskStatus = 'open' | 'done' | 'unavailable';

export interface NoteTaskTrackingAddress {
  readonly note_id: string;
  readonly note_created_at: number;
}

export interface NoteTaskTrackingReviewItem {
  readonly line: number;
  readonly title: string;
}

export interface NoteTaskTrackingReview {
  readonly revision: string;
  readonly can_create: boolean;
  readonly available: readonly NoteTaskTrackingReviewItem[];
  readonly tracked: Readonly<Record<string, NoteTaskStatus>>;
}

export interface NoteTaskTrackingApply extends NoteTaskTrackingAddress {
  readonly revision: string;
  readonly lines: readonly number[];
}

/** Start a separate local checklist from the reviewed source note. Lines
 *  select the steps that should also become tasks. */
export interface NoteChecklistStartRequest extends NoteTaskTrackingApply {
  readonly title: string;
  readonly request_id: string;
}

export interface NoteTaskTrackingResult {
  readonly note: Note;
  readonly task_count: number;
}
