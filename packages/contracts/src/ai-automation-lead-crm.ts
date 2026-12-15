/** D-410 part 5b, step 2 — a lead in the owner's CRM (§7.3; §12, 5b): where a lead goes when the owner picks their CRM
 *  over a task in Recued, as Recued declares each CRM's create, by its operation id: Close, Zoho CRM and Pipedrive.
 *
 *  Held here rather than in the packs, as the sender lookups are (`SENDER_LOOKUPS`): a pack that carried them would need
 *  a server that reads them. Each create says how a lead fills its arguments, where its result keeps the record's id,
 *  and the read that finds a lead made through it, so a person's next conversation finds their lead rather than making a
 *  second (one lead per person, §7.3). ⚠ A lead the owner made in the CRM themselves is not found: none of these packs
 *  searches its records by address.
 *
 *  ⛔ EACH CRM SAYS HOW ITS READ ANSWERS: a record there, one gone, or neither. Neither is never taken for either: a
 *  lead read as gone is made again, and one read as there takes the conversation. A run's success is not "there": Zoho
 *  answers a read that finds no record with 204 and no body, which the run reads as a success (a step keeps the body,
 *  never the status, so it is told by its empty body). Nor is every 404 "gone": Zoho's means an address it does not
 *  serve. A run keeps a refusal's code and never its status, so a status the connection names no code for (a 410) is
 *  no answer of its own. Zoho and Pipedrive are read through their list, by the record's id, which answers what reading
 *  the record alone does not: Zoho's holds a lead the owner converted when asked to, and Pipedrive's leaves out a
 *  person deleted, whether marked so or purged. Each answer here is the vendor's documented one (Zoho's from its pinned
 *  OpenAPI document, `zoho/crm-oas` v8.0 `record.json`, its v8 API guide and its help centre; Pipedrive's from its v2
 *  OpenAPI document and its changelog).
 *
 *  The create runs as the owner's own action on their answer, through the gate (`ai-automation/lead-crm.ts`): an op its
 *  pack sets to ask every time asks once more there, and only the owner lowers it (§3.4, 7).
 *
 *  Spec: D-410 §7.3, §12 (5b). */

/** What a lead brings to the CRM. */
export interface AiAutomationLeadFields {
  /** The person's name in the owner's contacts, when they name them. */
  readonly name?: string;
  /** Their address: the case's sender, from mail that passed its sender check. */
  readonly email: string;
  /** What was read, in the lead's order, the address, and the conversation it came from, as a lead's task reads. */
  readonly description: string;
}

/** One CRM's create, as Recued declares it. */
export interface AiAutomationLeadCrm {
  /** The CRM, as the owner knows it. */
  readonly vendor: string;
  /** What the record a lead becomes is called there, as the ask names it: a lead, or a contact in a CRM whose create
   *  Recued makes is its person's. */
  readonly record: 'lead' | 'contact';
  /** The create, as a recipe's step names it: `<publisher>.<pack>.<operation>`. */
  readonly op: string;
  /** The pack its ops are in, as a recipe's `depends_on` names it, so a run tells a pack that is not installed as such
   *  (`pack_not_installed`) rather than as an op it could not resolve. */
  readonly pack: string;
  /** Its arguments, from the lead. */
  readonly args: (lead: AiAutomationLeadFields) => Record<string, unknown>;
  /** The record's id, from the step's value (a catalog op's `{ result, headers }`: the body and headers the CRM answered
   *  with, never its status); none when it holds none. */
  readonly created_id: (value: unknown) => string | undefined;
  /** The read that finds a lead made through it, by that id, and what the CRM's answer to it says. */
  readonly read: AiAutomationLeadCrmRead;
}

