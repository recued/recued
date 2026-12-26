/** D-410 slice 12e, its first part — a tenant's request as an AI automation's case (§7.5, §12 slice 12e; ruling 32).
 *
 *  A playbook of its own, `tenant_request`, which a case of an automation that takes tenants' requests
 *  (`DishAiAutomation.tenant_requests`) takes when its sender is a tenant on a live contract in Rental Book, found by
 *  their email once the sender's check passed, whatever its triage said (ruling 32's "Sender is a tenant"). Its case asks
 *  what is wrong, where, since when and when someone can get in, then hands the repair to the owner, naming the
 *  contractor the owner gave for its kind (ruling 32's "Tell the owner"). Its third part (ruling 34) asks the owner, each
 *  time, before Recued's own email asks that contractor for a day, and keeps the day they give
 *  (`ai-automation-tenant-contractor.ts`). The contractors are this module's setting, kept in the automation's own
 *  settings (ruling 32's "Automation settings"), so neither contacts nor Rental Book change. Nothing here reads Rental
 *  Book: the server finds the tenant and their contract (part 2). */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/u;

/** A Rental Book contract's id as a case keeps it: text, at most 256 characters, no control character. */
export const isTenantContractId = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && value.length <= 256 && !CONTROL.test(value);

// ────────────────────────────────────────────────────────────────
// The repair: what the case asks for, and its kind
// ────────────────────────────────────────────────────────────────

/** What the case asks of a repair (ruling 32's "Tell the owner"), each a reading of the tenant's email, in the order the
 *  case asks for them and its notice says them: what is wrong, where, since when, and when someone can get in. */
export const TENANT_REPAIR_DETAILS = ['repair', 'repair_where', 'repair_since', 'repair_access'] as const;
export type TenantRepairDetail = typeof TENANT_REPAIR_DETAILS[number];
export const isTenantRepairDetail = (value: unknown): value is TenantRepairDetail =>
  (TENANT_REPAIR_DETAILS as readonly unknown[]).includes(value);

/** The owner's words for each detail, as a case's header labels it and a repair's notice says it. */
export const TENANT_REPAIR_DETAIL_WORDS: Readonly<Record<TenantRepairDetail, string>> = {
  repair: 'what is wrong', repair_where: 'where', repair_since: 'since when', repair_access: 'when someone can get in',
};

/** The details not read yet, in their order: what the case's turn asks the tenant for. */
export const tenantRepairMissing = (read: readonly TenantRepairDetail[] | undefined): TenantRepairDetail[] =>
  TENANT_REPAIR_DETAILS.filter((name) => read?.includes(name) !== true);

/** D-410 slice 12e, its fifth part — what a tenant's email adds to their request's readings, which otherwise fold by
 *  arrival, the newest kept: a detail of the repair the request already holds keeps its first reading, so an email
 *  answering what the case asked fills only what is still missing. Its other readings (the repair's kind, whether the
 *  home can go without it, the tenant saying it is done) are the newest, as every case's are. Driven live, a follow-up
 *  saying since when and how to get in was read as the repair again in fewer words ("tap", where the first email said
 *  "tap will not turn off properly and drips"), and the contractor's email said only that: "tap" or "Bathroom tap" in
 *  each of three runs. A request done and reported again is read afresh, every reading its own (its server's
 *  `refreshVariables`). Its seventh part — an email in which the tenant corrects what they said (`repair_corrects`)
 *  replaces each detail it reads, when it passed its sender check (`checked`): a detail kept here is what the
 *  contractor's email says, so mail that may not be theirs replaces none (it still fills one missing, shown and counting
 *  for nothing, §3.3). */
export const tenantRepairReadingsKept = (
  read: Readonly<Record<string, string | boolean>>, held: Readonly<Record<string, string | boolean>>, checked: boolean,
): Record<string, string | boolean> => Object.fromEntries(Object.entries(read).filter(([name]) => {
  if (!isTenantRepairDetail(name)) return true;
  if (checked && read.repair_corrects === true) return true;
  const had = held[name];
  return !(typeof had === 'string' && had.trim() !== '');
}));

