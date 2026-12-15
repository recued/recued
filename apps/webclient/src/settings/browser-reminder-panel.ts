import type { BrowserPushKind } from '@recued/contracts';
import type { BrowserPushDevice, BrowserPushDeviceStatus } from '../runtime/browser-reminder-device.js';

export function mountBrowserPushPanel(host: HTMLElement, device: BrowserPushDevice, kind: BrowserPushKind): () => void {
  const doc = host.ownerDocument;
  const panel = doc.createElement('section');
  const title = kind === 'approval' ? 'Browser approval alerts' : 'Browser reminders';
  const description = kind === 'approval'
    ? 'Get an alert on this device when a recipe needs approval, even when Recued is closed.'
    : 'Get timed reminders on this device when Recued is closed.';
  const headingId = `browser-${kind}-settings-title`;
  panel.hidden = true;
  panel.setAttribute(`data-browser-${kind}-settings`, '');
  panel.setAttribute('aria-labelledby', headingId);
  panel.innerHTML = `
    <h3 id="${headingId}">${title}</h3>
    <p>${description}</p>
    <p data-browser-${kind}-status role="status"></p>
    <button type="button" data-browser-${kind}-enable>Enable on this device</button>
    <button type="button" data-browser-${kind}-disable>Turn off on this device</button>`;
  const status = panel.querySelector<HTMLElement>(`[data-browser-${kind}-status]`)!;
  const enable = panel.querySelector<HTMLButtonElement>(`[data-browser-${kind}-enable]`)!;
  const disable = panel.querySelector<HTMLButtonElement>(`[data-browser-${kind}-disable]`)!;
  let disposed = false;
  let busy = false;
  let state: BrowserPushDeviceStatus = { enabled: false, registered: false };
  const show = () => {
    enable.hidden = state.enabled;
    disable.hidden = !state.registered;
    enable.disabled = disable.disabled = busy;
    status.textContent = state.enabled ? 'On for this paired server.' : 'Off for this paired server.';
  };
  const action = async (starting: boolean) => {
    if (disposed || busy) return;
    busy = true;
    show();
    status.textContent = starting ? 'Enabling alerts…' : 'Turning off alerts…';
    let errorMessage: string | undefined;
    try {
      if (starting) await device.enable();
      else await device.disable();
      state = { enabled: starting, registered: starting };
    } catch (error) {
      state = await device.status().catch(() => state);
      errorMessage = error instanceof Error ? error.message : 'Browser notifications could not be changed. Try again.';
    } finally {
      busy = false;
    }
    if (disposed) return;
    show();
    if (errorMessage) status.textContent = errorMessage;
    (state.enabled ? disable : enable).focus();
  };
  enable.addEventListener('click', () => { void action(true); });
  disable.addEventListener('click', () => { void action(false); });
  host.append(panel);
  void device.status().then(value => {
    if (disposed) return;
    state = value;
    show();
    panel.hidden = false;
  }).catch(() => {}); // Older servers omit this delivery control.
  return () => { disposed = true; panel.remove(); };
}