/** How a lead made through a create is read back. */
export interface AiAutomationLeadCrmRead {
  /** The read, as a recipe's step names it. */
  readonly op: string;
  readonly args: (id: string) => Record<string, unknown>;
  /** What an answer the run took as a success says about the record with that id: there, gone, or neither (none). */
  readonly found: (value: unknown, id: string) => 'there' | 'gone' | undefined;
  /** The codes of a read the CRM refused because it holds no such record (`API_NOT_FOUND`: its 404), for a CRM whose
   *  404 says that. Any other refusal is a read that failed. */
  readonly gone_codes: readonly string[];
  /** For a CRM that may answer a record made moments ago as gone while the record reaches each of its servers: how
   *  long that lasts. A read that says gone is read once more after it, and only a second that says gone is gone. */
  readonly gone_settles_ms?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The value at `path` in `value`: an index reads an array, a key an object. */
const valueAt = (value: unknown, path: readonly (string | number)[]): unknown => {
  let at: unknown = value;
  for (const key of path) {
    if (typeof key === 'number') at = Array.isArray(at) ? at[key] : undefined;
    else at = isRecord(at) ? at[key] : undefined;
  }
  return at;
};

/** A string or a safe integer at `path` in `value`, as an id: none otherwise. */
const idAt = (value: unknown, path: readonly (string | number)[]): string | undefined => {
  const at = valueAt(value, path);
  if (typeof at === 'string') return at.trim() !== '' && at.length <= 256 ? at : undefined;
  return typeof at === 'number' && Number.isSafeInteger(at) ? String(at) : undefined;
};

/** The CRMs a lead may go to, by the create's operation id (`<publisher>/<pack>.<operation>`). */
export const AI_AUTOMATION_LEAD_CRMS: Readonly<Record<string, AiAutomationLeadCrm>> = {
  // Close: a lead is a company or a person, holding its contacts; the person's name, else their address, names it.
  // As the shipped intake recipe makes one (`community/recipes/create-lead-intake-close.json`).
  'recued-core/close.lead.create': {
    vendor: 'Close',
    record: 'lead',
    op: 'recued-core.close.lead.create',
    pack: 'recued-core.close',
    args: (lead) => ({
      'body.name': lead.name ?? lead.email,
      'body.description': lead.description,
      'body.contacts': [{ ...(lead.name !== undefined ? { name: lead.name } : {}), emails: [{ email: lead.email, type: 'office' }] }],
    }),
    created_id: (value) => idAt(value, ['result', 'id']),
    read: {
      op: 'recued-core.close.lead.read',
      args: (id) => ({ lead_id: id }),
      // A lead is answered with itself; one Close no longer holds, with a 404 ("Lead not found").
      found: (value, id) => (idAt(value, ['result', 'id']) === id ? 'there' : undefined),
      gone_codes: ['API_NOT_FOUND'],
    },
  },
  // Zoho CRM: a lead needs a last name, and its standard layout a company too (a 400, `MANDATORY_NOT_FOUND`, without
  // them). The person's whole name, else their address, fills both, as Close's lead is named: never split into a first
  // and last name, which no rule does for every name. No `trigger`: the rules Zoho runs for a lead added any other way
  // run for this one (its API guide: a create naming none runs them; `[]`, the shipped intake recipe's, runs none), so
  // a CRM that emails new leads does.
  'recued-core/zoho-crm-sales.lead.create': {
    vendor: 'Zoho CRM',
    record: 'lead',
    op: 'recued-core.zoho-crm-sales.lead.create',
    pack: 'recued-core.zoho-crm-sales',
    args: (lead) => ({
      body: {
        data: [{
          Last_Name: lead.name ?? lead.email,
          Company: lead.name ?? lead.email,
          Email: lead.email,
          Description: lead.description,
        }],
      },
    }),
    // Its 201: the record in `data[0].details`, with `status: 'success'`. A record it refused is never read as made.
    created_id: (value) => (valueAt(value, ['result', 'data', 0, 'status']) === 'success'
      ? idAt(value, ['result', 'data', 0, 'details', 'id']) : undefined),
    read: {
      // Its list, by the lead's id, holding converted leads too (`converted: both`, its v8 guide: "get all records").
      // A lead the owner converted (to a contact, maybe a deal) is otherwise answered as one gone is: its help centre
      // says reading it answers 204 unless `converted` is given, and the person's next conversation would make a
      // second lead.
      op: 'recued-core.zoho-crm-sales.lead.search',
      args: (id) => ({ 'query.ids': id, 'query.converted': 'both' }),
      // A lead is answered as `data[0]`; none, with 204 No Content ("no record match"): the only success it answers
      // with no body. A step keeps no body as `''`; the list's page walk, which reads a page with no `info` as cut short,
      // gives it its records, none: an empty `data`. Either is no lead with that id. Its 404 is an address it does not
      // serve (`INVALID_URL_PATTERN`), never a record gone.
      found: (value, id) => {
        const data = valueAt(value, ['result', 'data']);
        if (valueAt(value, ['result']) === '' || (Array.isArray(data) && data.length === 0)) return 'gone';
        return idAt(value, ['result', 'data', 0, 'id']) === id ? 'there' : undefined;
      },
      gone_codes: [],
      // Its help centre: a record read seconds after it is made may answer 204 while it propagates.
      gone_settles_ms: 10_000,
    },
  },
  // Pipedrive: a person, named by their name, else their address, with the address as their work email. Pipedrive's
  // person holds no description: its notes need the account's contact sync, and without it the create is refused (a
  // 403, which the connection reads as a sign-in refused). What was read stays in the case. The pack asks every time
  // before it makes one, so the owner's answer is asked once more, at the gate.
  'recued-core/pipedrive.person.create': {
    vendor: 'Pipedrive',
    record: 'contact',
    op: 'recued-core.pipedrive.person.create',
    pack: 'recued-core.pipedrive',
    args: (lead) => ({
      'body.name': lead.name ?? lead.email,
      'body.emails': [{ value: lead.email, primary: true, label: 'work' }],
    }),
    created_id: (value) => idAt(value, ['result', 'data', 'id']),
    read: {
      // Its list, by the person's id: "If any of the requested entities do not exist or are not visible, they are not
      // included in the response", and it leaves out a person deleted (its changelog, 2025-04-22). A person deleted is
      // kept 30 days marked `is_deleted`, then purged; reading the person alone answers one purged with a status its
      // document does not give (a 404 or a 410, by its users' reports, and a run keeps no 410 of its own).
      op: 'recued-core.pipedrive.person.search',
      args: (id) => ({ 'query.ids': id }),
      // A person is answered as `data[0]`; none, with `data` empty. Its 404 is an address it does not serve.
      found: (value, id) => {
        const data = valueAt(value, ['result', 'data']);
        if (!Array.isArray(data)) return undefined;
        if (data.length === 0) return 'gone';
        return idAt(value, ['result', 'data', 0, 'id']) !== id ? undefined
          : valueAt(value, ['result', 'data', 0, 'is_deleted']) === true ? 'gone' : 'there';
      },
      gone_codes: [],
    },
  },
};

/** The creates an owner may pick, in the order the page offers them. */
export const AI_AUTOMATION_LEAD_CRM_CREATES: readonly string[] = Object.keys(AI_AUTOMATION_LEAD_CRMS);

export const isAiAutomationLeadCrmCreate = (value: unknown): value is string =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(AI_AUTOMATION_LEAD_CRMS, value);

/** The CRM a create is, or none for an operation id Recued does not declare. */
export const aiAutomationLeadCrmOf = (create: string): AiAutomationLeadCrm | undefined =>
  isAiAutomationLeadCrmCreate(create) ? AI_AUTOMATION_LEAD_CRMS[create] : undefined;