/** "where, since when and when someone can get in". */
const andList = (words: readonly string[]): string =>
  words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)!}`;

/** The kinds of repair the owner names a contractor for, one each, as the pass reads a repair's kind. */
export const TENANT_REPAIR_KINDS = [
  'plumbing', 'electrical', 'heating', 'gas', 'locks', 'appliances', 'pests', 'other',
] as const;
export type TenantRepairKind = typeof TENANT_REPAIR_KINDS[number];
export const isTenantRepairKind = (value: unknown): value is TenantRepairKind =>
  (TENANT_REPAIR_KINDS as readonly unknown[]).includes(value);

/** The owner's words for each kind, as a repair's notice names its contractor ("Your contractor for plumbing: …"). */
export const TENANT_REPAIR_KIND_WORDS: Readonly<Record<TenantRepairKind, string>> = {
  plumbing: 'plumbing', electrical: 'electrics', heating: 'heating and hot water', gas: 'gas', locks: 'locks and keys',
  appliances: 'appliances', pests: 'pests', other: 'other repairs',
};

/** The kind a pass read a repair as: one of the kinds, whatever its case; one it named otherwise is `other`; none read,
 *  none. */
export const tenantRepairKindOf = (value: unknown): TenantRepairKind | undefined => {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const kind = value.trim().toLowerCase();
  return isTenantRepairKind(kind) ? kind : 'other';
};

// ────────────────────────────────────────────────────────────────
// The owner's contractors (ruling 32's "Automation settings")
// ────────────────────────────────────────────────────────────────

/** The most characters of a contractor's name, of their phone number, and of their email address. */
export const TENANT_CONTRACTOR_NAME_MAX = 80;
export const TENANT_CONTRACTOR_PHONE_MAX = 40;
export const TENANT_CONTRACTOR_EMAIL_MAX = 254;

/** A contractor the owner names for a kind of repair: who they are, and how the owner reaches them. A repair's notice
 *  names them, for the owner to call or write to (ruling 32's "Tell the owner"); one with an email address Recued asks
 *  for a day, the owner approving each email (ruling 34). */
export interface AiAutomationContractor {
  readonly name: string;
  readonly phone?: string;
  readonly email?: string;
}

/** D-410 slice 12e — an automation's tenants' requests (ruling 32): the setting makes the automation take them, and
 *  holds the owner's contractors, one per kind of repair. Absent: it takes none, and a tenant's email is a case like any
 *  other's. */
export interface AiAutomationTenantRequestsSetting {
  /** Each kind's contractor, in the kinds' order. Absent: none named, and a repair's notice names nobody. */
  readonly contractors?: Readonly<Partial<Record<TenantRepairKind, AiAutomationContractor>>>;
  /** D-410 slice 12e, its fourth part — rent chased (ruling 34). Absent: no rent is chased. */
  readonly rent?: AiAutomationTenantRentSetting;
}

/** D-410 slice 12e, its fourth part — the latest day of the month rent can fall due on: one every month has, so the day
 *  never moves (*recommended*). */
export const TENANT_RENT_DUE_DAY_MAX = 28;
/** The day rent falls due on when the owner sets none (ruling 34's "One day you set": the 1st). */
export const TENANT_RENT_DUE_DAY_DEFAULT = 1;

/** D-410 slice 12e, its fourth part — an automation chasing the rent its tenants' statements show owing (ruling 34's
 *  "Yes, asking me first" and "One day you set"): one day of the month for every tenancy, since Rental Book keeps none;
 *  the owner's currency, when it is not the one Rental Book keeps; and the mailbox its reminders go from, as an invoice's
 *  do (`reminds_invoices`). */
export interface AiAutomationTenantRentSetting {
  /** The mailbox the reminders go from, by its slug: one the automation reads, so a tenant's reply to one is read. */
  readonly from: string;
  /** The day of the month rent falls due, 1 to `TENANT_RENT_DUE_DAY_MAX`. Absent: the 1st. */
  readonly due_day?: number;
  /** The owner's currency, by its code (`GBP`): every amount a reminder says is in it. Absent (2026-12-24): the one
   *  Rental Book keeps, said there once for the whole pack (`aiAutomationRentCurrencyOf`). */
  readonly currency?: string;
}

/** The day of the month a setting's rent falls due. */
export const tenantRentDueDayOf = (rent: Pick<AiAutomationTenantRentSetting, 'due_day'>): number =>
  rent.due_day ?? TENANT_RENT_DUE_DAY_DEFAULT;

/** A mailbox's slug, as `reminds_invoices.from` takes one (`ai-automation.ts`). */
const MAILBOX_SLUG = /^[a-z0-9][a-z0-9._-]{0,127}$/iu;

/** The rent setting from a caller, closed: its mailbox, its day and its currency. */
const rentOf = (value: unknown): AiAutomationTenantRentSetting | string => {
  if (!isRecord(value)) return 'tenant_requests.rent must be an object: the mailbox its reminders go from';
  const unknown = Object.keys(value).find((key) => !['from', 'due_day', 'currency'].includes(key));
  if (unknown !== undefined) return `tenant_requests.rent does not take ${unknown}`;
  if (typeof value.from !== 'string' || !MAILBOX_SLUG.test(value.from.trim())) return 'tenant_requests.rent.from must name a mailbox';
  if (value.due_day !== undefined && (typeof value.due_day !== 'number' || !Number.isSafeInteger(value.due_day)
    || value.due_day < 1 || value.due_day > TENANT_RENT_DUE_DAY_MAX)) {
    return `tenant_requests.rent.due_day is a day of the month, 1 to ${String(TENANT_RENT_DUE_DAY_MAX)}`;
  }
  // Left blank: Rental Book's.
  const currency = typeof value.currency === 'string' ? value.currency.trim().toUpperCase() : value.currency;
  if (currency !== undefined && currency !== '' && (typeof currency !== 'string' || !isTenantRentCurrency(currency))) {
    return 'tenant_requests.rent.currency is a currency\'s three-letter code, such as GBP';
  }
  return {
    from: value.from.trim(),
    ...(currency !== undefined && currency !== '' ? { currency } : {}),
    ...(value.due_day !== undefined && value.due_day !== TENANT_RENT_DUE_DAY_DEFAULT ? { due_day: value.due_day as number } : {}),
  };
};

const PHONE = /^[+0-9 ().-]+$/u;
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>".]+$/u;

/** D-410 slice 12e, its fifth part — each field of a contractor as the setting keeps it, read trimmed, for its form as
 *  for a caller: a name, 1 to `TENANT_CONTRACTOR_NAME_MAX` characters; a phone number, digits, spaces and + ( ) - ., at
 *  least 3 digits; one email address, whatever its letters' case. */
export const isTenantContractorName = (value: string): boolean => {
  const name = value.trim();
  return name !== '' && name.length <= TENANT_CONTRACTOR_NAME_MAX && !CONTROL.test(name);
};
export const isTenantContractorPhone = (value: string): boolean => {
  const phone = value.trim();
  return phone.length <= TENANT_CONTRACTOR_PHONE_MAX && PHONE.test(phone) && (phone.match(/[0-9]/gu)?.length ?? 0) >= 3;
};
export const isTenantContractorEmail = (value: string): boolean => {
  const email = value.trim().toLowerCase();
  return email.length <= TENANT_CONTRACTOR_EMAIL_MAX && EMAIL.test(email);
};
/** …and rent's currency: a currency's three-letter code, whatever its letters' case. */
export const isTenantRentCurrency = (value: string): boolean => /^[A-Z]{3}$/u.test(value.trim().toUpperCase());

/** One contractor from a caller, closed: a name, and a phone number and an email address, each or neither. */
const contractorOf = (kind: TenantRepairKind, value: unknown): AiAutomationContractor | string => {
  const at = `tenant_requests.contractors.${kind}`;
  if (!isRecord(value)) return `${at} must be an object`;
  const unknown = Object.keys(value).find((key) => !['name', 'phone', 'email'].includes(key));
  if (unknown !== undefined) return `${at} does not take ${unknown}`;
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!isTenantContractorName(name)) {
    return `${at}.name is the contractor's name, 1 to ${String(TENANT_CONTRACTOR_NAME_MAX)} characters`;
  }
  const out: { name: string; phone?: string; email?: string } = { name };
  if (value.phone !== undefined) {
    const phone = typeof value.phone === 'string' ? value.phone.trim() : '';
    if (!isTenantContractorPhone(phone)) {
      return `${at}.phone is a phone number: digits, spaces and + ( ) - ., at most ${String(TENANT_CONTRACTOR_PHONE_MAX)}`
        + ' characters';
    }
    out.phone = phone;
  }
  if (value.email !== undefined) {
    const email = typeof value.email === 'string' ? value.email.trim().toLowerCase() : '';
    if (!isTenantContractorEmail(email)) return `${at}.email is one email address`;
    out.email = email;
  }
  return out;
};

