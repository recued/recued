import { RpcError } from '@recued/contracts';

export const bad = (message: string): never => { throw new RpcError('bad_request', message, 400); };
export const token = (value: unknown): string => typeof value === 'string' && value.length > 0 && value.length <= 32768
  && !/[\s\x00-\x1f]/.test(value) ? value : bad('The provider returned an incomplete sign-in. Please sign in again.');
/** Only a provider-confirmed terminal refusal warrants discarding a renewable grant. */
export class RefreshRejected extends Error {}
export class RefreshDelayed extends Error {
  readonly until: number;
  constructor(response: Response) {
    super('Provider asked to delay renewal.');
    const after = response.headers.get('retry-after') ?? '';
    const until = /^\d+$/.test(after) ? Date.now() + Number(after) * 1000 : Date.parse(after);
    this.until = Number.isSafeInteger(until) && until > Date.now() ? until : Date.now() + 60_000;
  }
}

export const aiFetch = (url: string, init: RequestInit = {}) =>
  fetch(url, { signal: AbortSignal.timeout(20000), ...init, redirect: 'error', credentials: 'omit' });
