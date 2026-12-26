/** Which timezone should this server use? Asked once, when nobody has said
 *  (D-269 amended 2026-12-22; owner: "offer it").
 *
 *  ── Why ─────────────────────────────────────────────────────────────
 *  Recipes, new schedules and reminders take their clock from Settings →
 *  Server → Timezone. With nothing saved there, that is the machine's own
 *  clock: the owner's on their computer, a datacenter's (often UTC) on a rented
 *  server. Nothing asked for the setting, so a rented server printed the wrong
 *  day until its owner went looking for the reason.
 *
 *  ── ⛔ IT PROPOSES, IT DOES NOT FOLLOW ───────────────────────────────
 *  D-269 REV 3 / REV 9: the owner declares the zone; it is never read off
 *  whichever browser is there. This browser's zone is a suggestion, and either
 *  answer is saved as a FIXED zone: nothing moves when the owner's next browser
 *  is somewhere else, and no other browser asks. A travelling owner is the one
 *  a suggestion can mislead (their server at home is right), so the card says
 *  which zone to pick and that it stays when they travel.
 *
 *  ── When it shows ───────────────────────────────────────────────────
 *  Nothing is saved, and this browser's clock and the server's read differently
 *  at some time in the next year. Two names for one clock are no question;
 *  London beside UTC in December is one, because from March they differ.
 *  Closing the card, or following its link to the setting, is remembered in
 *  this browser for this server. A card nobody answered comes back next time.
 *
 *  A server too old to compare before it saves gets no card: saving there could
 *  overwrite a choice made in another tab. */

import {
  isValidIanaZone,
  zoneOffsetMsAt,
  type ServerSchedule,
  type ServerTimeZoneGetResponse,
  type ServerTimeZoneSetRequest,
  type ServerTimeZoneSetting,
} from '@recued/contracts';

import type { NotifyToastsMount } from '../notify-toasts.js';

export const TIMEZONE_OFFER_STORAGE_KEY = 'recued.timezone-offer.v1';
export const TIMEZONE_SETTING_HREF = '#settings/server/timezone';

const WEEK_MS = 7 * 24 * 60 * 60_000;

/** The wire always carries a setting; `updated_at: 0` with no zone is "the owner has said nothing"
 *  (`server-timezone-handler.ts`). */
export const noTimeZoneSaved = (setting: ServerTimeZoneSetting | undefined): boolean =>
  setting?.updated_at === 0 && setting.mode === 'fixed' && setting.zone === null;

/** A browser that hides where it is reports UTC, which is nobody's home. */
const namesAPlace = (zone: unknown): zone is string =>
  isValidIanaZone(zone) && zone.includes('/') && !zone.startsWith('Etc/');

const clocksEverDiffer = (a: string, b: string, from: number): boolean => {
  for (let week = 0; week <= 52; week += 1) {
    const at = from + week * WEEK_MS;
    if (zoneOffsetMsAt(at, a) !== zoneOffsetMsAt(at, b)) return true;
  }
  return false;
};

export interface TimezoneOffer {
  /** This browser's zone. */
  readonly use: string;
  /** What the server goes by now. */
  readonly keep: string;
}

/** The offer an answer to `server.timezone.get` calls for, or null. The answer crossed the wire. */
export const timezoneOfferFor = (
  read: Partial<ServerTimeZoneGetResponse> | null | undefined,
  browserZone: string | undefined,
  now: number,
): TimezoneOffer | null => {
  const keep = read?.resolved_zone;
  if (!read?.supports_timezone_compare || !noTimeZoneSaved(read.setting)
    || !isValidIanaZone(keep) || !namesAPlace(browserZone)) return null;
  return clocksEverDiffer(browserZone, keep, now) ? { use: browserZone, keep } : null;
};

const count = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'}`;

const recurring = (rows: readonly ServerSchedule[]): readonly ServerSchedule[] =>
  rows.filter(row => row.enabled && row.mode !== 'one_shot');

/** ⚠ A schedule from before it kept a zone (2026-09-13) runs on the server's, so an answer can move
 *  it. `undefined` = the list could not be read. */
const movingText = (schedules: readonly ServerSchedule[] | undefined): string => {
  if (schedules === undefined) return ' Schedules with no timezone of their own will run on the one you pick.';
  const moving = recurring(schedules).filter(row => !row.time_zone).length;
  if (moving === 0) return '';
  return ` ${count(moving, 'schedule')} ${moving === 1 ? 'has no timezone of its' : 'have no timezone of their'} own and will run on the one you pick.`;
};

export const timezoneOfferText = (
  offer: TimezoneOffer,
  now: number,
  schedules: readonly ServerSchedule[] | undefined,
): string => {
  const apart = Math.round((zoneOffsetMsAt(now, offer.keep) - zoneOffsetMsAt(now, offer.use)) / 60_000);
  const hours = Math.floor(Math.abs(apart) / 60), minutes = Math.abs(apart) % 60;
  const span = [hours ? count(hours, 'hour') : '', minutes ? count(minutes, 'minute') : ''].filter(Boolean).join(' ');
  // "right now": the gap itself changes when only one of the two keeps daylight saving.
  const clock = apart === 0
    ? `The server’s clock is on ${offer.keep}. It reads the same as this browser’s today, but not all year.`
    : `The server’s clock is on ${offer.keep}, right now ${span} ${apart < 0 ? 'behind' : 'ahead of'} this browser.`;
  return `${clock} Recipes, new schedules and reminders go by the server’s clock. `
    + `Pick the timezone you live in. It stays the same when you travel.${movingText(schedules)}`;
};

