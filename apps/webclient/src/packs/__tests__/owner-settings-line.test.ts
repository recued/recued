/** D-410 slice 10, the digest's third step, its second part (spec §8; §3.4, 9; §3.8) — the Packs list's line saying how
 *  many of the owner's own settings stand apart from Recued's proposals (`owner-settings-line.ts`): which read it shows
 *  when two cross, what it says as the count changes, and that the app asks the server for it. The route's placement and
 *  its reads again are in `d-187-packs-route.test.ts`. */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { OWNER_SETTINGS_WORDS, type OwnerSettingsCount } from '@recued/contracts';
import { PACKS_OWNER_SETTINGS_ATTR, createOwnerSettingsLine } from '../owner-settings-line.js';

interface FakeLine {
  textContent: string;
  hidden: boolean;
  className: string;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
}

const fakeDoc = (): Document => ({
  createElement: (): FakeLine => {
    const attrs = new Map<string, string>();
    return {
      textContent: '', hidden: false, className: '',
      setAttribute: (name, value) => { attrs.set(name, String(value)); },
      getAttribute: (name) => attrs.get(name) ?? null,
    };
  },
}) as unknown as Document;

const counted = (over: Partial<OwnerSettingsCount> = {}): OwnerSettingsCount =>
  ({ ranked_below: 0, lifted: 0, checks_off: 0, checks_in_place: 0, checks_added: 0, ...over });

/** A read the test answers when it chooses. */
const deferred = () => {
  let answer!: (count: OwnerSettingsCount) => void;
  let refuse!: (error: unknown) => void;
  const promise = new Promise<OwnerSettingsCount>((res, rej) => { answer = res; refuse = rej; });
  return { promise, answer, refuse };
};

const state = (line: { element: HTMLElement }) => ({
  said: line.element.getAttribute(PACKS_OWNER_SETTINGS_ATTR),
  text: line.element.textContent,
  hidden: line.element.hidden,
});

describe("D-410 slice 10 — the Packs list's line of the owner's settings apart from Recued's proposals", () => {
  it('a later read wins over an earlier one still on its way', async () => {
    const first = deferred();
    const second = deferred();
    const reads = [first, second];
    const line = createOwnerSettingsLine(fakeDoc(), () => reads.shift()!.promise);
    const one = line.refresh();
    const two = line.refresh();
    second.answer(counted({ ranked_below: 2 }));
    await two;
    first.answer(counted({ ranked_below: 1 }));
    await one;
    expect(state(line)).toEqual({ said: 'said', text: "You have set 2 actions below Recued's proposal.", hidden: false });

    // A later read that fails wins over an earlier one that answers too.
    const third = deferred();
    const fourth = deferred();
    reads.push(third, fourth);
    const three = line.refresh();
    const four = line.refresh();
    fourth.refuse(Object.assign(new Error('The count failed'), { code: 'internal_error' }));
    await four;
    third.answer(counted({ lifted: 1 }));
    await three;
    expect(state(line)).toEqual({ said: 'unreadable', text: OWNER_SETTINGS_WORDS.unreadable, hidden: false });
  });

  it('a read that answers once the line is gone writes nothing', async () => {
    const read = deferred();
    const line = createOwnerSettingsLine(fakeDoc(), () => read.promise);
    const pending = line.refresh();
    line.dispose();
    read.answer(counted({ checks_off: 1 }));
    await pending;
    expect(state(line)).toEqual({ said: '', text: '', hidden: true });
  });

  it('says what the count says now: the count, that it cannot be read, or nothing', async () => {
    const answers: Array<() => Promise<OwnerSettingsCount>> = [
      async () => counted({ checks_in_place: 1, checks_added: 2 }),
      async () => { throw new Error('the socket closed'); },
      async () => counted({ checks_off: 3 }),
      async () => counted(),
      async () => counted({ ranked_below: 1 }),
      async () => { throw Object.assign(new Error('Unknown rpc method'), { code: 'unknown_method' }); },
    ];
    const line = createOwnerSettingsLine(fakeDoc(), () => answers.shift()!());
    await line.refresh();
    expect(state(line)).toEqual({ said: 'said', hidden: false,
      text: "You have put a check of yours in place of one of Recued's and added 2 checks of your own." });
    // A failure that carries no code says the count was not read, never what the last read said.
    await line.refresh();
    expect(state(line)).toEqual({ said: 'unreadable', text: OWNER_SETTINGS_WORDS.unreadable, hidden: false });
    await line.refresh();
    expect(state(line)).toEqual({ said: 'said', text: "You have turned off 3 of Recued's checks.", hidden: false });
    await line.refresh();
    expect(state(line)).toEqual({ said: '', text: '', hidden: true });
    await line.refresh();
    expect(state(line).said).toBe('said');
    // A server that no longer counts leaves nothing behind, not the last count.
    await line.refresh();
    expect(state(line)).toEqual({ said: '', text: '', hidden: true });
  });

  it('the app asks the server for the count, and hands it to the Packs page', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../webclient-bootstrap.ts'), 'utf-8');
    expect(src).toContain("() => rpcConn.call('collection.operation.countOwnerSettings', {});");
    expect(src).toContain('...(ownerSettingsCountCaller !== undefined ? { ownerSettingsCountCaller } : {}),');
  });
});
