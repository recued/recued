import { afterEach, describe, expect, it, vi } from 'vitest';

import { seekPageMedia } from '../actions/page-media.js';

const url = 'http://127.0.0.1/recording';

function player() {
  vi.useFakeTimers();
  class Media extends EventTarget {
    readonly error = null;
    readonly paused = true;
    readonly isConnected = true;
    readonly HAVE_METADATA = 1;
    readonly HAVE_CURRENT_DATA = 2;
    readonly seekable = { length: 1, start: () => 0, end: () => 16 };
    currentSrc = url + '/original.webm';
    seeking = false;
    readyState = 4;
    private time = 0;
    get ownerDocument(): object { return doc; }
    get currentTime() { return this.time; }
    set currentTime(value: number) {
      this.time = value;
      this.seeking = true;
      this.readyState = 1;
    }
    checkVisibility() { return true; }
    getRootNode(): object { return doc; }
    getAttribute() { return null; }
    matches() { return false; }
  }
  const media = new Media();
  const doc = {
    URL: url,
    defaultView: { HTMLMediaElement: Media },
    documentElement: { hasAttribute: () => false },
    querySelector: () => null,
    querySelectorAll: () => [media],
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('location', { href: url });
  return media;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('media seek confirmation', () => {
  it('acknowledges a decoded paused position when the native seeked event is unavailable', async () => {
    const media = player();
    const answer = seekPageMedia('#recording', 8, url, null);
    expect(media.currentTime).toBe(8);
    await vi.advanceTimersByTimeAsync(200);
    media.seeking = false;
    media.readyState = 2;
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(answer).resolves.toEqual({ outputs: { seeked_to: 8, paused: true } });
  });

  it('leaves an official position without decoded data unconfirmed', async () => {
    const media = player();
    const answer = seekPageMedia('#recording', 8, url, null);
    expect(media.currentTime).toBe(8);
    media.seeking = false;
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(answer).resolves.toEqual({ uncertain: true });
  });

  it('leaves a matching position on a different media source unconfirmed', async () => {
    const media = player();
    const answer = seekPageMedia('#recording', 8, url, null);
    media.currentSrc = url + '/replacement.webm';
    media.seeking = false;
    media.readyState = 4;
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(answer).resolves.toEqual({ uncertain: true });
  });
});
