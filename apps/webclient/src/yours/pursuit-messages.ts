/** 2026-12-24 (D-343 §10.65; the owner: "go ahead") — the one question after a pursuit is added in the app: a small idea in
 *  the morning and a short check-in in the evening, both turned on by one yes, to one place.
 *
 *  - `createPursuitMessages`: what to ask, and the yes. The server asks about one pursuit, ever, so it is asked last: once
 *    AI is set up, which a step and a reply to the check-in both need, and there is a place to send to.
 *  - `pursuitMessagesForm`: the question. Both messages show the owner's whole day, so with more than one place none is
 *    picked for them. */
import type { NotificationDeliveryChannel, YoursCommand, YoursCommandResult, YoursPursuitMessages } from '@recued/contracts';
import { nextDigestText } from '../settings/situation-delivery-panel.js';
import type { StreamChannel } from '../today/stream-panel.js';
import { clearYoursFieldErrors, yoursFieldError } from './yours-field-errors.js';
import { yoursActions, yoursChoice, yoursInput, yoursNode } from './yours-view.js';

export interface PursuitMessagesQuestion extends YoursPursuitMessages { places: readonly StreamChannel[] }
export interface PursuitMessagesPicked { morning: string; evening: string; place: StreamChannel }
export interface PursuitMessages {
  /** What to ask about a pursuit just added; undefined when there is nothing to ask. */
  ask(id: string): Promise<PursuitMessagesQuestion | undefined>;
  turnOn(id: string, picked: PursuitMessagesPicked): Promise<YoursPursuitMessages>;
}

export const createPursuitMessages = (calls: {
  aiReady(): Promise<boolean>;
  places(): Promise<StreamChannel[]>;
  change(input: Extract<YoursCommand, { action: 'pursuit_messages.offer' | 'pursuit_messages.turn_on' }>): Promise<YoursCommandResult>;
}): PursuitMessages => ({
  ask: async id => {
    const [ready, places] = await Promise.all([calls.aiReady(), calls.places()]);
    if (!ready || !places.length) return undefined;
    const { pursuit_messages } = await calls.change({ action: 'pursuit_messages.offer', id });
    return pursuit_messages && { ...pursuit_messages, places };
  },
  turnOn: async (id, { morning, evening, place }) => {
    const { pursuit_messages } = await calls.change({ action: 'pursuit_messages.turn_on', id, morning, evening, channel: place.channel });
    return pursuit_messages ?? { morning, evening, time_zone: '' };
  },
});

const LATER = 'in Today, under Daily stream';
/** What the page says after a no: where they are, for later. */
export const PURSUIT_MESSAGES_LEFT_OFF = `Left off. You can turn them on later ${LATER}.`;
const inApp = (channel: NotificationDeliveryChannel): boolean => channel === 'in_app';
/** What the page says after the yes: where they go, when each next goes, the sooner first, and where to change them. */
export const pursuitMessagesOnText = (on: YoursPursuitMessages, place: StreamChannel, now = Date.now(), locale?: string): string => {
  const next = [{ at: on.morning_at, what: 'the morning message' }, { at: on.evening_at, what: 'the check-in' }]
    .flatMap(({ at, what }) => at === undefined ? [] : [{ at, what }]).sort((a, b) => a.at - b.at)
    .map(({ at, what }) => `${what}, ${nextDigestText(at, on.time_zone || undefined, now, locale)}`);
  return `Both are on, ${inApp(place.channel) ? 'here in the app' : `sent to ${place.label}`}.${next.length ? ` Next: ${next.join(', then ')}.` : ''}`
    + ` You can change or stop them ${LATER}.`;
};

