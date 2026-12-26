import { describe, expect, it } from 'vitest';
import { clarification, reachesSomebodyNow } from '../chat-clarification.js';
import { AUTOMATION_PROPOSAL, proposalTool } from '../chat-proposal.js';
import { prepareAutomationChat } from '../prepare-chat.js';

// D-410 §21, "A message to somebody, now" (2026-12-25). "Remind Ben Ito of the documents he still owes me." was taken for a
// reminder at a time: Chat asked who should get it and when, and a recipe it had found by searching was refused. The recipe
// that emails Ben his list was installed, and it held his address. Three such asks of four never got to it; now all four do.
const CHASE = 'recued-core/chase-missing-documents';
const search = { recipe_slug: 'tools.search' };
const work = { recipe_slug: 'work.search' };
const prepare = (owner: string) =>
  prepareAutomationChat({ family: 'tasks', tools: [proposalTool, search, work], owner, currentMessage: owner, zone: 'UTC', at: 0 })!;

const NOW = [
  'Remind Ben Ito of the documents he still owes me.',
  'Please remind Ben of the missing documents',
  'Can you nudge Ella Parker about her papers?',
  'Chase Ella for her payslips.',
  'remind my tenant about the inspection papers',
  'Remind the client that three documents are missing.',
  'Follow up with Ben about the bank statement',
  'Remind Ana Lopes about dinner.',
];

describe('an order to reach somebody now', () => {
  it.each(NOW)('may use a recipe Chat finds by searching: %s', (owner) => {
    expect(reachesSomebodyNow(owner)).toBe(true);
    const prepared = prepare(owner);
    expect(prepared.toolRefusal(CHASE, undefined, {})).toBeUndefined();
    expect(prepared.tools.map((tool) => tool.recipe_slug)).toEqual([search.recipe_slug, work.recipe_slug]);
    expect(prepared.guidance).toMatch(/call tools\.search with what it is about/);
    expect(prepared.guidance).toMatch(/Only where no recipe fits, ask the question/);
    expect(prepared.guidance).not.toContain('tool_calls=[]');
  });

  it('offers no check, keeps the question for where nothing fits, and shows no claim of a reminder', () => {
    for (const owner of NOW) {
      const prepared = prepare(owner);
      expect(prepared.scopes.size, owner).toBe(0);
      expect(prepared.tools.map((tool) => tool.recipe_slug), owner).not.toContain(AUTOMATION_PROPOSAL);
      expect(prepared.options, owner).toMatchObject({ question: expect.stringMatching(/private reminder for yourself or a message for someone else/) });
      expect(prepared.unverifiedAnswer('The reminder is now active.'), owner).toBe(prepared.question);
      expect(prepared.unverifiedAnswer('I’ll remind them.'), owner).toBe(prepared.question);
      expect(prepared.unverifiedAnswer('Nothing here sends that. Do you want a private reminder, or a message to them?'), owner).toBeUndefined();
    }
  });

  it.each([
    // A time, a repeat or a condition: a reminder that is set up, with its question first.
    'Remind Ana two hours before the meeting.', 'Remind Ana tomorrow about the keys', 'Remind Ben about the documents every Friday',
    'Remind Ben about the documents if he has not sent them', 'Remind Ana on Monday about the keys', 'Chase Ben for the documents next week',
    // For the owner alone, or an unsent draft.
    'Remind me to call Ben about the documents', 'Remind Sasha privately about practice', 'Follow up with Ben about the quote as a draft',
    // Money goes through Invoice Book.
    'Remind Ben about his unpaid invoice', 'Chase Rae for the £40',
    // What it is about, or whom, is open.
    'Remind Ana', 'Remind Ben, please', '“Remind Jae about practice.” Who gets the reminder?', 'Do not remind Ben of the documents',
  ])('leaves this one as it was: %s', (owner) => {
    expect(reachesSomebodyNow(owner)).toBe(false);
    const asked = clarification(owner, 'tasks');
    expect(asked?.reach).toBeUndefined();
    if (asked) expect(prepare(owner).toolRefusal('recued-core/some-recipe', undefined, {})).toBe(prepare(owner).question);
  });
});
