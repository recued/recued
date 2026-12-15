/** D-410 part 5b, step 2 — a lead in the owner's CRM, as contracts hold it (§7.3): the CRMs Recued declares and how
 *  each makes a lead and reads it back (`ai-automation-lead-crm.ts`), the automation's setting that names one
 *  (`ai-automation.ts`), and the record or run a case keeps (`ai-automation-playbook.ts`). Each value kept is paired with
 *  one refused, so neither can pass by keeping or refusing everything; each answer a read is given is the CRM's
 *  documented one. What each CRM receives is the server's test (`d-410-part-5b-lead-crm`). */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_LEAD_CRM_CREATES, AI_AUTOMATION_LEAD_CRMS, aiAutomationLeadCrmOf, isAiAutomationLeadCrmCreate,
} from '../ai-automation-lead-crm.js';
import { aiAutomationSalesRequired, parseDishAiAutomation } from '../ai-automation.js';
import {
  newSalesCaseLife, newSupportCaseLife, parseAiAutomationCaseLife, stepAiAutomationCase, stepSalesCase,
  type AiAutomationCaseLife, type SalesCaseLife,
} from '../ai-automation-playbook.js';

const CLOSE = 'recued-core/close.lead.create';
const ZOHO = 'recued-core/zoho-crm-sales.lead.create';
const PIPEDRIVE = 'recued-core/pipedrive.person.create';
const T0 = 1_800_000_000_000;

