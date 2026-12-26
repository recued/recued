/** D-410 part 5e, step 1 — an AI automation's prices on its Sales settings (§3.9): the form's pure helpers and its
 *  markup. The page's use of them (the reads, the try, the keeping) is `d-410-slice-4a-automation-line.test.ts`'s. */
import type { AiAutomationPriceSource, AiAutomationPriceTry, OwnerCheckRecipeOption } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_PRICE_KEY_ATTR,
  aiAutomationLargestTotalNote,
  aiAutomationPriceControls,
  aiAutomationPriceDraftOf,
  aiAutomationPriceFormKey,
  aiAutomationPriceFormOf,
  aiAutomationPriceFormWith,
  aiAutomationPriceInputsUsed,
  aiAutomationPriceKeepable,
  aiAutomationPriceLines,
  aiAutomationPriceSourceWords,
  aiAutomationPriceTryInputs,
  readAiAutomationLargestTotal,
  readAiAutomationPriceField,
  sameAiAutomationLargestTotal,
  AI_AUTOMATION_PRICE_AGREED_ATTR,
  AI_AUTOMATION_PRICE_QUOTE_ATTR,
  type AiAutomationPriceForm,
  type AiAutomationPriceLine,
} from '../ai-automation-price.js';

const RECIPE: OwnerCheckRecipeOption = { recipe_id: 'quote-shop', name: 'Quote from my shop', sections: ['Price', 'Stock'], settings: ['email', 'region', 'items'] };
const KEPT: AiAutomationPriceSource = {
  recipe_id: 'quote-shop', config: { email: 'sender', region: { value: 'UK' }, items: 'scope' }, section: 'Price', recipe_hash: 'a'.repeat(64),
};
const PRICE = {
  currency: 'GBP', customer: 'ana@shop.example', total: '975.00', lowest_total: '950.00', valid_until: '2026-12-20',
  figures: [{ label: '10 large platters', amount: '960.00' }, { label: 'Delivery', amount: '15.00' }],
};

const line = (over: Partial<AiAutomationPriceLine> = {}): AiAutomationPriceLine => ({
  dish_id: 'dsh_desk', called: 'Front desk', busy: false, canChange: true, canTry: true, kept: undefined, largest: undefined,
  price: {},
  button: (action, label, _aria, disabled) => `<button data-action="${action}"${disabled === true ? ' aria-disabled="true"' : ''}>${label}</button>`,
  actions: { open: 'open', try: 'try', keep: 'keep', cancel: 'cancel', remove: 'remove', largestSave: 'save' },
  ...over,
});

