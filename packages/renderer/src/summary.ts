/** Summary block — label/value rows with optional numeric thresholds.
 *
 *  Threshold semantics: each field may carry `{ threshold: { warn,
 *  critical } }`. When the value coerces to a finite number, the row's
 *  `<dd>` gets `value-critical` / `value-warn` / `value-ok` based on
 *  which threshold the value crosses. Thresholds with non-numeric
 *  values fall back to no class. */

import { e } from './escape.js';
import { displayClock, displayWrite, formatCardValue } from './format.js';
import { renderBlockEmpty, renderBlockError } from './block-error.js';
import { renderBlockLabel } from './label.js';
import type { RenderContext, SummaryData } from './types.js';
import { textOrLink } from './web-link.js';

/** ⛔ A label never stands alone: "Filtered by status" with nothing behind it reads as a fault (the photo sets, 2026-12-25). What has
 *  no value says so, as a table's cell does. */
export const orDash = (text: string): string => (text.trim() === '' ? '—' : text);

export const renderSummaryBlock = (data: unknown, label?: string, context: RenderContext = {}): string => {
  const clock = displayClock(context), write = displayWrite(context);
  if (!data || typeof data !== 'object') return renderBlockError('summary', 'invalid data');
  const d = data as Partial<SummaryData>;
  const fields = Array.isArray(d.fields) ? d.fields : [];
  if (fields.length === 0) return renderBlockEmpty('summary');

  return `
    <div class="block summary-block">
      ${renderBlockLabel(label)}
      <dl class="summary-list">
        ${fields
          .map(
            (f) => {
              const val = orDash(formatCardValue(f.value, f.format, f.currency, write, false, clock));
              const threshold = (f as { threshold?: { warn?: number; critical?: number } }).threshold;
              const numVal = Number(f.value);
              const thresholdClass = threshold && !isNaN(numVal)
                ? numVal >= (threshold.critical ?? Infinity) ? 'value-critical'
                  : numVal >= (threshold.warn ?? Infinity) ? 'value-warn'
                  : 'value-ok'
                : '';
              return `
          <div class="summary-row">
            <dt>${e(String(f.label ?? ''))}</dt>
            <dd class="${thresholdClass}">${textOrLink(val, context)}</dd>
          </div>
        `;
            },
          )
          .join('')}
      </dl>
    </div>
  `;
};
