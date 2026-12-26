import { describe, expect, it, vi } from 'vitest';
import type { FilePreviewConversionResult } from '@recued/contracts';
import { mountPreviewConversion } from '../files/file-preview-conversion.js';

class Node {
  textContent = ''; hidden = false; disabled = false; value = 'markitdown'; href = ''; type = '';
  children: Node[] = []; attrs = new Map<string, string>(); style: Record<string, string> = {}; isConnected = true;
  parentElement: Node | null = null; private clicked: Array<() => void> = [];
  constructor(readonly tag: string) {}
  append(...nodes: Array<Node | string>) { for (const node of nodes) if (typeof node !== 'string') { node.parentElement = this; this.children.push(node); } }
  insertBefore(node: Node) { this.append(node); }
  replaceChildren(...nodes: Node[]) { this.children = []; this.append(...nodes); }
  setAttribute(name: string, value: string) { this.attrs.set(name, value); }
  querySelector() { return null; }
  addEventListener(name: string, listener: () => void) { if (name === 'click') this.clicked.push(listener); }
  click() { for (const listener of this.clicked) listener(); }
  remove() { /* nothing asks for the node again */ }
}
const all = (node: Node): Node[] => [node, ...node.children.flatMap(all)];

describe('converting a file for a preview', () => {
  it('links to its own run once there is one, never to all of Logs', async () => {
    vi.useFakeTimers();
    try {
      const container = new Node('div'), body = new Node('div');
      let result: Partial<FilePreviewConversionResult> = {};
      const convert = vi.fn(async (): Promise<FilePreviewConversionResult> => ({ conversion_id: 'c1', record_id: 'file:local:1',
        selection_revision: 'r1', state: 'running', converter: 'markitdown', message: 'Converting…', ...result }));
      mountPreviewConversion({ doc: { createElement: (tag: string) => new Node(tag) } as unknown as Document,
        container: container as unknown as HTMLElement, body: body as unknown as HTMLElement,
        target: { record_id: 'file:local:1', selection_revision: 'r1' }, availability: { readers: ['markitdown'] },
        convert, preview: vi.fn(), signal: new AbortController().signal, isCurrent: () => true });
      const link = all(container).find(node => node.tag === 'a' && node.textContent.startsWith('View this run'))!;
      const start = all(container).find(node => node.tag === 'button' && node.textContent === 'Convert for preview')!;
      expect(link.hidden).toBe(true);
      start.click(); await vi.advanceTimersByTimeAsync(0);
      expect([link.parentElement!.hidden, link.hidden, link.href]).toEqual([false, true, '']);
      result = { run_id: 'run-9' }; await vi.advanceTimersByTimeAsync(1500);
      expect([link.parentElement!.hidden, link.hidden, link.href]).toEqual([false, false, '#logs/run-9']);
    } finally { vi.useRealTimers(); }
  });
});
