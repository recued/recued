/** AI analysis block — arbitrary object from an AI ingredient.
 *
 *  The renderer cherry-picks common fields produced by contracted
 *  AI functions (`summary`, `category`, `score`, `confidence`,
 *  `sentiment`, `reasoning`, `key_points`). Any other shape is written
 *  whole, a line for each field; a draft, `{ content }`, is its text.
 *  Only an answer and its prose fields can use Markdown. */

import { aiMarkdown } from './ai-markdown.js';
import { e } from './escape.js';
import { renderBlockEmpty } from './block-error.js';
import { displayText, formatCardValue, type WriteText } from './format.js';
import { renderBlockLabel } from './label.js';

/** `write` is `readableTime` on a page in the reader's own browser. */
export const renderAiAnalysisBlock = (data: unknown, label?: string, write?: WriteText): string => {
  if (data === null || data === undefined) return renderBlockEmpty('ai_analysis');
  const heading = renderBlockLabel(label);
  const prose = (text: string, name: string): string => {
    const html = aiMarkdown(text, heading !== '');
    return html ? `<div class="${name} ai-markdown">${html}</div>` : `<p class="${name}">${e(text)}</p>`;
  };
  const point = (value: unknown): string => typeof value === 'string'
    ? aiMarkdown(value, heading !== '') ?? e(value).replace(/\r\n?|\n/gu, '<br>')
    : e(displayText(value, write));
  if (typeof data !== 'object') return `<div class="block ai-block">${heading}${prose(String(data), 'ai-text')}</div>`;

  const d = data as Record<string, unknown>;
  const parts: string[] = [];

  if (typeof d.summary === 'string') {
    parts.push(prose(d.summary, 'ai-summary'));
  }
  if (typeof d.category === 'string') {
    parts.push(
      `<div class="ai-row"><span class="ai-label">Category</span><span>${e(d.category)}</span></div>`,
    );
  }
  if (typeof d.score === 'number') {
    parts.push(
      `<div class="ai-row"><span class="ai-label">Score</span><span>${e(String(d.score))}</span></div>`,
    );
  }
  if (typeof d.confidence === 'number') {
    parts.push(
      `<div class="ai-row"><span class="ai-label">Confidence</span><span>${e(String(Math.round(d.confidence * 100)))}%</span></div>`,
    );
  }
  if (typeof d.sentiment === 'string') {
    parts.push(
      `<div class="ai-row"><span class="ai-label">Sentiment</span><span>${e(d.sentiment)}</span></div>`,
    );
  }
  if (typeof d.reasoning === 'string') {
    parts.push(prose(d.reasoning, 'ai-reasoning'));
  }
  if (Array.isArray(d.key_points)) {
    parts.push(
      `<ul class="ai-points">${d.key_points
        .map((p) => `<li>${point(p)}</li>`)
        .join('')}</ul>`,
    );
  }

  if (parts.length === 0) {
    parts.push(`<p class="ai-text">${e(formatCardValue(d, undefined, undefined, write, true))}</p>`);
  }

  return `<div class="block ai-block">${heading}${parts.join('')}</div>`;
};