/** The setting from a caller, closed: its contractors, each kind's or none, or left out; and its rent, or none. */
export const parseAiAutomationTenantRequestsSetting = (
  value: unknown,
): { readonly setting: AiAutomationTenantRequestsSetting } | { readonly error: string } => {
  if (!isRecord(value)) return { error: 'tenant_requests must be an object' };
  const unknown = Object.keys(value).find((key) => key !== 'contractors' && key !== 'rent');
  if (unknown !== undefined) return { error: `tenant_requests does not take ${unknown}` };
  const rent = value.rent === undefined ? undefined : rentOf(value.rent);
  if (typeof rent === 'string') return { error: rent };
  const withRent = (setting: AiAutomationTenantRequestsSetting): { readonly setting: AiAutomationTenantRequestsSetting } =>
    ({ setting: rent !== undefined ? { ...setting, rent } : setting });
  if (value.contractors === undefined) return withRent({});
  if (!isRecord(value.contractors)) {
    return { error: 'tenant_requests.contractors must be an object: a contractor for each kind of repair' };
  }
  const named: Partial<Record<TenantRepairKind, AiAutomationContractor>> = {};
  for (const [kind, raw] of Object.entries(value.contractors)) {
    if (!isTenantRepairKind(kind)) {
      return { error: `tenant_requests.contractors takes a contractor for ${TENANT_REPAIR_KINDS.join(', ')}` };
    }
    const contractor = contractorOf(kind, raw);
    if (typeof contractor === 'string') return { error: contractor };
    named[kind] = contractor;
  }
  // In the kinds' order, as their settings list them.
  const contractors = Object.fromEntries(TENANT_REPAIR_KINDS.flatMap((kind) => {
    const contractor = named[kind];
    return contractor === undefined ? [] : [[kind, contractor] as const];
  })) as Partial<Record<TenantRepairKind, AiAutomationContractor>>;
  return withRent(Object.keys(contractors).length > 0 ? { contractors } : {});
};

