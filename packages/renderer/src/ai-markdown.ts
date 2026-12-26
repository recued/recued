/** The Markdown in a recipe result has no access to note navigation, chat
 *  citations or the URLs a model suggests for an image. */
import { markdownReader } from '@recued/ui-shared/markdown';
import { e } from './escape.js';
import { TABLE_EDGES } from './table-edges.js';
import { renderWebLink } from './web-link.js';

const readerBelow = (section: number) => {
  const reader = markdownReader({
    breaks: true,
    // Keep HTML in the line it was written on. A definition like “[ID]: 4”
    // and a tilde around a price are also ordinary text here.
    tokenizer: { html: () => undefined, def: () => undefined, del: () => undefined },
    renderer: {
      heading({ depth, tokens }) {
        const tag = 'h' + Math.min(6, section + depth);
        return `<${tag}>${this.parser.parseInline(tokens)}</${tag}>`;
      },
      link({ autolink, raw, tokens, href }) {
        if (autolink) return e(raw);
        return `${this.parser.parseInline(tokens)} (${renderWebLink(href) ?? e(href)})`;
      },
      image({ tokens }) { return e(this.parser.parseInline(tokens, this.parser.textRenderer)); },
      // Keep entities and text inside a model's HTML tags literal, too.
      text(token) {
        return 'tokens' in token && token.tokens ? this.parser.parseInline(token.tokens) : e(token.text);
      },
      checkbox({ checked }) { return checked ? '[x] ' : '[ ] '; },
      list(list) {
        // A lone “5. July” is a date. Two numbered entries can start anywhere.
        if (list.ordered && list.start !== 1 && list.items.length === 1 && !list.raw.trimEnd().includes('\n')) {
          return `<p>${e(list.raw.trimEnd())}</p>`;
        }
        return false;
      },
    },
  });
  reader.use({ renderer: {
    table(table) {
      const body = reader.Renderer.prototype.table.call(this, table);
      return `<div class="ai-table" role="region" aria-label="Table" tabindex="0" data-recued-scroll-rail>${body}${TABLE_EDGES}</div>`;
    },
  } });
  return reader;
};

// The app supplies an h3. A section with its own public block label has an h4.
const belowTitle = readerBelow(3), belowLabel = readerBelow(4);

const { Lexer } = belowTitle;
type Tokens = ReturnType<typeof Lexer.lexInline>;
type TokensList = ReturnType<typeof Lexer.lex>;
const MAX_LINES = 8_192;

/** Marked scans ahead for a closing mark inside one paragraph, heading or
 *  table cell. Charge that actual span, including nested inline spans, without
 *  guessing where a paragraph ends or whether a pipe starts a cell. */
class AnswerLexer extends Lexer {
  // Eight million characters of lookahead on unfinished bold took over 500 ms.
  private remaining = 2_000_000;
  private depth = 0;

  // Lists and quotes re-read their contents at each level, even across blank lines.
  override blockTokens(src: string, tokens?: Tokens, clipped?: boolean): Tokens;
  override blockTokens(src: string, tokens?: TokensList, clipped?: boolean): TokensList;
  override blockTokens(src: string, tokens?: Tokens, clipped?: boolean): Tokens {
    if (++this.depth > 10) throw new RangeError('Markdown nested too deeply');
    const blocks = super.blockTokens(src, tokens, clipped);
    this.depth--;
    return blocks;
  }

  // Marked queues each cell, even those it fills in for a short row.
  override inline(src: string, tokens?: Tokens): Tokens {
    if (this.inlineQueue.length >= 16_384) throw new RangeError('Too many Markdown blocks or cells');
    return super.inline(src, tokens);
  }

  override inlineTokens(src: string, tokens?: Tokens): Tokens {
    for (const _ of src.matchAll(/[*_`~\[\]<>|()\\/+-]/gu)) {
      this.remaining -= src.length;
      if (this.remaining < 0) throw new RangeError('Too much Markdown to scan');
    }
    return super.inlineTokens(src, tokens);
  }
}

export const aiMarkdown = (text: string, labelled: boolean): string | undefined => {
  if (!/[*_`\[|]|^ {0,3}(?:#{1,6}\s|[-+~>=]|\d{1,9}[.)]\s)|\n[ \t]*\r?\n/mu.test(text)) return undefined;
  // Keep huge runs of short lines out of the block parser in the first place.
  if (text.split(/\r\n?|\n/u, MAX_LINES + 1).length > MAX_LINES) return undefined;
  try {
    const reader = labelled ? belowLabel : belowTitle;
    const lexer = new AnswerLexer(reader.defaults);
    return reader.parser(lexer.lex(text)).trimEnd();
  } catch {
    // The caller shows the complete original text instead.
    return undefined;
  }
};
