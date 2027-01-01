import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { browserTabKey } from './browser-routing.js';

// A decision is the target together with the full capture it was chosen on.
// Document handles must join consecutive decisions. A click can navigate
// back to a previously seen view in the same tab with a new document id.
type Decision = { key: string; afterPage: string; afterView: string };
const maxPeriod = 4;
const active = new AsyncLocalStorage<ClickAttempt>();

function repeatedPeriod(history: readonly Decision[], key: string): number | undefined {
  const end = history.length;
  for (let period = 1; 2 * period <= end; period++) {
    if (history[end - period]!.key !== key) continue;
    const second = history.slice(-period);
    if (second.every((item, i) => item.key === history[end - 2 * period + i]!.key)) return period;
  }
  return undefined;
}

/** One ordinary click in a Chat dispatch. No action is recorded on entry,
 * on an uncertain delivery or without a settled observation after it. */
class ClickAttempt {
  private pending?: { key: string; page: string };
  completed: Decision[] = [];
  stop?: string;

  constructor(private history: Decision[]) {}

  async before(page: string, view: string | undefined, target: readonly unknown[],
    reread: () => Promise<string | undefined>): Promise<string | undefined> {
    if (!view) return;
    const previous = this.history.at(-1);
    if (previous?.afterPage !== page || previous.afterView !== view) this.history = [];
    const key = createHash('sha256').update(JSON.stringify([view, target])).digest('hex');
    const period = repeatedPeriod(this.history, key);
    if (period) {
      // Even an exact match in the cache can be stale by the time the model
      // answers. Never suppress an action on the strength of that cache alone.
      if (await reread() !== view) return;
      const repeated = period === 1 ? 'the same click twice' : 'the same sequence of ' + period + ' clicks twice';
      this.stop = 'I stopped before repeating a browser action. After ' + repeated
        + ', the tab returned to the same visible state. The next click was not sent. '
        + 'Earlier clicks may have taken effect. Check the saved result before trying again.';
      return this.stop;
    }
    this.pending = { page, key };
  }

  after(page: string, view: string | undefined): void {
    const pending = this.pending;
    this.pending = undefined;
    if (!pending || !view || browserTabKey(page) !== browserTabKey(pending.page)) return;
    this.completed = [...this.history, { key: pending.key, afterPage: page, afterView: view }].slice(-2 * maxPeriod);
  }
}

export const currentClickAttempt = () => active.getStore();

/** Owned by one Chat turn. Only consecutive single-click decisions can
 * extend the history. A held call, a different tool or a failed observation
 * leaves a gap. Saved recipes never create a turn here. */
export class BrowserClickLoop {
  private history: Decision[] = [];
  stop?: string;

  async dispatch<T>(eligible: boolean, run: () => Promise<T>): Promise<T> {
    const previous = this.history;
    this.history = [];
    this.stop = undefined;
    if (!eligible) return active.exit(run);
    const attempt = new ClickAttempt(previous);
    try {
      const result = await active.run(attempt, run);
      this.history = attempt.completed;
      return result;
    } finally {
      // A direct executor throws the refusal. The recipe dispatcher can
      // instead return it as a failed run. Both must stop the Chat loop.
      this.stop = attempt.stop;
    }
  }
}