/** The contractor the owner named for a repair's kind, as its pass read the kind: none when no kind was read, or the
 *  owner named nobody for it. */
export const aiAutomationTenantContractorFor = (
  setting: AiAutomationTenantRequestsSetting | undefined, kind: unknown,
): { readonly kind: TenantRepairKind; readonly contractor: AiAutomationContractor } | undefined => {
  const of = tenantRepairKindOf(kind);
  const contractor = of === undefined ? undefined : setting?.contractors?.[of];
  return of === undefined || contractor === undefined ? undefined : { kind: of, contractor };
};

// ────────────────────────────────────────────────────────────────
// What the owner sees (its fifth part)
// ────────────────────────────────────────────────────────────────

/** A day of the month as the owner says it: "1st", "22nd". */
export const tenantRentDayWords = (day: number): string => {
  const tens = day % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : day % 10 === 1 ? 'st' : day % 10 === 2 ? 'nd' : day % 10 === 3 ? 'rd' : 'th';
  return `${String(day)}${suffix}`;
};

/** D-410 slice 12e, its fifth part — the setting in the owner's words, as its form and What it does say it. */
export const AI_AUTOMATION_TENANT_WORDS = {
  setting: 'Take tenants\' requests',
  /** The setting's note on its page, naming both states (off, as a dish starts). */
  setting_note: 'On, an email from a tenant on a live Rental Book contract becomes their request: it asks them for what is'
    + ' missing of a repair, then gives you the repair, naming your contractor for its kind, and asks you before it emails'
    + ' that contractor for a day. Off, as it starts, a tenant\'s email is a case like any other\'s.',
  does: 'It takes tenants\' requests: an email from a tenant on a live Rental Book contract becomes their request. It asks'
    + ' them for what is missing of a repair, then gives you the repair, naming your contractor for its kind, and asks you'
    + ' each time before it emails that contractor for a day, which it then tells the tenant. A request is done when the'
    + ' tenant or you say so.',
  /** What it does once rent is chased, by the day it falls due. */
  rent_does: (due_day: number): string => `It chases rent due on the ${tenantRentDayWords(due_day)} of each month: 7 and 14`
    + ' days after, when a tenant\'s statement in Rental Book shows rent owing, it asks you before each reminder. A tenant'
    + ' who says they paid, asks for time or disputes it is yours, and Recued records no payment.',
  /** …and when Rental Book is not installed: nothing finds a tenant. */
  no_rental_book: 'Rental Book is not installed, so no email is found to be a tenant\'s, and no rent is chased.',
} as const;