describe('the CRMs a lead may go to', () => {
  it('declares Close, Zoho CRM and Pipedrive, by their creates\' operation ids; nothing else is one', () => {
    expect(AI_AUTOMATION_LEAD_CRM_CREATES).toEqual([CLOSE, ZOHO, PIPEDRIVE]);
    for (const create of [CLOSE, ZOHO, PIPEDRIVE]) {
      expect(isAiAutomationLeadCrmCreate(create)).toBe(true);
      expect(aiAutomationLeadCrmOf(create)).toBe(AI_AUTOMATION_LEAD_CRMS[create]);
    }
    for (const value of ['recued-core/close.lead.delete', 'recued-core.close.lead.create', 'recued-core/zoho-crm-sales.lead.update',
      'recued-core/pipedrive.person.update', 'recued-core/pipedrive.lead.create', 'toString', '__proto__', 'constructor',
      'hasOwnProperty', '', null, 1, { create: CLOSE }]) {
      expect(isAiAutomationLeadCrmCreate(value)).toBe(false);
    }
    expect(aiAutomationLeadCrmOf('toString')).toBeUndefined();
  });

  it('each names its create by the op it declares, and its pack is the one both its ops are in', () => {
    for (const [create, crm] of Object.entries(AI_AUTOMATION_LEAD_CRMS)) {
      // `<publisher>/<pack>.<operation>` is `<publisher>.<pack>.<operation>`, as a recipe's step names it.
      expect(create.replace('/', '.')).toBe(crm.op);
      // Its pack, as a run's `depends_on` names it.
      expect([crm.op, crm.read.op].every((op) => op.startsWith(`${crm.pack}.`))).toBe(true);
    }
    expect(Object.values(AI_AUTOMATION_LEAD_CRMS).map(({ vendor, record, pack }) => [vendor, record, pack])).toEqual([
      ['Close', 'lead', 'recued-core.close'],
      ['Zoho CRM', 'lead', 'recued-core.zoho-crm-sales'],
      ['Pipedrive', 'contact', 'recued-core.pipedrive'],
    ]);
  });

  it('Close: a lead named by the person, else their address, holding them as its contact', () => {
    const close = aiAutomationLeadCrmOf(CLOSE)!;
    expect(close.op).toBe('recued-core.close.lead.create');
    expect(close.args({ name: 'Ana Ruiz', email: 'ana@acme.example', description: 'What they want: oak desks' })).toEqual({
      'body.name': 'Ana Ruiz',
      'body.description': 'What they want: oak desks',
      'body.contacts': [{ name: 'Ana Ruiz', emails: [{ email: 'ana@acme.example', type: 'office' }] }],
    });
    expect(close.args({ email: 'ana@acme.example', description: 'd' })).toEqual({
      'body.name': 'ana@acme.example',
      'body.description': 'd',
      'body.contacts': [{ emails: [{ email: 'ana@acme.example', type: 'office' }] }],
    });
  });

  it('Close: the record\'s id is read from what its create returned, and only an id is one', () => {
    const { created_id } = aiAutomationLeadCrmOf(CLOSE)!;
    expect(created_id({ status: 200, headers: {}, result: { id: 'lead_abc', name: 'Acme' } })).toBe('lead_abc');
    expect(created_id({ result: { id: 42 } })).toBe('42');
    for (const value of [
      { result: { id: '' } }, { result: { id: '   ' } }, { result: { id: 'x'.repeat(257) } }, { result: { id: 2 ** 60 } },
      { result: { id: 1.5 } }, { result: { id: null } }, { result: {} }, { result: 'lead_abc' }, { id: 'lead_abc' },
      { result: [{ id: 'lead_abc' }] }, null, undefined, 'lead_abc',
    ]) {
      expect(created_id(value)).toBeUndefined();
    }
    expect(aiAutomationLeadCrmOf(CLOSE)!.read).toMatchObject({ op: 'recued-core.close.lead.read' });
    expect(aiAutomationLeadCrmOf(CLOSE)!.read.args('lead_abc')).toEqual({ lead_id: 'lead_abc' });
  });

  it('Close: a lead read back is there when Close answers with it; one it no longer holds is a 404', () => {
    const { found, gone_codes, gone_settles_ms } = aiAutomationLeadCrmOf(CLOSE)!.read;
    expect(gone_settles_ms).toBeUndefined();
    expect(found({ headers: {}, result: { id: 'lead_abc', name: 'Acme' } }, 'lead_abc')).toBe('there');
    for (const value of [{ result: { id: 'lead_xyz' } }, { result: '' }, { result: {} }, { result: null }, {}, null]) {
      expect(found(value, 'lead_abc')).toBeUndefined();
    }
    expect(gone_codes).toEqual(['API_NOT_FOUND']);
  });

  it('Zoho CRM: a lead whose last name and company are the person, else their address; no trigger', () => {
    const zoho = aiAutomationLeadCrmOf(ZOHO)!;
    expect(zoho.args({ name: 'Ana Ruiz', email: 'ana@acme.example', description: 'What they want: oak desks' })).toEqual({
      body: { data: [{ Last_Name: 'Ana Ruiz', Company: 'Ana Ruiz', Email: 'ana@acme.example', Description: 'What they want: oak desks' }] },
    });
    expect(zoho.args({ email: 'ana@acme.example', description: 'd' })).toEqual({
      body: { data: [{ Last_Name: 'ana@acme.example', Company: 'ana@acme.example', Email: 'ana@acme.example', Description: 'd' }] },
    });
  });

  it('Zoho CRM: the id is its 201\'s record, and only one it says it made', () => {
    const { created_id } = aiAutomationLeadCrmOf(ZOHO)!;
    const made = (record: Record<string, unknown>) => ({ headers: {}, result: { data: [record] } });
    const id = '5540230000000001001';
    expect(created_id(made({ code: 'SUCCESS', message: 'record added', status: 'success', details: { id } }))).toBe(id);
    for (const value of [
      // A record it refused, though its details name one (a duplicate's).
      made({ code: 'DUPLICATE_DATA', status: 'error', details: { api_name: 'Email', id } }),
      made({ code: 'SUCCESS', details: { id } }), made({ status: 'success', details: {} }), made({ status: 'success', id }),
      { result: { data: [] } }, { result: {} }, { result: '' }, null,
    ]) {
      expect(created_id(value)).toBeUndefined();
    }
    // Its list, by the lead's id, converted leads among them: without `converted`, a converted lead reads as gone.
    expect(aiAutomationLeadCrmOf(ZOHO)!.read.args(id)).toEqual({ 'query.ids': id, 'query.converted': 'both' });
  });

  it('Zoho CRM: a lead read back is there as its data[0]; one gone is its 204, no body, read twice; its 404 is never gone', () => {
    const { found, gone_codes, gone_settles_ms, op } = aiAutomationLeadCrmOf(ZOHO)!.read;
    const id = '5540230000000001001';
    expect(op).toBe('recued-core.zoho-crm-sales.lead.search');
    // A lead read seconds after it is made may answer 204 while it propagates: gone only when read so again after this.
    expect(gone_settles_ms).toBe(10_000);
    // A converted lead is listed as any other (`Converted__s` says it is converted).
    expect(found({ headers: {}, result: { data: [{ id, Last_Name: 'Ruiz', Converted__s: true }] } }, id)).toBe('there');
    expect(found({ headers: {}, result: { data: [{ id, Last_Name: 'Ruiz' }] } }, id)).toBe('there');
    // 204 No Content: the step keeps no body, as ''; through the list's page walk, as its records, none.
    expect(found({ headers: {}, result: '' }, id)).toBe('gone');
    expect(found({ headers: {}, result: { data: [] } }, id)).toBe('gone');
    for (const value of [
      { result: { data: [{ id: '5540230000000009999' }] } }, { result: { data: {} } }, { result: { data: null } }, { result: {} },
      { result: null }, { result: '{}' }, {}, null,
    ]) {
      expect(found(value, id)).toBeUndefined();
    }
    expect(gone_codes).toEqual([]);
  });

  it('Pipedrive: a person named by the person, else their address, with the address as their work email', () => {
    const pipedrive = aiAutomationLeadCrmOf(PIPEDRIVE)!;
    // No description: a person's notes need contact sync, and Pipedrive refuses them without it.
    expect(pipedrive.args({ name: 'Ana Ruiz', email: 'ana@acme.example', description: 'What they want: oak desks' })).toEqual({
      'body.name': 'Ana Ruiz', 'body.emails': [{ value: 'ana@acme.example', primary: true, label: 'work' }],
    });
    expect(pipedrive.args({ email: 'ana@acme.example', description: 'd' })).toEqual({
      'body.name': 'ana@acme.example', 'body.emails': [{ value: 'ana@acme.example', primary: true, label: 'work' }],
    });
  });

  it('Pipedrive: the id is its answer\'s data.id, a number or (past a safe integer) a string', () => {
    const { created_id, read } = aiAutomationLeadCrmOf(PIPEDRIVE)!;
    expect(created_id({ headers: {}, result: { success: true, data: { id: 7001, name: 'Ana Ruiz' } } })).toBe('7001');
    expect(created_id({ result: { success: true, data: { id: '9007199254740993' } } })).toBe('9007199254740993');
    for (const value of [{ result: { success: true, data: {} } }, { result: { id: 7001 } }, { result: { data: [{ id: 7001 }] } }, null]) {
      expect(created_id(value)).toBeUndefined();
    }
    // Its list, by the person's id.
    expect(read.args('7001')).toEqual({ 'query.ids': '7001' });
  });

  it('Pipedrive: a person read back is there in its list; one deleted, marked so or purged, is left out of it', () => {
    const { found, gone_codes, gone_settles_ms, op } = aiAutomationLeadCrmOf(PIPEDRIVE)!.read;
    expect(op).toBe('recued-core.pipedrive.person.search');
    const listed = (...data: unknown[]) => ({ headers: {}, result: { success: true, data, additional_data: { next_cursor: null } } });
    expect(found(listed({ id: 7001, is_deleted: false }), '7001')).toBe('there');
    expect(found(listed({ id: 7001 }), '7001')).toBe('there');
    expect(found(listed({ id: '9007199254740993' }), '9007199254740993')).toBe('there');
    expect(found(listed(), '7001')).toBe('gone');
    // Its list leaves a deleted person out; one listed marked so is gone all the same.
    expect(found(listed({ id: 7001, is_deleted: true }), '7001')).toBe('gone');
    for (const value of [
      listed({ id: 7002 }), listed({ id: 7002, is_deleted: true }), listed({}),
      // A person alone (its read of one person's answer), or no list: neither.
      { result: { success: true, data: { id: 7001 } } }, { result: { success: true, data: null } }, { result: { success: true } },
      { result: '' }, {}, null,
    ]) {
      expect(found(value, '7001')).toBeUndefined();
    }
    // Its list's 404 is an address it does not serve, never a person gone; nothing is read again.
    expect(gone_codes).toEqual([]);
    expect(gone_settles_ms).toBeUndefined();
  });
});

