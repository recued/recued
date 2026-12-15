/** D-410 ruling 25, part 5e, step 1 — the price checkpoint's format, checkpoint 1's checks that need no run, and the
 *  price source the Sales settings keep (§3.9). */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_PRICE_INPUTS, AI_AUTOMATION_PRICE_INPUT_WORDS, AI_AUTOMATION_PRICE_QUOTE_MAX, AI_AUTOMATION_PRICE_WRITTEN_INPUTS,
  AI_AUTOMATION_QUOTE_MARK,
  aiAutomationAgreedPrice, aiAutomationCasePriceWords, aiAutomationMoneyHundredths, aiAutomationPriceConfig,
  aiAutomationPriceMissingWords, aiAutomationPriceProblems, aiAutomationPriceTakesAgreedTotal, aiAutomationPriceTryHolds,
  aiAutomationReplyWithQuote,
  isAiAutomationLargestTotal, parseAiAutomationPrice, parseAiAutomationPriceInputs, parseAiAutomationPriceSource,
  parseDishAiAutomation,
  sameAiAutomationPriceSource, type AiAutomationPrice, type AiAutomationPriceSourceDraft,
} from '../index.js';

/** The spec's own example (§3.9). */
const EXAMPLE = {
  currency: 'GBP',
  customer: 'buyer@example.com',
  figures: [
    { label: 'Large platter, each', amount: '96.00' },
    { label: '10 large platters', amount: '960.00' },
    { label: 'Delivery', amount: '15.00' },
    { label: 'Gold member discount', amount: '-115.20' },
    { label: 'VAT included in the total', amount: '143.30' },
  ],
  total: '859.80',
  lowest_total: '820.00',
  valid_until: '2026-12-20',
};

const priceOf = (value: unknown): AiAutomationPrice => {
  const parsed = parseAiAutomationPrice(value);
  if (!parsed.ok) throw new Error(parsed.problems.join(' '));
  return parsed.price;
};

const HASH = 'a'.repeat(64);