describe('D-410 part 5e, step 1 — the price form\'s helpers', () => {
  it('names each field by a key its control carries, and reads back only the keys it draws', () => {
    expect(readAiAutomationPriceField('recipe')).toEqual({ kind: 'recipe' });
    expect(readAiAutomationPriceField('setting:region')).toEqual({ kind: 'setting', setting: 'region' });
    expect(readAiAutomationPriceField('value:a:b')).toEqual({ kind: 'value', setting: 'a:b' });
    expect(readAiAutomationPriceField('input:scope')).toEqual({ kind: 'input', input: 'scope' });
    expect(readAiAutomationPriceField('largest-amount')).toEqual({ kind: 'largest-amount' });
    for (const key of [null, '', 'input:order_id', 'setting:', ':x', 'total']) expect(readAiAutomationPriceField(key)).toBeNull();
  });

  it('opens on the kept source, or empty; a new recipe starts its output and settings again, keeping what was typed to try', () => {
    expect(aiAutomationPriceFormOf(undefined)).toEqual({ recipe_id: '', section: '', settings: {}, values: {}, inputs: {} });
    const form = aiAutomationPriceFormOf(KEPT);
    expect(form).toEqual({
      recipe_id: 'quote-shop', section: 'Price', settings: { email: 'sender', region: 'value', items: 'scope' }, values: { region: 'UK' }, inputs: {},
    });
    const typed = aiAutomationPriceFormWith(form, { kind: 'input', input: 'sender' }, 'ana@shop.example');
    const tried: AiAutomationPriceForm = { ...typed, tried: { key: 'k', result: { inputs: {}, problems: [] } } };
    expect(aiAutomationPriceFormWith(tried, { kind: 'recipe' }, 'quote-shop')).toBe(tried);
    expect(aiAutomationPriceFormWith(tried, { kind: 'recipe' }, 'other'))
      .toEqual({ recipe_id: 'other', section: '', settings: {}, values: {}, inputs: { sender: 'ana@shop.example' } });
    // A setting set back to the recipe's own, and a pick that is none of them, take it away.
    expect(aiAutomationPriceFormWith(form, { kind: 'setting', setting: 'items' }, '').settings).toEqual({ email: 'sender', region: 'value' });
    expect(aiAutomationPriceFormWith(form, { kind: 'setting', setting: 'items' }, 'order_id').settings).toEqual({ email: 'sender', region: 'value' });
    expect(aiAutomationPriceFormWith(form, { kind: 'setting', setting: 'items' }, 'need').settings.items).toBe('need');
  });

  it('describes the source the server takes, or what it still needs; the try takes the inputs its settings use', () => {
    const form = aiAutomationPriceFormWith(aiAutomationPriceFormOf(KEPT), { kind: 'input', input: 'scope' }, ' 10 platters ');
    expect(aiAutomationPriceDraftOf(form, RECIPE)).toEqual({
      draft: { recipe_id: 'quote-shop', config: { email: 'sender', region: { value: 'UK' }, items: 'scope' }, section: 'Price' },
    });
    expect(aiAutomationPriceInputsUsed(form)).toEqual(['sender', 'scope']);
    // D-410 part 5e, step 5 — a setting that takes the total agreed asks the owner for none: a try's run leaves it empty.
    const agreeing = aiAutomationPriceFormWith(form, { kind: 'setting', setting: 'region' }, 'agreed_total');
    expect(agreeing.settings.region).toBe('agreed_total');
    expect(aiAutomationPriceInputsUsed(agreeing)).toEqual(['sender', 'scope']);
    expect(aiAutomationPriceTryInputs(aiAutomationPriceFormWith(agreeing, { kind: 'input', input: 'agreed_total' }, '930.00')))
      .toEqual({ scope: '10 platters' });
    // Typed and then left blank, or never used by a setting: not sent.
    const inputs = aiAutomationPriceFormWith(aiAutomationPriceFormWith(form, { kind: 'input', input: 'budget' }, '£900'),
      { kind: 'input', input: 'sender' }, '  ');
    expect(aiAutomationPriceTryInputs(inputs)).toEqual({ scope: '10 platters' });
    expect(aiAutomationPriceDraftOf(aiAutomationPriceFormOf(undefined), RECIPE)).toEqual({ missing: 'Choose the recipe that works out the price.' });
    expect(aiAutomationPriceDraftOf(form, undefined)).toEqual({ missing: 'Choose the recipe that works out the price.' });
    expect(aiAutomationPriceDraftOf({ ...form, section: '' }, RECIPE)).toEqual({ missing: 'Choose the output of your recipe that is the price.' });
    expect(aiAutomationPriceDraftOf({ ...form, values: { region: ' ' } }, RECIPE))
      .toEqual({ missing: 'Write the value of “region”, or let it take one of the case\'s inputs.' });
    // A setting the recipe no longer has is not sent.
    expect(aiAutomationPriceDraftOf({ ...form, settings: { ...form.settings, gone: 'text' } }, RECIPE))
      .toEqual(aiAutomationPriceDraftOf(form, RECIPE));
  });

  it('keeps only after a try of the form as it is gave a price that holds', () => {
    const form = aiAutomationPriceFormWith(aiAutomationPriceFormOf(KEPT), { kind: 'input', input: 'sender' }, 'ana@shop.example');
    const key = aiAutomationPriceFormKey(form, RECIPE);
    const held: AiAutomationPriceTry = { inputs: { sender: 'ana@shop.example' }, price: PRICE, problems: [] };
    expect(aiAutomationPriceKeepable(form, RECIPE)).toBe(false);
    expect(aiAutomationPriceKeepable({ ...form, tried: { key, result: held } }, RECIPE)).toBe(true);
    expect(aiAutomationPriceKeepable({ ...form, tried: { key, result: { ...held, problems: ['The price is for x.'] } } }, RECIPE)).toBe(false);
    expect(aiAutomationPriceKeepable({ ...form, tried: { key, result: { inputs: {}, problems: [] } } }, RECIPE)).toBe(false);
    const changed = aiAutomationPriceFormWith({ ...form, tried: { key, result: held } }, { kind: 'input', input: 'sender' }, 'bo@shop.example');
    expect(aiAutomationPriceKeepable(changed, RECIPE)).toBe(false);
    // Step 5 — and nothing refused at its lowest total, when its recipe was tried there too.
    const at = { total: '950.00', price: { ...PRICE, total: '950.00' }, problems: [] };
    expect(aiAutomationPriceKeepable({ ...form, tried: { key, result: { ...held, agreed: at } } }, RECIPE)).toBe(true);
    expect(aiAutomationPriceKeepable({ ...form, tried: { key, result: { ...held, agreed: { ...at, problems: ['No quote there.'] } } } }, RECIPE))
      .toBe(false);
  });

  it('reads a largest total as typed, with two decimals, or none; anything else is not one', () => {
    expect(readAiAutomationLargestTotal('', ' ')).toEqual({ largest: undefined });
    expect(readAiAutomationLargestTotal('gbp', '2,000')).toEqual({ largest: { currency: 'GBP', amount: '2000.00' } });
    expect(readAiAutomationLargestTotal(' EUR ', '1,250.5')).toEqual({ largest: { currency: 'EUR', amount: '1250.50' } });
    for (const [currency, amount] of [['GBP', ''], ['', '100'], ['GB', '100'], ['GBP', '0'], ['GBP', '12,5'], ['GBP', '1.234'], ['GBP', '-5'], ['GBP', '£100']]) {
      expect(readAiAutomationLargestTotal(currency!, amount!)).toBeNull();
    }
    expect(sameAiAutomationLargestTotal({ amount: '5.00', currency: 'GBP' } as never, { currency: 'GBP', amount: '5.00' })).toBe(true);
    expect(sameAiAutomationLargestTotal(undefined, undefined)).toBe(true);
    expect(sameAiAutomationLargestTotal(undefined, { currency: 'GBP', amount: '5.00' })).toBe(false);
    expect(aiAutomationLargestTotalNote(undefined)).toBe('None: a price your recipe works out may have any total.');
    expect(aiAutomationLargestTotalNote({ currency: 'GBP', amount: '2000.00' }))
      .toBe('A price your recipe works out above GBP 2000.00 is no price, and its replies ask you before stating any amount.');
  });

  it('words a kept source and a price as the owner reads them', () => {
    expect(aiAutomationPriceSourceWords(KEPT, [RECIPE])).toEqual({
      line: 'Its prices come from your recipe “Quote from my shop”, its output “Price”.',
      settings: ['email: the sender\'s address', 'region: “UK”', 'items: how many or how much'],
    });
    // Its recipe not in the list (not read yet, or gone): by its id.
    expect(aiAutomationPriceSourceWords(KEPT, 'reading').line).toBe('Its prices come from your recipe “quote-shop”, its output “Price”.');
    expect(aiAutomationPriceLines(PRICE)).toEqual([
      '10 large platters: GBP 960.00', 'Delivery: GBP 15.00', 'Total: GBP 975.00', 'Lowest total: GBP 950.00', 'Valid until: 20 December 2026',
    ]);
  });
});

