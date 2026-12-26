import type {
  SellerOffer,
  SellerOfferCheckoutUrlUpdateResponse,
  SellerOfferState,
  SellerOfferStateTransitionResponse,
  SellerOverview,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface OfferDraft {
  readonly value: string;
  readonly version: number;
}

type OfferChange = { kind: 'link'; link: string | null } | { kind: 'state'; state: SellerOfferState };
type Reply = SellerOfferCheckoutUrlUpdateResponse | SellerOfferStateTransitionResponse;

function matches(offer: SellerOffer, change: OfferChange, response: Reply): boolean {
  const row = response?.offer;
  const projected = response?.overview?.offers?.filter(o => o.offer_id === offer.offer_id);
  if (!row || row.offer_id !== offer.offer_id || projected?.length !== 1
    || (response.result !== 'updated' && response.result !== 'unchanged')
    || !Number.isSafeInteger(row.updated_at) || row.updated_at < offer.updated_at
    || (response.result === 'updated' && row.updated_at === offer.updated_at)
    || projected[0]?.updated_at !== row.updated_at || projected[0].state !== row.state
    || projected[0].checkout_url !== row.checkout_url) return false;
  // A successful write changes only the requested field. An idempotent
  // reply may instead describe a newer version another seller already saved.
  if (row.updated_at === offer.updated_at
    && (row.checkout_url !== offer.checkout_url || row.state !== offer.state)) return false;
  return change.kind === 'link'
    ? row.checkout_url === change.link && (response.result === 'unchanged' || row.state === offer.state)
    : row.state === change.state && (response.result === 'unchanged' || row.checkout_url === offer.checkout_url);
}

/** A record has one writer for both state and checkout. A new read retires
 *  the controls but the draft remembers the version the seller actually saw. */
export class OfferEditor {
  private active = true;
  private writing = false;
  private needsRead = false;
  private input: HTMLInputElement | null = null;
  private base: number;
  private readonly controls: HTMLButtonElement[] = [];
  private readonly choices: HTMLButtonElement[] = [];

  constructor(
    private readonly offer: SellerOffer,
    private readonly previous: OfferDraft | null,
    private readonly refresh: HTMLButtonElement,
    private readonly saved: (
      overview: SellerOverview, draft: OfferDraft | null, kind: OfferChange['kind'], text: string,
    ) => void,
  ) {
    this.base = previous && previous.value.trim() !== (offer.checkout_url ?? '')
      ? previous.version : offer.updated_at;
  }

  get pending(): boolean { return this.writing; }
  get requiresRefresh(): boolean { return this.needsRead; }

  bind(input: HTMLInputElement): void {
    this.input = input;
    input.value = this.previous?.value ?? this.offer.checkout_url ?? '';
  }

  draft(): OfferDraft | null {
    if (!this.input) return this.previous;
    const value = this.input.value;
    return value.trim() === (this.offer.checkout_url ?? '') ? null : { value, version: this.base };
  }

  get conflict(): boolean {
    return this.base !== this.offer.updated_at && this.draft() !== null;
  }

  resolve(useSaved: boolean): void {
    if (!this.input || !this.active || this.writing) return;
    this.base = this.offer.updated_at;
    if (useSaved) this.input.value = this.offer.checkout_url ?? '';
  }

  track(button: HTMLButtonElement): HTMLButtonElement {
    this.controls.push(button);
    return button;
  }

  bindChoices(...buttons: HTMLButtonElement[]): void {
    this.choices.push(...buttons);
  }

  syncControls(): void {
    const disabled = this.writing || this.needsRead || this.conflict;
    for (const button of this.controls) button.disabled = disabled;
    for (const button of this.choices) button.disabled = this.writing || this.needsRead;
  }

  detach(): void { this.active = false; }

  async submit(change: OfferChange, status: HTMLElement, execute: () => Promise<Reply>): Promise<void> {
    if (!this.active || this.writing || this.needsRead || this.conflict) return;
    const draft = this.draft();
    this.writing = true;
    this.refresh.disabled = true;
    if (this.input) this.input.disabled = true;
    this.syncControls();
    status.removeAttribute('role');
    status.removeAttribute('data-kind');
    status.textContent = change.kind === 'state' ? 'Updating offer…'
      : change.link === null ? 'Removing checkout link…' : 'Saving checkout link…';
    try {
      const result = await execute();
      if (!this.active) return;
      if (!matches(this.offer, change, result)) {
        throw new Error('Recued got an answer it did not expect.');
      }
      const same = result.result === 'unchanged';
      const text = change.kind === 'state'
        ? same ? `Offer was already ${change.state}.` : `Offer is now ${change.state}.`
        : change.link === null
          ? same ? 'This offer had no checkout link.' : 'Checkout link removed.'
          : same ? 'The checkout link was already this one.' : 'Checkout link saved.';
      // Neither changing the state nor removing the saved destination submits
      // an unsaved replacement. Preserve it against the expected version.
      let keep: OfferDraft | null = null;
      if (draft && result.offer.state !== 'archived'
        && (change.kind === 'state' || (change.link === null && draft.value.trim()))) {
        const expected = change.kind === 'state' ? this.offer.checkout_url : change.link;
        keep = result.offer.checkout_url === expected ? { ...draft, version: result.offer.updated_at } : draft;
      }
      this.saved(result.overview, keep, change.kind, text);
    } catch (err) {
      if (!this.active) return;
      const { code, copy } = classifyRpcError(err);
      const stale = code === 'conflict' || code === 'not_found';
      this.needsRead = !['bad_request', 'forbidden', 'unknown_method', 'not_configured'].includes(code ?? '');
      status.setAttribute('role', 'alert');
      status.setAttribute('data-kind', 'error');
      status.textContent = stale
        ? 'This offer changed. Refresh to review the current offer before trying again.'
        : this.needsRead ? `${copy} Refresh to check what was saved before trying again.` : copy;
      if (this.needsRead) this.refresh.textContent = 'Refresh offer';
      if (status.ownerDocument?.activeElement === status.ownerDocument?.body) status.focus?.();
    } finally {
      this.writing = false;
      if (this.active) {
        this.refresh.disabled = false;
        if (this.input) this.input.disabled = false;
        this.syncControls();
      }
    }
  }
}
