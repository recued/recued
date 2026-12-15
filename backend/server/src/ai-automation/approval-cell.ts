/** Recheck the current case rank and the owner's current grid before using a playbook approval (§5).
 *  The approval covers the original action only. A missing decision cannot establish its column. */
import { gridCellFor, type DishAiAutomation } from '@recued/contracts';
import type { AiAutomationAction, AiAutomationCase } from './ai-automation-store.js';

export const approvalCellAllows = (
  held: AiAutomationCase, settings: DishAiAutomation, action: AiAutomationAction,
): boolean => action.grid !== undefined
  && gridCellFor(settings.grid, held.rank, action.grid.action_rank).cell !== 'not_allowed';