describe('D-410 part 5e — the price format', () => {
  it('reads the spec\'s example as it was written, every amount as text', () => {
    expect(priceOf(EXAMPLE)).toEqual(EXAMPLE);
    // The version a price may name: this server's, and only it.
    expect(priceOf({ ...EXAMPLE, format: 1 })).toEqual(EXAMPLE);
    // The optional fields may be left out, and a price may list no figure but its total.
    expect(priceOf({ currency: 'EUR', customer: 'a@b.example', figures: [], total: '0.00' }))
      .toEqual({ currency: 'EUR', customer: 'a@b.example', figures: [], total: '0.00' });
  });

  it('reads an amount exactly, in hundredths', () => {
    expect(aiAutomationMoneyHundredths('859.80')).toBe(85980);
    expect(aiAutomationMoneyHundredths('-115.20')).toBe(-11520);
    expect(aiAutomationMoneyHundredths('0.05')).toBe(5);
    expect(aiAutomationMoneyHundredths('999999999999.99')).toBe(99999999999999);
  });

  it('refuses a result that does not keep the format, field by field, in the owner\'s words', () => {
    const problems = (value: unknown): readonly string[] => {
      const parsed = parseAiAutomationPrice(value);
      expect(parsed.ok).toBe(false);
      return parsed.ok ? [] : parsed.problems;
    };
    expect(problems('859.80')).toEqual(['It is not a price: Recued reads a price as its currency, customer, figures and total.']);
    expect(problems([EXAMPLE])).toHaveLength(1);
    // A newer format is no price here, whatever else it holds.
    expect(problems({ ...EXAMPLE, format: 2 })).toEqual(['It keeps price format 2, and this server reads format 1.']);
    expect(problems({ ...EXAMPLE, discount: '5%' })).toEqual(['It holds "discount", which a price does not have.']);
    for (const currency of ['gbp', 'GB', '£', 826, undefined]) {
      expect(problems({ ...EXAMPLE, currency })).toEqual(['Its currency is a three-letter code (ISO 4217), such as "GBP".']);
    }
    for (const customer of ['Buyer', '', 'buyer@example', undefined, 7]) {
      expect(problems({ ...EXAMPLE, customer })).toEqual(['Its customer is the email address of the person the price is for.']);
    }
    const figureWords = 'Each figure is a label, on one line, and an amount as text with two decimals, such as "15.00".';
    for (const figure of [
      { label: 'Delivery', amount: '15' }, { label: 'Delivery', amount: '15.5' }, { label: 'Delivery', amount: 15 },
      { label: 'Delivery', amount: '1,000.00' }, { label: '', amount: '15.00' }, { label: 'Two\nlines', amount: '15.00' },
      { label: 'Delivery', amount: '15.00', vat: '3.00' }, 'Delivery 15.00',
    ]) {
      expect(problems({ ...EXAMPLE, figures: [figure] })).toEqual([figureWords]);
    }
    // Each figure says what its amount is, so no two share a label (as the reply writes it, whatever its case).
    expect(problems({ ...EXAMPLE, figures: [{ label: 'Delivery', amount: '15.00' }, { label: 'delivery', amount: '0.00' }] }))
      .toEqual(['Two figures are labelled "delivery": each says what its amount is, so each has its own.']);
    expect(problems({ ...EXAMPLE, figures: Array.from({ length: 51 }, (_, i) => ({ label: `Line ${i}`, amount: '1.00' })) }))
      .toEqual(['Its figures are a list of at most 50, each a label and an amount.']);
    expect(problems({ ...EXAMPLE, figures: undefined })).toEqual(['Its figures are a list of at most 50, each a label and an amount.']);
    for (const total of ['-1.00', '859.8', 859.8, undefined]) {
      expect(problems({ ...EXAMPLE, total })).toEqual(['Its total is text with two decimals, such as "859.80", and not below zero.']);
    }
    expect(problems({ ...EXAMPLE, lowest_total: '-0.01' }))
      .toEqual(['Its lowest_total is text with two decimals, such as "820.00", and not below zero.']);
    for (const valid_until of ['2026-02-30', '20/12/2026', '2026-12-20T00:00:00Z', 20261220]) {
      expect(problems({ ...EXAMPLE, valid_until })).toEqual(['Its valid_until is a day, written as 2026-12-20.']);
    }
    // Every problem is said at once.
    expect(problems({ ...EXAMPLE, currency: 'gbp', total: 'free' })).toHaveLength(2);
  });
});

