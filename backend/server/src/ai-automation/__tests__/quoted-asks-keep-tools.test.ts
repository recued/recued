import { describe, expect, it } from 'vitest';
import { asksToLook, clarification } from '../chat-clarification.js';
import { asksForExplanation } from '../chat-explanations.js';
import { proposalTool } from '../chat-proposal.js';
import { prepareAutomationChat } from '../prepare-chat.js';

// Release check, 2026-12-22 (bench results/analysis/2026-12-22-release-check-d7401c226): Full20's task G was wrong in
// 4 of 4 runs on d7401c226c and right in 4 of 4 on v26.12.14. Its quoted "love" and its "who said" made the turn a
// text-only discussion with no tools (9a5337d43c), and a quoted subject to summarize got the quoted-text question
// instead of a search (df7269befa). Only the words outside the quotation can send Chat to look something up.
const browse = { recipe_slug: 'recued-core/act-on-web-page' };
const search = { recipe_slug: 'work.search' };
const prepare = (owner: string) =>
  prepareAutomationChat({ family: 'tasks', tools: [proposalTool, browse, search], owner, currentMessage: owner, zone: 'UTC', at: 0 });

describe('a quoted phrase in an ask that also sends Chat to look something up', () => {
  it.each([
    'On Quotes to Scrape (https://quotes.toscrape.com/) in my browser, go through its first three pages of quotes: how many of those quotes are tagged "love", and who said each of them?',
    'Find the email with the subject "Invoice 1043" in my inbox and summarize it.',
    'Open the page "Getting started" on docs.example.com in my browser and explain the install steps.',
    'Why did the deploy called "nightly" fail? Check the build page in my browser.',
  ])('keeps its tools: %s', (owner) => {
    expect(asksToLook(owner)).toBe(true);
    expect(asksForExplanation(owner)).toBeUndefined();
    expect(clarification(owner, 'tasks')?.question ?? '').not.toMatch(/quoted text/);
    expect(prepare(owner)?.tools.map((tool) => tool.recipe_slug)).toEqual(expect.arrayContaining([browse.recipe_slug, search.recipe_slug]));
  });

  it('leaves a question about a quoted text, or about a habit, text only', () => {
    for (const owner of [
      'What does "please confirm by Friday" mean?',
      'Who said "to be or not to be"?',
      'Translate "see you tomorrow" into Spanish.',
      'Is it normal to check email twice a day?',
    ]) {
      expect(asksToLook(owner)).toBe(false);
      expect(prepare(owner)?.tools).toEqual([]);
    }
  });

  it('never counts words inside the quotation: a quoted instruction cannot authorize a lookup', () => {
    const owner = 'Rewrite "open the invoice in my inbox and check the total" more politely.';
    expect(asksToLook(owner)).toBe(false);
    expect(clarification(owner, 'tasks')?.question).toMatch(/quoted text/);
  });
});
