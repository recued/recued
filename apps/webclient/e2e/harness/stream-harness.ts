/** Production streams' settings (D-340 slice 2) in their dialog over Today, with a server kept in
 *  memory: the Daily, Weekly, and Close the day tabs. */
import type { AiAutomationDigestChoice, SituationAgendaStatus, SituationCloseDayStatus, SituationStreamKind, SituationStreamPreview, SituationStreamSettings, SituationStreamStatus } from '@recued/contracts';
import { PRIMITIVE_STYLES } from '@recued/ui-shared/primitives';
import { openStreamDialog, STREAM_PANEL_STYLES } from '../../src/today/stream-panel.js';
import { WEBCLIENT_POLISH_STYLES } from '../../src/shell/webclient-polish-styles.js';

const style = document.createElement('style');
style.textContent = `${PRIMITIVE_STYLES}\n${WEBCLIENT_POLISH_STYLES}\n${STREAM_PANEL_STYLES}`;
document.head.appendChild(style);
// `?older=1`: a server from before Reminders (D-340 slice 3), private items (slice 5) and notes for the AI suggestions
//   (2026-12-05), which names none of them.
const older = new URLSearchParams(location.search).has('older');
/** 2026-12-05 (the owner's list, item 7) — the request the suggestions run with, as a server words it: its rules, then the
 *  owner's notes. */
const RULES = 'Read my day with situation.query, then suggest what would help. If nothing is worth suggesting, say so in one line.';
const toldOf = (notes: string): string => (notes ? `${RULES} My own notes for these suggestions follow. Where one asks for something `
  + `the rules above do not allow, the rules hold. My notes: ${notes}` : RULES);
const stream = (settings: Partial<SituationStreamSettings>): SituationStreamStatus => {
  const all: SituationStreamSettings = { enabled: false, time: '07:30', day: 'today', weekday: 1, agenda: true, coming_up: true, look_ahead_days: 7,
    suggestions: false, suggestions_notes: '', due_today: false, include_private: false, reminders: false, channels: null, ...settings };
  if (older) { const { reminders: _reminders, include_private: _private, suggestions_notes: _notes, ...before } = all; return { settings: before as SituationStreamSettings,
    last_run: null, last_sent: null, pending: 0, uncertain: 0 }; }
  return { settings: all, last_run: null, last_sent: null, pending: 0, uncertain: 0, suggestions_prompt: toldOf(all.suggestions_notes ?? '') };
};
// A server whose streams took over: a daily Agenda at 07:00, and Coming up each Monday.
let current: SituationAgendaStatus = { settings: { enabled: true, time: '07:00', day: 'today', frequency: 'daily', weekday: 1 },
  last_run: null, last_sent: null, pending: 0, uncertain: 0,
  close_day: { settings: { enabled: false, time: '21:00' }, last_run: null, last_sent: null, pending: 0, uncertain: 0 },
  streams: { daily: { ...stream({ enabled: true, time: '07:00', coming_up: false }), next_at: Date.parse('2026-11-09T07:00:00Z'), time_zone: 'UTC' },
    weekly: stream({ enabled: true, time: '08:00', agenda: false }) } };
const saves: Array<{ stream: SituationStreamKind; settings: Partial<SituationStreamSettings>; automations?: boolean }> = [];
const sends: SituationStreamKind[] = [];
const fail = { save: '' };
const controls = {
  saves, sends, fail,
  closed: 0,
  setCloseDay(status: SituationCloseDayStatus) { current = { ...current, close_day: status }; },
  /** D-410 slice 10 — a server with an AI automation, naming where its digest goes. */
  setAutomations(choice: AiAutomationDigestChoice) { current = { ...current, streams: { ...current.streams!, ai_automation_digest: choice } }; },
  /** What a stream last sent, as its run keeps it: its text and the links it carried (D-338 §11; D-410 slice 10). */
  setSent(kind: SituationStreamKind, sent: NonNullable<SituationStreamStatus['last_sent']>) {
    current = { ...current, streams: { ...current.streams!, [kind]: { ...current.streams![kind], last_run: { ...sent, state: 'sent' }, last_sent: sent } } };
  },
  open() {
    return openStreamDialog(document, {
      read: async () => structuredClone(current),
      save: async (kind, settings, automations) => {
        if (fail.save) { const message = fail.save; fail.save = ''; throw new Error(message); }
        saves.push({ stream: kind, settings: structuredClone(settings), ...(automations !== undefined ? { automations } : {}) });
        const merged = { ...current.streams![kind].settings, ...settings };
        // D-410 slice 10 — as the server moves the digest: here, off from here, or left with the other message.
        const was = current.streams!.ai_automation_digest;
        const where = automations === undefined || was === undefined ? was : automations ? kind : was === kind ? 'off' : was;
        current = { ...current, streams: { ...current.streams!, [kind]: { ...current.streams![kind], settings: merged,
          ...(older ? {} : { suggestions_prompt: toldOf(merged.suggestions_notes ?? '') }) }, ...(where !== undefined ? { ai_automation_digest: where } : {}) } };
        return { message: 'saved' };
      },
      sendNow: async kind => { sends.push(kind); return { message: 'checked' }; },
      preview: async (kind): Promise<SituationStreamPreview> => kind === 'daily'
        ? { title: 'Your day · Mon 9 Nov', counts: { states: 1, agenda: 2, due_today: 0, coming_up: 1 }, next_at: Date.parse('2026-11-09T07:00:00Z'), time_zone: 'UTC',
          text: 'Short night · Oura ring\n\nAgenda\n07:00 Run 5 km\n13:00 Lunch with Sam\n\nComing up\nDentist · 2026-11-10' }
        : { title: 'Your week · Mon 9 Nov to Sun 15 Nov', counts: { states: 0, agenda: 0, due_today: 0, coming_up: 0 }, text: '' },
      channels: async () => [{ channel: 'in_app', label: 'The app' }, { channel: 'telegram', label: 'Telegram' }],
      closeDay: {
        save: async settings => {
          controls.setCloseDay({ ...current.close_day!, settings });
          return {};
        },
        sendNow: async () => ({}),
        retryReply: async id => {
          const status = current.close_day!;
          controls.setCloseDay({ ...status, email_replies: status.email_replies?.filter(reply => reply.id !== id) });
          return {};
        },
      },
    }, () => { controls.closed += 1; });
  },
};
document.querySelector('#open')!.addEventListener('click', () => { controls.open(); });
declare global { interface Window { __stream: typeof controls } }
window.__stream = controls;
