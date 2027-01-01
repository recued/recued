/** D-437 — a long import, as the owner and an app see it. The recipe's side is `RecipeImport`. */

/** Where an import is.
 *  - `reading`: the vendor's list comes in, part by part.
 *  - `adding`: an app hands in its list, part by part.
 *  - `comparing`: all is read, and each record is held against the pack's.
 *  - `review`: it waits for a yes.
 *  - `saving`: Recued saves in batches.
 *  - `kept`: all is read, and an app works on the records. The import has nowhere to save them.
 *  - `finished`, `cancelled`: over. Its list is gone. */
export type ImportPhase = 'reading' | 'adding' | 'comparing' | 'review' | 'saving' | 'kept' | 'finished' | 'cancelled';

/** What to do with a record the pack has with other values. */
export type ImportOnChanged = 'keep' | 'take';

/** One record that changes, or is not saved, for a person to look at. */
export interface ImportExample {
  id: string;
  entity?: string;
  /** What it is called: the first text its values have. */
  label?: string;
  state: 'new' | 'changed' | 'refused';
  /** What would change, at most five fields. */
  changes?: Array<{ field: string; from: unknown; to: unknown }>;
  /** Why it is not saved. */
  reason?: string;
}

/** The question before anything is saved. */
export interface ImportReview {
  /** The yes covers exactly the records this names (`ImportAct.review`). */
  review_id: string;
  new: number;
  changed: number;
  /** Already there with the same values. */
  same: number;
  /** Not to be saved: the pack cannot take them as they are. */
  refused: number;
  /** Whether the pack's operation can overwrite, so that `take` is a choice. */
  can_take: boolean;
  /** Set on the second look: these records changed since the first. */
  again?: true;
  examples: ImportExample[];
  /** What a person should know before saying yes: fewer records than the vendor has, more than the pack's lists can show. */
  warnings: string[];
}

export interface ImportView {
  import_id: string;
  recipe_id: string;
  recipe_name: string;
  /** The connection it reads, by its name. */
  from?: string;
  /** The pack it saves into, by its name. */
  into?: string;
  /** The app that began it, by the owner's name for it, in words that follow "Started by". Absent where the owner did. */
  app?: string;
  /** Its records were handed in, not read from a vendor, so there is no list to read again. */
  handed_in?: true;
  phase: ImportPhase;
  /** It does not go on by itself: the owner paused it, or it stopped, with the reason. */
  halted?: { by: 'pause' | 'problem'; reason?: string };
  /** It waits, and goes on by itself. */
  waiting?: { until: number; reason: string };
  /** Records in its list. */
  read: number;
  /** How many the vendor says there are. */
  total?: number;
  review?: ImportReview;
  /** How many of the records in the review have been gone through while saving, of `to_save`. */
  done: number;
  to_save: number;
  saved: number;
  updated: number;
  same: number;
  /** Left as they were in the pack, as the owner chose. */
  left: number;
  refused: number;
  /** The first records that were not saved, with the reason. */
  problems: ImportExample[];
  created_at: number;
  updated_at: number;
  ended_at?: number;
  /** Why it ended, where nobody ended it. */
  ended_because?: string;
}

/** Some records of a list that was only read, for the app that works on them (`recued_actionStatus`). */
export interface ImportRecordsPage {
  records: Array<{ id: string; entity?: string; values: Record<string, unknown> }>;
  /** What `after` takes for the next page. `null`: that was the last. */
  next: string | null;
  /** The vendor account they came from, where the recipe says it. */
  account?: string;
}

export interface ImportStart {
  recipe_id: string;
  config?: Record<string, unknown>;
  connections?: Record<string, string>;
  dish_id?: string;
}

export interface ImportListRequest { recipe_id?: string }

export type ImportAct = { import_id: string } & (
  | { do: 'pause' | 'resume' | 'start_over' | 'try_now' | 'cancel' }
  | { do: 'save'; review_id: string; on_changed: ImportOnChanged }
);

/** Most of what one part and one list may hold, beside the pack's own limits. */
export const IMPORT_MAX_ID_BYTES = 512;
/** Ended imports stay this long on the recipe's page. */
export const IMPORT_KEPT_DAYS = 90;
/** What an app handed in, or had read only for itself, goes this long after it was last touched: an app can be gone, and
 *  nobody else is asked about it. */
export const IMPORT_APP_LIST_DAYS = 7;
/** The longest name of a list an app hands in. */
export const IMPORT_LIST_NAME_MAX = 200;
/** One page of an app's list: records at most, and how many when it does not say. */
export const IMPORT_PAGE_MAX = 500;
export const IMPORT_PAGE_USUAL = 100;

const count = (n: number): string => n.toLocaleString('en-US');
/** "1 record", "12,000 records" */
export const importRecords = (n: number): string => `${count(n)} ${n === 1 ? 'record' : 'records'}`;
/** "250 new, 3 not saved": what is none is left out. */
export const importCounts = (parts: ReadonlyArray<readonly [number, string]>): string =>
  parts.filter(([n]) => n > 0).map(([n, what]) => `${count(n)} ${what}`).join(', ');
/** What came of it: "11,950 saved, 3 not saved." */
export const importOutcome = (one: Pick<ImportView, 'phase' | 'into' | 'read' | 'saved' | 'updated' | 'same' | 'left' | 'refused'>): string => {
  if (one.read === 0) return 'The list was empty.';
  const said = importCounts([[one.saved, 'saved'], [one.updated, 'updated'], [one.same, 'there already'], [one.left, 'left as they were'], [one.refused, 'not saved']]);
  if (said !== '') return `${said}.`;
  // A list that was only read has nothing to save, and an app is done with it.
  return one.phase === 'finished' && one.into === undefined ? `${importRecords(one.read)} read.` : 'Nothing was saved.';
};
