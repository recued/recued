/** D-410 slice 10, part 4, step 4c-3 — What it does reads its settings' words, so the settings' words read nothing of What
 *  it does but its types: the two load in either order. Before, the settings' words read the notes' review days from What
 *  it does as they loaded, and whichever of an app, a server or a test loaded What it does first would have stopped there
 *  ("Cannot access … before initialization"). Each test loads them afresh, in its own order. */
import { describe, expect, it, vi } from 'vitest';

describe('D-410 slice 10, step 4c-3 — an automation\'s settings\' words and its What it does load in either order', () => {
  it('What it does first', async () => {
    vi.resetModules();
    const what = await import('../ai-automation-what-it-does.js');
    const settings = await import('../ai-automation-settings.js');
    expect(typeof what.aiAutomationWhatItDoes).toBe('function');
    expect(settings.AI_AUTOMATION_KNOWS_WORDS.reviewedNote).toContain('out of date 90 days after their last review');
  });

  it('the settings\' words first', async () => {
    vi.resetModules();
    const settings = await import('../ai-automation-settings.js');
    const what = await import('../ai-automation-what-it-does.js');
    expect(settings.AI_AUTOMATION_KNOWS_WORDS.reviewedNote).toContain('out of date 90 days after their last review');
    expect(typeof what.aiAutomationWhatItDoes).toBe('function');
  });
});
