/** One editor belongs to a single addressed package screen. Carry only edits
 * across a read, so untouched controls pick up fresh server values. */
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Value = string | boolean;
export type TierDraft = Map<string, { saved: Value; value: Value }>;

const read = (field: Control): Value =>
  field.type === 'checkbox' ? (field as HTMLInputElement).checked : field.value;

export class TierEditor {
  private readonly controls = new Map<string, { field: Control; saved: Value }>();
  private active = true;
  private writing = false;
  private conflict = false;

  constructor(
    private readonly previous: TierDraft | null,
    private readonly refresh: HTMLButtonElement,
  ) {}

  bind(key: string, field: Control): void {
    const saved = read(field);
    const prior = this.previous?.get(key);
    this.controls.set(key, { field, saved });
    if (!prior || prior.value === saved) return;
    if (prior.saved !== saved) this.conflict = true;
    const disclosure = field.closest?.('details');
    if (disclosure) disclosure.open = true;
    if (typeof prior.value === 'boolean') (field as HTMLInputElement).checked = prior.value;
    else field.value = prior.value;
  }

  get pending(): boolean { return this.writing; }

  get changedOnServer(): boolean { return this.conflict; }

  draft(): TierDraft | null {
    const edits: TierDraft = new Map();
    for (const [key, { field, saved }] of this.controls) {
      const value = read(field);
      if (value !== saved) edits.set(key, { saved, value });
    }
    return edits.size ? edits : null;
  }

  detach(): void { this.active = false; }

  // A new render must not unlock an older request. The owner blocks Refresh
  // until this completes and invalidates the editor on departure.
  async submit<T>(
    button: HTMLButtonElement,
    request: () => Promise<T>,
    success: (result: T) => void,
    failure: (error: unknown) => void,
  ): Promise<void> {
    if (!this.active || this.writing || button.disabled) return;
    this.writing = true;
    this.refresh.disabled = true;
    button.disabled = true;
    const unlocked = [...this.controls.values()].filter(({ field }) => !field.disabled);
    for (const { field } of unlocked) field.disabled = true;
    try {
      const result = await request();
      if (this.active) success(result);
    } catch (error) {
      if (this.active) failure(error);
    } finally {
      this.writing = false;
      if (this.active) {
        this.refresh.disabled = false;
        button.disabled = false;
        for (const { field } of unlocked) field.disabled = false;
      }
    }
  }
}
