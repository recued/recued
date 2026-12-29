import { PURSUIT_DAY_WORDS, PURSUIT_DAYS, PURSUIT_HOW_OFTEN_CHOICES, PURSUIT_OFF, PURSUIT_RHYTHMS, readBodyGoal,
  type Asset, type AssetPatch, type PursuitHowOftenChoice, type PursuitRhythm } from '@recued/contracts';
import { assetFieldName, nameInSentence } from './reading-words.js';
import { yoursChoice, yoursInput, yoursNode } from './yours-view.js';
import { yoursFieldError } from './yours-field-errors.js';
import { mountShortPursuitHint } from './pursuit-short.js';
import { PURSUIT_HOW_OFTEN_WORDS, PURSUIT_PLACE_MAX, PURSUIT_RHYTHM_WORDS,
  PursuitFieldError, pursuitDaysHint, pursuitDraft, pursuitPartChoices, pursuitPatch, type PursuitDraft } from './pursuits.js';

/** The full name of each day, as a box's label reads to a screen reader. */
const DAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' } as const;

/** One native radio group. More holds the last two choices and the rest of the form.
 *  Only the radios belong to the question, so it is not read out for every other field. */
const mountRhythm = (start: HTMLElement, selected: PursuitRhythm, formerDaily: boolean, editing: boolean, changed: () => void) => {
  const group = yoursNode(start, 'div', 'yours-pursuit-rhythm');
  group.setAttribute('role', 'radiogroup');
  const question = yoursNode(group, 'p', '', 'How would you like to go about it?');
  question.id = 'pursuit-rhythm-question';
  group.setAttribute('aria-labelledby', question.id);
  yoursNode(start, 'small', 'yours-muted', 'For this pursuit only. Change it any time, here or by saying so in the evening.');
  const more = yoursNode(start, 'details', 'yours-pursuit-more');
  yoursNode(more, 'summary', '', 'More: a count, a date, exact days, who can see it');
  const extra = yoursNode(more, 'div', 'yours-pursuit-rhythm');
  const choices = PURSUIT_RHYTHMS.map(rhythm => {
    const words = PURSUIT_RHYTHM_WORDS[rhythm];
    const label = yoursNode(rhythm === 'monthly' || rhythm === 'off' ? extra : group, 'label', '');
    const input = yoursNode(label, 'input', '');
    input.type = 'radio'; input.name = 'pursuit-rhythm'; input.value = rhythm;
    input.id = `pursuit-rhythm-${rhythm}`; input.dataset.yoursFocus = input.id;
    input.checked = rhythm === selected; input.addEventListener('input', changed);
    const text = yoursNode(label, 'span', '');
    yoursNode(text, 'strong', '', words.choice);
    const note = yoursNode(text, 'small', '', rhythm === 'slowly' && formerDaily
      ? 'Every fifth day, at least every two weeks, and every day as a date gets close.' : words.expect);
    note.id = `${input.id}-note`; input.setAttribute('aria-label', words.choice); input.setAttribute('aria-describedby', note.id);
    return { input, rhythm };
  });
  group.setAttribute('aria-owns', choices.filter(({ input }) => extra.contains(input)).map(({ input }) => input.id).join(' '));
  more.open = editing || selected === 'monthly' || selected === 'off';
  // Browsers skip hidden radios. Reveal the destination before moving focus across the fold.
  choices.forEach(({ input }, index) => input.addEventListener('keydown', event => {
    if (more.open) return;
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    const next = choices[(index + step + choices.length) % choices.length]!.input;
    if (!extra.contains(next)) return;
    event.preventDefault(); more.open = true; next.focus(); next.click();
  }));
  // A browser may refuse the form before submit. WebKit needs the disclosure laid out
  // before it can focus and report a native error (e.g. an incomplete number or date).
  let revealing = false;
  more.addEventListener('invalid', event => {
    if (more.open && !revealing) return;
    event.preventDefault(); more.open = true;
    if (revealing) return;
    revealing = true;
    start.ownerDocument.defaultView?.requestAnimationFrame(() => {
      revealing = false;
      if (!more.isConnected || !more.open) return;
      const invalid = start.querySelector<HTMLInputElement>('input:invalid');
      invalid?.focus(); invalid?.reportValidity();
    });
  }, true);
  return { fields: yoursNode(more, 'div', 'yours-pursuit-fields'), read: () => choices.find(({ input }) => input.checked)!.rhythm };
};