describe('D-410 part 5e, step 1 — the prices block', () => {
  it('with none kept: says what its replies do, and offers the form; without the form here, only what is kept', () => {
    const html = aiAutomationPriceControls(line());
    expect(html).toContain('No price recipe: its replies state a price only as your notes list it, and ask you before any other amount.');
    expect(html).toContain('<button data-action="open">Choose a price recipe</button>');
    expect(html).not.toContain('data-action="remove"');
    expect(html).toContain('<button data-action="save">Save</button>');
    expect(html).toContain('None: a price your recipe works out may have any total.');
    const kept = aiAutomationPriceControls(line({ kept: KEPT, canTry: false, largest: { currency: 'GBP', amount: '2000.00' } }));
    expect(kept).toContain('Its prices come from your recipe “quote-shop”, its output “Price”.');
    expect(kept).toContain('<li>items: how many or how much</li>');
    expect(kept).not.toContain('data-action="open"');
    expect(kept).toContain('value="GBP"');
    expect(kept).toContain('value="2000.00"');
  });

  it('the form: its recipe, its output, each setting and the inputs to try it on; Try waits for a recipe and its output', () => {
    const empty = aiAutomationPriceControls(line({ price: { recipes: [RECIPE], form: aiAutomationPriceFormOf(undefined) } }));
    expect(empty).toContain('<option value="quote-shop">Quote from my shop</option>');
    expect(empty).toContain('Choose the recipe that works out the price.');
    expect(empty).toContain('<button data-action="try" aria-disabled="true">Try it</button>');
    expect(empty).toContain('<button data-action="keep" aria-disabled="true">Keep it</button>');
    const form = aiAutomationPriceFormOf(KEPT);
    const html = aiAutomationPriceControls(line({ kept: KEPT, price: { recipes: [RECIPE], form } }));
    expect(html).toContain(`${AI_AUTOMATION_PRICE_KEY_ATTR}="section"`);
    expect(html).toContain('<option value="Price" selected>Price</option>');
    expect(html).toContain('<option value="value" selected>A value you write</option>');
    expect(html).toContain(`${AI_AUTOMATION_PRICE_KEY_ATTR}="value:region"`);
    expect(html).toContain(`${AI_AUTOMATION_PRICE_KEY_ATTR}="input:sender"`);
    expect(html).toContain(`${AI_AUTOMATION_PRICE_KEY_ATTR}="input:scope"`);
    expect(html).not.toContain(`${AI_AUTOMATION_PRICE_KEY_ATTR}="input:budget"`);
    expect(html).toContain('<button data-action="try">Try it</button>');
    // Open, its own buttons stand in for Change and Take it away.
    expect(html).not.toContain('data-action="open"');
    expect(html).not.toContain('data-action="remove"');
  });

  it('a try: its price for whom, with Keep it; or why there is none; and one of an earlier form says to try again', () => {
    const form = aiAutomationPriceFormWith(aiAutomationPriceFormOf(KEPT), { kind: 'input', input: 'sender' }, 'ana@shop.example');
    const key = aiAutomationPriceFormKey(form, RECIPE);
    const held = { inputs: { sender: 'ana@shop.example' }, price: PRICE, problems: [], asks_ai: true as const };
    const html = aiAutomationPriceControls(line({ price: { recipes: [RECIPE], form: { ...form, tried: { key, result: held } } } }));
    expect(html).toContain('Its price, for ana@shop.example:');
    expect(html).toContain('<li>Total: GBP 975.00</li>');
    expect(html).toContain('It holds: Keep it, and a sales case gets this price.');
    expect(html).toContain('AI each time it runs: as an email comes in, and again as its reply goes.');
    expect(html).toContain('<button data-action="keep">Keep it</button>');
    const refused = { inputs: {}, price: PRICE, problems: ['The total, GBP 975.00, is above the largest total you let the AI agree to on its own, GBP 900.00.'] };
    const failed = aiAutomationPriceControls(line({ price: { recipes: [RECIPE], form: { ...form, tried: { key, result: refused } } } }));
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('is above the largest total');
    expect(failed).not.toContain('It holds');
    expect(failed).toContain('<button data-action="keep" aria-disabled="true">Keep it</button>');
    const earlier = aiAutomationPriceControls(line({ price: { recipes: [RECIPE], form: { ...form, tried: { key: 'other', result: held } } } }));
    expect(earlier).toContain('You changed the form since this try: try it again to keep it.');
    expect(earlier).toContain('<button data-action="keep" aria-disabled="true">Keep it</button>');
    // Step 4 — with the owner's own quote: below its lines, as a reply puts it in, its lines kept and its text escaped.
    const quote = 'Quote for <Ana>\n10 large platters    £960.00\nTotal & delivery    £975.00';
    const quoted = aiAutomationPriceControls(line({ price: { recipes: [RECIPE], form: { ...form, tried: { key, result: {
      ...held, price: { ...PRICE, quote_text: quote } } } } } }));
    expect(quoted).toContain('Its quote, which a reply puts in as your recipe wrote it:');
    expect(quoted).toContain(`<p class="automation-ai-price-quote" ${AI_AUTOMATION_PRICE_QUOTE_ATTR}="dsh_desk">Quote for &lt;Ana&gt;\n10`
      + ' large platters    £960.00\nTotal &amp; delivery    £975.00</p>');
    expect(html).not.toContain(AI_AUTOMATION_PRICE_QUOTE_ATTR);
    expect(html).not.toContain(AI_AUTOMATION_PRICE_AGREED_ATTR);
    // Step 5 — its recipe taking the total agreed: the price at its lowest total, with its quote, after the full price's.
    const { lowest_total: _room, ...roomless } = PRICE;
    void _room;
    const AT = { ...roomless, figures: [...PRICE.figures, { label: 'As agreed', amount: '-25.00' }], total: '950.00',
      quote_text: 'Quote for <Ana>\nAs agreed    -£25.00\nTotal    £950.00' };
    const agreed = aiAutomationPriceControls(line({ price: { recipes: [RECIPE], form: { ...form, tried: { key, result: {
      ...held, price: { ...PRICE, quote_text: quote }, agreed: { total: '950.00', price: AT, problems: [] } } } } } }));
    expect(agreed.indexOf(`<div class="automation-ai-price-agreed" ${AI_AUTOMATION_PRICE_AGREED_ATTR}="dsh_desk">`))
      .toBeGreaterThan(agreed.indexOf(AI_AUTOMATION_PRICE_QUOTE_ATTR));
    expect(agreed).toContain('At its lowest total, GBP 950.00, the least a reply may agree, your recipe works out:');
    expect(agreed).toContain('<li>As agreed: GBP -25.00</li><li>Total: GBP 950.00</li>');
    expect(agreed).toContain('Its quote at that total, which a reply agreeing it puts in:</p>');
    expect(agreed).toContain('<p class="automation-ai-price-quote">Quote for &lt;Ana&gt;\nAs agreed    -£25.00\nTotal    £950.00</p>');
    expect(agreed).toContain('It holds, at its lowest total too: Keep it, and a sales case gets this price.');
    expect(agreed).toContain('as an email comes in, and again as its reply goes, and twice more for a reply that agrees a lower total.');
    expect(agreed).toContain('<button data-action="keep">Keep it</button>');
    // Refused there: why, under it, and no Keep.
    const refusedThere = aiAutomationPriceControls(line({ price: { recipes: [RECIPE], form: { ...form, tried: { key, result: {
      ...held, agreed: { total: '950.00', problems: ['Given the total agreed, GBP 950.00, your recipe gave <none>.'] } } } } } }));
    expect(refusedThere).toContain('At its lowest total, GBP 950.00, the least a reply may agree, your recipe works out no price.</p>');
    expect(refusedThere).toContain('<li>Given the total agreed, GBP 950.00, your recipe gave &lt;none&gt;.</li>');
    expect(refusedThere).not.toContain('It holds');
    expect(refusedThere).toContain('<button data-action="keep" aria-disabled="true">Keep it</button>');
  });

  it('recipes being read, unreadable, or none that can price: said so, with a way out', () => {
    const open = { form: aiAutomationPriceFormOf(undefined) };
    expect(aiAutomationPriceControls(line({ price: { ...open, recipes: 'reading' } }))).toContain('Reading your recipes…');
    const failed = aiAutomationPriceControls(line({ price: { ...open, recipes: { failed: 'The server is not reachable.' } } }));
    expect(failed).toContain('Recued could not read your recipes: The server is not reachable.');
    expect(failed).toContain('<button data-action="cancel">Close</button>');
    expect(aiAutomationPriceControls(line({ price: { ...open, recipes: [] } }))).toContain('None of your recipes can work out a price yet');
  });

  it('an email to try it on says who sent it: the name it gives, else its address', () => {
    const email = (record_id: string, sender_name?: string) => ({ slug: 'work', record_id, from: 'office@kx-services.example',
      ...(sender_name ? { sender_name } : {}), subject: 'Ten platters' });
    const form: AiAutomationPriceForm = { ...aiAutomationPriceFormOf(KEPT), mail: { query: 'platters', warnings: [], emails: [email('a', 'Grace Miller'), email('b')] } };
    const html = aiAutomationPriceControls(line({ price: { recipes: [RECIPE], form },
      actions: { open: 'open', try: 'try', keep: 'keep', cancel: 'cancel', remove: 'remove', largestSave: 'save', search: 'search' } }));
    expect([...html.matchAll(/Ten platters — ([^<(]*) \(work\)/g)].map((match) => match[1])).toEqual(['Grace Miller', 'office@kx-services.example']);
  });

  it('the largest total typed that is not one stays as typed, saying what one is', () => {
    const html = aiAutomationPriceControls(line({ price: { largest: { currency: 'GB', amount: '100', problem: 'Not one.' } } }));
    expect(html).toContain('value="GB"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('Not one.');
  });
});
