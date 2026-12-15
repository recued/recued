export const BOOKING_WAITLIST_OFFER_MAIL_PREFIX = 'bwo_';
export const isBookingWaitlistOfferMailReference = (value: unknown): value is `bwo_${string}` =>
  typeof value === 'string' && value.startsWith(BOOKING_WAITLIST_OFFER_MAIL_PREFIX);

export interface BookingWaitlistEntry {
  readonly id: string;
  readonly email: string;
  readonly first_date: string;
  readonly last_date: string;
  readonly duration_minutes: number;
}

export interface BookingWaitlistSlot {
  readonly start_at: number;
  readonly end_at: number;
  readonly duration_minutes: number;
  readonly display_label: string;
  readonly waitlist_id: string;
}

export interface BookingWaitlistOffer {
  readonly waitlist_id: string;
  readonly email: string;
  readonly start_at: number;
  readonly end_at: number;
  readonly expires_at: number;
  readonly claim_url: string;
}

export interface BookingWaitlistView {
  readonly draft_email_available?: true;
  readonly enabled: boolean;
  readonly active: boolean;
  readonly timezone: string;
  readonly date: string;
  readonly first_date: string;
  readonly last_date: string;
  readonly waiting: readonly BookingWaitlistEntry[];
  readonly offers: readonly BookingWaitlistOffer[];
  /** null means the link's calendar availability could not be read. */
  readonly slots: readonly BookingWaitlistSlot[] | null;
}
