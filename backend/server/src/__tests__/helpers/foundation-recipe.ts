import { readFileSync } from 'node:fs';
import type { RecipeDefinition } from '@recued/contracts';

// Exact paths let the export check that each recipe ships with its foundation pack.
// Tests using other Marketplace recipes import shippedRecipe instead.
const recipes = {
  'cancel-reminder': new URL('../../../../../community/recipes/cancel-reminder.json', import.meta.url),
  'extract-tasks-from-mail': new URL('../../../../../community/recipes/extract-tasks-from-mail.json', import.meta.url),
  'forward-mail': new URL('../../../../../community/recipes/forward-mail.json', import.meta.url),
  'list-folders': new URL('../../../../../community/recipes/list-folders.json', import.meta.url),
  'make-task-from-file': new URL('../../../../../community/recipes/make-task-from-file.json', import.meta.url),
  'make-task-from-mail': new URL('../../../../../community/recipes/make-task-from-mail.json', import.meta.url),
  'remind-me-of': new URL('../../../../../community/recipes/remind-me-of.json', import.meta.url),
  'save-file-to-folder': new URL('../../../../../community/recipes/save-file-to-folder.json', import.meta.url),
  'save-mail-attachments': new URL('../../../../../community/recipes/save-mail-attachments.json', import.meta.url),
  'send-file-by-mail': new URL('../../../../../community/recipes/send-file-by-mail.json', import.meta.url),
  'triage-inbox': new URL('../../../../../community/recipes/triage-inbox.json', import.meta.url),
} as const;

export const foundationRecipe = (slug: keyof typeof recipes): RecipeDefinition =>
  JSON.parse(readFileSync(recipes[slug], 'utf8')) as RecipeDefinition;
