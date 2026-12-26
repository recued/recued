/** The few elements the list of MCP servers is drawn with (D-418). */

export interface McpImportDom {
  node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K];
  button(text: string, kind: 'primary' | 'outline', run: () => void): HTMLButtonElement;
  link(target: { readonly text: string; readonly href: string }): HTMLAnchorElement;
  /** Why something did not work, read out as soon as it is shown. */
  alert(problem: string): HTMLElement;
}

export const createMcpImportDom = (doc: Document): McpImportDom => {
  const node: McpImportDom['node'] = (tag, className = '', text = '') => {
    const element = doc.createElement(tag);
    if (className !== '') element.className = className;
    if (text !== '') element.textContent = text;
    return element;
  };
  return {
    node,
    button: (text, kind, run) => {
      const element = node('button', `rx-btn rx-btn-${kind} rx-btn-sm`, text);
      element.type = 'button';
      element.addEventListener('click', run);
      return element;
    },
    link: ({ text, href }) => {
      const element = node('a', 'mcp-import-link', text);
      element.setAttribute('href', href);
      return element;
    },
    alert: (problem) => {
      const element = node('p', '', problem);
      element.setAttribute('role', 'alert');
      return element;
    },
  };
};
