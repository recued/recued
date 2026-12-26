/** Notes and recipe results read untrusted Markdown. Each reader gets its own
 *  link and heading rules. Neither runs HTML or requests an image. */
import { Marked, type MarkedExtension } from 'marked';
import { e } from './template.js';

export const markdownReader = (options: MarkedExtension): Marked => new Marked({
  gfm: true,
  ...options,
  renderer: {
    image({ tokens, text }) { return tokens ? this.parser.parseInline(tokens) : e(text); },
    ...options.renderer,
    html({ text }) { return e(text); },
  },
});

/** The owner and visitor surfaces supply their own scope and section heading. */
export const aiAnalysisStyles = (block: string): string => `
${block} > .block-label { font-size: 1.125em; margin: 0 0 .6em; }
${block} > p.ai-text { white-space: pre-line; }
${block} > :is(p.ai-summary, p.ai-reasoning) { white-space: pre-wrap; }
${block} :is(.ai-markdown, .ai-points) {
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: normal;
  line-height: 1.5;
}
${block} :is(.ai-markdown, .ai-points) :is(h4, h5, h6) {
  margin: 1em 0 .35em;
  font-size: 1em;
  line-height: 1.4;
  font-weight: 700;
}
${block} :is(.ai-markdown, .ai-points) :is(p, ul, ol, pre, blockquote, hr, .ai-table) { margin: .65em 0; }
${block} :is(.ai-markdown, li, blockquote) > :first-child { margin-top: 0; }
${block} :is(.ai-markdown, li, blockquote) > :last-child { margin-bottom: 0; }
${block} :is(ul, ol) { padding-inline-start: 1.7em; }
${block} li + li { margin-top: .25em; }
${block} hr { border: 0; border-top: 1px solid var(--border); }
${block} blockquote { border-inline-start: 3px solid var(--border); padding-inline-start: 1em; }
${block} .web-link { display: inline; margin: 0; padding: 0; overflow-wrap: anywhere; color: var(--accent); }
${block} code { font: .95em/1.5 ui-monospace, monospace; padding: .1em .3em; background: var(--surface-sunk); border-radius: 4px; }
${block} pre {
  padding: .75em;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-sunk);
}
${block} pre code { font-size: 1em; padding: 0; }
${block} .ai-table { overflow-x: auto; max-width: 100%; }
${block} :is(.ai-table, .web-link):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
${block} table { border-collapse: collapse; width: 100%; overflow-wrap: normal; }
${block} :is(th, td) { border-bottom: 1px solid var(--border); padding: .45em .65em; vertical-align: top; }
${block} th:not([align]) { text-align: start; }
`;