/** D-410 slice 12e, its fifth part — Rental Book as the setting finds it: its records readable (`installed`); not
 *  installed, or uninstalled with its records kept (`not_installed`), so no email is a tenant's and no rent is chased; or
 *  not readable now, its records moving (`not_ready`). */
export const RENTAL_BOOK_STATES = ['installed', 'not_installed', 'not_ready'] as const;
export type RentalBookState = typeof RENTAL_BOOK_STATES[number];

/** `ai_automation.tenant_requests.offers` — what an automation's tenants' setting offers, for its form. */
export interface AiAutomationTenantRequestsOffersRequest {
  readonly automation_id: string;
}

export interface AiAutomationTenantRequestsOffers {
  readonly rental_book: RentalBookState;
  /** The mailboxes its rent reminders may go from, as an invoice's may (`aiAutomationReminderMailboxHold`): each it reads,
   *  held by the check a reminder makes before it goes, then the one its setting names when it is not among them. */
  readonly mailboxes: readonly import('./ai-automation-invoice.js').AiAutomationReminderMailbox[];
  /** The automation that chases rent, when it is another: only the first switched on with a model and rent on does, so
   *  this one reminds nobody while that one does. */
  readonly rent_chased_by?: string;
}

/** `ai_automation.case.done` — the owner says a tenant's request is done (ruling 32): it closes, and an email to its
 *  contractor or its day's notice to the tenant, still waiting for the owner, is withdrawn, as when the tenant says so. */
export interface AiAutomationTenantRequestDoneResult {
  readonly case: import('./ai-automation-playbook.js').AiAutomationCaseView;
}

// ────────────────────────────────────────────────────────────────
// The repair's notice (ruling 32's "Tell the owner")
// ────────────────────────────────────────────────────────────────

/** The title of a repair's notice. */
export const AI_AUTOMATION_TENANT_REPAIR_NOTICE_TITLE = 'AI automation: a repair to arrange';

/** What a repair is told by, to the owner: its case's title, what was read of it, and whose home it is. */
export interface AiAutomationTenantRepairTold {
  /** The case's title, as every case notice names it. */
  readonly title: string;
  /** What the case's pass has read, folded by arrival. */
  readonly variables: Readonly<Record<string, string | boolean>>;
  readonly setting?: AiAutomationTenantRequestsSetting;
  /** The tenant's name, and their unit's, as Rental Book holds them. */
  readonly tenant?: string;
  readonly unit?: string;
}

