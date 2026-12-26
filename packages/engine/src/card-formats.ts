import { FORMAT_HINTS, type FormatHint } from '@recued/contracts';

/** One reference with a format on it, and nothing else: `{{step.total:currency}}`. */
const FORMATTED_REFERENCE = /^\{\{[^{}]+:([a-z]+)\s*\}\}$/;

const writtenFormat = (value: unknown): string | undefined => {
  const format = typeof value === 'string' ? FORMATTED_REFERENCE.exec(value)?.[1] : undefined;
  return FORMAT_HINTS.has(format as FormatHint) ? format : undefined;
};

/** A `to_summary` step whose fields each carry the format their value is written with.
 *
 *  A value that is one reference keeps its type when it is filled in, and the format on it is lost: until 2026-12-24 867
 *  shipped recipes showed a confidence as 0.87 and a total as 1234.5. As the field's `format` it reaches every surface that
 *  draws a card. A `format` the field has itself stands. */
export const withCardFormats = <T extends Record<string, unknown>>(card: T): T => !Array.isArray(card.fields) ? card : {
  ...card,
  fields: card.fields.map((field: { value?: unknown; format?: unknown } | null) => {
    const format = field?.format === undefined ? writtenFormat(field?.value) : undefined;
    return format === undefined ? field : { ...field, format };
  }),
};
