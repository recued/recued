import { isOpTermRefusal, RUN_REFUSALS_MAX, validRunYield, type RunYield } from '@recued/contracts';

// A history tally carries only the recorded counters and stop marker. Keep
// arbitrary legacy properties (including payloads) out of the list response.
export const feedYield = (value: RunYield | undefined): RunYield | undefined => {
  if (!validRunYield(value)) return undefined;
  return {
    steps_run: value.steps_run, steps_skipped: value.steps_skipped,
    items_total: value.items_total, items_failed: value.items_failed,
    ...(value.items_mail_paused !== undefined && Number.isSafeInteger(value.items_mail_paused)
      && value.items_mail_paused > 0 && value.items_mail_paused <= value.items_failed
      ? { items_mail_paused: value.items_mail_paused } : {}),
    // D-410 slice 1c — refused at their record, counted apart ("2 of 40 refused"), with each one's record (§8).
    ...(value.items_refused !== undefined && Number.isSafeInteger(value.items_refused)
      && value.items_refused > 0 && value.items_refused <= value.items_failed
      ? {
          items_refused: value.items_refused,
          ...(Array.isArray(value.refusals)
            ? { refusals: value.refusals.filter((one) => typeof one?.step_id === 'string' && Number.isSafeInteger(one.index)
              && isOpTermRefusal(one.refusal)).slice(0, RUN_REFUSALS_MAX) }
            : {}),
        }
      : {}),
    ...(value.stopped_at === null || typeof value.stopped_at === 'string'
      ? { stopped_at: value.stopped_at } : {}),
  };
};
