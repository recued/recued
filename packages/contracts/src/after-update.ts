/** D-446 — what an owner should look at after an update. The server picks what concerns this owner; see D-446. */

export interface AfterUpdatePointView {
  readonly id: string;
  /** What to do, or what has changed for them, in one line. */
  readonly title: string;
  readonly text: string;
  /** The owner's own things it is about, by the names they know. Empty where the text says enough. */
  readonly names: readonly string[];
  /** The page of the app where they do it. */
  readonly open?: { readonly label: string; readonly route: string };
  readonly done: boolean;
}

/** Every point that concerned this owner, the newest update's first. */
export interface AfterUpdateList {
  readonly points: readonly AfterUpdatePointView[];
}
