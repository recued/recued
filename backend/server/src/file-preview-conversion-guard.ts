import type { TempFileRef } from '@recued/contracts';

/** Host-only input check retained while a preview waits for approval. The
 * checkpoint keeps the recipe id, never a closure or a grant. A restart loses
 * this check and refuses materialization rather than converting a new version. */
export const PREVIEW_CONVERSION_RECIPE_PREFIX = 'preview-work-document-';
export const CONNECTED_PDF_RECIPE_PREFIX = 'read-connected-pdf-';
const isGuardedConversion = (recipe: string | undefined): recipe is string =>
  recipe !== undefined && (recipe.startsWith(PREVIEW_CONVERSION_RECIPE_PREFIX) || recipe.startsWith(CONNECTED_PDF_RECIPE_PREFIX));
type CapturePreview = (ref: TempFileRef, runId: string) => void;
const guards = new Map<string, { validate(record: unknown): number; read?: (hash: string, bytes: Uint8Array) => void; capture?: CapturePreview }>();
export const registerPreviewConversionInput = (recipe: string, validate: (record: unknown) => number,
  read?: (hash: string, bytes: Uint8Array) => void, capture?: CapturePreview): (() => void) => {
  const guard = { validate, read, capture }; guards.set(recipe, guard);
  return () => { if (guards.get(recipe) === guard) guards.delete(recipe); };
};
export const assertPreviewConversionInput = (recipe: string | undefined, record: unknown): number | undefined => {
  if (!isGuardedConversion(recipe)) return undefined;
  const guard = guards.get(recipe);
  if (!guard) throw new Error('The temporary preview request is no longer available. Open the file and convert it again.');
  return guard.validate(record);
};
export const recordPreviewConversionRead = (recipe: string | undefined, record: unknown, hash: string, bytes: Uint8Array): void => {
  if (!isGuardedConversion(recipe)) return;
  assertPreviewConversionInput(recipe, record); guards.get(recipe)!.read?.(hash, bytes);
};
/** Copy a reviewed artifact before the executor reclaims its run scratch. */
export const capturePreviewConversionOutput = (recipe: string | undefined, ref: TempFileRef, runId: string): void => {
  if (recipe?.startsWith(PREVIEW_CONVERSION_RECIPE_PREFIX)) guards.get(recipe)?.capture?.(ref, runId);
};
