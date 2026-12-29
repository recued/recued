/** D-432 — where two of the owner's automations get in each other's way, said on the step it is about.
 *
 *  Spec: D-432. */

/** From one automation's side:
 *  - `same_field`: another sets the same field of the same record too, and the last one decides;
 *  - `same_value`: another keeps a value under the same name (`core.storage.shared`);
 *  - `same_person`: another writes to the same person about the same thing;
 *  - `made_twice`: another makes the same record from the same event;
 *  - `takes_away` / `taken_away`: this one, or the other, deletes what the other, or this one, works on;
 *  - `gives_way`: Recued's AI takes these emails first for another automation, and one it takes does not start this one;
 *  - `goes_first`: the same, from the side of the automation Recued's AI works for. */
export type AutomationConflictKind = 'same_field' | 'same_value' | 'same_person' | 'made_twice' | 'takes_away' | 'taken_away'
  | 'gives_way' | 'goes_first';

export interface AutomationConflict {
  readonly kind: AutomationConflictKind;
  /** The step of the recipe it is about. Absent: what starts the automation. */
  readonly step_id?: string;
  /** What it says, in the owner's words. */
  readonly text: string;
  /** The other automation; every one it is about, where one line says it of several. */
  readonly others: ReadonlyArray<{ readonly dish_id: string; readonly name: string }>;
}

/** One automation, with what gets in its way. */
export interface AutomationConflicts {
  /** Absent: a dish the change would make. */
  readonly dish_id?: string;
  readonly name: string;
  readonly conflicts: readonly AutomationConflict[];
}

/** The changes that can switch an automation on, or change what it does. */
export const AUTOMATION_CONFLICT_CHANGES = ['dishes.create', 'dishes.update', 'triggers.create', 'triggers.update',
  'schedules.create', 'schedules.update', 'auto_run.update', 'automation.rehearsal.activate'] as const;
export type AutomationConflictChange = typeof AUTOMATION_CONFLICT_CHANGES[number];

/** One automation as it is now, or what a change about to be made would add. */
export type DishConflictsRequest =
  | { readonly dish_id: string; readonly change?: undefined }
  | { readonly change: { readonly method: AutomationConflictChange; readonly request: unknown }; readonly dish_id?: undefined };

export interface DishConflictsResponse {
  /** Those with a conflict alone. */
  readonly automations: readonly AutomationConflicts[];
}