describe('D-410 part 5e — checkpoint 1: whose price it is, and the owner\'s ceilings', () => {
  const price = priceOf(EXAMPLE);
  const sender = 'buyer@example.com';

  it('holds a price for the case\'s authenticated sender, within the settings', () => {
    expect(aiAutomationPriceProblems(price, { sender, discount_limit: 5 })).toEqual([]);
    // An address is one address whatever its case.
    expect(aiAutomationPriceProblems(price, { sender: ' Buyer@Example.COM ', discount_limit: 5 })).toEqual([]);
  });

  it('refuses a price for anyone else: an order the email names may be someone else\'s', () => {
    expect(aiAutomationPriceProblems(price, { sender: 'other@example.com', discount_limit: 5 })).toEqual([
      'The price is for buyer@example.com, and the email is from other@example.com: a price is only for the person it is for.',
    ]);
  });

  it('holds the total to the largest total the AI may agree to on its own, in its currency', () => {
    const largest = (amount: string, currency = 'GBP') => ({ sender, discount_limit: 5, largest_total: { currency, amount } });
    expect(aiAutomationPriceProblems(price, largest('859.80'))).toEqual([]);
    expect(aiAutomationPriceProblems(price, largest('859.79'))).toEqual([
      'The total, GBP 859.80, is above the largest total you let the AI agree to on its own, GBP 859.79.',
    ]);
    expect(aiAutomationPriceProblems(price, largest('5000.00', 'EUR'))).toEqual([
      'The price is in GBP, and the largest total you let the AI agree to is in EUR.',
    ]);
  });

  it('holds the lowest total to the total and to the discount limit, exactly; with no limit, none lower', () => {
    const hundred = priceOf({ currency: 'GBP', customer: sender, figures: [], total: '100.00', lowest_total: '90.00' });
    expect(aiAutomationPriceProblems(hundred, { sender, discount_limit: 10 })).toEqual([]);
    expect(aiAutomationPriceProblems({ ...hundred, lowest_total: '89.99' }, { sender, discount_limit: 10 })).toEqual([
      'The lowest total, GBP 89.99, is 10.01% below the total, GBP 100.00, beyond your discount limit of 10%.',
    ]);
    // The spec's example: 820.00 is 4.63% below 859.80, within 4.7% and beyond 4.6%.
    expect(aiAutomationPriceProblems(price, { sender, discount_limit: 4.7 })).toEqual([]);
    expect(aiAutomationPriceProblems(price, { sender, discount_limit: 4.6 })).toEqual([
      'The lowest total, GBP 820.00, is 4.63% below the total, GBP 859.80, beyond your discount limit of 4.6%.',
    ]);
    expect(aiAutomationPriceProblems(price, { sender })).toEqual([
      'The lowest total, GBP 820.00, is below the total, GBP 859.80, and you offer no discount: with no discount limit, '
      + 'the AI agrees to no lower total.',
    ]);
    // A lowest total equal to the total is no lower total, and needs no limit.
    expect(aiAutomationPriceProblems({ ...hundred, lowest_total: '100.00' }, { sender })).toEqual([]);
    expect(aiAutomationPriceProblems({ ...hundred, lowest_total: '100.01' }, { sender, discount_limit: 10 })).toEqual([
      'The lowest total, GBP 100.01, is above the total, GBP 100.00.',
    ]);
  });

  it('keeps a largest total in one currency, above zero', () => {
    expect(isAiAutomationLargestTotal({ currency: 'GBP', amount: '2000.00' })).toBe(true);
    for (const value of [
      { currency: 'GBP', amount: '0.00' }, { currency: 'GBP', amount: '2000' }, { currency: 'gbp', amount: '2000.00' },
      { currency: 'GBP', amount: '-1.00' }, { currency: 'GBP', amount: '2000.00', each: true }, { amount: '2000.00' }, 2000,
    ]) {
      expect(isAiAutomationLargestTotal(value)).toBe(false);
    }
  });
});

