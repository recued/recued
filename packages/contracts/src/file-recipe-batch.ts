import type { RecipeBatchItemState } from './records-recipe-batch.js';
import type { FileAttachmentSelection } from './file-lifecycle.js';
import type { ValueHint } from './value-hint.js';

export const FILE_RECIPE_BATCH_MAX = 25;

export interface FileRecipeBatchSelection {
  file_ids: string[];
}

export interface FileRecipeBatchFile {
  file_id: string;
  filename: string;
  version_key: string;
  saved_at: number;
}

export type FileRecipeBatchSettingValue = string | boolean | number;

export interface FileRecipeBatchSetting {
  key: string;
  hint: ValueHint;
  value?: FileRecipeBatchSettingValue;
}

export interface FileRecipeBatchChoice {
  recipe_id: string;
  name: string;
  revision: string;
  settings: FileRecipeBatchSetting[];
  missing_saved_settings: string[];
}

export interface FileRecipeBatchPreview {
  selection_revision: string;
  files: FileRecipeBatchFile[];
  recipes: FileRecipeBatchChoice[];
}

export interface FileRecipeBatchStart extends FileRecipeBatchSelection {
  request_id: string;
  selection_revision: string;
  recipe_id: string;
  recipe_revision: string;
  settings: Record<string, FileRecipeBatchSettingValue>;
}

export interface FileRecipeBatchItem extends FileRecipeBatchFile {
  state: RecipeBatchItemState;
  run_id?: string;
  detail?: string;
  outputs?: FileAttachmentSelection[];
}

export interface FileRecipeBatch {
  batch_id: string;
  recipe_id: string;
  recipe_name: string;
  created_at: number;
  items: FileRecipeBatchItem[];
}