type PursuitMessagesField = 'morning' | 'evening' | 'place';
/** What the form holds, for the yes, or the field that keeps it from one. Of several places, only one the owner picked. */
export const readPursuitMessages = (question: PursuitMessagesQuestion, value: { morning: string; evening: string; channel: string }):
PursuitMessagesPicked | { field: PursuitMessagesField; message: string } => {
  if (!value.morning) return { field: 'morning', message: 'Pick a time.' };
  if (!value.evening) return { field: 'evening', message: 'Pick a time.' };
  const place = question.places.length === 1 ? question.places[0] : question.places.find(row => row.channel === value.channel);
  return place ? { morning: value.morning, evening: value.evening, place } : { field: 'place', message: 'Choose where to send them.' };
};
/** What it says of where they go, before the yes; and of the clock, when the server's is not this device's. */
export const pursuitMessagesWords = (question: PursuitMessagesQuestion, zone: string): { where: string; clock?: string } => {
  const [only, ...others] = question.places;
  return { where: others.length ? 'Both show your whole day, so pick a place only you can read. Your morning note about what’s due will go there too, and nowhere else.'
    : inApp(only!.channel) ? 'You’ll see both here in the app.' : `Both go to ${only!.label}, and show your whole day.`,
    ...(question.time_zone && question.time_zone !== zone ? { clock: `Times are on your server’s clock (${question.time_zone}).` } : {}) };
};
const deviceZone = (): string => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; } };

/** The question. It keeps what the owner picked for as long as the page keeps it; the page does the rest. */
export const pursuitMessagesForm = (doc: Document, question: PursuitMessagesQuestion,
  answer: { yes(picked: PursuitMessagesPicked): void; no(): void }): HTMLFormElement => {
  const words = pursuitMessagesWords(question, deviceZone());
  const form = doc.createElement('form'); form.className = 'yours-pursuit-messages'; form.noValidate = true; form.dataset.yoursPursuitMessages = '';
  const heading = yoursNode(form, 'h2', '', 'Want a small idea in the morning and a short check-in in the evening?');
  heading.id = 'yours-pursuit-messages-heading'; heading.tabIndex = -1; heading.dataset.yoursFocus = 'pursuit-messages';
  form.setAttribute('aria-labelledby', heading.id);
  const times = yoursNode(form, 'div', 'yours-pursuit-messages-times');
  const time = (title: string, name: string, value: string, says: string) => {
    const block = yoursNode(times, 'div', '');
    const input = yoursInput(block, title, name, value, () => {}, 'time');
    yoursNode(block, 'small', '', says);
    return input;
  };
  const morning = time('Morning idea', 'pursuit-messages-morning', question.morning, 'Your day in one message. Your AI adds a small step when one is due.');
  const evening = time('Evening check-in', 'pursuit-messages-evening', question.evening, 'Asks how your day went. Reply in a few words.');
  if (words.clock) yoursNode(form, 'small', '', words.clock);
  const place = question.places.length === 1 ? undefined : yoursChoice(form, 'Send both to', 'pursuit-messages-place',
    [['', 'Choose where'], ...question.places.map(({ channel, label }): [string, string] => [channel, label])], '', () => {});
  yoursNode(form, 'small', '', words.where);
  const actions = yoursActions(form);
  const yes = yoursNode(actions, 'button', 'yours-primary', 'Turn both on'); yes.type = 'submit'; yes.dataset.yoursFocus = 'pursuit-messages-yes';
  const no = yoursNode(actions, 'button', 'yours-quiet', 'No thanks'); no.type = 'button'; no.dataset.yoursFocus = 'pursuit-messages-no';
  yoursNode(form, 'small', '', `You can change or stop them any time ${LATER}.`);
  no.addEventListener('click', () => { answer.no(); });
  form.addEventListener('submit', event => {
    event.preventDefault(); clearYoursFieldErrors(form);
    const read = readPursuitMessages(question, { morning: morning.value, evening: evening.value, channel: place?.value ?? '' });
    if (!('field' in read)) { answer.yes(read); return; }
    try { yoursFieldError({ morning, evening, place: place ?? morning }[read.field], read.message); } catch { /* Said at its field. */ }
  });
  return form;
};
