/** D-410 slice 12e, its second part — a tenant's request at work (§7.5, §12 slice 12e; ruling 32): the tenant found from
 *  their email among Rental Book's tenants, and their tenancy as their case reads it, from the owner's records
 *  (`RENTAL_BOOK_OWNER`), as getting paid reads Invoice Book (`invoiceBookBooks`). Nothing in the pack changes.
 *
 *  - **The tenant.** A sender is a tenant when an email address Rental Book holds for one of its tenants is theirs,
 *    compared as an address (`aiAutomationAddressOf`: whatever its letters' case or display name), with exactly one live
 *    contract: one not ended (its status), whose end date, if it has one, is not past today in the owner's zone. With
 *    several, the server cannot tell which home an email is about, and the case stays as it was placed.
 *  - **Their tenancy.** The contract as it stands now: its days and its rent; its tenant's name and its unit's, with its
 *    building's and its address (part 3: a contractor's email gives it), as the owner named them, for the owner's
 *    notice; and its balance, the rent charged on it less the payments recorded, all time, as the tenant's statement
 *    works it out (`tenant-statement`).
 *  - **Not ready.** A book not installed, or uninstalled with its records kept, has no tenants and no tenancies; one that
 *    cannot be read now (its records moving) throws, and the case is worked as it was placed.
 *  - **Rent** (its fourth part, ruling 34). Every live contract, with its tenant's email, for the rent cases the sweep
 *    opens (`live`); and a tenancy's tenant's email, which its reminders go to. ⛔ That email is the reminder's address
 *    alone: no turn is told it (`turnTenantOf` picks its fields), nor any notice.
 *  - **Its currency** (2026-12-24). Rental Book keeps one for the whole pack, no record of its own but a shared one
 *    (`RENTAL_BOOK_CURRENCY_KEY`), which its owner sets with its workflow "Set the currency". A tenancy says it, for an
 *    automation whose setting names none.
 *
 *  Spec: D-410 §12 (slice 12e). */
import {
  aiAutomationAddressOf, isTenantContractId, isTenantRentCurrency, recipeBundleSharedKey, type RentalBookState,
} from '@recued/contracts';

import type { RecordsStore } from '../records/store.js';

/** Rental Book's records, as the owner's own reads find them. */
export const RENTAL_BOOK_OWNER = { publisher: 'recued-core', pack_slug: 'rental-book' } as const;

/** The shared record Rental Book keeps its currency in, as its workflows write and read it, by the store's own key: without
 *  the `data.shared.` a recipe writes before it. */
export const RENTAL_BOOK_CURRENCY_KEY = recipeBundleSharedKey(
  `${RENTAL_BOOK_OWNER.publisher}/${RENTAL_BOOK_OWNER.pack_slug}`, 'state', 'currency',
)!.slice('data.shared.'.length);

/** One of Rental Book's tenancies, as a tenant's request reads it. */
export interface AiAutomationTenancy {
  readonly contract_id: string;
  /** Not ended, and its end date, if it has one, not past. */
  readonly live: boolean;
  /** Its first day, and its last when it has one, as Rental Book holds them (`YYYY-MM-DD`). */
  readonly start_date?: string;
  readonly end_date?: string;
  /** Its rent a month, as a decimal in figures ("950.50"). */
  readonly rent?: string;
  /** Its tenant's name, and its unit's with its building's ("Flat 2, Harbour House"), as the owner named them. */
  readonly tenant_name?: string;
  readonly unit?: string;
  /** D-410 slice 12e, its third part — its building's address, as the owner wrote it: what a contractor's email gives
   *  (ruling 34). */
  readonly address?: string;
  /** The rent charged on it less the payments recorded, all time, as a decimal in figures: above 0 owing, below 0 in
   *  credit. Absent: its charges and payments could not all be read. */
  readonly balance?: string;
  /** D-410 slice 12e, its fourth part — its tenant's email, as Rental Book holds it: where its rent reminders go. */
  readonly tenant_email?: string;
  /** The currency Rental Book keeps for the whole pack, by its code (`GBP`). Absent: the owner has not set one there. */
  readonly currency?: string;
}

/** D-410 slice 12e, its fourth part — a live tenancy, as rent's sweep reads it: its contract, and its tenant's email. */
export interface AiAutomationLiveTenancy {
  readonly contract_id: string;
  readonly tenant_email?: string;
}

/** D-410 slice 12e, its fourth part — Rental Book, as rent reads it (ruling 34). Each throws when the book cannot be read
 *  now. */
export interface AiAutomationRentBook {
  /** Every contract live on `today` (`YYYY-MM-DD`, the owner's), with its tenant's email: none when the book is not
   *  installed; null when it holds more than are read, so nothing is decided on part of it. */
  readonly live: (today: string) => Promise<readonly AiAutomationLiveTenancy[] | null>;
  readonly tenancy: AiAutomationTenancies['tenancy'];
  /** D-410 slice 12e, its fifth part — whether the book is installed, for the setting's form and What it does. Never
   *  throws: a book that cannot be read now is `not_ready`. */
  readonly state: () => RentalBookState;
}

