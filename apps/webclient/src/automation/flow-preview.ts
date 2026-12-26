import {
  AI_AUTOMATION_GRID_COLUMN_WORDS, AI_AUTOMATION_GRID_CELL_WORDS, GRID_PRESET_NAMES, INCIDENT_RANKS, ACTION_RANKS,
  aiAutomationAskRows, aiAutomationAutoOn, aiAutomationUsesModel, decideInsideAiAutomation, gridCells, gridPresetWords,
  incidentRankWords, isActionRank, isAiAutomationGrid, isGridCell, recipeAiAutomationWorks,
  type AiAutomationGrid, type AiAutomationPresetCounts, type DishAiAutomation, type IncidentRank,
} from '@recued/contracts';
import { e, counted } from '@recued/ui-shared';
import type { Flow, FlowSource, FlowStep } from './flow-model.js';

export const option = (value: string | number, label: string, selected = false): string =>
  `<option value="${e(String(value))}"${selected ? ' selected' : ''}>${e(label)}</option>`;

export const gridFields = (rank: IncidentRank = 'normal', action = 4) =>
  `<div class="af-pair"><label>Case importance<select name="rank">
    ${INCIDENT_RANKS.map(item => option(item, incidentRankWords(item), item === rank)).join('')}</select></label>
    <label>Action<select name="action">${ACTION_RANKS.map(item =>
      option(item, AI_AUTOMATION_GRID_COLUMN_WORDS[item], item === action)).join('')}</select></label></div>`;

export const gridEdit = (before: AiAutomationGrid, preset: string, rank: string, action: number, cell: string): AiAutomationGrid => {
  const timing = before.notify_first ? { notify_first: before.notify_first } : {};
  const selected = GRID_PRESET_NAMES.find(item => item === preset);
  if (selected) return { preset: selected, ...timing };
  const incident = INCIDENT_RANKS.find(item => item === rank);
  if (preset !== 'custom' || !incident || !isActionRank(action) || !isGridCell(cell)) throw new Error('Choose a case, action and rule.');
  const current = gridCells(before);
  const cells = { ...current, [incident]: current[incident].map((value, i) => i === action - 1 ? cell : value) };
  const next = { preset: 'custom', cells, ...timing };
  if (!isAiAutomationGrid(next)) throw new Error('This rule cannot be used here. Check the grid in AI settings.');
  return next;
};

export const gridDiff = (before: AiAutomationGrid, after: AiAutomationGrid) => {
  const old = gridCells(before);
  const next = gridCells(after);
  return INCIDENT_RANKS.flatMap(rank => ACTION_RANKS.flatMap(action => {
    const from = old[rank][action - 1]!;
    const to = next[rank][action - 1]!;
    if (from === to) return [];
    return [`${incidentRankWords(rank)} · ${AI_AUTOMATION_GRID_COLUMN_WORDS[action]} — ${AI_AUTOMATION_GRID_CELL_WORDS[from]} → ${AI_AUTOMATION_GRID_CELL_WORDS[to]}`];
  }));
};

export const comparison = (counts: AiAutomationPresetCounts | undefined, before: AiAutomationGrid, after: AiAutomationGrid) => {
  if (!counts) return 'Saved comparisons are unavailable. Only the settings are compared.';
  if (!counts.total) return 'No decisions from rehearsal are available to compare yet.';
  const measured = (grid: AiAutomationGrid) => grid.preset === 'custom' ? 'Custom has no saved estimate.'
    : `${gridPresetWords(grid.preset)} would have allowed ${counts.on_its_own[grid.preset]} of ${counted(counts.total, 'action')} without waiting for a yes.`;
  return [`From ${counts.total} recorded rehearsal decisions${counts.more ? ' in the latest sample' : ''}.`, measured(before),
    ...(before.preset !== after.preset ? [measured(after)] : []), 'This includes timed actions. No past action will run again.'].join(' ');
};

