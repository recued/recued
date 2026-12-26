/** 2026-12-24 (D-343 §10.65; the owner: "go ahead") — the app's one question after a pursuit is added: a small idea in the
 *  morning and a short check-in in the evening, both turned on by one yes.
 *
 *  Both exist already, behind three settings on two pages: "Your day" with its Agenda and AI suggestions (D-340), Close
 *  the day, and the pursuit's own "Ask me in the evening" (D-343). The yes sets those three and nothing else: nothing here
 *  sends a message, and how a pursuit is recorded is as before.
 *
 *  - Asked about one pursuit, ever: the server keeps which.
 *  - Only while both messages are as Recued starts them, so a yes never changes what the owner set up. A new server's
 *    daily message is on already, for what is due that day: the yes adds the day and the idea to that same message, and
 *    sends it, and the check-in, only to the place the owner picked.
 *  - Never of a pursuit that would get neither: a private one is named in no message, and one that is Off, or has ended,
 *    has no step and no evening question. */
import type Database from 'better-sqlite3';
import { PURSUIT_CLASS_ID, PURSUIT_OFF, pursuitHowOften, pursuitIsMilestone, type Asset, type NotificationDeliveryChannel,
  type SituationCloseDaySettings, type SituationStreamSettings, type YoursPursuitMessages } from '@recued/contracts';
import type { SituationStore } from '../storage/situation-store.js';

/** The pursuit it was asked about. */
export const PURSUIT_MESSAGES_ASKED_SETTING = 'situations.pursuit_messages_asked';
/** The evening's offered time moves back by half hours out of quiet hours, to this one at the earliest: in them, the
 *  check-in would come the next morning. */
const EVENING_EARLIEST_MINUTE = 17 * 60;

const takesMessages = (asset: Asset): boolean => asset.class_id === PURSUIT_CLASS_ID && asset.deleted_at == null
  && (asset.status === 'active' || asset.status === 'lent') && !pursuitIsMilestone(asset)
  && asset.settings.sensitive !== true && pursuitHowOften(asset.settings) !== PURSUIT_OFF;
const minuteOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const timeOf = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

export const createPursuitMessages = (deps: {
  db: Database.Database;
  store: Pick<SituationStore, 'readSetting' | 'writeSetting'>;
  timeZone: () => string;
  /** Both messages as Recued starts them, with nothing else of the owner's going by their time or place. */
  asStarted: () => boolean;
  daily: () => SituationStreamSettings;
  setDaily: (patch: Partial<SituationStreamSettings>) => void;
  closing: () => Required<SituationCloseDaySettings>;
  setClosing: (patch: Partial<SituationCloseDaySettings>) => void;
  /** When a message set for a time goes: then, or when the quiet hours it falls in end. */
  goesAt: (time: string) => string;
  /** When each next goes; null when nothing can send. */
  next: () => { morning: number | null; evening: number | null };
}) => {
  const eveningTime = (): string => {
    const usual = deps.closing().time;
    for (let minute = minuteOf(usual); minute >= EVENING_EARLIEST_MINUTE; minute -= 30) {
      const time = timeOf(minute);
      if (deps.goesAt(time) === time) return time;
    }
    return usual;
  };
  return {
    /** What to ask about a pursuit just added, or nothing. The same pursuit gets the same answer: a reply lost on the way
     *  is asked for again. */
    offer(pursuit: Asset): YoursPursuitMessages | undefined {
      const asked = deps.store.readSetting<string | null>(PURSUIT_MESSAGES_ASKED_SETTING, null);
      if ((asked !== null && asked !== pursuit.id) || !takesMessages(pursuit) || !deps.asStarted()) return undefined;
      if (asked === null) deps.store.writeSetting(PURSUIT_MESSAGES_ASKED_SETTING, pursuit.id);
      return { morning: deps.goesAt(deps.daily().time), evening: eveningTime(), time_zone: deps.timeZone() };
    },
    /** The yes: both on, at these times, to this place, or neither. */
    turnOn(input: { morning: string; evening: string; channel: NotificationDeliveryChannel }): YoursPursuitMessages {
      const morning: Partial<SituationStreamSettings> = { enabled: true, time: input.morning, agenda: true, suggestions: true, channels: [input.channel] };
      const daily = deps.daily(); const closing = deps.closing();
      // The same yes again, its reply lost: what it asks for is how they are.
      const done = closing.enabled && closing.time === input.evening
        && (Object.keys(morning) as Array<keyof SituationStreamSettings>).every(key => JSON.stringify(daily[key]) === JSON.stringify(morning[key]));
      if (!done) {
        if (!deps.asStarted()) throw new Error('Your daily messages were changed in the meantime, so they were left as they are. See them in Today, under Daily stream.');
        deps.db.transaction(() => { deps.setDaily(morning); deps.setClosing({ enabled: true, time: input.evening }); }).immediate();
      }
      const next = deps.next();
      return { morning: input.morning, evening: input.evening, time_zone: deps.timeZone(),
        ...(next.morning === null ? {} : { morning_at: next.morning }), ...(next.evening === null ? {} : { evening_at: next.evening }) };
    },
  };
};
