import { describe, expect, it, vi } from 'vitest';
import {
  SECRET_MASK,
  SECRET_STATE_ATTR,
  paintSecretLink,
  secretLink,
  secretLinkShown,
  secretLinkText,
  toggleSecretLink,
} from '../shell/secret-on-screen.js';

// A share link for one recipient opens what it points to for whoever holds it, so the webclient
// paints its server's address and the mask until the owner presses Show.

const LINK = 'https://alice.recued.cloud:8443/reception/r/abc123?t=bearer-token-value';

const fakeField = (tagName: 'INPUT' | 'CODE') => {
  const attrs = new Map<string, string>();
  const listeners = new Map<string, Array<(event: Event) => void>>();
  const field = {
    tagName,
    value: '',
    textContent: '',
    setAttribute: (name: string, value: string) => { attrs.set(name, value); },
    getAttribute: (name: string) => attrs.get(name) ?? null,
    addEventListener: (type: string, listener: (event: Event) => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
  };
  const copy = () => {
    const setData = vi.fn();
    const preventDefault = vi.fn();
    for (const listener of listeners.get('copy') ?? []) {
      listener({ currentTarget: field, clipboardData: { setData }, preventDefault } as unknown as Event);
    }
    return { setData, preventDefault };
  };
  return { field, el: field as unknown as HTMLElement, copy, copyListeners: () => (listeners.get('copy') ?? []).length };
};

describe('secret links on screen', () => {
  it('paints the server address and the mask, never the path or the token', () => {
    expect(secretLinkText(LINK, false)).toBe(`https://alice.recued.cloud:8443/${SECRET_MASK}`);
    expect(secretLinkText(LINK, true)).toBe(LINK);
    expect(secretLinkText('not a link', false)).toBe(SECRET_MASK);
    expect(secretLinkText('', false)).toBe('');
  });

  it('paints a read-only field hidden and keeps the real link out of the page', () => {
    const { field, el } = fakeField('INPUT');
    paintSecretLink(el, LINK);
    expect(field.value).toBe(`https://alice.recued.cloud:8443/${SECRET_MASK}`);
    expect(field.value).not.toContain('bearer-token-value');
    expect(field.getAttribute(SECRET_STATE_ATTR)).toBe('hidden');
    expect(secretLink(el)).toBe(LINK);
    expect(secretLinkShown(el)).toBe(false);
  });

  it('paints a text element the same way', () => {
    const { field, el } = fakeField('CODE');
    paintSecretLink(el, LINK);
    expect(field.textContent).toBe(`https://alice.recued.cloud:8443/${SECRET_MASK}`);
    expect(field.value).toBe('');
  });

  it('copying from a hidden field takes the real link, not the mask', () => {
    const { el, copy } = fakeField('INPUT');
    paintSecretLink(el, LINK);
    const { setData, preventDefault } = copy();
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(setData).toHaveBeenCalledWith('text/plain', LINK);
  });

  it('copying from a shown field is left to the browser', () => {
    const { el, copy } = fakeField('INPUT');
    paintSecretLink(el, LINK, true);
    const { setData, preventDefault } = copy();
    expect(preventDefault).not.toHaveBeenCalled();
    expect(setData).not.toHaveBeenCalled();
  });

  it('Show and Hide repaint in place and relabel the button', () => {
    const { field, el } = fakeField('INPUT');
    const toggle = { textContent: 'Show the link' } as unknown as HTMLElement;
    paintSecretLink(el, LINK);
    toggleSecretLink(el, toggle);
    expect(field.value).toBe(LINK);
    expect(secretLinkShown(el)).toBe(true);
    expect(toggle.textContent).toBe('Hide the link');
    toggleSecretLink(el, toggle, 'the subscription link');
    expect(field.value).not.toContain('bearer-token-value');
    expect(toggle.textContent).toBe('Show the subscription link');
  });

  it('a cleared field copies nothing and repainting never stacks copy listeners', () => {
    const { field, el, copy, copyListeners } = fakeField('INPUT');
    paintSecretLink(el, LINK);
    paintSecretLink(el, LINK, true);
    paintSecretLink(el, '');
    expect(copyListeners()).toBe(1);
    expect(field.value).toBe('');
    expect(secretLink(el)).toBe('');
    const { setData, preventDefault } = copy();
    expect(preventDefault).not.toHaveBeenCalled();
    expect(setData).not.toHaveBeenCalled();
  });
});
