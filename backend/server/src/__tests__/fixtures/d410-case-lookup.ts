import { aiAutomationTurnSource } from '@recued/contracts';

export const ORDERS = 'recued-core/shopify.order.search';
export const turn = (reach?: object) => aiAutomationTurnSource({ dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: 'case_1',
  incident_rank: 'routine', settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool',
    ...(reach !== undefined ? { reach } : {}) }, sender_check: 'pass' });
