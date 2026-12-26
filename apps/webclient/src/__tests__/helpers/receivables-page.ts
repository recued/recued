/** Reception → Customer work → Receivables as a person reads it, for tests: the page drawn from a report, without a browser. */
import type { CustomerReceivablesAging } from '@recued/contracts';

import { mountCustomerReceivablesAging, type CustomerReceivablesAgingConn } from '../../reception/customer-receivables-aging.js';

class Node {
  hidden = false; disabled = false; open = false; value = ''; id = ''; className = ''; innerHTML = ''; href = ''; tabIndex = 0;
  dataset: Record<string, string> = {}; style: Record<string, string> = {};
  children: Array<Node | string> = []; parent: Node | null = null; private attrs = new Map<string, string>();
  constructor(readonly tag: string) {}
  get textContent(): string { return this.children.map(child => typeof child === 'string' ? child : child.textContent).join(''); }
  set textContent(text: string) { this.children = text ? [text] : []; }
  get firstElementChild(): Node | null { return this.nodes()[0] ?? null; }
  nodes(): Node[] { return this.children.filter((child): child is Node => typeof child !== 'string'); }
  all(): Node[] { return this.nodes().flatMap(child => [child, ...child.all()]); }
  append(...added: Array<Node | string>): void { for (const child of added) { if (typeof child !== 'string') child.parent = this; this.children.push(child); } }
  appendChild(child: Node): Node { this.append(child); return child; }
  replaceChildren(...added: Array<Node | string>): void { this.children = []; this.append(...added); }
  setAttribute(name: string, value: string): void { this.attrs.set(name, value); }
  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
  hasAttribute(name: string): boolean { return this.attrs.has(name); }
  querySelector(): null { return null; }
  querySelectorAll(): Node[] { return []; }
  closest(): null { return null; }
  addEventListener(): void {}
  focus(): void {}
  scrollIntoView(): void {}
}

/** What a person reads without pressing anything: nothing hidden, nothing folded away, no style sheet. */
const inTheOpen = (node: Node): string => node.hidden || node.tag === 'style' || node.tag === 'details' ? ''
  : node.children.map(child => typeof child === 'string' ? child : ['h3', 'h4', 'p', 'div', 'section'].includes(child.tag) ? `${inTheOpen(child)}\n` : inTheOpen(child)).join('');

/** The page's text in the open, and the links it shows. */
export const opened = async (over: Partial<CustomerReceivablesAging>): Promise<{ text: string; links: Node[] }> => {
  const report: CustomerReceivablesAging = { format: 'recued.customer-receivables-aging', version: 1, captured_at: Date.parse('2026-12-24T14:00:00Z'),
    as_of: '2026-12-24', time_zone: 'Europe/London', snapshot_hash: 'a'.repeat(64), balances: [], currencies: [], rows: [], matching_rows: over.rows?.length ?? 0,
    review_count: 0, complete: true, evaluated_invoices: over.rows?.length ?? 0, notes: ['Other Invoice Book invoices stay in Records.'], invoice_book_ready: true, ...over };
  const host = new Node('main');
  const page = mountCustomerReceivablesAging({ host: host as unknown as HTMLElement,
    document: { createElement: (tag: string) => new Node(tag), activeElement: null } as unknown as Document,
    conn: (async () => report) as unknown as CustomerReceivablesAgingConn, canOpen: () => true, onStateChanged: () => {}, onAction: () => {} });
  await page.open(() => {});
  const shown = (node: Node | null): boolean => node === null || !node.hidden && shown(node.parent);
  return { text: inTheOpen(host), links: host.all().filter(node => node.tag === 'a' && shown(node)) };
};