describe('D-410 part 5e — the price source', () => {
  const draft: AiAutomationPriceSourceDraft = {
    recipe_id: 'quote-shopify', config: { email: 'sender', quantity: 'scope', region: { value: 'UK' } }, section: 'Price',
  };

  it('reads a source as the form sends it, and as kept with Recued\'s stamp', () => {
    expect(parseAiAutomationPriceSource(draft, false)).toEqual({ ok: true, source: draft });
    expect(parseAiAutomationPriceSource({ ...draft, recipe_hash: HASH }, true)).toEqual({ ok: true, source: { ...draft, recipe_hash: HASH } });
    // The stamp is Recued's: the form never sends one, and a kept source always has one.
    expect(parseAiAutomationPriceSource({ ...draft, recipe_hash: HASH }, false).ok).toBe(false);
    expect(parseAiAutomationPriceSource(draft, true)).toEqual({
      ok: false, reason: 'a price source\'s stamp is Recued\'s, set as it is tried and kept',
    });
    expect(parseAiAutomationPriceSource({ ...draft, recipe_hash: 'abc' }, true).ok).toBe(false);
  });

  it('refuses a setting that takes anything but one of the case\'s inputs or a value the owner writes', () => {
    const reason = 'a price recipe\'s settings each take one of sender, subject, text, need, scope, timeframe, budget,'
      + ' agreed_total, or a value you write';
    for (const config of [{ email: 'from' }, { email: { value: 7 } }, { email: { value: 'x', also: 'y' } }, 'sender', { '': 'sender' }]) {
      expect(parseAiAutomationPriceSource({ ...draft, config }, false)).toEqual({ ok: false, reason });
    }
    expect(parseAiAutomationPriceSource({ ...draft, section: '' }, false)).toEqual({
      ok: false, reason: 'a price source names the recipe\'s output that is the price, by its label',
    });
    expect(parseAiAutomationPriceSource({ ...draft, record_at: 'price' }, false)).toEqual({
      ok: false, reason: 'a price source holds recipe_id, config, section',
    });
  });

  it('fills the recipe\'s settings from the case, or names the inputs the case does not have', () => {
    expect(aiAutomationPriceConfig(draft, { sender: 'buyer@example.com', scope: '10 large platters' }))
      .toEqual({ config: { email: 'buyer@example.com', quantity: '10 large platters', region: 'UK' } });
    // An input left empty is one the case does not have; each is named once.
    const twice = { ...draft, config: { ...draft.config, also: 'scope' as const } };
    expect(aiAutomationPriceConfig(twice, { sender: 'buyer@example.com', scope: '  ' })).toEqual({ missing: ['scope'] });
    expect(aiAutomationPriceConfig(draft, {})).toEqual({ missing: ['sender', 'scope'] });
    expect(aiAutomationPriceMissingWords(['sender', 'scope']))
      .toBe('your price recipe needs the sender\'s address and how many or how much, which this case does not have yet');
  });

  it('compares two sources whole, the stamp included', () => {
    const kept = { ...draft, recipe_hash: HASH };
    expect(sameAiAutomationPriceSource(kept, { ...kept, config: { region: { value: 'UK' }, quantity: 'scope', email: 'sender' } })).toBe(true);
    expect(sameAiAutomationPriceSource(kept, { ...kept, recipe_hash: 'b'.repeat(64) })).toBe(false);
    expect(sameAiAutomationPriceSource(kept, { ...kept, config: { ...kept.config, region: { value: 'EU' } } })).toBe(false);
    expect(sameAiAutomationPriceSource(kept, { ...kept, config: { ...kept.config, quantity: 'need' } })).toBe(false);
    expect(sameAiAutomationPriceSource(kept, undefined)).toBe(false);
    expect(sameAiAutomationPriceSource(undefined, undefined)).toBe(true);
  });

  it('keeps both new Sales settings on the dish, read closed', () => {
    const sales = { discount_limit: 5, price_source: { ...draft, recipe_hash: HASH }, largest_total: { currency: 'GBP', amount: '2000.00' } };
    const parsed = parseDishAiAutomation({ switched_over: true, grid: { preset: 'balanced' }, playbook: 'sales', sales });
    expect(parsed.ok && parsed.value.sales).toEqual(sales);
    const refused = (value: Record<string, unknown>) => parseDishAiAutomation({ switched_over: true, grid: { preset: 'balanced' }, sales: value });
    expect(refused({ price_source: draft })).toEqual({
      ok: false, reason: 'ai_automation.sales.price_source: a price source\'s stamp is Recued\'s, set as it is tried and kept',
    });
    expect(refused({ largest_total: { currency: 'GBP', amount: '2000' } })).toEqual({
      ok: false,
      reason: 'ai_automation.sales.largest_total is a currency (three capital letters, ISO 4217) and an amount above 0 as text '
        + 'with two decimals',
    });
  });
});

