/** Ephemeral evidence for a native action that navigates another frame in the same tab. */
export interface FrameNavigationWorld {
  recuedFrameNavigation?: {
    host?: true;
    slot?: number;
    created?: true;
    inlineOwner?: string;
    state: FrameNavigationState;
  };
}

export interface FrameNavigationState {
  token: string;
  source: WeakRef<Element>;
  armed: boolean;
  stop: AbortController;
  receipt?: { slot: number; event: Event & { signal: AbortSignal }; sameDocumentCommit?: true } | null;
  topForm?: {
    receipt?: TopFormNavigationReceipt;
    reply?: (receipt: TopFormNavigationReceipt | null) => void;
  };
  named?: {
    target: (name: string) => NamedFrameTarget | undefined;
    form?: WeakRef<HTMLFormElement>;
    link?: WeakRef<Element>;
    receipt?: { target: NamedFrameTarget; activation: Event } | null;
  };
}

export interface TopFormNavigationReceipt {
  url: string;
  observedAt: number;
}

type CreatedFrameObservation = 'pending' | 'committed' | 'unreadable';
export type NamedFrameTarget = number | { observe: () => CreatedFrameObservation | null };

export interface FrameNavigationWatch {
  token: string;
  host_document: string;
  destinations: ReadonlyArray<{
    slot: number;
    frame_id: number;
    document_id: string;
    url: string;
  }>;
}

/** Enable the observers just before the action, in the document of its source. Injected. */
export const armFrameNavigation = (token: string): boolean => {
  const state = (globalThis as FrameNavigationWorld).recuedFrameNavigation?.state;
  const element = state?.source.deref();
  if (!state || state.token !== token || state.stop.signal.aborted
    || !element?.isConnected || element.ownerDocument !== document
    || document.documentElement?.hasAttribute('data-recued-owner-surface')) return false;
  state.armed = true;
  const named = state.named;
  if (!named) return true;

  const attribute = (node: Element, name: string) => Element.prototype.getAttribute.call(node, name) as string | null;
  const targetFor = (node: Element, declared: string | null, address: string): NamedFrameTarget | undefined => {
    if (!node.isConnected || node.ownerDocument !== document) return;
    let target = declared;
    // Chrome applies the document's base target to an empty target, including an empty form override.
    if (!target) {
      const base = [...document.querySelectorAll('base[target]')]
        .find(candidate => candidate.namespaceURI === 'http://www.w3.org/1999/xhtml');
      if (base) target = attribute(base, 'target');
    }
    if (!target || target.startsWith('_') || target.includes('<') && /[\t\n\r]/.test(target)
      || (attribute(node, 'rel') ?? '').toLowerCase().split(/\s+/).some(rel => rel === 'noopener' || rel === 'noreferrer')) return;
    try {
      if (!/^https?:$/.test(new URL(address, node.baseURI).protocol)) return;
    } catch { return undefined; }
    return named.target(target);
  };
  const keep = (target: NamedFrameTarget, activation: Event) => {
    if (state.stop.signal.aborted || named.receipt === null) return;
    if (named.receipt && named.receipt.target !== target) named.receipt = null;
    else named.receipt = { target, activation };
  };
  const options = { capture: true, signal: state.stop.signal };
  const form = named.form?.deref();
  if (form) {
    const root = form.getRootNode();
    const events = root === document ? window : root;
    let submitting: SubmitEvent | undefined;
    events.addEventListener('submit', event => {
      if (event.isTrusted && event.target === form) submitting = event as SubmitEvent;
    }, options);
    events.addEventListener('formdata', event => {
      // A site can construct FormData itself, including during a cancelled
      // submit handler. Observe the browser default after submit propagation.
      if (!event.isTrusted || event.target !== form || !submitting
        || submitting.defaultPrevented || submitting.eventPhase !== Event.NONE) return;
      const activation = submitting;
      const submitter = activation.submitter;
      const fromButton = (name: string) => submitter ? attribute(submitter, name) : null;
      if ((fromButton('formmethod') ?? attribute(form, 'method'))?.toLowerCase() === 'dialog') return;
      const address = (fromButton('formaction') ?? attribute(form, 'action')) || document.URL;
      // Chromium copies the declared target before formdata and resolves the
      // base target and frame after the site's handlers run.
      const declared = fromButton('formtarget') ?? attribute(form, 'target');
      const current = () => targetFor(form, declared, address);
      let target = current();
      let resolvedAtTail = false;
      const observeTail = (received: Event) => {
        if (received !== event) return;
        target = current();
        resolvedAtTail = received.currentTarget === events || received.cancelBubble;
      };
      const tailOptions = { signal: state.stop.signal };
      EventTarget.prototype.addEventListener.call(form, 'formdata', observeTail, tailOptions);
      events.addEventListener('formdata', observeTail, tailOptions);
      const publish = () => {
        if (state.stop.signal.aborted) return;
        if (event.eventPhase !== Event.NONE) {
          window.setTimeout(publish, 0);
          return;
        }
        EventTarget.prototype.removeEventListener.call(form, 'formdata', observeTail);
        events.removeEventListener('formdata', observeTail);
        // If propagation hid the end of dispatch, a changed receiver doesn't
        // identify which frame Chrome chose. Preserve only a stable binding.
        if (target !== undefined && (resolvedAtTail || target === current())) keep(target, activation);
      };
      queueMicrotask(publish);
    }, options);
  }
  const link = named.link?.deref();
  if (link) {
    const root = link.getRootNode();
    const events = root === document ? window : root;
    const linkTarget = () => {
      const href = attribute(link, 'href');
      return href !== null && !Element.prototype.hasAttribute.call(link, 'download')
        ? targetFor(link, attribute(link, 'target'), href) : undefined;
    };
    events.addEventListener('click', event => {
      if (!(event instanceof MouseEvent) || event.button !== 0 || event.ctrlKey || event.shiftKey
        || event.metaKey || event.altKey || !event.composedPath().includes(link)) return;
      const target = linkTarget();
      if (target === undefined) return;
      queueMicrotask(() => {
        if (!event.defaultPrevented && event.eventPhase === Event.NONE && linkTarget() === target) keep(target, event);
      });
    }, { signal: state.stop.signal });
  }
  return true;
};