const repairTextOf = (value: unknown): string | undefined => {
  const text = typeof value === 'string' ? value.trim().replace(/[\s.]+$/u, '') : '';
  return text === '' ? undefined : text;
};

/** "“Tap” is a repair to arrange, for Sam Lee in Flat 2: the kitchen tap leaks." */
const repairLine = (input: AiAutomationTenantRepairTold): string => {
  const tenant = repairTextOf(input.tenant);
  const unit = repairTextOf(input.unit);
  const who = tenant !== undefined && unit !== undefined ? `, for ${tenant} in ${unit}`
    : tenant !== undefined ? `, for ${tenant}` : unit !== undefined ? `, in ${unit}` : '';
  const repair = repairTextOf(input.variables.repair);
  return `“${input.title}” is a repair to arrange${who}${repair !== undefined ? `: ${repair}` : ''}.`;
};

/** What the tenant has not said yet, and whether the home cannot go without it. */
const repairOpenLines = (input: AiAutomationTenantRepairTold): string[] => {
  const missing = TENANT_REPAIR_DETAILS.filter((name) => repairTextOf(input.variables[name]) === undefined);
  return [
    ...(missing.length > 0 ? [`Not said yet: ${andList(missing.map((name) => TENANT_REPAIR_DETAIL_WORDS[name]))}.`] : []),
    ...(input.variables.essential === true ? ['The home cannot go without it.'] : []),
  ];
};

/** 2026-12-24 — what the question about a repair's contractor opens with: the repair itself, so it is told once. The
 *  email under it says where, since when and when someone can get in; the contractor's phone is for an owner who would
 *  rather call. Before, a dripping tap sent the owner a notice and this question in the same second. `again` (2026-12-25):
 *  the tenant wrote before the owner answered, and it changed the email: it says so first, and whether they corrected
 *  what they had said, so no notice says it beside the question. */
export const aiAutomationTenantRepairAskLead = (input: AiAutomationTenantRepairTold & {
  readonly again?: 'corrected' | 'wrote';
}): string => {
  const named = aiAutomationTenantContractorFor(input.setting, input.variables.repair_kind);
  return [
    ...(input.again !== undefined ? [`${repairTextOf(input.tenant) ?? 'The tenant'} ${input.again === 'corrected'
      ? 'corrected what they said' : 'wrote again'}. The email below has changed, so Recued asks you again.`] : []),
    repairLine(input), ...repairOpenLines(input),
    ...(named?.contractor.phone !== undefined
      ? [`Your contractor for ${TENANT_REPAIR_KIND_WORDS[named.kind]}: ${named.contractor.name}, ${named.contractor.phone}.`] : []),
    'The automation keeps answering the tenant.',
  ].join('\n');
};

/** One notice handing a repair to the owner (ruling 32's "Tell the owner"), in their words: what is wrong and for whom,
 *  each detail read, what the tenant has not said yet, whether the home cannot go without it, and the contractor named
 *  for its kind. "“Tap” is a repair to arrange, for Sam Lee in Flat 2: the kitchen tap leaks. / Where: the kitchen.
 *  Since when: Monday. / Not said yet: when someone can get in. / Your contractor for plumbing: Joe's Plumbing, 020 7946
 *  0000." The case is not handed over: its automation keeps answering the tenant, as a lead's does (§7.3). The tenant
 *  and the unit are Rental Book's, read by the server (part 2). Not sent when Recued asks about its contractor's email,
 *  whose question tells it (`aiAutomationTenantRepairAskLead`), unless the case is Critical. */