describe('D-410 part 5e, step 2 — a case\'s price as its header shows the owner (§3.9)', () => {
  it('each figure by its label, then its total, its lowest total and the day it holds to; never whose it is', () => {
    const words = aiAutomationCasePriceWords({ price: priceOf(EXAMPLE), at: 1 });
    expect(words).toEqual({
      heading: 'Price (GBP 859.80)',
      rows: [
        { label: 'Large platter, each', value: 'GBP 96.00' },
        { label: '10 large platters', value: 'GBP 960.00' },
        { label: 'Delivery', value: 'GBP 15.00' },
        { label: 'Gold member discount', value: 'GBP -115.20' },
        { label: 'VAT included in the total', value: 'GBP 143.30' },
        { label: 'Total', value: 'GBP 859.80' },
        { label: 'Lowest total', value: 'GBP 820.00' },
        { label: 'Valid until', value: '20 December 2026' },
      ],
      why: [],
    });
    // Whose it is: the case's sender, which checkpoint 1 held it to.
    expect(JSON.stringify(words)).not.toContain('buyer@example.com');
    // With neither a lowest total nor a day: its figures and its total.
    const bare = { currency: EXAMPLE.currency, customer: EXAMPLE.customer, figures: EXAMPLE.figures, total: EXAMPLE.total };
    expect(aiAutomationCasePriceWords({ price: priceOf(bare), at: 1 })?.rows.map((row) => row.label))
      .toEqual([...EXAMPLE.figures.map((figure) => figure.label), 'Total']);
  });

  it('none: why, each reason a sentence of its own in the owner\'s words', () => {
    expect(aiAutomationCasePriceWords({
      none: ['No price: your price recipe needs how many or how much, which this case does not have yet.', 'The total is above the largest total.'],
      missing: ['scope'], at: 1,
    })).toEqual({
      heading: 'No price', rows: [],
      why: ['Your price recipe needs how many or how much, which this case does not have yet.', 'The total is above the largest total.'],
    });
    expect(aiAutomationCasePriceWords({ none: [], at: 1 })?.why).toEqual(['Your price recipe gave none.']);
  });

  it('one that is not a case\'s price (another version\'s) is shown as nothing, rather than wrong', () => {
    expect(aiAutomationCasePriceWords({ price: { currency: 'GBP' } as never, at: 1 })).toBeUndefined();
    expect(aiAutomationCasePriceWords({ none: 'none' as never, at: 1 })).toBeUndefined();
    expect(aiAutomationCasePriceWords({ price: priceOf(EXAMPLE) } as never)).toBeUndefined();
    expect(aiAutomationCasePriceWords(null as never)).toBeUndefined();
    expect(aiAutomationCasePriceWords('price' as never)).toBeUndefined();
  });
});

/** The owner's own quote for the spec's example, in their layout and VAT wording. */
const QUOTE = [
  'Quote: 10 large platters',
  '  Large platter, each        £96.00',
  '  10 large platters          £960.00',
  '  Delivery                    £15.00',
  '  Gold member discount      -£115.20',
  '  Total, VAT included       £859.80',
  '(VAT included: £143.30)',
].join('\n');