export const aiForFlow = (source: FlowSource) => {
  const settings = source.dish?.ai_automation;
  const works = source.recipe && recipeAiAutomationWorks(source.recipe);
  return settings?.switched_over && works ? { settings, works } : undefined;
};
export const editableGrid = (source: FlowSource) => {
  const ai = aiForFlow(source);
  return ai && (ai.works === 'mail' || ai.works === 'paid_documents') ? ai.settings : undefined;
};

export interface Walk {
  steps: FlowStep[];
  note: string;
  reason: string[];
}
export const simulateCell = (settings: DishAiAutomation, rank: IncidentRank, action: number, reply: boolean) => {
  if (!isActionRank(action)) throw new Error('Choose an action.');
  return decideInsideAiAutomation({
    automationId: 'sample', grid: settings.grid, incident: rank, action,
    actionBecause: 'your sample action', rehearsal: !aiAutomationAutoOn(settings),
    send: { isReply: reply && action === 4, reachLimited: reply && action === 4 },
    ...(settings.paused && { tighten: { paused: 'The automation is paused.' } }),
  });
};

/** A local walk through the displayed plan. The owner chooses the assumptions, including the
 * case rank. No model call, clock change, test dispatch, approval, or saved instruction. */
export const tryFlow = (source: FlowSource, plan: Flow, input: {
  rank: string; action: number; reply: boolean; job: number; start: number; result: string;
}): Walk => {
  const ai = aiForFlow(source);
  const first = plan.steps[0]!;
  const picked = first.role === 'start' ? first.paths?.[input.start] ?? first : first;
  const steps = picked === first ? [first] : [first, picked];
  const reason: string[] = [];
  const end = (note: string): Walk => ({ steps, reason, note });
  if (!source.enabled || picked.blocked || picked.tag === 'Off') return end('This start is paused. Nothing would start from it.');
  if (ai && aiAutomationUsesModel(ai.works) && !ai.settings.model_source_id) return end('Choose where the AI runs first.');
  if (source.warnings.length) reason.push('Some settings could not be read. This example may be incomplete.');
  for (const step of plan.steps.slice(1)) {
    if (step.role === 'connections') {
      const tag = input.result === 'failed' ? 'On failure' : 'On success';
      const following = step.paths?.filter(path => path.tag === tag) ?? [];
      if (following.length) steps.push(step, ...following);
      continue;
    }
    if (step.role === 'related' || (step.role === 'setup' && step.tone !== 'stop')) continue;
    if (!ai && input.result === 'failed' && !source.prompt) continue;
    steps.push(step);
    if (step.tone === 'stop') return end(step.text);
    if (step.role === 'job') {
      const job = step.paths?.[input.job];
      if (job) {
        steps.push(job);
        if (job.tone === 'stop' || job.tone === 'waiting') return end(job.text);
      }
    }
    if (step.role === 'permission' && ai) {
      const rank = INCIDENT_RANKS.find(item => item === input.rank) ?? 'normal';
      const decision = simulateCell(ai.settings, rank, input.action, input.reply);
      const title = decision.action === 'refuse' ? 'Stop' : decision.notify_first ? 'Notify first'
        : decision.action === 'ask' ? 'Ask you' : 'Act if allowed';
      const path = step.paths?.find(path => path.title === title);
      if (path && input.action !== 1) steps.push(path);
      reason.push(...aiAutomationAskRows(decision, { inCase: true }).map(row => `${row.label} · ${row.value}`));
      if (input.action === 1 && decision.action === 'run') return end('The grid allows a look or draft. This sends nothing.');
      return end(path?.text ?? title);
    }
  }
  if (ai) return end(steps.at(-1)!.text);
  if (source.prompt) return end('A real conversation determines the actions and checks. This example only shows the schedule.');
  return end(`Assuming the recipe ${input.result === 'failed' ? 'fails' : 'succeeds'}, these are its possible next steps. Filters and checks still apply.`);
};
