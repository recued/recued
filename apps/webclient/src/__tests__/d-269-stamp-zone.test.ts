/** D-269 step 1 — the durable stamps carry the SERVER's zone, not the browser's.
 *
 *  ⛔⛔ WHAT WAS WRONG. Three surfaces wrote a zone into rows the SERVER later
 *  evaluates — a saved-view alert (frozen at first enable), a scheduled mail
 *  send and a scheduled recipe run (re-stamped every time) — and all three took
 *  it from `Intl.DateTimeFormat().resolvedOptions().timeZone`, i.e. whichever
 *  browser happened to be open. An alert switched on from a laptop abroad
 *  carried the travel zone for good.
 *
 *  🔑 THE TEST THAT MATTERS IS THE SWEEP, NOT THE UNIT. Each call site is one
 *  line and a unit test per line proves only that I edited the line I edited.
 *  What can regress is another browser-zone read feeding a durable policy
 *  stamp, so the sweep names each deliberate context, display or fallback read. */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { stampZone } from '@recued/ui-shared';

describe('D-269 — stampZone', () => {
  it('prefers the server zone, because the row is evaluated server-side', () => {
    expect(stampZone(() => 'Asia/Hong_Kong')).toBe('Asia/Hong_Kong');
    expect(stampZone('Asia/Hong_Kong')).toBe('Asia/Hong_Kong');
  });

  it('⚠ falls back to the browser rather than writing nothing', () => {
    // A pre-D-269 server answers `not_configured`, and the host's one fetch can
    // simply not have landed when a click handler fires. The field is required,
    // so an empty zone would fail the write — today's value is strictly better
    // than no value, and it is exactly what every caller did before.
    const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(stampZone(undefined)).toBe(browser);
    expect(stampZone(() => undefined)).toBe(browser);
    expect(stampZone(() => '')).toBe(browser);
  });
});

/** Walk the client trees. ⚠ `src` only — `dist` holds stale compiled copies and
 *  would make the sweep report matches nobody can edit. */
const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '__tests__') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith('.ts')) out.push(full);
  }
  return out;
};

