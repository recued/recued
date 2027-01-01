/** View-local reading state. Message identity survives a differently sized window. */
export interface TranscriptPosition {
  atLatest: boolean;
  messageId?: string;
  offset: number;
  scrollTop: number;
}

export const transcriptAtBottom = (scroller: HTMLElement): boolean =>
  scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 24;

/** The approval that waits in the conversation, as a phone last painted it: which one, how many lines, whether nothing stood
 *  below it, and where the view was put when it was shown from its top. */
export interface WaitingCard { id: string; lines: number; last: boolean; placedAt?: number }

/** D-433, on a phone — an approval is shown from its top when it arrives or gains a line, so that its lines are read before the
 *  answer to them all at its end. Only for a reader at the latest message, and only until they move the view. Once they have
 *  answered it, the view follows the conversation again. */
export const placeWaitingCard = (scroller: HTMLElement, seen: WaitingCard | null): WaitingCard | null => {
  const cards = Array.from(scroller.querySelectorAll<HTMLElement>('[data-recued-chat-route-plan-card]'));
  const waits = (card: HTMLElement): boolean => card.getAttribute('data-status') === 'proposed';
  const view = scroller.getBoundingClientRect();
  const answered = seen?.last ? cards.find(card => card.getAttribute('data-plan-id') === seen.id && !waits(card)) : undefined;
  if (answered) {
    const box = answered.getBoundingClientRect();
    if (box.bottom > view.top && box.top < view.bottom) scroller.scrollTop = scroller.scrollHeight;
  }
  const card = cards.filter(waits).at(-1);
  if (!card) return null;
  const id = card.getAttribute('data-plan-id') ?? '';
  const lines = card.querySelectorAll('[data-recued-chat-route-plan-group-item]').length;
  const untouched = seen?.id === id && seen.placedAt !== undefined && Math.abs(scroller.scrollTop - seen.placedAt) <= 1;
  const top = card.getBoundingClientRect().top - view.top;
  const arrives = (seen?.id !== id || seen.lines !== lines) && top < 0 && transcriptAtBottom(scroller);
  if (untouched || arrives) scroller.scrollTop += top;
  const below = scroller.scrollHeight - scroller.scrollTop - (card.getBoundingClientRect().bottom - view.top);
  return { id, lines, last: below <= 36, ...(untouched || arrives ? { placedAt: scroller.scrollTop } : {}) };
};

export const captureTranscriptPosition = (scroller: HTMLElement, hasLater: boolean): TranscriptPosition => {
  const position: TranscriptPosition = { atLatest: !hasLater && transcriptAtBottom(scroller), offset: 0, scrollTop: scroller.scrollTop };
  if (typeof scroller.getBoundingClientRect !== 'function') return position;
  const top = scroller.getBoundingClientRect().top;
  for (const row of scroller.querySelectorAll<HTMLElement>('[data-recued-chat-route-message]')) {
    const box = row.getBoundingClientRect();
    if (box.bottom > top + 1) {
      position.messageId = row.getAttribute('data-recued-chat-route-message') ?? undefined;
      position.offset = box.top - top;
      break;
    }
  }
  return position;
};

export const restoreTranscriptPosition = (scroller: HTMLElement, position: TranscriptPosition): void => {
  if (position.atLatest) {
    scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    return;
  }
  const row = Array.from(scroller.querySelectorAll<HTMLElement>('[data-recued-chat-route-message]'))
    .find(node => node.getAttribute('data-recued-chat-route-message') === position.messageId);
  if (row && typeof row.getBoundingClientRect === 'function' && typeof scroller.getBoundingClientRect === 'function') {
    scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - position.offset;
  } else scroller.scrollTop = Math.min(position.scrollTop, Math.max(0, scroller.scrollHeight - scroller.clientHeight));
};
