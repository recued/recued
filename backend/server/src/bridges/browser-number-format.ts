import type { BrowserNumberFormat } from '@recued/contracts';

export const groupingSeparators = [' ', '.', ','] as const;

export const browserNumberText = (input: string, format: BrowserNumberFormat): string | undefined => {
  if (!input.trim()) return undefined;
  let text = input.trim(), sign = '';
  const readSign = () => {
    if (!sign && /^[+\-−]/u.test(text)) {
      sign = text[0] === '+' ? '+' : '-';
      text = text.slice(1);
    }
  };
  readSign();
  if (format.style === 'currency') {
    const unit = format.unit!;
    if (text.startsWith(unit)) text = text.slice(unit.length).trim();
    else if (text.endsWith(unit)) text = text.slice(0, -unit.length).trim();
    else return undefined;
    readSign();
  }
  if (format.style === 'percent') {
    if (!text.endsWith('%')) return undefined;
    text = text.slice(0, -1).trim();
  }
  const decimal = format.decimal ?? '.';
  if (format.group === ' ') text = text.replace(/[\u00a0\u202f]/gu, ' ');
  if (format.group && text.includes(format.group)) {
    const [mantissa, exponent] = text.split(/[eE]/);
    if (exponent !== undefined) return undefined; // grouped exponent formats need an explicit prior normalization
    const pieces = decimal ? mantissa!.split(decimal) : [mantissa!];
    if (pieces.length > 2) return undefined;
    const groups = pieces[0]!.split(format.group);
    if (!/^[0-9]{1,3}$/.test(groups[0]!) || groups.slice(1).some(group => !/^[0-9]{3}$/.test(group))) return undefined;
    text = groups.join('') + (pieces.length === 2 ? '.' + pieces[1] : '');
  } else if (decimal && decimal !== '.') {
    if (text.includes('.')) return undefined;
    text = text.replace(decimal, '.');
  }
  if (decimal === '') return /^[0-9]+$/u.test(text) ? sign + text : undefined;
  if (!/^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(text)) return undefined;
  return sign + text;
};

export const parseBrowserNumber = (input: unknown, format: BrowserNumberFormat): number | undefined => {
  if (typeof input === 'number') return Number.isFinite(input) && (!Number.isInteger(input) || Number.isSafeInteger(input)) ? input : undefined;
  if (typeof input !== 'string') return undefined;
  const text = browserNumberText(input, format);
  if (text === undefined) return undefined;
  const value = Number(text) / (format.style === 'percent' ? 100 : 1);
  return Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)) ? value : undefined;
};
export const observedCurrencyUnit = (text: string) => {
  const amount = text.trim().replace(/^[+\-−]/u, '');
  return amount.match(/^([A-Z]{3}[ \u00a0\u202f]\p{Sc}|\p{Sc}|[A-Z]{3})/u)?.[1]
    ?? amount.match(/([A-Z]{3}[ \u00a0\u202f]\p{Sc}|\p{Sc}|[A-Z]{3})$/u)?.[1];
};

export const inspectBrowserNumberFormats = (values: readonly string[]): {
  format: BrowserNumberFormat; alternate?: BrowserNumberFormat;
} | undefined => {
  const first = values[0];
  if (first === undefined) return;
  const unit = observedCurrencyUnit(first);
  const base: BrowserNumberFormat = unit ? { style: 'currency', unit } : { style: first.trimEnd().endsWith('%') ? 'percent' : 'number' };
  let found: { format: BrowserNumberFormat; converted: Array<number | undefined> } | undefined;
  for (const decimal of ['.', ','] as const) {
    for (const group of [undefined, ...groupingSeparators]) {
      if (group === decimal) continue;
      const format: BrowserNumberFormat = { ...base, decimal, ...(group ? { group } : {}) };
      const converted = values.map(value => parseBrowserNumber(value, format));
      if (converted.some(value => value === undefined)) continue;
      if (found && converted.some((value, index) => found?.converted[index] !== value)) {
        return { format: found.format, alternate: format };
      }
      found ??= { format, converted };
    }
  }
  return found && { format: found.format };
};

export const inferBrowserNumberFormat = (values: readonly string[]): BrowserNumberFormat | undefined => {
  const observed = inspectBrowserNumberFormats(values);
  return observed?.alternate === undefined ? observed?.format : undefined;
};
