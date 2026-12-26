/** D-410 part 5e, step 1 — an AI automation's prices, on its Sales settings (§3.9, ruling 25): the recipe of the owner's
 *  that works out a sales case's price, tried before it is kept, and the largest total its AI may agree to on its own.
 *
 *  Pure markup and pure helpers, as the block's are (`ai-automation-line.ts`): the page owns the state, the reads and the
 *  rpc. The form gathers what the owner picks and types; the server proves the recipe, runs it on the inputs given and
 *  checks its price (`ai_automation.price_source.try`), and keeps it only once a try holds (`.set`). This page adds
 *  nothing up, and checks nothing the server does not check again.
 *
 *  Spec: D-410 §3.9, §12 (5e). */
import {
  AI_AUTOMATION_PRICE_INPUTS,
  AI_AUTOMATION_PRICE_INPUT_WORDS,
  AI_AUTOMATION_PRICE_WRITTEN_INPUTS,
  aiAutomationMoneyWords,
  aiAutomationPriceRows,
  aiAutomationPriceTryHolds,
  isAiAutomationLargestTotal,
  isAiAutomationPriceInput,
  type AiAutomationLargestTotal,
  type AiAutomationPrice,
  type AiAutomationPriceInput,
  type AiAutomationPriceEmailRef,
  type AiAutomationPriceSource,
  type AiAutomationPriceSourceDraft,
  type AiAutomationPriceTry,
  type OwnerCheckRecipeOption,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';

/** The block. Value = dish_id. */
export const AI_AUTOMATION_PRICE_ATTR = 'data-recued-ai-automation-price';
/** One of its fields, read as it changes. Value = dish_id; which field, by {@link AI_AUTOMATION_PRICE_KEY_ATTR}. */
export const AI_AUTOMATION_PRICE_FIELD_ATTR = 'data-recued-ai-automation-price-field';
export const AI_AUTOMATION_PRICE_KEY_ATTR = 'data-recued-ai-automation-price-key';
/** What a try found: the price, or why there is none. Value = dish_id. */
export const AI_AUTOMATION_PRICE_TRIED_ATTR = 'data-recued-ai-automation-price-tried';
/** D-410 part 5e, step 4 — the owner's own quote in the price a try found. Value = dish_id. */
export const AI_AUTOMATION_PRICE_QUOTE_ATTR = 'data-recued-ai-automation-price-quote';
/** D-410 part 5e, step 5 — a try's price at its lowest total, when its recipe takes the total agreed. */
export const AI_AUTOMATION_PRICE_AGREED_ATTR = 'data-recued-ai-automation-price-agreed';

/** A field, by its key: the recipe, the output that is the price, what a setting takes or the value written for it,
 *  one of the try's inputs, or the largest total's currency or amount. */
export type AiAutomationPriceField =
  | { readonly kind: 'sample' | 'email' | 'search' }
  | { readonly kind: 'recipe' }
  | { readonly kind: 'section' }
  | { readonly kind: 'setting'; readonly setting: string }
  | { readonly kind: 'value'; readonly setting: string }
  | { readonly kind: 'input'; readonly input: AiAutomationPriceInput }
  | { readonly kind: 'largest-currency' }
  | { readonly kind: 'largest-amount' };

const fieldKey = (field: AiAutomationPriceField): string => {
  switch (field.kind) {
    case 'setting': case 'value': return `${field.kind}:${field.setting}`;
    case 'input': return `input:${field.input}`;
    default: return field.kind;
  }
};

/** A field's key as its control carries it; null for one this page does not draw. */
export const readAiAutomationPriceField = (key: string | null): AiAutomationPriceField | null => {
  if (key === 'sample' || key === 'email' || key === 'search') return { kind: key };
  if (key === 'recipe' || key === 'section' || key === 'largest-currency' || key === 'largest-amount') return { kind: key };
  const cut = key?.indexOf(':') ?? -1;
  if (key === null || cut < 1) return null;
  const [kind, name] = [key.slice(0, cut), key.slice(cut + 1)];
  if ((kind === 'setting' || kind === 'value') && name.length > 0) return { kind, setting: name };
  return kind === 'input' && isAiAutomationPriceInput(name) ? { kind, input: name } : null;
};

/** A setting takes one of the case's inputs, or a value the owner writes; one left out keeps the recipe's own. */
export type AiAutomationPriceSettingPick = AiAutomationPriceInput | 'value';

export interface PriceEmailChoices {
  readonly emails: readonly (AiAutomationPriceEmailRef & { readonly from: string; readonly sender_name?: string; readonly subject: string })[];
  readonly warnings: readonly string[];
}

interface PriceMail extends PriceEmailChoices {
  readonly query: string;
  readonly loading?: boolean;
  readonly selected?: AiAutomationPriceEmailRef;
}

/** The form, open: what the owner picked and typed, and its last try. */
export interface AiAutomationPriceForm {
  readonly recipe_id: string;
  readonly section: string;
  /** Each setting picked; one left out keeps the recipe's own. */
  readonly settings: Readonly<Partial<Record<string, AiAutomationPriceSettingPick>>>;
  readonly values: Readonly<Record<string, string>>;
  readonly inputs: Readonly<Partial<Record<AiAutomationPriceInput, string>>>;
  readonly mail?: PriceMail;
  /** The last try, and the form as it was then ({@link aiAutomationPriceFormKey}): Keep it waits for one that holds, of
   *  the form as it is. */
  readonly tried?: { readonly key: string; readonly result: AiAutomationPriceTry };
  readonly working?: 'try' | 'keep';
  /** Why the last try or keep did not happen, in the server's words. */
  readonly error?: string;
}

/** The block's state, as the page keeps it. */
export interface AiAutomationPriceView {
  /** The owner's recipes a price may come from, as their checks' list reads them: not read yet, being read, read, or
   *  not readable (its words). */
  readonly recipes?: readonly OwnerCheckRecipeOption[] | 'reading' | { readonly failed: string };
  readonly form?: AiAutomationPriceForm;
  readonly canPickEmail?: boolean;
  /** The largest total as typed and not saved, with what is wrong with it, if anything. */
  readonly largest?: { readonly currency: string; readonly amount: string; readonly problem?: string };
  /** A take-away or a save of the largest total under way. */
  readonly working?: boolean;
  /** Why the last take-away or save did not happen, in the server's words. */
  readonly error?: string;
}

/** The form, opened on the kept source (Change), or empty (Choose a price recipe). */
export const aiAutomationPriceFormOf = (kept: AiAutomationPriceSource | undefined): AiAutomationPriceForm => {
  if (kept === undefined) return { recipe_id: '', section: '', settings: {}, values: {}, inputs: {} };
  const settings: Record<string, AiAutomationPriceSettingPick> = {};
  const values: Record<string, string> = {};
  for (const [setting, taken] of Object.entries(kept.config)) {
    if (typeof taken === 'string') settings[setting] = taken;
    else {
      settings[setting] = 'value';
      values[setting] = taken.value;
    }
  }
  return { recipe_id: kept.recipe_id, section: kept.section, settings, values, inputs: {} };
};

/** The form with one field changed. A new recipe starts its output and settings again; a change drops nothing typed. */
export const aiAutomationPriceFormWith = (
  form: AiAutomationPriceForm, field: AiAutomationPriceField, value: string,
): AiAutomationPriceForm => {
  switch (field.kind) {
    case 'sample': {
      const { mail: _mail, tried: _tried, ...rest } = form;
      return value === 'mail' ? { ...rest, mail: { query: '', emails: [], warnings: [] } } : rest;
    }
    case 'search': return form.mail ? { ...form, mail: { ...form.mail, query: value } } : form;
    case 'email': {
      if (!form.mail || form.mail.loading) return form;
      const { selected: _selected, ...mail } = form.mail;
      const { tried: _tried, ...rest } = form;
      const chosen = mail.emails.find(row => emailKey(row) === value);
      return { ...rest, mail: { ...mail, ...(chosen ? { selected: { slug: chosen.slug, record_id: chosen.record_id } } : {}) } };
    }
    case 'recipe': {
      if (value === form.recipe_id) return form;
      const { tried: _tried, error: _error, ...rest } = form;
      return { ...rest, recipe_id: value, section: '', settings: {}, values: {} };
    }
    case 'section': return { ...form, section: value };
    case 'setting': {
      const { [field.setting]: _was, ...settings } = form.settings;
      return value === 'value' || isAiAutomationPriceInput(value)
        ? { ...form, settings: { ...settings, [field.setting]: value } }
        : { ...form, settings };
    }
    case 'value': return { ...form, values: { ...form.values, [field.setting]: value } };
    case 'input': return { ...form, inputs: { ...form.inputs, [field.input]: value } };
    default: return form;
  }
};

/** The inputs the form's settings take that a try is given, in contracts' order: the sender always, whose price it is.
 *  Never the total agreed (D-410 part 5e, step 5), which a reply's agreeing gives and a try's own run leaves empty. */
export const aiAutomationPriceInputsUsed = (form: AiAutomationPriceForm): AiAutomationPriceInput[] =>
  AI_AUTOMATION_PRICE_WRITTEN_INPUTS.filter((input) => input === 'sender' || Object.values(form.settings).includes(input));

/** The source the form describes, as the server takes it; or what it still needs, in the owner's words. */
export const aiAutomationPriceDraftOf = (
  form: AiAutomationPriceForm, recipe: OwnerCheckRecipeOption | undefined,
): { readonly draft: AiAutomationPriceSourceDraft } | { readonly missing: string } => {
  if (form.recipe_id === '' || recipe === undefined) return { missing: 'Choose the recipe that works out the price.' };
  if (form.section === '') return { missing: 'Choose the output of your recipe that is the price.' };
  const config: Record<string, AiAutomationPriceInput | { value: string }> = {};
  for (const setting of recipe.settings) {
    const pick = form.settings[setting];
    if (pick === undefined) continue;
    if (pick !== 'value') {
      config[setting] = pick;
      continue;
    }
    const written = form.values[setting]?.trim() ?? '';
    if (written === '') return { missing: `Write the value of “${setting}”, or let it take one of the case's inputs.` };
    config[setting] = { value: written };
  }
  return { draft: { recipe_id: form.recipe_id, config, section: form.section } };
};

/** The try's inputs: each one the settings take, as typed, a blank one left out (the server names it as missing). */
export const aiAutomationPriceTryInputs = (form: AiAutomationPriceForm): Partial<Record<AiAutomationPriceInput, string>> =>
  form.mail ? {} : Object.fromEntries(aiAutomationPriceInputsUsed(form)
    .map((input) => [input, form.inputs[input]?.trim() ?? ''] as const)
    .filter(([, typed]) => typed !== ''));

/** The form as a try reads it, to tell a try of the form as it is from one of an earlier form. */
export const aiAutomationPriceFormKey = (form: AiAutomationPriceForm, recipe: OwnerCheckRecipeOption | undefined): string => {
  const draft = aiAutomationPriceDraftOf(form, recipe);
  return JSON.stringify(['draft' in draft ? draft.draft : null, form.mail?.selected, aiAutomationPriceTryInputs(form)]);
};

/** Keep it: only after a try of the form as it is gave a price that holds. The server tries it again as it keeps it. */
export const aiAutomationPriceKeepable = (form: AiAutomationPriceForm, recipe: OwnerCheckRecipeOption | undefined): boolean =>
  form.tried !== undefined && form.tried.key === aiAutomationPriceFormKey(form, recipe) && aiAutomationPriceTryHolds(form.tried.result);

// ────────────────────────────────────────────────────────────────
// The largest total
// ────────────────────────────────────────────────────────────────

/** What a largest total is, when one typed is not. */
export const AI_AUTOMATION_LARGEST_TOTAL_INVALID = 'A largest total is a currency, as three letters such as GBP, and an'
  + ' amount above 0 with at most two decimals, such as 2000 or 2000.50. Leave both blank for none.';

/** The largest total as typed: none (both blank), the total, or null when it is not one. The amount is read with its
 *  thousands commas ("2,000") and kept with two decimals, as the server keeps it. */
export const readAiAutomationLargestTotal = (
  currency: string, amount: string,
): { readonly largest: AiAutomationLargestTotal | undefined } | null => {
  const code = currency.trim().toUpperCase();
  const typed = amount.trim().replace(/,(?=\d{3}(?:\D|$))/gu, '');
  if (code === '' && typed === '') return { largest: undefined };
  const figure = /^(\d{1,12})(?:\.(\d{1,2}))?$/u.exec(typed);
  if (figure === null) return null;
  const largest = { currency: code, amount: `${String(Number(figure[1]))}.${(figure[2] ?? '').padEnd(2, '0')}` };
  return isAiAutomationLargestTotal(largest) ? { largest } : null;
};

/** Two largest totals are the same: both none, or the same currency and amount. */
export const sameAiAutomationLargestTotal = (
  a: AiAutomationLargestTotal | undefined, b: AiAutomationLargestTotal | undefined,
): boolean => a?.currency === b?.currency && a?.amount === b?.amount;

/** What the largest total does, set or not. */
export const aiAutomationLargestTotalNote = (largest: AiAutomationLargestTotal | undefined): string =>
  largest === undefined
    ? 'None: a price your recipe works out may have any total.'
    : `A price your recipe works out above ${aiAutomationMoneyWords(largest.currency, largest.amount)} is no price, and`
      + ' its replies ask you before stating any amount.';

// ────────────────────────────────────────────────────────────────
// The markup
// ────────────────────────────────────────────────────────────────

/** What the block needs of the line it sits in. */
export interface AiAutomationPriceLine {
  readonly dish_id: string;
  readonly called: string;
  readonly busy: boolean;
  readonly canChange: boolean;
  /** The page can try and keep a price source here. */
  readonly canTry: boolean;
  readonly kept: AiAutomationPriceSource | undefined;
  readonly largest: AiAutomationLargestTotal | undefined;
  readonly price: AiAutomationPriceView;
  /** The line's button, as its other actions draw it. */
  readonly button: (action: string, label: string, ariaLabel: string, disabled?: boolean) => string;
  readonly actions: {
    readonly open: string; readonly try: string; readonly keep: string; readonly cancel: string; readonly remove: string;
    readonly largestSave: string;
    readonly search?: string;
  };
}

const field = (line: AiAutomationPriceLine, key: AiAutomationPriceField): string =>
  `${AI_AUTOMATION_PRICE_FIELD_ATTR}="${e(line.dish_id)}" ${AI_AUTOMATION_PRICE_KEY_ATTR}="${e(fieldKey(key))}"`;

const capital = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/** A kept source's recipe by its name in the list, or by its id when the list does not hold it (not read yet, or gone). */
const recipeName = (recipe_id: string, recipes: AiAutomationPriceView['recipes']): string =>
  (Array.isArray(recipes) ? recipes.find((recipe) => recipe.recipe_id === recipe_id)?.name : undefined) ?? recipe_id;

/** The kept source in words: its recipe, its output, and what each setting takes. */
export const aiAutomationPriceSourceWords = (
  kept: AiAutomationPriceSource, recipes: AiAutomationPriceView['recipes'],
): { readonly line: string; readonly settings: readonly string[] } => ({
  line: `Its prices come from your recipe “${recipeName(kept.recipe_id, recipes)}”, its output “${kept.section}”.`,
  settings: Object.entries(kept.config).map(([setting, taken]) =>
    `${setting}: ${typeof taken === 'string' ? AI_AUTOMATION_PRICE_INPUT_WORDS[taken] : `“${taken.value}”`}`),
});

/** A price as the try found it: each figure by its label, then its totals and the day it holds to, in the words a
 *  case's header shows its own price in. */
export const aiAutomationPriceLines = (price: AiAutomationPrice): string[] =>
  aiAutomationPriceRows(price).map((row) => `${row.label}: ${row.value}`);

const triedMarkup = (line: AiAutomationPriceLine, tried: AiAutomationPriceTry, current: boolean): string => {
  // Step 4 — and the owner's own quote, as a reply puts it in, its lines kept.
  const quote = tried.price?.quote_text === undefined ? '' : `<p class="automation-ai-note">Its quote, which a reply puts in as`
    + ` your recipe wrote it:</p>
      <p class="automation-ai-price-quote" ${AI_AUTOMATION_PRICE_QUOTE_ATTR}="${e(line.dish_id)}">${e(tried.price.quote_text)}</p>`;
  const price = tried.price === undefined ? '' : `<p class="automation-ai-note">Its price, for ${e(tried.price.customer)}:</p>
      <ul class="automation-ai-panel-list">${aiAutomationPriceLines(tried.price).map((text) => `<li>${e(text)}</li>`).join('')}</ul>${quote}`;
  const problemsOf = (problems: readonly string[]): string => problems.length === 0 ? ''
    : `<ul class="automation-ai-panel-list automation-ai-note--error" role="alert">
      ${problems.map((problem) => `<li>${e(problem)}</li>`).join('')}</ul>`;
  const problems = problemsOf(tried.problems);
  // Step 5 — its recipe taking the total agreed, the price at its lowest total, with its quote, and what was refused.
  const at = tried.agreed;
  const atQuote = at?.price?.quote_text === undefined ? '' : `<p class="automation-ai-note">Its quote at that total, which a reply`
    + ` agreeing it puts in:</p>
      <p class="automation-ai-price-quote">${e(at.price.quote_text)}</p>`;
  const agreed = at === undefined ? '' : `<div class="automation-ai-price-agreed" ${AI_AUTOMATION_PRICE_AGREED_ATTR}="${e(line.dish_id)}">
      <p class="automation-ai-note">At its lowest total, ${e(aiAutomationMoneyWords(tried.price?.currency ?? '', at.total))}, the least`
    + ` a reply may agree, your recipe works out${at.price === undefined ? ' no price.' : ':'}</p>${at.price === undefined ? ''
      : `<ul class="automation-ai-panel-list">${aiAutomationPriceLines(at.price).map((text) => `<li>${e(text)}</li>`).join('')}</ul>`}${
      atQuote}${problemsOf(at.problems)}
    </div>`;
  const notes = [
    ...(aiAutomationPriceTryHolds(tried) ? [`It holds${at !== undefined ? ', at its lowest total too' : ''}: Keep it, and a sales`
      + ' case gets this price.'] : []),
    ...(tried.sender_unchecked === true ? ['That email did not pass its sender check: a case from it gets no price.'] : []),
    ...(tried.asks_ai === true ? [`It asks Recued's AI each time it runs: as an email comes in, and again as its reply goes${
      at !== undefined ? ', and twice more for a reply that agrees a lower total' : ''}.`] : []),
    ...(current ? [] : ['You changed the form since this try: try it again to keep it.']),
  ];
  return `<div class="automation-ai-price-tried" ${AI_AUTOMATION_PRICE_TRIED_ATTR}="${e(line.dish_id)}">
      ${price}${problems}${agreed}${notes.map((note) => `<p class="automation-ai-note">${e(note)}</p>`).join('')}
    </div>`;
};

const emailKey = ({ slug, record_id }: AiAutomationPriceEmailRef): string => JSON.stringify([slug, record_id]);

const mailMarkup = (line: AiAutomationPriceLine, mail: PriceMail, locked: boolean): string => {
  if (!line.actions.search) return '';
  const disabled = locked || mail.loading ? ' disabled' : '';
  const options = mail.emails.map(row => {
    const key = emailKey(row);
    const selected = mail.selected && emailKey(mail.selected) === key ? ' selected' : '';
    return `<option value="${e(key)}"${selected}>${e(row.subject || '(No subject)')} — ${e(row.sender_name || row.from)} (${e(row.slug)})</option>`;
  });
  return `<label class="automation-ai-model">Find an email
    <input type="search" maxlength="240" autocomplete="off" ${field(line, { kind: 'search' })} value="${e(mail.query)}"${disabled}></label>
    ${line.button(line.actions.search, 'Search', 'Search your mail for a price example', locked || mail.loading)}
    ${mail.loading ? '<p role="status">Reading your mail…</p>' : options.length === 0
      ? '<p role="status">No emails to choose from. Try another search.</p>'
      : `<label class="automation-ai-model">Email<select ${field(line, { kind: 'email' })}${disabled}>
        <option value="">Choose an email</option>${options.join('')}</select></label>`}
    ${mail.warnings.map(w => `<p class="automation-ai-note" role="status">${e(w)}</p>`).join('')}
    <p class="automation-ai-note">The recipe can use the email and this case’s readings. Trying it won’t send a reply.</p>`;
};

const formMarkup = (line: AiAutomationPriceLine, form: AiAutomationPriceForm): string => {
  const recipes = line.price.recipes;
  // Drawn while they are read, held, so the focus the form opened with waits on it.
  if (recipes === undefined || recipes === 'reading') {
    return `<label class="automation-ai-model">Its price recipe
      <select ${field(line, { kind: 'recipe' })} aria-label="${e(`The recipe that works out the prices of ${line.called}`)}" disabled aria-busy="true">
        <option value="" selected>Reading your recipes…</option>
      </select></label>
      <div class="automation-ai-actions">${line.button(line.actions.cancel, 'Cancel', `Keep the price recipe of ${line.called} as it was`)}</div>`;
  }
  // `in`, not `!Array.isArray`: the list is readonly, which `Array.isArray`'s guard leaves in its false branch.
  if ('failed' in recipes) {
    return `<p class="automation-ai-note automation-ai-note--error" role="alert">${e(`Recued could not read your recipes: ${recipes.failed}`)}</p>
      <div class="automation-ai-actions">${line.button(line.actions.cancel, 'Close', `Close the price recipe of ${line.called}`)}</div>`;
  }
  const locked = line.busy || form.working !== undefined;
  const dis = locked ? ' disabled' : '';
  const recipe = recipes.find((candidate) => candidate.recipe_id === form.recipe_id);
  const recipeList = `<label class="automation-ai-model">Its price recipe
      <select ${field(line, { kind: 'recipe' })} aria-label="${e(`The recipe that works out the prices of ${line.called}`)}"${dis}>
        <option value=""${form.recipe_id === '' ? ' selected' : ''}>Choose…</option>
        ${recipes.map((option) => `<option value="${e(option.recipe_id)}"${option.recipe_id === form.recipe_id ? ' selected' : ''}>${e(option.name)}</option>`).join('')}
        ${form.recipe_id !== '' && recipe === undefined ? `<option value="${e(form.recipe_id)}" selected>${e(`${form.recipe_id} (no longer one of your recipes)`)}</option>` : ''}
      </select></label>`;
  if (recipes.length === 0) {
    return `<p class="automation-ai-note">None of your recipes can work out a price yet: one that only reads, installed or saved
      on this server, whose output is the price in Recued's format.</p>
      <div class="automation-ai-actions">${line.button(line.actions.cancel, 'Close', `Close the price recipe of ${line.called}`)}</div>`;
  }
  const parts: string[] = [recipeList];
  if (recipe !== undefined) {
    parts.push(`<label class="automation-ai-model">The output that is the price
      <select ${field(line, { kind: 'section' })} aria-label="${e(`The output of ${recipe.name} that is the price`)}"${dis}>
        <option value=""${form.section === '' ? ' selected' : ''}>Choose…</option>
        ${recipe.sections.map((section) => `<option value="${e(section)}"${section === form.section ? ' selected' : ''}>${e(section)}</option>`).join('')}
      </select></label>`);
    for (const setting of recipe.settings) {
      const pick = form.settings[setting] ?? '';
      const written = pick === 'value' ? `<input type="text" autocomplete="off" ${field(line, { kind: 'value', setting })}
          value="${e(form.values[setting] ?? '')}" aria-label="${e(`The value of ${setting}`)}"${dis}>` : '';
      parts.push(`<label class="automation-ai-model">${e(`Its setting “${setting}”`)}
        <select ${field(line, { kind: 'setting', setting })} aria-label="${e(`What the setting ${setting} takes`)}"${dis}>
          <option value=""${pick === '' ? ' selected' : ''}>As the recipe sets it</option>
          ${AI_AUTOMATION_PRICE_INPUTS.map((input) => `<option value="${e(input)}"${pick === input ? ' selected' : ''}>${e(capital(AI_AUTOMATION_PRICE_INPUT_WORDS[input]))}</option>`).join('')}
          <option value="value"${pick === 'value' ? ' selected' : ''}>A value you write</option>
        </select></label>${written}`);
    }
    parts.push(`<fieldset class="automation-ai-price-inputs" aria-label="${e(`What to try the price recipe of ${line.called} on`)}"${dis}>
        <legend>Try it on</legend>
        ${line.price.canPickEmail && line.actions.search ? `<label class="automation-ai-model">Example
          <select ${field(line, { kind: 'sample' })}${dis}>
            <option value="typed">Inputs you type</option><option value="mail"${form.mail ? ' selected' : ''}>An email you choose</option>
          </select></label>` : ''}
        ${form.mail ? mailMarkup(line, form.mail, locked) : aiAutomationPriceInputsUsed(form).map((input) => `<label class="automation-ai-model">${e(capital(AI_AUTOMATION_PRICE_INPUT_WORDS[input]))}
          <input type="text" autocomplete="off" ${field(line, { kind: 'input', input })} value="${e(form.inputs[input] ?? '')}"${input === 'sender' ? ' placeholder="name@example.com"' : ''}${dis}></label>`).join('')}
      </fieldset>
      <p class="automation-ai-note">A sales case gets these from its email and what its AI read in it. Recued holds the price to the sender: a price for anyone else is no price.</p>`);
  }
  // Chosen by its lists, which the page draws again as they change; a value still to write is said when Try is pressed,
  // since the page does not draw the form again for each key.
  const unready = recipe === undefined || form.section === '' || (form.mail !== undefined && !form.mail.selected);
  const draft = aiAutomationPriceDraftOf(form, recipe);
  const current = form.tried !== undefined && form.tried.key === aiAutomationPriceFormKey(form, recipe);
  return `<div class="automation-ai-panel" role="group" aria-label="${e(`The price recipe of ${line.called}`)}">
      ${parts.join('')}
      ${unready && 'missing' in draft ? `<p class="automation-ai-note">${e(draft.missing)}</p>` : ''}
      ${form.tried !== undefined ? triedMarkup(line, form.tried.result, current) : ''}
      ${form.error !== undefined ? `<p class="automation-ai-note automation-ai-note--error" role="alert">${e(form.error)}</p>` : ''}
      <div class="automation-ai-actions">
        ${line.button(line.actions.try, form.working === 'try' ? 'Trying…' : 'Try it', `Try the price recipe of ${line.called}`, unready || locked)}
        ${line.button(line.actions.keep, form.working === 'keep' ? 'Keeping…' : 'Keep it', `Keep this price recipe for ${line.called}`,
          locked || !aiAutomationPriceKeepable(form, recipe))}
        ${line.button(line.actions.cancel, 'Cancel', `Keep the price recipe of ${line.called} as it was`)}
      </div>
    </div>`;
};

const largestMarkup = (line: AiAutomationPriceLine): string => {
  const typed = line.price.largest;
  const currency = typed?.currency ?? line.largest?.currency ?? '';
  const amount = typed?.amount ?? line.largest?.amount ?? '';
  const state = !line.canChange ? ' disabled' : line.busy || line.price.working === true ? ' readonly aria-busy="true"' : '';
  const noteId = `ai-largest-note-${line.dish_id}`;
  const problem = typed?.problem;
  return `<label class="automation-ai-model">Largest total it agrees to on its own
      <span class="automation-ai-discount">
        <input type="text" autocomplete="off" size="4" maxlength="3" ${field(line, { kind: 'largest-currency' })} value="${e(currency)}"
          placeholder="GBP" aria-label="${e(`The currency of the largest total ${line.called} agrees to`)}" aria-describedby="${e(noteId)}"${state}>
        <input type="text" inputmode="decimal" autocomplete="off" ${field(line, { kind: 'largest-amount' })} value="${e(amount)}"
          placeholder="None" aria-label="${e(`The largest total ${line.called} agrees to on its own`)}" aria-describedby="${e(noteId)}"${problem !== undefined ? ' aria-invalid="true"' : ''}${state}>
      </span></label>
    <div class="automation-ai-actions">${line.button(line.actions.largestSave, line.price.working === true ? 'Saving…' : 'Save',
      `Save the largest total ${line.called} agrees to`, !line.canChange)}</div>
    <p class="automation-ai-note${problem !== undefined ? ' automation-ai-note--error' : ''}" id="${e(noteId)}"${problem !== undefined ? ' role="alert"' : ''}>
      ${e(problem ?? aiAutomationLargestTotalNote(line.largest))}</p>`;
};

/** The block, under the discount limit of an automation whose cases can be sales: the kept recipe or none, with the
 *  owner's buttons; the form, while open; and the largest total. */
export const aiAutomationPriceControls = (line: AiAutomationPriceLine): string => {
  const { kept, price } = line;
  const form = price.form;
  const working = line.busy || price.working === true;
  const head = kept === undefined
    ? '<p class="automation-ai-note">No price recipe: its replies state a price only as your notes list it, and ask you before any other amount.</p>'
    : (() => {
        const words = aiAutomationPriceSourceWords(kept, price.recipes);
        return `<p class="automation-ai-note">${e(words.line)}</p>
          ${words.settings.length > 0 ? `<ul class="automation-ai-panel-list">${words.settings.map((text) => `<li>${e(text)}</li>`).join('')}</ul>` : ''}`;
      })();
  const buttons = form !== undefined || !line.canTry ? '' : `<div class="automation-ai-actions">
      ${line.button(line.actions.open, kept === undefined ? 'Choose a price recipe' : 'Change',
        kept === undefined ? `Choose the recipe that works out the prices of ${line.called}` : `Change the price recipe of ${line.called}`,
        !line.canChange)}
      ${kept === undefined ? '' : line.button(line.actions.remove, working ? 'Taking it away…' : 'Take it away',
        `Take the price recipe of ${line.called} away`, !line.canChange)}
    </div>`;
  return `<div class="automation-ai-price" ${AI_AUTOMATION_PRICE_ATTR}="${e(line.dish_id)}">
      <p class="automation-ai-panel-title">Prices</p>
      ${head}${buttons}
      ${price.error !== undefined ? `<p class="automation-ai-note automation-ai-note--error" role="alert">${e(price.error)}</p>` : ''}
      ${form !== undefined ? formMarkup(line, form) : ''}
      ${largestMarkup(line)}
    </div>`;
};
