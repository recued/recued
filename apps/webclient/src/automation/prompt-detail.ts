import type { PromptSchedule } from '@recued/contracts';
import { renderActionLabel, stampZone, type IconName } from '@recued/ui-shared';

/** Only the detail route has room for a schedule workspace. The panel supplies
 * the same capability-gated controls and live disclosures as the list. */
export const promptDetail = (card: HTMLElement, row: PromptSchedule) => {
  const doc = card.ownerDocument;
  const block = (name: string) => {
    const el = doc.createElement('div');
    el.className = 'prompt-detail-' + name;
    return el;
  };
  const actions = (name: string) => {
    const el = block(name);
    el.dataset.promptScheduleActions = '';
    return el;
  };
  const section = (name: string, icon: IconName) => {
    const el = doc.createElement('section');
    const heading = doc.createElement('h2');
    heading.innerHTML = renderActionLabel(icon, name);
    el.append(heading);
    return el;
  };
  const header = block('header'), primary = actions('primary');
  const attention = block('attention'), timing = section('Schedule', 'schedule'), request = section('Saved request', 'chat');
  const scheduleActions = actions('timing-actions'), links = actions('links'), manage = actions('manage');
  const review = block('review'), removal = block('removal'), columns = block('columns');
  const requestFacts = doc.createElement('dl');
  requestFacts.className = 'prompt-detail-settings';
  const footnote = doc.createElement('p');
  footnote.className = 'prompt-schedule-note';
  footnote.textContent = 'Chat messages leave the saved request unchanged.';
  const finish = (message: HTMLElement, expanded: boolean, change: (open: boolean) => void) => {
    request.append(message);
    const text = row.prompt;
    // Bound the preview even for pasted notes with many short lines. Keep the
    // exact text available for copying and searching when expanded.
    const limit = Math.min(320, text.split('\n', 5).join('\n').length);
    if (text.length > limit) {
      const space = text.lastIndexOf(' ', limit);
      const split = space >= limit - 28 && space > 0 ? space
        : /[\uD800-\uDBFF]/.test(text.charAt(limit - 1)) ? limit + 1 : limit;
      const tail = doc.createElement('span');
      tail.textContent = text.slice(split);
      message.id = 'prompt-detail-request';
      message.textContent = text.slice(0, split);
      message.append(tail);
      const toggle = doc.createElement('button');
      toggle.type = 'button';
      toggle.className = 'prompt-detail-expand';
      toggle.dataset.promptFocus = row.schedule_id + ':request';
      toggle.setAttribute('aria-controls', message.id);
      const show = (open: boolean) => {
        tail.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        toggle.textContent = open ? 'Show less' : 'Show full request';
      };
      toggle.addEventListener('click', () => {
        const open = tail.hidden;
        show(open);
        change(open);
        if (!open) toggle.scrollIntoView({ block: 'nearest' });
      });
      show(expanded);
      request.append(toggle);
    }
    request.append(requestFacts, footnote, manage, removal);
    timing.append(scheduleActions, review, links);
    header.append(primary);
    card.append(header);
    if (attention.childElementCount) card.append(attention);
    columns.append(timing, request);
    card.append(columns);
  };
  return { header, primary, attention, timing, requestFacts, scheduleActions, review, links, manage, removal, finish };
};

/** Convert each instant separately. A pause and its first run can straddle a
 * daylight-saving transition in either the saved zone or the reader's. */
export const promptDetailTime = (at: number, timeZone: string): string => {
  const format = (zone: string) => new Date(at).toLocaleString(undefined, {
    timeZone: zone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'shortOffset',
  });
  const here = stampZone();
  const saved = format(timeZone);
  const local = here === timeZone ? saved : format(here);
  return saved === local ? saved : saved + '\nYour time · ' + local;
};