describe('D-269 — the browser-zone idiom is accounted for, file by file', () => {
  it('⛔ every remaining `Intl…resolvedOptions().timeZone` has a reviewed purpose', () => {
    const roots = [
      join(process.cwd(), 'apps/webclient/src'),
      join(process.cwd(), 'packages/ui-shared/src'),
    ];
    const hits: string[] = [];
    for (const root of roots) {
      for (const file of walk(root)) {
        const src = readFileSync(file, 'utf8');
        if (src.includes('resolvedOptions().timeZone')) {
          hits.push(file.slice(process.cwd().length + 1));
        }
      }
    }

    // ⚠ NAMED, NOT COUNTED. A bare count is a ratchet against colleagues — it
    // fails when anyone adds an unrelated file and says nothing about WHICH
    // reading is wrong. These are the readings that SHOULD stay:
    //
    //  · the chat route — D-193's per-turn `time_zone`. That answers "what time
    //    is it WHERE I AM", and a connected browser is live evidence of it, so
    //    the browser's zone is the right answer there and the server's is not.
    //    ⛔ Do not "unify" it with the stamps; they disagree on purpose.
    //  · the collection explorer — its read-only calendar fallback explicitly
    //    labels timestamps as device time when event-zone details are absent.
    //    It does not stamp a saved alert, mail send or scheduled recipe; the
    //    calendar editor uses the event's own zone.
    //  · the one-off reschedule editor — its native datetime picker uses
    //    the device's wall clock and labels that clock explicitly. It sends
    //    an absolute run_at; it never replaces the schedule's time_zone.
    //  · the project overview — a read-only overdue badge follows the viewer's
    //    local task dates. Whole-day deadlines stay current through that local
    //    day; the view explicitly labels the clock and stamps no durable zone.
    //  · the Data route — project attention sends the viewer's zone for a
    //    read-only overdue and upcoming window. Its counts and copied update
    //    label that zone; this read never stamps a saved schedule or policy.
    //  · the Body's send (D-339 slice 13, `yours/body-chat.ts`) — a chat turn sent from a Body's
    //    page, so D-193's per-turn `time_zone`, the same reading as the chat route's, for the
    //    same reason: "this week" in the answer is the owner's week where they are.
    //  · the Yours Due queue (desktop, `yours/bootstrap-yours-route.ts`) — groups the visible due items into
    //    the viewer's days for display, as the rest of Yours shows times in the browser's zone. The grouping
    //    only orders rows on screen; it stamps no saved alert, mail send or schedule (reviewed 26.11.26 cut).
    //  · the task deadline review (`data/task-deadline-review.ts`) — sends the zone the task editor
    //    shows and reads deadlines in, so a whole-day deadline and a time on that day compare on the
    //    day the owner sees. The server compares and proposes with it for that one review and stores
    //    none of it; the moved deadlines are the dates the owner confirms in the dialog.
    //  · the booking conflict review (`data/booking-calendar-conflicts.ts`) — sends the viewer's zone for a
    //    read-only window of upcoming bookings and shows the overlapping events' times in it, as the Data route's
    //    project window does. It stamps no saved alert, mail send or schedule (reviewed 2026-12-02).
    //  · the project replan (`data/project-replan-dialog.ts`) — sends the zone its dialog shows dates in, so the
    //    day asked for and each deadline moved onto it are that day as the owner sees it, as the task deadline
    //    review's are. The server shifts the dates in it for that one replan and keeps the zone only inside the
    //    review's hash; the moved deadlines are times the owner confirms (reviewed 2026-12-02).
    //  · the project's logged time (`data/project-time-dialog.ts`) — fills its date range with the 30 days ending on
    //    the viewer's today, both dates the owner's to change. It sends those dates and never a zone, for a read-only
    //    report of saved time; it stamps no saved alert, mail send or schedule (reviewed 2026-12-02).
    //  · the mail snooze dialog (`mail/mail-snooze-dialog.ts`, bb4f360a3b) — its datetime picker shows and reads
    //    the device's wall clock and labels that zone. It sends the moment to return the conversation as an
    //    absolute time, never a zone, so nothing is evaluated on that clock later (reviewed 2026-12-04).
    //  · the Invoice Book's hours review (`packs/invoice-hours-review.ts`, 86843583e7) — fills its date range with
    //    the 30 days ending on the viewer's today, both dates the owner's to change, as the project's logged time
    //    does. It sends those dates and never a zone; it stamps no saved alert, mail send or schedule (reviewed
    //    2026-12-04).
    //  · the availability poll editor (`reception/availability-poll-panel.ts`) — its native datetime
    //    pickers use the device's wall clock and label that clock. The poll keeps absolute times; its
    //    zone only shows them to guests and on the event made from the chosen time, the zone a new
    //    Calendar event takes too. Nothing is evaluated on that clock later.
    //  · the available times picker (`mail/available-times-picker.ts`, 9c089a8666) — finds free times in the viewer's
    //    zone with a read-only calendar search, shows "Times shown in <zone>", and inserts them into a reply under
    //    "Times in <zone>", so the reader sees the zone named; the owner reads the reply before it goes. It stamps no
    //    saved alert or schedule (reviewed 2026-12-05).
    //  · the supplier quote comparison (`reception/purchase-comparisons.ts`, 61e6ccf72d) — marks a quote whose
    //    valid-through date is before the viewer's today (or the day its choice was recorded) "Expired": a warning
    //    only, since Use quote stays open, and it sends no zone, since the comparison's contract has none. It stamps
    //    no saved alert, mail send or schedule (reviewed 2026-12-06; the next test checks it).
    //  · Automation's Coming up list (`automation/bootstrap-automation-route.ts`) compares the
    //    schedule's zone with the viewer's to decide whether to show the zone beside the cadence.
    //    The saved schedule and next run stay unchanged (reviewed 2026-12-17).
    //  · offline calendar copies (`data/offline-calendar-view.ts`) use the viewer's local day
    //    to group copies into Past, Today and Upcoming. No event is saved here (reviewed 2026-12-17).
    //  · the asset observation editor labels the device clock beside the local time picker.
    //    Readings and conditions send the selected instant as as_of. The device zone stays
    //    on the page and never sets a task schedule (reviewed 2026-12-19).
    //  · the app's start (`webclient-bootstrap.ts`) reads it for the timezone question (`shell/timezone-offer.ts`), asked
    //    while no timezone is saved and this browser's clock differs from the server's. The card names the zone, and only
    //    a press on "Use <zone>" saves it, as picking it in Settings would: the owner declares it, and no browser changes
    //    it afterwards (reviewed 2026-12-22; `shell/__tests__/timezone-offer.test.ts`).
    //  · the question after a pursuit is added (`yours/pursuit-messages.ts`, D-343 §10.65) — compares the server's zone
    //    with the viewer's to decide whether to say "Times are on your server's clock". Its yes sends the two times as
    //    picked, on that clock, and no zone (reviewed 2026-12-24; `pursuit-messages.test.ts`).
    //  · a request in Reception's Inbox (`reception/inbox-model.ts`, 49616d614a) — its time box shows a time, and reads a
    //    change to it, in the zone the request names: for an appointment, the one the visitor picked it in. The viewer's
    //    zone only stands in for a request that names none. A change sends the moment and never a zone, and a box left
    //    alone sends nothing (reviewed 2026-12-26; `reception/inbox-model.test.ts`).
    //  · two-clock.ts — the fallback implementations themselves (`stampZone`
    //    and the preview's own client-zone default). This is where the reading
    //    is supposed to live, exactly once.
    expect(hits.sort()).toEqual([
      'apps/webclient/src/automation/bootstrap-automation-route.ts',
      'apps/webclient/src/automation/one-off-reschedule.ts',
      'apps/webclient/src/chat/bootstrap-chat-route.ts',
      'apps/webclient/src/data/booking-calendar-conflicts.ts',
      'apps/webclient/src/data/bootstrap-data-route.ts',
      'apps/webclient/src/data/collection-explorer.ts',
      'apps/webclient/src/data/offline-calendar-view.ts',
      'apps/webclient/src/data/project-replan-dialog.ts',
      'apps/webclient/src/data/project-time-dialog.ts',
      'apps/webclient/src/data/task-deadline-review.ts',
      'apps/webclient/src/mail/available-times-picker.ts',
      'apps/webclient/src/mail/mail-snooze-dialog.ts',
      'apps/webclient/src/packs/invoice-hours-review.ts',
      'apps/webclient/src/reception/availability-poll-panel.ts',
      'apps/webclient/src/reception/inbox-model.ts',
      'apps/webclient/src/reception/purchase-comparisons.ts',
      'apps/webclient/src/webclient-bootstrap.ts',
      'apps/webclient/src/yours/asset-observation-editor.ts',
      'apps/webclient/src/yours/body-chat.ts',
      'apps/webclient/src/yours/bootstrap-yours-route.ts',
      'apps/webclient/src/yours/pursuit-messages.ts',
      'packages/ui-shared/src/two-clock.ts',
      'packages/ui-shared/src/work-entity-page/project-overview.ts',
    ]);
  });

  it("the quote comparison's browser day only marks a quote Expired: it gates no choice and is never sent", () => {
    const page = readFileSync(join(process.cwd(), 'apps/webclient/src/reception/purchase-comparisons.ts'), 'utf8');
    // The zone is read once, in `localDay`, and `localDay` is called once, for the Expired mark.
    expect(page.split('resolvedOptions().timeZone').length - 1).toBe(1);
    expect(page.match(/\blocalDay\(/g)).toHaveLength(1);
    expect(page).toMatch(/const expired = [^\n]*\blocalDay\(/);
    // Whether a quote can be used does not depend on it.
    const canChoose = /const canChoose = [\s\S]*?;\n/.exec(page)?.[0] ?? '';
    expect(canChoose).toContain('offer.quote_available');
    expect(canChoose).not.toMatch(/expired|localDay/);
    // And the comparison's contract has no zone for the page to send.
    const contract = readFileSync(join(process.cwd(), 'packages/contracts/src/purchase-request.ts'), 'utf8');
    expect(contract).not.toMatch(/time_?zone/i);
  });

  it('🔑 the three durable stamps now read stampZone', () => {
    // The complement of the sweep above: proving the idiom is gone is only half
    // of it, since deleting the line would also pass. These assert the
    // replacement actually landed at each site.
    for (const [file, needle] of [
      ['apps/webclient/src/data/saved-data-route.ts', 'stampZone(opts.serverTimeZone)'],
      ['apps/webclient/src/mail/mail-compose-host.ts', 'stampZone(deps.serverTimeZone)'],
      ['packages/ui-shared/src/run-modal/wire.ts', 'stampZone(opts.serverTimeZone)'],
      // A webhook delivery expectation (af71abe54b): the server reads its cutoffs in the zone saved with it. The
      // connections route and the webhooks panel forward the owner's zone to its editor.
      ['apps/webclient/src/connections/webhook-delivery-expectation.ts', 'stampZone(opts.serverTimeZone)'],
      ['apps/webclient/src/connections/webhooks-panel.ts', '{ serverTimeZone: options.serverTimeZone }'],
      ['apps/webclient/src/connections/bootstrap-connections-route.ts', '{ serverTimeZone: opts.serverTimeZone }'],
      // A delivery project started from a customer job (bfb7670011) takes the zone its dialog is opened with.
      ['apps/webclient/src/reception/customer-jobs-panel.ts', 'stampZone(opts.payment?.serverTimeZone)'],
      // A note procedure's review day (461a3fad87): the server stores the end of that day, in the zone sent, as when
      // the approval falls due for review.
      ['apps/webclient/src/data/note-procedure-route.ts', 'stampZone(opts.serverTimeZone)'],
    ] as const) {
      expect(readFileSync(join(process.cwd(), file), 'utf8')).toContain(needle);
    }
  });

  it('⛔ and the value is SUPPLIED, not merely accepted — the declared-not-backed trap', () => {
    // Every `serverTimeZone` option is optional and falls back to the browser,
    // so a missing supplier is INVISIBLE: the stamps keep working and keep
    // being wrong. This pins that the composition root actually passes it.
    const boot = readFileSync(
      join(process.cwd(), 'apps/webclient/src/webclient-bootstrap.ts'),
      'utf8',
    );
    expect(boot).toContain('const getServerTimeZone = ()');
    // One supplier per surface that owns a stamp, plus the routes that forward
    // to a run modal.
    const supplied = boot.split('serverTimeZone: getServerTimeZone').length - 1;
    expect(supplied).toBeGreaterThanOrEqual(6);
    // The connections route's own supplier, for a webhook delivery expectation's editor.
    expect(boot).toMatch(/bootstrapConnectionsRoute\(\{[\s\S]{0,300}?serverTimeZone: getServerTimeZone/);
    // The note procedure page's own supplier, for its review day.
    expect(boot).toMatch(/mountNoteProcedure\(\{[\s\S]{0,200}?serverTimeZone: getServerTimeZone/);
  });
});
