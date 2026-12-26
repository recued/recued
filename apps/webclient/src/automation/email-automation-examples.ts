/** Deterministic examples only. No access to the caller, inbox, saved notes or booking service. */
import type { AiAutomationPlaybookPick } from '@recued/contracts';
import { e } from '@recued/ui-shared';

export type EmailJob = Exclude<AiAutomationPlaybookPick, 'per_case'>;
interface Example {
  title: string;
  question: string;
  answer?: (value: string) => string;
  handoff?: string;
}
interface Job {
  title: string;
  purpose: string;
  icon: string;
  fact: string;
  values: string[];
  hint: string;
  source: (value: string) => string;
  review: string;
  examples: Example[];
}

export const EMAIL_JOBS: Record<EmailJob, Job> = {
  support: {
    title: 'Draft replies', purpose: 'Common questions',
    icon: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/>',
    fact: 'Shop hours · Saturday close', values: ['1 pm', '3 pm', '5 pm'],
    hint: 'Change the time to see how the reply changes.',
    source: v => `Shop hours · We close at ${v} on Saturdays.`,
    review: 'You decide what to send. A refund needs a separate decision.',
    examples: [
      { title: 'Shop hours', question: 'Hi, when do you close on Saturday?',
        answer: v => `Hi Sam, we close at ${v} on Saturdays. Hope to see you then!` },
      { title: 'Refund request', question: 'My order arrived broken. Can I get my money back?',
        handoff: 'The shop hours note says nothing about refunds. You decide what to offer Sam.' },
    ],
  },
  sales: {
    title: 'Prepare quotes', purpose: 'Prices and quantities',
    icon: '<path d="M3 4h9l9 9-8 8-10-10Z"/><circle cx="8" cy="9" r="1.25"/>',
    fact: 'Price note · One blue mug', values: ['£5', '£6', '£8'],
    hint: 'Change the unit price to see the new total.',
    source: v => `Price note · Blue mugs cost ${v} each.`,
    review: 'You decide whether to send the quote and whether to save a lead. No discounts are included.',
    examples: [
      { title: 'Price for three', question: 'How much would three blue mugs cost?',
        answer: v => `Hi Sam, three blue mugs come to £${Number(v.slice(1)) * 3} at ${v} each.` },
      { title: 'Quantity missing', question: 'I’d like blue mugs for a party. How much would that cost?',
        answer: v => `Hi Sam, blue mugs cost ${v} each. How many would you like?` },
    ],
  },
  booking: {
    title: 'Offer times', purpose: 'Visits and bookings',
    icon: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5 3 3 5-5"/>',
    fact: 'Sample calendar · Friday', values: ['10 am and 2 pm', '2 pm and 4 pm', 'No openings'],
    hint: 'Try a full calendar to see the alternative.',
    source: v => `Cal.com · Studio visit · Friday · ${v} · London time`,
    review: 'You confirm each reply and each booking separately. Offering a time leaves it free for others to book.',
    examples: [
      { title: 'Find a time', question: 'Could I visit the studio on Friday?',
        answer: v => v === 'No openings' ? 'Hi Sam, Friday is full. Is there another day that would suit you?'
          : `Hi Sam, we have 20 minutes free on Friday at ${v.replace(' and ', ' or ')}, London time. Would either work for you?` },
      { title: 'Special request', question: 'Could we bring our dog along for the visit?',
        handoff: 'The calendar shows open times. It can’t tell us if dogs are welcome. You can answer Sam yourself.' },
    ],
  },
};

export const emailExample = (job: EmailJob, scenario: number, pick: number): string => {
  const item = EMAIL_JOBS[job];
  const example = item.examples[scenario]!;
  const value = item.values[pick]!;
  return `<header><h2>${job === 'booking' ? 'A visit request' : job === 'sales' ? 'A quote request' : 'A customer question'}</h2><small>Sample mail</small></header>
    <p>These examples use made-up details. They don’t read your mail, call AI or change your settings.</p>
    <div class="eg-tabs" role="group" aria-label="Sample question">
      ${item.examples.map((part, i) => `<button type="button" id="eg-tab-${i}" data-example="${i}" aria-pressed="${scenario === i}">${e(part.title)}</button>`).join('')}
    </div>
    <div aria-live="polite" aria-atomic="true">
      <p class="eg-from"><strong>Sam Lee</strong> &nbsp; sam@example.org</p>
      <div class="eg-message">${e(example.question)}</div>
      <div class="eg-result"><strong>${example.answer ? 'Draft for your review' : 'Over to you'}</strong>
        <div>${e(example.answer?.(value) ?? example.handoff ?? '')}</div>
        <p>${example.answer ? `Based on ${e(item.source(value))}` : 'No message sent. No changes made.'}</p>
      </div>
    </div>
    ${example.answer ? `<label class="eg-fact">${e(item.fact)}<select id="eg-value">
      ${item.values.map((v, i) => `<option value="${i}"${i === pick ? ' selected' : ''}>${e(v)}</option>`).join('')}
    </select></label><p>${e(item.hint)}</p>` : ''}`;
};