/** Schedules that keep their own zone read a different clock from the one just chosen. */
const keptText = (schedules: readonly ServerSchedule[] | undefined, zone: string, now: number): string => {
  const kept = recurring(schedules ?? []).filter(row =>
    isValidIanaZone(row.time_zone) && clocksEverDiffer(row.time_zone, zone, now));
  if (kept.length === 0) return '';
  const zones = new Set(kept.map(row => row.time_zone));
  return ` ${count(kept.length, 'schedule')} you already made ${kept.length === 1 ? 'keeps' : 'keep'} running on ${
    zones.size === 1 ? kept[0]!.time_zone! : 'the timezone each was made in'}.`;
};

export interface TimezoneOfferOptions {
  readonly browserZone: () => string | undefined;
  readonly now?: () => number;
  readonly read: () => Promise<ServerTimeZoneGetResponse>;
  readonly save: (args: ServerTimeZoneSetRequest) => Promise<ServerTimeZoneGetResponse>;
  readonly listSchedules: () => Promise<{ schedules: readonly ServerSchedule[] }>;
  readonly toasts: Pick<NotifyToastsMount, 'push' | 'dismiss'>;
  /** The server's zone as saved, for whatever else on this page holds it. */
  readonly onSaved: (saved: ServerTimeZoneGetResponse) => void;
  readonly storage?: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  readonly storageKey: string;
}

export interface TimezoneOfferHandle {
  /** Ask, if what the server answered calls for it. */
  consider(read: Partial<ServerTimeZoneGetResponse>): Promise<void>;
  /** The zone was saved in Settings: the question is answered. */
  retire(): void;
  dispose(): void;
}

export const createTimezoneOffer = (options: TimezoneOfferOptions): TimezoneOfferHandle => {
  const now = options.now ?? Date.now;
  let over = false;
  let card: string | undefined;

  const closed = (): boolean => {
    try {
      return options.storage?.getItem(options.storageKey) != null;
    } catch {
      return false;
    }
  };
  const remember = (): void => {
    over = true;
    try {
      options.storage?.setItem(options.storageKey, '1');
    } catch {
      // Private browsing: the card can come back on the next visit.
    }
  };
  const retire = (): void => {
    over = true;
    if (card !== undefined) options.toasts.dismiss(card);
    card = undefined;
  };

  const save = async (zone: string): Promise<ServerTimeZoneGetResponse> => {
    try {
      return await options.save({ mode: 'fixed', zone, expected: { setting: null, resolved_zone: zone } });
    } catch (cause) {
      // The reply can be lost after the save, and another browser can answer first. What the server
      // holds now decides.
      const held = await options.read().catch(() => null);
      if (held && !noTimeZoneSaved(held.setting)) return held;
      throw new Error((cause as { code?: unknown } | null)?.code === 'bad_request'
        ? `This server does not know ${zone}. Choose another timezone.`
        : 'The timezone could not be saved. Try again.');
    }
  };

  const choose = async (offer: TimezoneOffer, zone: string, schedules: readonly ServerSchedule[] | undefined): Promise<void> => {
    const saved = await save(zone);
    options.onSaved(saved);
    over = true;
    card = undefined;
    const kept = zone === saved.resolved_zone ? keptText(schedules, zone, now()) : '';
    options.toasts.push({
      title: 'Timezone saved',
      text: (zone !== saved.resolved_zone ? `This server already uses ${saved.resolved_zone}, saved from another browser.`
        : zone === offer.use ? `Recued now uses ${zone}.` : `Recued stays on ${zone}.`)
        + `${kept} You can change it in Settings.`,
      link_url: TIMEZONE_SETTING_HREF,
      // News about schedules must not vanish unread.
      sticky: kept !== '' || zone !== saved.resolved_zone,
    });
  };

  return {
    consider: async (read) => {
      if (over || card !== undefined || closed()) return;
      let offer: TimezoneOffer | null = null;
      try {
        offer = timezoneOfferFor(read, options.browserZone(), now());
      } catch {
        // A zone this browser cannot compute has nothing to compare.
      }
      if (offer === null) return;
      const due = offer;
      const schedules = await options.listSchedules().then(
        list => Array.isArray(list?.schedules) ? list.schedules : undefined, () => undefined);
      if (over || card !== undefined) return;
      card = options.toasts.push({
        title: 'Which timezone should Recued use?',
        text: timezoneOfferText(due, now(), schedules),
        sticky: true,
        actions: [
          { label: `Use ${due.use}`, run: () => choose(due, due.use, schedules) },
          { label: `Keep ${due.keep}`, run: () => choose(due, due.keep, schedules) },
        ],
        link_url: TIMEZONE_SETTING_HREF,
        link_label: 'Choose another',
        onClose: () => { card = undefined; remember(); },
      });
    },
    retire,
    dispose: retire,
  };
};
