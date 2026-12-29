import { describe, expect, it, vi } from 'vitest';
import { readOnEvent } from './read-on-event.js';

const held = () => {
  const open: Array<{ resolve(): void; reject(error: Error): void }> = [];
  const read = vi.fn(() => new Promise<void>((resolve, reject) => { open.push({ resolve, reject }); }));
  return { read, open };
};
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('readOnEvent', () => {
  it('reads at once, and one time more for everything that came in while it read', async () => {
    const { read, open } = held();
    const onEvent = readOnEvent(read);
    for (let i = 0; i < 200; i += 1) onEvent();
    expect(read).toHaveBeenCalledTimes(1);
    open[0]!.resolve(); await settle();
    expect(read).toHaveBeenCalledTimes(2);
    open[1]!.resolve(); await settle();
    expect(read).toHaveBeenCalledTimes(2);

    onEvent();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('a read that fails does not end the reading', async () => {
    const { read, open } = held();
    const onEvent = readOnEvent(read);
    onEvent(); onEvent();
    open[0]!.reject(new Error('offline')); await settle();
    expect(read).toHaveBeenCalledTimes(2);
    open[1]!.resolve(); await settle();
    onEvent();
    expect(read).toHaveBeenCalledTimes(3);
  });
});