describe('the automation\'s CRM, in its Sales settings', () => {
  const BASE = { switched_over: true, grid: { preset: 'balanced' } };
  const parse = (sales: unknown) => parseDishAiAutomation({ ...BASE, sales });

  it('keeps a declared CRM and whether it emails new leads, with the lead\'s readings or without them', () => {
    const crm = { create: CLOSE, emails_new_leads: true };
    const alone = parse({ crm });
    expect(alone).toEqual({ ok: true, value: { ...BASE, sales: { crm } } });
    // Without readings of its own, a lead needs the recommended ones.
    expect(alone.ok && aiAutomationSalesRequired(alone.value)).toEqual(['need', 'scope']);
    expect(parse({ required: ['budget'], crm: { create: CLOSE, emails_new_leads: false } })).toMatchObject({
      ok: true, value: { sales: { required: ['budget'], crm: { create: CLOSE, emails_new_leads: false } } },
    });
    for (const create of [ZOHO, PIPEDRIVE]) {
      expect(parse({ crm: { create, emails_new_leads: true } })).toEqual({ ok: true, value: { ...BASE, sales: { crm: { create, emails_new_leads: true } } } });
    }
  });

  it('refuses a CRM Recued does not declare, or one that does not say whether it emails new leads', () => {
    const reason = 'ai_automation.sales.crm must name its create (one of recued-core/close.lead.create, '
      + 'recued-core/zoho-crm-sales.lead.create, recued-core/pipedrive.person.create) and say whether the CRM emails new '
      + 'leads (emails_new_leads)';
    for (const crm of [
      { create: 'recued-core/close.lead.delete', emails_new_leads: true }, { create: 'toString', emails_new_leads: true },
      { create: CLOSE }, { create: CLOSE, emails_new_leads: 'yes' }, { create: CLOSE, emails_new_leads: null },
      { create: CLOSE, emails_new_leads: true, via: 'zapier' }, CLOSE, null, [CLOSE], {},
    ]) {
      expect(parse({ crm })).toEqual({ ok: false, reason });
    }
  });
});

