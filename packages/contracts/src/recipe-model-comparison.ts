import type { RecipeRegressionCase, RecipeRegressionSuite, RegressionJson } from './recipe-regression.js';

export interface RecipeComparisonModel {
  id: string;
  model: string;
  provider: string;
  label: string;
}

export interface RecipeModelComparisonCatalog {
  recipes: Array<{ recipe_id: string; title: string }>;
  models: RecipeComparisonModel[];
}

export interface RecipeModelComparisonRequest {
  recipe_id: string;
  revision: number;
  case_id: string;
  step_id: string;
  models: [string, string];
}

export interface RecipeModelComparisonCheck {
  path: string[];
  kind: 'value' | 'exists';
  expected: RegressionJson;
}

export interface RecipeModelComparisonReview {
  review_id: string;
  models: [RecipeComparisonModel, RecipeComparisonModel];
  instructions: string;
  sample: string;
  checks: RecipeModelComparisonCheck[];
}

export interface RecipeModelComparisonSide {
  source: RecipeComparisonModel;
  answered_model?: string;
  elapsed_ms: number;
  usage?: { input_tokens: number; output_tokens: number; total_tokens: number };
  output?: RegressionJson;
  checks?: boolean[];
  validation_errors?: string[];
  error?: string;
}

export interface RecipeModelComparisonResult {
  sides: [RecipeModelComparisonSide, RecipeModelComparisonSide];
}

/** Both the picker and the host identify the same single-step extraction targets. */
export const recipeModelComparisonStepIds = (suite: RecipeRegressionSuite, test: RecipeRegressionCase): string[] =>
  suite.baseline.steps.filter(step =>
    (('op' in step && step.op === 'core.ai.extract')
      || ('ingredient' in step && (step.ingredient === 'core-ai-extract' || step.ingredient === 'ai-extract')))
    && (!('foreach' in step) || step.foreach === undefined)
    && test.assertions.some(assertion => (assertion.kind === 'value' || assertion.kind === 'exists')
      && assertion.phase === 'sequential' && assertion.step_id === step.id && assertion.field === 'output'),
  ).map(step => step.id);