export const aiAutomationTenantRepairNotice = (input: AiAutomationTenantRepairTold & {
  /** D-410 slice 12e, its third part — asking the contractor by email (ruling 34): the owner is asked first, or why
   *  Recued did not offer to. Absent: no contractor with an email address is named for its kind, and the notice says
   *  only who they are, as before. */
  readonly contractor_email?: 'asked' | { readonly not_offered: string };
}): { readonly title: string; readonly text: string } => {
  const lines = [repairLine(input)];
  const details = TENANT_REPAIR_DETAILS.filter((name) => name !== 'repair').flatMap((name) => {
    const value = repairTextOf(input.variables[name]);
    const words = TENANT_REPAIR_DETAIL_WORDS[name];
    return value === undefined ? [] : [`${words.charAt(0).toUpperCase()}${words.slice(1)}: ${value}.`];
  });
  if (details.length > 0) lines.push(details.join(' '));
  lines.push(...repairOpenLines(input));
  const named = aiAutomationTenantContractorFor(input.setting, input.variables.repair_kind);
  if (named !== undefined) {
    const reach = [named.contractor.phone, named.contractor.email].filter((each): each is string => each !== undefined);
    lines.push(`Your contractor for ${TENANT_REPAIR_KIND_WORDS[named.kind]}: ${named.contractor.name}`
      + `${reach.length > 0 ? `, ${reach.join(', ')}` : ''}.`);
    const asking = input.contractor_email;
    if (asking === 'asked') lines.push('Recued asks you before it emails them for a day.');
    else if (asking !== undefined) lines.push(`Recued did not offer to email them: ${asking.not_offered}.`);
  }
  lines.push('The automation keeps answering the tenant from your notes; take the case over to answer it yourself.');
  return { title: AI_AUTOMATION_TENANT_REPAIR_NOTICE_TITLE, text: lines.join('\n') };
};

// ────────────────────────────────────────────────────────────────
// The contractor's visit (ruling 34)
// ────────────────────────────────────────────────────────────────

/** D-410 slice 12e, its third part — the day a contractor gave for a repair's visit (ruling 34), as its case keeps it: a
 *  day on the calendar (`YYYY-MM-DD`), and the time they gave on it, one (`HH:MM`) or a window (`HH:MM-HH:MM`), on a
 *  24-hour clock where the owner is. */
export interface TenantVisit {
  readonly date: string;
  readonly time?: string;
}

const VISIT_DAY = /^(\d{4})-(\d{2})-(\d{2})$/u;
const VISIT_TIME = /^(\d{1,2}):(\d{2})(?:\s*-\s*(\d{1,2}):(\d{2}))?$/u;

/** Whether a value is a day on the calendar, as `YYYY-MM-DD`. */
export const isTenantVisitDay = (value: unknown): value is string => {
  const match = typeof value === 'string' ? VISIT_DAY.exec(value) : null;
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day;
};

/** A visit's time as a case keeps it (`09:00`, or `09:00-11:00`), from one written with or without its leading zeros;
 *  undefined for anything else, a window that does not end after it starts included. */
export const tenantVisitTimeOf = (value: unknown): string | undefined => {
  const match = typeof value === 'string' ? VISIT_TIME.exec(value.trim()) : null;
  if (match === null) return undefined;
  const at = (hours: string, minutes: string): string | undefined =>
    Number(hours) <= 23 && Number(minutes) <= 59 ? `${hours.padStart(2, '0')}:${minutes}` : undefined;
  const from = at(match[1]!, match[2]!);
  if (from === undefined) return undefined;
  if (match[3] === undefined) return from;
  const to = at(match[3], match[4]!);
  return to !== undefined && to > from ? `${from}-${to}` : undefined;
};

/** A visit as a case keeps it, closed: its day, and its time only when it is one; undefined for anything else. */
export const tenantVisitOf = (value: unknown): TenantVisit | undefined => {
  if (!isRecord(value) || !isTenantVisitDay(value.date)) return undefined;
  const time = tenantVisitTimeOf(value.time);
  return { date: value.date, ...(time !== undefined && time === value.time ? { time } : {}) };
};

/** Whether two visits are the same day and time. */
export const sameTenantVisit = (one: TenantVisit | undefined, other: TenantVisit | undefined): boolean =>
  one !== undefined && other !== undefined && one.date === other.date && one.time === other.time;