describe('D-410 part 5e, step 4 — the owner\'s own quote (§3.9)', () => {
  it('is read with the price, its lines and tabs kept, its line ends made one and the space around it gone', () => {
    expect(priceOf({ ...EXAMPLE, quote_text: QUOTE }).quote_text).toBe(QUOTE);
    expect(priceOf({ ...EXAMPLE, quote_text: `\r\n ${QUOTE.replace(/\n/gu, '\r\n')}\t\r\n` }).quote_text).toBe(QUOTE);
    expect(priceOf({ ...EXAMPLE, quote_text: 'Platters\t£960.00' }).quote_text).toBe('Platters\t£960.00');
    // Absent, the price is as before.
    expect(priceOf(EXAMPLE)).not.toHaveProperty('quote_text');
  });

  it('refuses one that is not plain text within its length, or that holds the mark a reply puts it at', () => {
    const problems = (quote_text: unknown): readonly string[] => {
      const parsed = parseAiAutomationPrice({ ...EXAMPLE, quote_text });
      return parsed.ok ? [] : parsed.problems;
    };
    const plain = 'Its quote_text is your quote as plain text, its lines kept, at most 4,000 characters.';
    for (const quote of ['', '  \n ', 7, null, ['£960.00'], { text: QUOTE }, 'Bell\u0007', 'x'.repeat(AI_AUTOMATION_PRICE_QUOTE_MAX + 1)]) {
      expect(problems(quote)).toEqual([plain]);
    }
    expect(problems('x'.repeat(AI_AUTOMATION_PRICE_QUOTE_MAX))).toEqual([]);
    for (const mark of [AI_AUTOMATION_QUOTE_MARK, '[quote]', 'See [Quote] below']) {
      expect(problems(`${QUOTE}\n${mark}`)).toEqual(['Its quote_text holds [QUOTE], which marks where a reply puts your quote.']);
    }
  });

  it('a reply puts it where the turn wrote the mark, in a paragraph of its own; the turn\'s own words are the rest', () => {
    const body = 'Hello Sam,\n\nThanks for asking. Here is our price:\n\n[QUOTE]\n\nBest wishes,\nAlex';
    expect(aiAutomationReplyWithQuote(body, QUOTE)).toEqual({
      own: 'Hello Sam,\n\nThanks for asking. Here is our price:\n\nBest wishes,\nAlex',
      reply: `Hello Sam,\n\nThanks for asking. Here is our price:\n\n${QUOTE}\n\nBest wishes,\nAlex`,
      quoted: true,
    });
    // Written in a sentence, or in another case, it is still its own paragraph.
    expect(aiAutomationReplyWithQuote('Our price: [quote] Thanks!', 'Q')).toEqual({ own: 'Our price:\n\nThanks!', reply: 'Our price:\n\nQ\n\nThanks!', quoted: true });
    // The mark alone: the quote alone, and no words of the turn's.
    expect(aiAutomationReplyWithQuote(' [QUOTE] ', 'Q')).toEqual({ own: '', reply: 'Q', quoted: true });
    // No mark: the reply as the turn wrote it, with or without a quote to put in.
    expect(aiAutomationReplyWithQuote('Hello, two mugs are £56.00.', QUOTE)).toEqual({ own: 'Hello, two mugs are £56.00.', reply: 'Hello, two mugs are £56.00.', quoted: false });
    expect(aiAutomationReplyWithQuote('Hello.', undefined)).toEqual({ own: 'Hello.', reply: 'Hello.', quoted: false });
  });

  it('refuses the mark written twice, or with no quote to put there, so it never reaches the customer', () => {
    expect(aiAutomationReplyWithQuote('[QUOTE]\n\nAgain: [Quote]', QUOTE)).toEqual({ refused: 'twice' });
    expect(aiAutomationReplyWithQuote('Here it is:\n[QUOTE]', undefined)).toEqual({ refused: 'no_quote' });
  });

  it('a case\'s header shows it below the price\'s rows, as a reply puts it in', () => {
    const words = aiAutomationCasePriceWords({ price: priceOf({ ...EXAMPLE, quote_text: QUOTE }), at: 1 });
    expect(words?.quote).toBe(QUOTE);
    expect(words?.rows.map((row) => row.label)).toContain('Total');
    expect(aiAutomationCasePriceWords({ price: priceOf(EXAMPLE), at: 1 })).not.toHaveProperty('quote');
  });
});

describe('D-410 part 5e, step 5 — whether a try holds, at its lowest total too', () => {
  it('holds with a price and nothing refused, at its lowest total as well when it was tried there', () => {
    const price = { currency: 'GBP', customer: 'ana@shop.example', figures: [], total: '115.00' };
    expect(aiAutomationPriceTryHolds({ inputs: {}, price, problems: [] })).toBe(true);
    expect(aiAutomationPriceTryHolds({ inputs: {}, problems: [] })).toBe(false);
    expect(aiAutomationPriceTryHolds({ inputs: {}, price, problems: ['No.'] })).toBe(false);
    expect(aiAutomationPriceTryHolds({ inputs: {}, price, problems: [], agreed: { total: '105.00', price, problems: [] } })).toBe(true);
    expect(aiAutomationPriceTryHolds({ inputs: {}, price, problems: [], agreed: { total: '105.00', problems: ['No.'] } })).toBe(false);
  });
});