/** Receive the trusted form event from the old top document before Chrome replaces it. Injected. */
export const waitForTopFormNavigation = (token: string, waitMs: number): TopFormNavigationReceipt | null | Promise<TopFormNavigationReceipt | null> => {
  const observation = (globalThis as FrameNavigationWorld).recuedFrameNavigation;
  const signal = observation?.state.stop.signal;
  const form = observation?.state.topForm;
  if (window !== window.top || !observation?.host || observation.state.token !== token || !signal || signal.aborted
    || !form || form.reply || document.documentElement?.hasAttribute('data-recued-owner-surface')) return null;
  if (form.receipt) return form.receipt;
  return new Promise(resolve => {
    const finish = (receipt: TopFormNavigationReceipt | null) => {
      delete form.reply;
      window.clearTimeout(timer);
      signal.removeEventListener('abort', release);
      resolve(receipt);
    };
    const release = () => finish(null);
    const timer = window.setTimeout(release, waitMs);
    form.reply = finish;
    signal.addEventListener('abort', release, { once: true });
  });
};

/** Read from the stable document holding the receipt, even when the source frame has gone. Injected. */
export const frameNavigationDestination = (token: string):
  number | { blankSlot: number } | { created: CreatedFrameObservation } | null => {
  const observation = (globalThis as FrameNavigationWorld).recuedFrameNavigation;
  if (!observation?.host || observation.state.token !== token
    || document.documentElement?.hasAttribute('data-recued-owner-surface')) return null;
  const receipt = observation.state.receipt;
  if (receipt === null) return null;
  // The abort signal reflects the browser's decision. A site can still set
  // defaultPrevented after the default runs, or a handler can reject after commit.
  if (receipt && (receipt.sameDocumentCommit || !receipt.event.signal.aborted)) return receipt.slot;
  const named = observation.state.named?.receipt;
  if (!named || named.activation.defaultPrevented) return null;
  if (typeof named.target === 'number') return { blankSlot: named.target };
  const created = named.target.observe();
  return created === null ? null : { created };
};