/** Rental Book, as a tenant's request reads it. Each throws when the book cannot be read now. */
export interface AiAutomationTenancies {
  /** The live contract the sender is the tenant on, on `today` (`YYYY-MM-DD`, the owner's): null when the book is not
   *  installed, no tenant's email is theirs, or none or several of their contracts are live. */
  readonly contractOf: (sender: string, today: string) => Promise<{ readonly contract_id: string } | null>;
  /** One contract as it stands now, with its tenant, unit and balance: null when the book or the contract is gone. */
  readonly tenancy: (contract_id: string, today: string) => Promise<AiAutomationTenancy | null>;
}

/** At most this many pages of a search are read, of this many rows each. A search finding more is taken as not read
 *  (`all`), so nothing is decided on part of it: no tenant found, and no balance. */
const PAGES = 50;
const PAGE = 200;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const DECIMAL = /^(-?)(\d{1,30})(?:\.(\d{1,12}))?$/u;

type Row = Readonly<Record<string, unknown>>;

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/** The id a reference names ("customer/rec_1" → "rec_1"), when it names a row of that entity. */
const idOf = (reference: unknown, entity: string): string | undefined => {
  const text = textOf(reference);
  const id = text?.startsWith(`${entity}/`) === true ? text.slice(entity.length + 1) : undefined;
  return id !== undefined && isTenantContractId(id) ? id : undefined;
};

/** A contract live on `today`: not ended, and its end date, if any, not before it. */
const isLive = (contract: Row, today: string): boolean => {
  if (textOf(contract.status) === 'ended') return false;
  const end = textOf(contract.end_date);
  return end === undefined || !DAY.test(end) || end >= today;
};

/** Decimals as Rental Book holds them ("950.5000"), summed exactly; null when one is no decimal. */
const sumDecimals = (amounts: readonly unknown[]): { readonly units: bigint; readonly scale: number } | null => {
  const parsed: Array<{ readonly negative: boolean; readonly whole: string; readonly fraction: string }> = [];
  for (const amount of amounts) {
    const match = typeof amount === 'string' ? DECIMAL.exec(amount.trim()) : null;
    if (match === null) return null;
    parsed.push({ negative: match[1] === '-', whole: match[2]!, fraction: match[3] ?? '' });
  }
  const scale = Math.max(0, ...parsed.map((one) => one.fraction.length));
  let units = 0n;
  for (const one of parsed) {
    const value = BigInt(`${one.whole}${one.fraction.padEnd(scale, '0')}`);
    units += one.negative ? -value : value;
  }
  return { units, scale };
};