/** D-342 §3 — the Pursuit form, to add one (no `own`) or edit it. `read` refuses at the field
 * it cannot save, as the other Yours editors do. "Ask me in the evening" is what Close the day
 * (D-343 slice 4) lists in its evening message. 2026-12-05 — Days of week (`days`) only for a
 * server that goes by them (`YoursSnapshot.pursuit_days`): an older one would store them unread. 2026-12-08 (D-342 §47) — How
 * often's Off and Milestone ideas only for one that reads them (`YoursSnapshot.pursuit_off`), for the same reason. 2026-12-11
 * (D-342 §56) — Counts as, a total or a best, only for one that reads it (`YoursSnapshot.pursuit_target_kinds`), or for a
 * pursuit already a best. */
export const mountPursuitEditor = (host: HTMLFormElement, own: Asset | undefined, pursuits: readonly Asset[],
  options: { partOf?: string; parentName?: string; today?: string; changed: () => void; days?: boolean; off?: boolean; kinds?: boolean; rhythms?: boolean; closeDayOn?: boolean }) => {
  const draft = pursuitDraft(own, options.partOf, options); const { changed } = options;
  host.dataset.yoursPursuitEditor = '';
  yoursNode(host, 'p', 'yours-muted', 'Something you are working toward, from a goal for this year to a habit for life. Nothing here sends reminders.');
  const start = yoursNode(host, 'div', draft.rhythm ? 'yours-pursuit-start' : 'yours-pursuit-direction');
  const name = yoursInput(start, 'What you are working toward', 'pursuit-name', draft.name, changed); name.required = true; name.maxLength = 200;
  const question = draft.rhythm ? mountRhythm(start, draft.rhythm, draft.rhythm === 'slowly' && draft.how_often === 'daily', !!own, changed) : undefined;
  const fields = question?.fields ?? host;
  const direction = question ? yoursNode(fields, 'div', 'yours-pursuit-direction') : start;
  const horizon = yoursInput(direction, 'Horizon (optional)', 'pursuit-horizon', draft.horizon, changed);
  yoursNode(direction, 'small', 'yours-muted', 'In your words, such as 2027, by summer 2027 or ongoing. Leave it empty for a habit.');
  const area = (parent: HTMLElement, title: string, key: string, value: string) => {
    const label = yoursNode(parent, 'label', '', title); const entry = yoursNode(label, 'textarea', '');
    entry.name = key; entry.value = value; entry.dataset.yoursFocus = key; entry.setAttribute('aria-label', title); entry.addEventListener('input', changed);
    return entry;
  };
  const why = area(direction, 'Why (optional)', 'pursuit-why', draft.why);
  // 2026-12-08 (D-342 §48; the owner: "if the activity is horse back riding in user's own mansion stable with forest, that two
  //   hour gap is fillable") — where they do it, kept as a thing's place, which every server with pursuits gives the morning.
  const placeField = yoursInput(direction, 'Where you do it (optional)', 'pursuit-place', draft.place, changed);
  placeField.maxLength = PURSUIT_PLACE_MAX;
  yoursNode(direction, 'small', 'yours-muted', 'Such as at home, or a riding school 40 minutes away: your morning suggestions can then allow for the way there.');
  const update = yoursNode(fields, 'div', 'yours-pursuit-update');
  const where = area(update, 'Where I am (optional)', 'pursuit-where', draft.where_i_am);
  yoursNode(update, 'small', 'yours-muted', 'Where you are with it now, such as “Ran 15 km on 6 November 2026”. A new note replaces the last one.');
  const count = yoursNode(update, 'div', 'yours-pursuit-count');
  const row = yoursNode(count, 'div', 'yours-pursuit-progress');
  const progress = yoursInput(row, 'Progress (optional)', 'pursuit-progress', draft.progress, changed, 'number'); progress.step = 'any';
  const unit = yoursInput(row, 'Counted in', 'pursuit-unit', draft.unit, changed);
  const counted = yoursNode(count, 'small', 'yours-muted', 'A number and what it counts, such as 12 books. Each update is kept with its time.');
  // 2026-12-02 — the number it works toward, in the same unit ("12 of 21.1 km").
  const towardRow = yoursNode(count, 'div', 'yours-pursuit-progress');
  const toward = yoursInput(towardRow, 'Working toward (optional)', 'pursuit-toward', draft.target, changed);
  toward.inputMode = 'decimal';
  const towardNote = yoursNode(count, 'small', 'yours-muted', 'The number you are working toward, in the same unit, such as 21.1.');
  // 2026-12-11 (D-342 §56; the owner: "so now we have two patterns: total, best?") — whether that number adds up over
  //   time or is one best effort, which way it goes read from where the progress started.
  const kindRow = options.kinds === true || draft.target_kind === 'best' ? yoursNode(count, 'div', 'yours-pursuit-progress') : undefined;
  const kind = kindRow ? yoursChoice(kindRow, 'Counts as', 'pursuit-target-kind', [['total', 'A total: it adds up, such as hours or books'],
    ['best', 'A best: one effort, such as the longest run or the fastest time']], draft.target_kind, changed) : undefined;
  // D-339 slice 15 — a goal on a Body takes its progress from the Body's reading, so there is none to type.
  const goal = own ? readBodyGoal(own.settings) : undefined;
  if (goal) {
    row.hidden = true; counted.hidden = true; towardRow.hidden = true; towardNote.hidden = true; if (kindRow) kindRow.hidden = true;
    yoursNode(count, 'small', 'yours-muted', `Its progress is the Body's ${nameInSentence(assetFieldName(goal.reading))}, so there is none to type. `
      + 'Change its number with Change goal.').dataset.yoursPursuitGoalNote = '';
  }
  const target = yoursInput(update, 'Target date (optional)', 'pursuit-target', draft.target_on, changed, 'date');
  if (options.today) mountShortPursuitHint(target, options.today);
  const settings = yoursNode(fields, 'div', 'yours-pursuit-settings');
  const partOf = yoursChoice(settings, 'Part of (optional)', 'pursuit-part-of', pursuitPartChoices(own, pursuits, options.parentName), draft.part_of, changed);
  const preferences = yoursNode(settings, 'div', 'yours-pursuit-preferences');
  const privacy = yoursInput(preferences, 'Private', 'pursuit-private', '', changed, 'checkbox'); privacy.checked = draft.private;
  yoursNode(preferences, 'small', 'yours-muted', 'A message that mentions it calls it only “a reminder in Yours”.');
  // 2026-11-30 — How often Recued brings it up, and what to expect of each choice.
  // 2026-12-08 (D-342 §47) — and Off, for a server that reads it, or for a pursuit already Off.
  const howOftenChoices = PURSUIT_HOW_OFTEN_CHOICES.filter((value) => value !== PURSUIT_OFF || options.off === true || draft.how_often === PURSUIT_OFF);
  const howOften = options.rhythms ? undefined : yoursChoice(preferences, 'How often', 'pursuit-how-often',
    howOftenChoices.map((value): [string, string] => [value, PURSUIT_HOW_OFTEN_WORDS[value].choice]), draft.how_often, changed);
  const howOftenValue = (): PursuitHowOftenChoice => howOftenChoices.find(choice => choice === howOften?.value) ?? draft.how_often;
  if (howOften) {
    const whatToExpect = yoursNode(preferences, 'small', 'yours-muted', PURSUIT_HOW_OFTEN_WORDS[draft.how_often].expect);
    whatToExpect.dataset.yoursPursuitHowOften = '';
    howOften.addEventListener('change', () => { whatToExpect.textContent = PURSUIT_HOW_OFTEN_WORDS[howOftenValue()].expect; });
  }
  // 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat?") — the days of the week it
  //   comes up on, a box each, every day ticked when none are set.
  //   Not drawn at all for an older server: a hidden box would still be read, and a `display` rule beats `hidden`.
  const daysField = options.days === true ? yoursNode(preferences, 'fieldset', 'yours-pursuit-days') : undefined;
  if (daysField) yoursNode(daysField, 'legend', '', 'Days of week');
  const dayBoxes = !daysField ? [] : PURSUIT_DAYS.map((day) => {
    const box = yoursInput(daysField, PURSUIT_DAY_WORDS[day], `pursuit-day-${day}`, day, changed, 'checkbox');
    box.setAttribute('aria-label', DAY_NAMES[day]); box.checked = draft.days.includes(day);
    return box;
  });
  if (daysField) yoursNode(daysField, 'small', 'yours-muted', pursuitDaysHint(options.rhythms));
  const evening = yoursInput(preferences, 'Ask me in the evening', 'pursuit-evening', '', changed, 'checkbox'); evening.checked = draft.evening;
  yoursNode(preferences, 'small', 'yours-muted', 'Close the day lists it in its evening message, so you can say how it went.');
  // 2026-12-08 (D-342 §47; the owner: "as long as user is able to take it off") — whether the morning may suggest a
  //   milestone for it, only for a server that reads it.
  const ideas = options.off === true ? yoursInput(preferences, 'Milestone ideas', 'pursuit-milestone-ideas', '', changed, 'checkbox') : undefined;
  if (ideas) {
    ideas.checked = draft.milestone_ideas;
    // 2026-12-16 (D-342 §84 slice 3) — when, as the server's `milestoneDue` has it. 2026-12-24 (§101) — the next a season
    //   after the last, taken or not: was "only once you set or take one".
    yoursNode(preferences, 'small', 'yours-muted', 'After a few weeks of sessions, your morning suggestions can offer a milestone to look into, such as an '
      + 'exam by a date. None comes while a milestone is on its path, and the next comes at least three months after the last. Untick it for none.');
  }
  const household = yoursInput(preferences, 'Shared with your household', 'pursuit-household', '', changed, 'checkbox'); household.checked = draft.household;
  const doc = host.ownerDocument;
  const view = doc.defaultView;
  const scroller = host.closest<HTMLElement>('[data-recued-webclient-content]');
  if (view && scroller) {
    host.addEventListener('focusin', event => {
      const control = event.target;
      if (!(control instanceof view.HTMLElement) || !control.matches('input,select,textarea')) return;
      // Native focus scroll uses the viewport edge even when the desktop footer covers it.
      view.requestAnimationFrame(() => {
        if (doc.activeElement !== control || view.getComputedStyle(update).display !== 'grid') return;
        const footer = host.querySelector('[data-yours-editor-actions]');
        if (!footer) return;
        const overlap = control.getBoundingClientRect().bottom + 8 - footer.getBoundingClientRect().top;
        if (overlap > 0) scroller.scrollTop += overlap;
      });
    });
  }
  const controls: Record<keyof PursuitDraft, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement> = {
    name, horizon, why, where_i_am: where, progress, unit, target_on: target, target: toward, target_kind: kind ?? toward, part_of: partOf, private: privacy, household, evening,
    how_often: howOften ?? name, rhythm: name, days: dayBoxes[0] ?? name, milestone_ideas: ideas ?? name, place: placeField };
  return { refuseProgress: (message: string) => yoursFieldError(progress, message), read(now: number): AssetPatch {
    const value: PursuitDraft = { name: name.value, horizon: horizon.value, why: why.value, where_i_am: where.value, progress: progress.value,
      unit: unit.value, target_on: target.value, target: toward.value, target_kind: !kind ? draft.target_kind : kind.value === 'best' ? 'best' : 'total',
      part_of: partOf.value, private: privacy.checked, household: household.checked,
      evening: evening.checked, how_often: howOftenValue(), ...(question ? { rhythm: question.read() } : {}),
      // Unoffered, they stay as saved, so a save sends none.
      days: daysField ? PURSUIT_DAYS.filter((_, i) => dayBoxes[i]!.checked) : draft.days,
      milestone_ideas: ideas ? ideas.checked : draft.milestone_ideas, place: placeField.value };
    try { return pursuitPatch(value, own, now); }
    catch (error) { if (error instanceof PursuitFieldError) yoursFieldError(controls[error.field], error.message); throw error; }
  } };
};
