/** D-427 §3.5 — a start that hands its recipe the file whose arrival started it.
 *
 *  A recipe that asks for a file ("Import a bank statement") takes it from one of its settings, which the owner fills in
 *  by picking a file. A start on a file's arrival may name that setting (`EventTrigger.fills`): its runs take the file
 *  that arrived there, over the dish's own value. The start keeps no value of its own (D-319): it says where the event's
 *  id goes. */

import type { RecordsImportResult } from './records.js';

export interface FileSetting {
  readonly key: string;
  /** Its label, as the owner reads it; its key when it has none. */
  readonly label: string;
}

/** The settings of a recipe that hold one file. */
export const fileSettingsOf = (recipe: { readonly variables?: unknown }): FileSetting[] =>
  Object.entries((recipe.variables ?? {}) as Readonly<Record<string, unknown>>).flatMap(([key, spec]) => {
    const { type, label } = (spec ?? {}) as { readonly type?: unknown; readonly label?: unknown };
    return type === 'file_ref' ? [{ key, label: typeof label === 'string' && label.trim() !== '' ? label.trim() : key }] : [];
  });

/** Whether a trigger's pattern matches the arrival of a file and nothing else, so that each run has one to fill in. */
export const isFileArrivalPattern = (pattern: string): boolean => /^data\.file\.[^.]+\.file\.created$/.test(pattern);

/** Names a program gives a file it makes for itself beside a person's: hidden (`.DS_Store`), an office program's lock
 *  (`~$budget.xlsx`), a download under way, Windows' own. */
const PROGRAMS_OWN = /^(?:\.|~\$)|\.(?:crdownload|part|partial|download|tmp)$|^(?:thumbs\.db|desktop\.ini)$/i;

/** Whether an arrived file is a program's own, by its name or a folder it lies in. Nobody hands one to a recipe, so none
 *  starts a run that would take it; a connected folder reports every file. */
export const isProgramsOwnFile = (file: Readonly<Record<string, unknown>> | undefined): boolean =>
  [file?.path, file?.filename].some((name) => typeof name === 'string' && name.split('/').some((part) => PROGRAMS_OWN.test(part)));

/** The settings a run takes from the event that started it: the arrived file's id, in the setting its start fills in. None
 *  for any other start. */
export const configFilledBy = (
  fills: string | undefined,
  payload: { readonly platform?: unknown; readonly record_id?: unknown } | null | undefined,
): Record<string, string> | undefined =>
  (fills !== undefined && payload?.platform === 'file' && typeof payload.record_id === 'string' ? { [fills]: payload.record_id } : undefined);

/** What an import left out of the file it was handed. An import records what it can and reports the rest in its result
 *  (`RecordsImportResult`), which nobody reads when a file's arrival started it. */
export interface ImportShortfall {
  readonly rows: number;
  readonly not_recorded: number;
  /** Cells left empty because their value could not be read. */
  readonly unreadable: number;
  /** Columns its settings name that the file lacks. */
  readonly columns_missing: readonly string[];
}

/** `undefined` for an import that took every line whole, for one that only checked its file, and for any other result. */
export const importShortfallOf = (result: unknown): ImportShortfall | undefined => {
  const { rows_read: rows, failed, not_attempted, unparsed: unreadable, columns_missing = [], dry_run } = (result ?? {}) as Partial<RecordsImportResult>;
  if (rows === undefined || failed === undefined || not_attempted === undefined || unreadable === undefined || dry_run === true) return undefined;
  const not_recorded = failed + not_attempted;
  return not_recorded > 0 || unreadable > 0 || columns_missing.length > 0 ? { rows, not_recorded, unreadable, columns_missing } : undefined;
};
