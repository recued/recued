/** D-410 part 4c's second step (ruling 17, §6.1) — the warning's words: before a change lets an AI automation's records
 *  start one of the owner's recipes, or lets one they start act without asking, Recued names each, beside each that
 *  would act without asking offers to make it ask first (both choices named, the owner's own setting first), and says
 *  when it could not tell. The server's preview is `d-410-slice-4c-record-starts-preview.test.ts`'s, the dialog the
 *  webclient's; What it does says a recipe in the same words (`d-410-slice-4b-what-it-does.test.ts`). */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_RECORD_START_CHANGES, aiAutomationKindsWords,
  aiAutomationRecipeActsWords, aiAutomationRecipeStartWords,
  aiAutomationRecordStartsWarning, type AiAutomationRecipeStartGained, type AiAutomationRecordStartsGained,
} from '../ai-automation-record-starts.js';
import { SERVER_RPC_METHODS } from '../rpc/server-registry.js';

const ALWAYS = 'Always allow: when its trigger runs, it may create tasks without asking.';
const recipe = (over: Partial<AiAutomationRecipeStartGained> = {}): AiAutomationRecipeStartGained => ({
  trigger_id: 'trg_follow', name: 'Follow up', kinds: ['task'], gained: 'starts', preapprovals: [], ...over,
});
const automation = (over: Partial<AiAutomationRecordStartsGained> = {}): AiAutomationRecordStartsGained => ({
  automation_id: 'dsh_desk', name: 'Front desk', kinds: ['task', 'note'], recipes: [recipe()], deeper: false, ...over,
});

describe('D-410 ruling 17 — a recipe in a sentence, as the list and the warning both say it', () => {
  it('names the kinds that start it, and the recipe they come through; now, or once a change goes', () => {
    expect(aiAutomationKindsWords(['task'])).toBe('tasks');
    expect(aiAutomationKindsWords(['task', 'note', 'project'])).toBe('tasks, notes and projects');
    expect(aiAutomationRecipeStartWords(recipe())).toBe('Tasks it makes start “Follow up”');
    expect(aiAutomationRecipeStartWords(recipe({ kinds: ['note', 'commitment'], through: 'Notes maker' }), 'once'))
      .toBe('Notes and commitments that “Notes maker” makes will start “Follow up”');
    expect(aiAutomationRecipeActsWords(recipe())).toBe(', whose changes ask you.');
    expect(aiAutomationRecipeActsWords(recipe({ preapprovals: [{ id: 'pa_1', description: ALWAYS }] })))
      .toBe(`, which acts without asking. ${ALWAYS} This automation's grid does not decide what that recipe does.`);
  });
});