/** A sum in figures: at least two decimals where it has any, and no more than it needs ("50.5000" → "50.50"). */
const decimalWords = (sum: { readonly units: bigint; readonly scale: number }): string => {
  const negative = sum.units < 0n;
  const digits = (negative ? -sum.units : sum.units).toString().padStart(sum.scale + 1, '0');
  const whole = digits.slice(0, digits.length - sum.scale);
  let fraction = digits.slice(digits.length - sum.scale);
  while (fraction.length > 2 && fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  return `${negative ? '-' : ''}${whole}${fraction === '' ? '' : `.${fraction}`}`;
};

/** Rental Book's tenants and tenancies, read from the owner's records. `currencyKept`: what its currency's shared record
 *  holds now, read with each tenancy. */
export const rentalBookTenancies = (
  records: Pick<RecordsStore, 'getNamespaceState' | 'ownerSearch' | 'ownerGet'>,
  currencyKept?: () => Promise<unknown>,
): AiAutomationTenancies & AiAutomationRentBook => {
  /** Ready: read. Not installed, or uninstalled: none. Anything else throws. */
  const ready = (): boolean => {
    const state = records.getNamespaceState(RENTAL_BOOK_OWNER);
    if (state === null || state.state === 'orphaned') return false;
    if (state.state !== 'ready') throw new Error('Rental Book is not ready to read');
    return true;
  };
  /** Every row a search finds, a page at a time; null when there were more than it reads. */
  const all = (entity: string, filters: Record<string, unknown>): Row[] | null => {
    const rows: Row[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < PAGES; page += 1) {
      const found = records.ownerSearch({
        owner: RENTAL_BOOK_OWNER, entity, filters, limit: PAGE, include_orphaned: false,
        ...(cursor !== undefined ? { cursor } : {}),
      });
      rows.push(...found.records);
      if (found.next_cursor === undefined) return rows;
      cursor = found.next_cursor;
    }
    return null;
  };
  /** One row by its id; none when it is gone, or its id is none Rental Book could hold. */
  const get = (entity: string, id: string | undefined): Row | null => {
    if (id === undefined) return null;
    try {
      return records.ownerGet(RENTAL_BOOK_OWNER, entity, id);
    } catch {
      return null;
    }
  };
  /** The rent charged on a contract less the payments recorded on it, all time; absent when any could not be read. */
  const balanceOf = (contract_id: string): string | undefined => {
    const reference = { contract_ref: `rental_contract/${contract_id}` };
    const charges = all('charge', reference);
    const receipts = all('receipt', reference);
    if (charges === null || receipts === null) return undefined;
    const charged = sumDecimals(charges.map((row) => row.amount));
    const received = sumDecimals(receipts.map((row) => row.amount));
    if (charged === null || received === null) return undefined;
    const scale = Math.max(charged.scale, received.scale);
    const at = (sum: { readonly units: bigint; readonly scale: number }): bigint => sum.units * 10n ** BigInt(scale - sum.scale);
    return decimalWords({ units: at(charged) - at(received), scale });
  };
  return {
    contractOf: async (sender, today) => {
      const address = aiAutomationAddressOf(sender);
      if (address === '' || !ready()) return null;
      const tenants = (all('customer', { email: { op: 'is_null', value: false } }) ?? [])
        .filter((row) => aiAutomationAddressOf(row.email) === address)
        .flatMap((row) => typeof row.id === 'string' && isTenantContractId(row.id) ? [row.id] : []);
      const live = new Set<string>();
      for (const tenant of tenants) {
        for (const contract of all('rental_contract', { customer_ref: `customer/${tenant}` }) ?? []) {
          if (typeof contract.id === 'string' && isTenantContractId(contract.id) && isLive(contract, today)) live.add(contract.id);
        }
      }
      const [only] = [...live];
      return live.size === 1 && only !== undefined ? { contract_id: only } : null;
    },
    tenancy: async (contract_id, today) => {
      if (!isTenantContractId(contract_id) || !ready()) return null;
      const contract = get('rental_contract', contract_id);
      if (contract === null) return null;
      const tenant = get('customer', idOf(contract.customer_ref, 'customer'));
      const unit = get('unit', idOf(contract.unit_ref, 'unit'));
      const building = unit === null ? null : get('building', idOf(unit.building_ref, 'building'));
      const unitWords = [textOf(unit?.label), textOf(building?.name)].filter((part): part is string => part !== undefined);
      const start = textOf(contract.start_date);
      const end = textOf(contract.end_date);
      const rent = sumDecimals([contract.rent]);
      const balance = balanceOf(contract_id);
      const name = textOf(tenant?.name);
      const address = textOf(building?.address);
      const email = textOf(tenant?.email);
      // Last, once every row above was read in one go.
      const currency = await currencyKept?.();
      return {
        contract_id, live: isLive(contract, today),
        ...(start !== undefined && DAY.test(start) ? { start_date: start } : {}),
        ...(end !== undefined && DAY.test(end) ? { end_date: end } : {}),
        ...(rent !== null ? { rent: decimalWords(rent) } : {}),
        ...(name !== undefined ? { tenant_name: name } : {}),
        ...(unitWords.length > 0 ? { unit: unitWords.join(', ') } : {}),
        ...(address !== undefined ? { address } : {}),
        ...(balance !== undefined ? { balance } : {}),
        ...(email !== undefined ? { tenant_email: email } : {}),
        ...(typeof currency === 'string' && isTenantRentCurrency(currency) ? { currency: currency.trim().toUpperCase() } : {}),
      };
    },
    live: async (today) => {
      if (!ready()) return [];
      const contracts = all('rental_contract', {});
      const tenants = all('customer', { email: { op: 'is_null', value: false } });
      if (contracts === null || tenants === null) return null;
      const emails = new Map(tenants.flatMap((row) => {
        const email = textOf(row.email);
        return typeof row.id === 'string' && email !== undefined ? [[row.id, email] as const] : [];
      }));
      return contracts.flatMap((contract) => {
        if (typeof contract.id !== 'string' || !isTenantContractId(contract.id) || !isLive(contract, today)) return [];
        const tenant = idOf(contract.customer_ref, 'customer');
        const email = tenant === undefined ? undefined : emails.get(tenant);
        return [{ contract_id: contract.id, ...(email !== undefined ? { tenant_email: email } : {}) }];
      });
    },
    // D-410 slice 12e, its fifth part — as `ready` reads it: none or orphaned, not installed; ready, installed; anything
    // else (its records moving), not readable now. Never throws.
    state: () => {
      try {
        const state = records.getNamespaceState(RENTAL_BOOK_OWNER);
        return state === null || state.state === 'orphaned' ? 'not_installed' : state.state === 'ready' ? 'installed' : 'not_ready';
      } catch {
        return 'not_ready';
      }
    },
  };
};