describe('D-410 part 5e, step 5 — an agreed lower price, worked out by the owner\'s recipe at the total agreed (§3.9)', () => {
  const draft: AiAutomationPriceSourceDraft = {
    recipe_id: 'platter-quote', config: { email: 'sender', quantity: 'scope', target: 'agreed_total' }, section: 'Price',
  };

  it('is a setting\'s input: empty whenever a case\'s price is worked out, so no case lacks it, and the total as agreed', () => {
    expect(AI_AUTOMATION_PRICE_INPUTS).toContain('agreed_total');
    expect(AI_AUTOMATION_PRICE_INPUT_WORDS.agreed_total).toBe('the total agreed with the sender');
    expect(parseAiAutomationPriceSource(draft, false)).toEqual({ ok: true, source: draft });
    expect(aiAutomationPriceConfig(draft, { sender: 'buyer@example.com', scope: '10' }))
      .toEqual({ config: { email: 'buyer@example.com', quantity: '10', target: '' } });
    expect(aiAutomationPriceConfig(draft, { sender: 'buyer@example.com', scope: '10', agreed_total: '930.00' }))
      .toEqual({ config: { email: 'buyer@example.com', quantity: '10', target: '930.00' } });
    // Another input missing is named; the total agreed never is.
    expect(aiAutomationPriceConfig(draft, { sender: 'buyer@example.com' })).toEqual({ missing: ['scope'] });
    expect(aiAutomationPriceTakesAgreedTotal(draft)).toBe(true);
    expect(aiAutomationPriceTakesAgreedTotal({ ...draft, config: { email: 'sender', target: { value: 'agreed_total' } } })).toBe(false);
  });

  it('is never one the owner writes on a try: only a reply\'s agreeing gives it', () => {
    expect(AI_AUTOMATION_PRICE_WRITTEN_INPUTS).toEqual(AI_AUTOMATION_PRICE_INPUTS.filter((input) => input !== 'agreed_total'));
    expect(parseAiAutomationPriceInputs({ scope: '10' })).toEqual({ scope: '10' });
    expect(parseAiAutomationPriceInputs({ scope: '10', agreed_total: '930.00' })).toBeUndefined();
  });

  it('holds the price worked out to the total agreed, in its currency, and takes its room away', () => {
    const agreed = priceOf({ ...EXAMPLE, figures: [...EXAMPLE.figures, { label: 'As agreed', amount: '-29.80' }],
      total: '830.00', lowest_total: '820.00' });
    const { lowest_total: _room, ...held } = agreed;
    void _room;
    expect(aiAutomationAgreedPrice(agreed, { currency: 'GBP', total: '830.00' })).toEqual({ price: held });
    expect(aiAutomationAgreedPrice({ ...agreed, total: '859.80' }, { currency: 'GBP', total: '830.00' })).toEqual({ problems: [
      'Given the total agreed, GBP 830.00, your recipe worked out a total of GBP 859.80: a price at a total agreed comes to'
        + ' that total.',
    ] });
    expect(aiAutomationAgreedPrice({ ...agreed, currency: 'EUR' }, { currency: 'GBP', total: '830.00' })).toEqual({ problems: [
      'Given the total agreed, GBP 830.00, your recipe worked out a price in EUR: a price at a total agreed is in that'
        + ' total\'s currency.',
    ] });
    // One with no room to take away is held as it is.
    expect(aiAutomationAgreedPrice(held, { currency: 'GBP', total: '830.00' })).toEqual({ price: held });
  });
});