describe('D-410 ruling 17 — the warning before a change', () => {
  it('stands before each change the registry serves, and Recued previews it there', () => {
    expect(AI_AUTOMATION_RECORD_START_CHANGES).toEqual([
      'dishes.create', 'dishes.update', 'triggers.create', 'triggers.update', 'collection.contract.grantTriggerPreapproval',
      // Slice 2b: a rehearsal's reviewed activation, and an ask answered "Always allow for this trigger".
      'automation.rehearsal.activate', 'notification.submitAnswer',
      // Slice 2c: a recipe saved in the Kitchen, and a reviewed release activated.
      'recipe.save', 'recipe.release.activate',
      // Slice 2d: a recipe installed from Discover, a reviewed dependency update applied, and a pack installed (by its
      // manifest, or from the marketplace).
      'recipe.installBySlug', 'packs.update.apply', 'packs.install', 'packs.installBySlug',
    ]);
    for (const method of [...AI_AUTOMATION_RECORD_START_CHANGES, 'ai_automation.record_starts.preview']) {
      expect(SERVER_RPC_METHODS).toContain(method);
    }
  });

  it('names each recipe the records would start; beside one that acts without asking, both choices, its own first', () => {
    const preapprovals = [{ id: 'pa_1', description: ALWAYS }, { id: 'pa_2', description: 'Always allow: it may add notes.' }];
    const warning = aiAutomationRecordStartsWarning({
      automations: [automation({ recipes: [recipe({ preapprovals }), recipe({ trigger_id: 'trg_log', name: 'Log it', kinds: ['note'],
        through: 'Follow up' })] })],
    });
    expect(warning).toEqual({
      title: 'This lets an AI automation start your recipes',
      intro: 'Once this goes, records an AI automation makes will start these recipes of yours. Each does what its own steps'
        + ' say, as it does for any record.',
      blocks: [{
        key: 'dsh_desk',
        head: '“Front desk” can make tasks and notes.',
        lines: [
          {
            key: 'trg_follow',
            text: `Tasks it makes will start “Follow up”, which acts without asking. ${ALWAYS} Always allow: it may add notes.`
              + ' This automation\'s grid does not decide what that recipe does.',
            ask_first: {
              trigger_id: 'trg_follow', name: 'Follow up', preapproval_ids: ['pa_1', 'pa_2'],
              keep: 'Keep acting without asking', ask: 'Ask me first',
            },
          },
          { key: 'trg_log', text: 'Notes that “Follow up” makes will start “Log it”, whose changes ask you.' },
        ],
      }],
      ask_first_note: 'Ask me first turns its Always allow off, as the Contracts page does. Cancel leaves everything as it was.',
    });
  });

  it('a recipe that asks is named with no offer, and no note; one further than Recued follows is said to exist', () => {
    const warning = aiAutomationRecordStartsWarning({
      automations: [automation({ automation_id: undefined, name: 'Reply desk', recipes: [recipe()], deeper: true })],
    });
    expect(warning.title).toBe('This lets an AI automation start your recipes');
    expect(warning.ask_first_note).toBeUndefined();
    expect(warning.blocks).toEqual([{
      key: 'new_0', head: '“Reply desk” can make tasks and notes.',
      lines: [
        { key: 'trg_follow', text: 'Tasks it makes will start “Follow up”, whose changes ask you.' },
        { key: 'deeper', text: 'Recued follows them 3 recipes deep, and a recipe further along will start too: it is not named here.' },
      ],
    }]);
    // Only the walk's end: still the records starting recipes.
    expect(aiAutomationRecordStartsWarning({ automations: [automation({ recipes: [], deeper: true })] }).title)
      .toBe('This lets an AI automation start your recipes');
  });

  it('an Always allow turned on, on a recipe the records start: it says the recipe will act on them, and offers nothing', () => {
    const warning = aiAutomationRecordStartsWarning({
      automations: [
        automation({ recipes: [recipe({ gained: 'acts', preapprovals: [] })] }),
        automation({ automation_id: 'dsh_shop', name: 'Shop desk', kinds: ['task'], recipes: [recipe({ gained: 'acts' })] }),
      ],
    });
    expect(warning).toEqual({
      title: 'This lets a recipe act on an AI automation\'s records',
      intro: 'Records an AI automation makes start this recipe of yours. Once this goes, it acts on them without asking.'
        + ' It does what its own steps say, as it does for any record.',
      blocks: [
        { key: 'dsh_desk', head: '“Front desk” can make tasks and notes.', lines: [{ key: 'trg_follow',
          text: 'Tasks it makes start “Follow up”. With Always allow on, it will act on them without asking.' }] },
        { key: 'dsh_shop', head: '“Shop desk” can make tasks.', lines: [{ key: 'trg_follow',
          text: 'Tasks it makes start “Follow up”. With Always allow on, it will act on them without asking.' }] },
      ],
    });
  });

  it('a preview Recued could not read is said so, never taken as nothing to warn of', () => {
    expect(aiAutomationRecordStartsWarning('unreadable')).toEqual({
      title: 'Recued could not check your recipes',
      intro: 'Recued could not read which of your recipes an AI automation\'s records would start once this goes.'
        + ' Continue makes the change anyway; Cancel leaves everything as it was.',
      blocks: [],
    });
  });
});