describe('the lead a case keeps in the CRM', () => {
  const lead = (): SalesCaseLife =>
    stepSalesCase(newSalesCaseLife(), { kind: 'message', at: T0, read: { need: 'oak desks', scope: '20 units' }, authenticated: true },
      { required: ['need', 'scope'] }).life;
  const record = { create: CLOSE, id: 'lead_abc', made_at: T0 + 5 };
  const run = { create: CLOSE, run_id: 'ai-automation-lead-1', made_at: T0 + 5 };

  it('"Create the lead" keeps the record made, or the run making it while its id is not known', () => {
    const qualified = lead();
    expect(stepSalesCase(qualified, { kind: 'lead_answer', at: T0 + 5, answer: 'created', record }, { required: [] }))
      .toEqual({ life: { ...qualified, lead: 'created', lead_record: record }, effects: [], because: 'you made it a lead' });
    expect(stepSalesCase(qualified, { kind: 'lead_answer', at: T0 + 5, answer: 'created', run }, { required: [] }).life)
      .toEqual({ ...qualified, lead: 'created', lead_run: run });
    // A record is the lead: a run beside it is not kept.
    expect(stepSalesCase(qualified, { kind: 'lead_answer', at: T0 + 5, answer: 'created', record, run }, { required: [] }).life)
      .toEqual({ ...qualified, lead: 'created', lead_record: record });
    // A support case keeps none of it.
    const support = newSupportCaseLife();
    expect(stepAiAutomationCase(support, { kind: 'lead_answer', at: T0, answer: 'created', record }).life).toEqual(support);
  });

  it('reads back as it was kept; a record or run that is not one is dropped', () => {
    const kept = { ...lead(), lead: 'created' as const, lead_record: record };
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    const running = { ...lead(), lead: 'created' as const, lead_run: run };
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(running)))).toEqual(running);
    // Both kept: the record is the lead.
    expect(parseAiAutomationCaseLife({ ...kept, lead_run: run })).toEqual(kept);
    for (const bad of [
      { ...record, made_at: undefined }, { ...record, made_at: -1 }, { ...record, made_at: 1.5 }, { ...record, made_at: '1' },
      { ...record, id: '' }, { ...record, id: 'x'.repeat(257) }, { ...record, id: 7 }, { ...record, create: '' },
      { ...record, create: undefined }, 'lead_abc', null, [record],
    ]) {
      expect(parseAiAutomationCaseLife({ ...kept, lead_record: bad })).toEqual({ ...lead(), lead: 'created' });
    }
    expect(parseAiAutomationCaseLife({ ...running, lead_run: { ...run, run_id: '' } })).toEqual({ ...lead(), lead: 'created' });
  });

  // Step 2 (ii) — the run the gate held settled, and the CRM's answer named the record.
  const running = (): SalesCaseLife =>
    stepSalesCase(lead(), { kind: 'lead_answer', at: T0 + 5, answer: 'created', run }, { required: [] }).life;

  it('the run the case keeps made the record: the case keeps the record in its place, made when the run was sent', () => {
    const made = stepSalesCase(running(), { kind: 'lead_made', at: T0 + 60_000, run_id: run.run_id, id: 'lead_abc' }, { required: [] });
    expect(made).toEqual({
      life: { ...lead(), lead: 'created', lead_record: { create: CLOSE, id: 'lead_abc', made_at: T0 + 5 } },
      effects: [], because: 'your CRM made its lead',
    });
    // The run is not kept beside it, and the record reads back as kept.
    expect('lead_run' in made.life).toBe(false);
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(made.life)))).toEqual(made.life);
  });

  it('another run, a case keeping a record or no lead, an id it could not keep, and a support case: nothing moves', () => {
    const made = (life: AiAutomationCaseLife, run_id: string, id = 'lead_abc') =>
      stepAiAutomationCase(life, { kind: 'lead_made', at: T0 + 60_000, run_id, id }, { sales_required: [] });
    // Another attempt's run, or one the case no longer keeps.
    expect(made(running(), 'ai-automation-lead-2')).toEqual({ life: running(), effects: [], because: 'its lead is not that run' });
    const kept = stepSalesCase(lead(), { kind: 'lead_answer', at: T0 + 5, answer: 'created', record }, { required: [] }).life;
    expect(made(kept, run.run_id, 'lead_xyz').life).toEqual(kept);
    expect(made(lead(), run.run_id).life).toEqual(lead());
    // An id the case would drop on reading it back leaves the run kept: never a lead read back as none.
    for (const id of ['', 'x'.repeat(257)]) {
      expect(made(running(), run.run_id, id)).toEqual({ life: running(), effects: [], because: 'its CRM named no record it can keep' });
    }
    expect(made(running(), run.run_id, 'x'.repeat(256)).life).toMatchObject({ lead_record: { id: 'x'.repeat(256) } });
    const support = newSupportCaseLife();
    expect(made(support, run.run_id).life).toEqual(support);
  });
});
