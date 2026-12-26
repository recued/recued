/** D-410 slice 4a, part 1's sixth step — the owner's controls on an AI automation's case (ruling 15, §7): read it (its
 *  header and its log), take it over, hand it back. The owner's alone: a paired webclient, never the Bridge, and never
 *  the MCP door (`ai_automation.` is one of its reserved prefixes). A case is named by Recued's own id, or by its Chat,
 *  which is how the case's Chat finds it. Slice 4b adds the automation's whole log, read a page at a time for its
 *  page (§17.1), its What it does (§17.3), and each automation's line on the Set up page, each the owner's alone in the
 *  same way. Ruling 17 adds what a change would let an automation's records start, read before the change goes (§6.1).
 *  Slice 7, part 3 adds its learned rules, read for its page and for Contracts, and End rule (§17.1; ruling 24); slice 9
 *  what each preset would have done, for its grid's settings on its page (ruling 27). Slice 10, every call held for its
 *  time, for Today (§17.1); and, part 4, Auto: its review, its switch and Turn off Auto, the owner's alone the same way,
 *  and what its limits follow, for its settings (§4; ruling 11). */
import {
  AI_AUTOMATION_AUTO_NOT_SWITCHED_OVER, AI_AUTOMATION_AUTO_REVIEW_MOVED,
  AI_AUTOMATION_PRICE_WRITTEN_INPUTS, AI_AUTOMATION_RECORD_START_CHANGES, isAiAutomationBookingApp, parseAiAutomationPriceInputs, parseAiAutomationPriceSource,
  RpcError, isLiveCaseGroup, isChatModelSourceId, type AiAutomationCaseRef, type AiAutomationLogRequest, type AiAutomationPriceEmailRef,
  type AiAutomationPriceInputs, type AiAutomationPriceSourceDraft,
  type AiAutomationRecordStartsPreviewRequest, type HandlerSlice, type ServerRpcRegistry,
} from '@recued/contracts';
// D-410 slice 10 — a log read to show what a digest counted of it.
import { isAiAutomationLogCounted } from '@recued/contracts';
import type { AiAutomationService } from './ai-automation-service.js';
import type { WsClient } from '../ws-server.js';

type Methods = 'ai_automation.case.get' | 'ai_automation.case.take_over' | 'ai_automation.case.hand_back'
  | 'ai_automation.cases.list' | 'ai_automation.case.history'
  | 'ai_automation.cases.attention' | 'ai_automation.case.offer'
  | 'ai_automation.case.change_reminder'
  | 'ai_automation.playbooks.list' | 'ai_automation.playbooks.save' | 'ai_automation.playbook.versions' | 'ai_automation.playbook.draft'
  | 'ai_automation.playbook.results'
  | 'ai_automation.cases.live' | 'ai_automation.case.explain_mail' | 'ai_automation.case.alternatives'
  | 'ai_automation.log.list' | 'ai_automation.what_it_does' | 'ai_automation.setup' | 'ai_automation.record_starts.preview'
  | 'ai_automation.price_source.try' | 'ai_automation.price_source.set'
  | 'ai_automation.learned.list' | 'ai_automation.learned.end' | 'ai_automation.action.wrong_call' | 'ai_automation.rehearsal.presets'
  | 'ai_automation.knowledge.read' | 'ai_automation.waiting.list' | 'ai_automation.booking.types' | 'ai_automation.template.suggest'
  | 'ai_automation.auto.review' | 'ai_automation.auto.switch_on' | 'ai_automation.auto.turn_off'
  | 'ai_automation.limits.history' | 'ai_automation.notify_first.messages' | 'ai_automation.invoice_reminders.mailboxes'
  // D-410 slice 12e, its fifth part — the owner's Done on a tenant's request, and what its setting offers.
  | 'ai_automation.case.visit_cancelled' | 'ai_automation.case.done' | 'ai_automation.tenant_requests.offers';

/** What the controls need of the service. */
export type AiAutomationCaseControls = Pick<
  AiAutomationService, 'casesPage' | 'caseHistory' | 'caseView' | 'takeOver' | 'handBack' | 'logPage' | 'whatItDoes' | 'setup' | 'recordStartsPreview'
  | 'tryPriceSource' | 'setPriceSource' | 'learnedRules' | 'endLearnedRule' | 'wrongCall' | 'rehearsalPresets' | 'knowledgeRead'
  | 'waitingList'
  | 'bookingTypes'
  | 'autoReview' | 'switchAutoOn' | 'turnAutoOff'
  | 'limitsHistory' | 'dayMessages'
  | 'reminderMailboxes'
  | 'requestDone' | 'tenantRequestsOffers'
> & Partial<Pick<AiAutomationService, 'visitCancelled' | 'suggestTemplate' | 'results' | 'playbookShelf' | 'savePlaybook' | 'versions' | 'changeReminder' | 'attention' | 'offer' | 'liveCases' | 'explainMail' | 'alternatives'>>;

/** The words for a case that is not there: deleted with its dish, or never was. */
export const AI_AUTOMATION_CASE_GONE = 'That case is no longer there.';

/** D-410 slice 12e, its fifth part — the words for Done on a case that is no tenant's request: only one has the owner's
 *  Done. */
export const AI_AUTOMATION_CASE_NOT_A_REQUEST = 'Only a tenant\'s request is marked done.';

/** Slice 4b — the words for an automation that is not there: its dish deleted, or one that keeps no AI automation. */
export const AI_AUTOMATION_GONE = 'That AI automation is no longer there.';

/** An id the store minted (`case_<uuid>`), or a Chat's id: text, no longer than this, with no control characters. */
const ID_MAX = 256;

// Only the existing paired-owner reads can list choices before an automation exists.
const setupOrId = (args: Record<string, unknown>): string | null => {
  if (args.for_setup === undefined) return idOf(args.automation_id, 'the automation');
  if (args.for_setup === true && args.automation_id === undefined) return null;
  throw new RpcError('bad_request', 'Choose an existing automation or start a new one.', 400);
};

const idOf = (value: unknown, what: string): string => {
  // eslint-disable-next-line no-control-regex
  if (typeof value !== 'string' || value.length === 0 || value.length > ID_MAX || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new RpcError('bad_request', `Provide ${what}.`, 400);
  }
  return value;
};

/** The arguments, as an object holding only `fields`; anything else is refused with `missing`. */
const argsOf = (raw: unknown, fields: readonly string[], missing = 'Provide the case.'): Record<string, unknown> => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new RpcError('bad_request', missing, 400);
  const value = raw as Record<string, unknown>;
  const extra = Object.keys(value).find((key) => !fields.includes(key));
  if (extra !== undefined) throw new RpcError('bad_request', `Unknown field: ${extra}.`, 400);
  return value;
};

/** A case by its id, or by its Chat: one of the two, never both. */
const refOf = (raw: unknown): AiAutomationCaseRef => {
  const value = argsOf(raw, ['case_id', 'chat_session_id']);
  if ((value.case_id === undefined) === (value.chat_session_id === undefined)) {
    throw new RpcError('bad_request', 'Name the case by its id or by its Chat, one of the two.', 400);
  }
  return value.case_id !== undefined
    ? { case_id: idOf(value.case_id, 'the case\'s id') }
    : { chat_session_id: idOf(value.chat_session_id, 'the case\'s Chat') };
};

/** Slice 4b — an automation's log: its dish's id, and where the page starts (after the entry the last page ended on). */
const logRequestOf = (raw: unknown): AiAutomationLogRequest => {
  const value = argsOf(raw, ['automation_id', 'cursor', 'counted'], 'Provide the automation.');
  const automation_id = idOf(value.automation_id, 'the automation');
  // D-410 slice 10 — only what a digest counted of it: a kind, a span and when the digest read it.
  if (value.counted !== undefined && !isAiAutomationLogCounted(value.counted)) {
    throw new RpcError('bad_request', 'Provide what the digest counted: what went on its own or what its grid refused, its span and '
      + 'when it was read.', 400);
  }
  const counted = value.counted === undefined ? {} : { counted: value.counted };
  if (value.cursor === undefined) return { automation_id, ...counted };
  const cursor = argsOf(value.cursor, ['decided_at', 'action_id'], 'Provide where the log\'s page starts.');
  if (typeof cursor.decided_at !== 'number' || !Number.isSafeInteger(cursor.decided_at) || cursor.decided_at < 0) {
    throw new RpcError('bad_request', 'Provide where the log\'s page starts.', 400);
  }
  return {
    automation_id, ...counted,
    cursor: { decided_at: cursor.decided_at, action_id: idOf(cursor.action_id, 'where the log\'s page starts') },
  };
};

/** Slice 7, part 3 — a rule's key, as the store keeps it: a SHA-256 in lower-case hex. */
const KEY_HASH = /^[0-9a-f]{64}$/u;

/** Slice 7, part 3 — the learned rules asked for: one automation's, or every automation's when none is named. */
const learnedRequestOf = (raw: unknown): { automation_id?: string } => {
  if (raw === undefined || raw === null) return {};
  const value = argsOf(raw, ['automation_id'], 'Name the automation, or nothing for every automation.');
  return value.automation_id === undefined ? {} : { automation_id: idOf(value.automation_id, 'the automation') };
};

/** Slice 7, part 3 — End rule: the automation and the rule's key. */
const endRequestOf = (raw: unknown): { automation_id: string; key_hash: string } => {
  const value = argsOf(raw, ['automation_id', 'key_hash'], 'Provide the automation and its rule.');
  if (typeof value.key_hash !== 'string' || !KEY_HASH.test(value.key_hash)) {
    throw new RpcError('bad_request', 'Provide the rule to end.', 400);
  }
  return { automation_id: idOf(value.automation_id, 'the automation'), key_hash: value.key_hash };
};

const CHANGES: ReadonlySet<string> = new Set(AI_AUTOMATION_RECORD_START_CHANGES);

/** Ruling 17 — a change to preview: one of the rpcs that can let an automation's records start a recipe, and the
 *  request it is about to be sent with. */
const previewRequestOf = (raw: unknown): AiAutomationRecordStartsPreviewRequest => {
  const value = argsOf(raw, ['method', 'request'], 'Provide the change.');
  if (typeof value.method !== 'string' || !CHANGES.has(value.method)) {
    throw new RpcError('bad_request',
      'Recued previews a change to a dish, a trigger, an Always allow, a recipe or a pack.', 400);
  }
  const request = value.request;
  if (request === null || typeof request !== 'object' || Array.isArray(request)) {
    throw new RpcError('bad_request', 'Provide the change\'s request.', 400);
  }
  return { method: value.method as AiAutomationRecordStartsPreviewRequest['method'], request: request as Record<string, unknown> };
};

/** Part 5e — a price source to try or keep (§3.9): the automation; the source as its form sends it, or (`mayClear`, to
 *  keep) null, which takes the automation's away; and where its inputs come from, an email and the owner's own. */
const priceRequestOf = (raw: unknown, mayClear: boolean): {
  automation_id: string; price_source: AiAutomationPriceSourceDraft | null;
  email?: AiAutomationPriceEmailRef; inputs?: AiAutomationPriceInputs;
} => {
  const value = argsOf(raw, ['automation_id', 'price_source', 'email', 'inputs'], 'Provide the automation and its price source.');
  const automation_id = idOf(value.automation_id, 'the automation');
  let price_source: AiAutomationPriceSourceDraft | null = null;
  if (value.price_source !== null || !mayClear) {
    const parsed = parseAiAutomationPriceSource(value.price_source, false);
    if (!parsed.ok) throw new RpcError('bad_request', `Provide the price source: ${parsed.reason}.`, 400);
    price_source = parsed.source;
  }
  let email: AiAutomationPriceEmailRef | undefined;
  if (value.email !== undefined) {
    const ref = argsOf(value.email, ['slug', 'record_id'], 'Provide the email by its mailbox and its record.');
    email = { slug: idOf(ref.slug, 'the email\'s mailbox'), record_id: idOf(ref.record_id, 'the email') };
  }
  let inputs: AiAutomationPriceInputs | undefined;
  if (value.inputs !== undefined) {
    inputs = parseAiAutomationPriceInputs(value.inputs);
    if (inputs === undefined) {
      throw new RpcError('bad_request', `Provide the inputs as text, each one of ${AI_AUTOMATION_PRICE_WRITTEN_INPUTS.join(', ')}.`, 400);
    }
  }
  return { automation_id, price_source, ...(email !== undefined ? { email } : {}), ...(inputs !== undefined ? { inputs } : {}) };
};

export const makeAiAutomationCaseRpcHandlers = (
  cases: AiAutomationCaseControls | undefined,
): HandlerSlice<ServerRpcRegistry, Methods, WsClient> | undefined => {
  if (cases === undefined) return undefined;
  const owner = (client: WsClient): void => {
    if (!client.instance_id || client.client_kind !== 'webclient') {
      throw new RpcError('unauthorized', 'A case is worked from a paired webclient.', 401);
    }
  };
  const numberOf = (value: unknown): number => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new RpcError('bad_request', 'Provide a valid page position.', 400);
    }
    return value;
  };
  const gone = (): never => { throw new RpcError('not_found', AI_AUTOMATION_CASE_GONE, 404); };
  return {
    methods: [
      'ai_automation.case.get', 'ai_automation.case.take_over', 'ai_automation.case.hand_back', 'ai_automation.log.list',
      'ai_automation.cases.list', 'ai_automation.case.history',
      'ai_automation.cases.live', 'ai_automation.case.explain_mail', 'ai_automation.case.alternatives',
      'ai_automation.playbook.results',
      'ai_automation.playbooks.list', 'ai_automation.playbooks.save', 'ai_automation.playbook.versions', 'ai_automation.playbook.draft',
      'ai_automation.case.change_reminder',
      'ai_automation.cases.attention', 'ai_automation.case.offer',
      'ai_automation.what_it_does', 'ai_automation.setup', 'ai_automation.record_starts.preview',
      'ai_automation.price_source.try', 'ai_automation.price_source.set',
      'ai_automation.learned.list', 'ai_automation.learned.end', 'ai_automation.action.wrong_call', 'ai_automation.rehearsal.presets',
      'ai_automation.knowledge.read', 'ai_automation.waiting.list', 'ai_automation.booking.types', 'ai_automation.template.suggest',
      'ai_automation.auto.review', 'ai_automation.auto.switch_on', 'ai_automation.auto.turn_off',
      'ai_automation.limits.history', 'ai_automation.notify_first.messages', 'ai_automation.invoice_reminders.mailboxes',
      'ai_automation.case.visit_cancelled', 'ai_automation.case.done', 'ai_automation.tenant_requests.offers',
    ],
    handlers: {
      'ai_automation.cases.attention': async (raw, client) => {
        owner(client);
        const a = argsOf(raw, ['cursor']);
        const cursor = a.cursor === undefined ? undefined : argsOf(a.cursor, ['since', 'case_id']);
        if (!cases.attention) return gone();
        return cases.attention(cursor ? { cursor: {
          since: numberOf(cursor.since), case_id: idOf(cursor.case_id, 'the case'),
        } } : {});
      },
      'ai_automation.case.offer': async (raw, client) => {
        owner(client);
        const a = argsOf(raw, ['automation_id', 'case_id', 'conflict_id', 'edit', 'confirm','afternoons']);
        const review = (value: unknown) => {
          const r = argsOf(value, ['review_id', 'body']);
          if (typeof r.body !== 'string' || !r.body.trim() || r.body.length > 4096) {
            throw new RpcError('bad_request', 'Check the reply again.', 400);
          }
          return { review_id: idOf(r.review_id, 'the review'), body: r.body };
        };
        if (!cases.offer || (a.afternoons!==undefined && a.afternoons!==true) || (a.edit !== undefined && a.confirm !== undefined)) {
          throw new RpcError('bad_request', 'Review the reply before sending.', 400);
        }
        return cases.offer({
          automation_id: idOf(a.automation_id, 'the automation'), case_id: idOf(a.case_id, 'the case'),
          conflict_id: idOf(a.conflict_id, 'the availability check'),
          ...(a.afternoons===true && {afternoons:true}),
          ...(a.edit !== undefined && { edit: review(a.edit) }),
          ...(a.confirm !== undefined && { confirm: review(a.confirm) }),
        });
      },
      'ai_automation.case.change_reminder': async (raw,client)=>{
        owner(client);
        const a=argsOf(raw,['automation_id','case_id','id','due_at','minutes']);
        if (!cases.changeReminder || (a.minutes!==1440 && a.minutes!==2880)) {
          throw new RpcError('bad_request','Choose one day or two days.',400);
        }
        return cases.changeReminder({automation_id:idOf(a.automation_id,'the automation'),case_id:idOf(a.case_id,'the case'),
          id:numberOf(a.id),due_at:numberOf(a.due_at),minutes:a.minutes});
      },
      'ai_automation.playbooks.list':async(raw,client)=>{
        owner(client);
        argsOf(raw,[]);
        if (!cases.playbookShelf) return gone();
        return cases.playbookShelf();
      },
      'ai_automation.playbooks.save':async(raw,client)=>{
        owner(client);
        if (!cases.savePlaybook) return gone();
        const input=argsOf(raw,['id','revision','reusable','draft','base','remove','request_id']);
        if ('request_id' in input && ('revision' in input || 'id' in input || 'remove' in input)) {
          throw new RpcError('bad_request','Only new copies can use a save request ID.',400);
        }
        if ('remove' in input) {
          if (input.remove!==true || Object.keys(input).length!==3) throw new RpcError('bad_request','Check this draft.',400);
          return cases.savePlaybook({remove:true,id:idOf(input.id,'the draft'),revision:idOf(input.revision,'the revision')});
        }
        if (input.id!==undefined || input.revision!==undefined) {
          idOf(input.id,'the draft'); idOf(input.revision,'the revision');
        }
        return cases.savePlaybook(raw);
      },
      'ai_automation.playbook.versions':async(raw,client)=>{
        owner(client);
        if (!cases.versions) return gone();
        return cases.versions(idOf(argsOf(raw,['automation_id']).automation_id,'the automation'));
      },
      'ai_automation.playbook.draft':async(raw,client)=>{
        owner(client);
        if (!cases.versions) return gone();
        const a=argsOf(raw,['automation_id','version','draft','rule']);
        const automation_id=idOf(a.automation_id,'the automation');
        return cases.versions(automation_id,{automation_id,version:idOf(a.version,'the version'),
          draft:a.draft===null ? null:idOf(a.draft,'the draft'),rule:a.rule===null ? null:idOf(a.rule,'a rule')});
      },
      'ai_automation.playbook.results':async(raw,client)=>{
        owner(client);
        const a=argsOf(raw,['automation_id','version','compare','days']);
        if (!cases.results) return gone();
        if (a.days!==7 && a.days!==30) throw new RpcError('bad_request','Choose 7 or 30 days.',400);
        return cases.results({automation_id:idOf(a.automation_id,'the automation'),version:idOf(a.version,'the version'),
          ...(a.compare!==undefined && {compare:idOf(a.compare,'the previous version')}),days:a.days});
      },
      'ai_automation.cases.live': async (raw, client) => {
        owner(client);
        const a = argsOf(raw,['automation_id','cursor','group','review']);
        const cursor = a.cursor === undefined ? undefined : argsOf(a.cursor,['updated_at','case_id']);
        if (!cases.liveCases || (a.review !== undefined && typeof a.review !== 'boolean') ||
            ((cursor || a.group !== undefined) && !isLiveCaseGroup(a.group))) {
          throw new RpcError('bad_request','Choose a group of cases.',400);
        }
        return cases.liveCases({ automation_id:idOf(a.automation_id,'the automation'), review:a.review === true,
          ...(isLiveCaseGroup(a.group) && { group:a.group }),
          ...(cursor && { cursor:{ updated_at:numberOf(cursor.updated_at), case_id:idOf(cursor.case_id,'the case') } }) });
      },
      'ai_automation.case.explain_mail': async (raw, client) => {
        owner(client);
        const a = argsOf(raw,['automation_id','slug','record_id']);
        if (!cases.explainMail) return gone();
        return cases.explainMail({ automation_id:idOf(a.automation_id,'the automation'), slug:idOf(a.slug,'the mailbox'),
          record_id:idOf(a.record_id,'the email') });
      },
      'ai_automation.case.alternatives': async (raw, client) => {
        owner(client);
        const a = argsOf(raw,['automation_id','case_id','conflict_id','reviewed']);
        if (!cases.alternatives || (a.reviewed !== undefined && (typeof a.reviewed !== 'string' || !a.reviewed || a.reviewed.length>1000))) {
          throw new RpcError('bad_request','Check the draft again.',400);
        }
        return cases.alternatives({ automation_id:idOf(a.automation_id,'the automation'), case_id:idOf(a.case_id,'the case'),
          conflict_id:idOf(a.conflict_id,'the availability check'), ...(typeof a.reviewed === 'string' && { reviewed:a.reviewed }) });
      },
      'ai_automation.cases.list': async (raw, client) => {
        owner(client);
        const args = argsOf(raw, ['automation_id', 'cursor']);
        const cursor = args.cursor === undefined ? undefined : argsOf(args.cursor, ['updated_at', 'case_id']);
        return cases.casesPage({ automation_id: idOf(args.automation_id, 'the automation'),
          ...(cursor && { cursor: { updated_at: numberOf(cursor.updated_at), case_id: idOf(cursor.case_id, 'the case') } }) });
      },
      'ai_automation.case.history': async (raw, client) => {
        owner(client);
        const args = argsOf(raw, ['automation_id', 'case_id', 'cursor']);
        const cursor = args.cursor === undefined ? undefined : argsOf(args.cursor, ['at', 'position']);
        return cases.caseHistory({ automation_id: idOf(args.automation_id, 'the automation'), case_id: idOf(args.case_id, 'the case'),
          ...(cursor && { cursor: { at: numberOf(cursor.at), position: numberOf(cursor.position) } }) });
      },
      'ai_automation.case.get': async (raw, client) => { owner(client); return cases.caseView(refOf(raw)); },
      'ai_automation.case.take_over': async (raw, client) => {
        owner(client);
        return await cases.takeOver(idOf(argsOf(raw, ['case_id']).case_id, 'the case\'s id')) ?? gone();
      },
      'ai_automation.case.hand_back': async (raw, client) => {
        owner(client);
        return await cases.handBack(idOf(argsOf(raw, ['case_id']).case_id, 'the case\'s id')) ?? gone();
      },
      // D-410 slice 12e, its fifth part — the owner says a tenant's request is done (ruling 32).
      'ai_automation.case.visit_cancelled': async (raw,client) => {
        owner(client);
        const {case_id,revision} = argsOf(raw,['case_id','revision']);
        if (!cases.visitCancelled) throw new RpcError('unavailable','Visit changes are unavailable.',503);
        return await cases.visitCancelled(idOf(case_id,'a case'),idOf(revision,'the visit revision')) ?? gone();
      },
      'ai_automation.case.done': async (raw, client) => {
        owner(client);
        const done = await cases.requestDone(idOf(argsOf(raw, ['case_id']).case_id, 'the case\'s id'));
        if (done === 'not_a_request') throw new RpcError('bad_request', AI_AUTOMATION_CASE_NOT_A_REQUEST, 400);
        return done ?? gone();
      },
      // Slice 4b — the automation's log. An automation with none (or none left) answers no entries, never a refusal.
      'ai_automation.log.list': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'An AI automation\'s log is read from a paired webclient.', 401);
        }
        return cases.logPage(logRequestOf(raw));
      },
      // Slice 4b — the automation's What it does: every piece of it as it stands, read where it is set.
      'ai_automation.what_it_does': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'What an AI automation does is read from a paired webclient.', 401);
        }
        const automation_id = idOf(argsOf(raw, ['automation_id'], 'Provide the automation.').automation_id, 'the automation');
        return await cases.whatItDoes(automation_id)
          ?? (() => { throw new RpcError('not_found', AI_AUTOMATION_GONE, 404); })();
      },
      // Slice 4b — each AI automation's line on the Set up page, made from its What it does. Asked with nothing.
      'ai_automation.setup': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'The Set up page is read from a paired webclient.', 401);
        }
        if (raw !== undefined && raw !== null) argsOf(raw, [], 'Ask for the AI automations with nothing.');
        return cases.setup();
      },
      // Ruling 17 — what a change would let an automation's records start, before it goes. Sets nothing.
      'ai_automation.record_starts.preview': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'A change is previewed from a paired webclient.', 401);
        }
        const { method, request } = previewRequestOf(raw);
        return cases.recordStartsPreview(method, request);
      },
      // Part 5e — a price source tried on an email's inputs (sets nothing), and kept once its try holds.
      'ai_automation.price_source.try': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'A price source is tried from a paired webclient.', 401);
        }
        const { price_source, ...rest } = priceRequestOf(raw, false);
        return await cases.tryPriceSource({ ...rest, price_source: price_source! })
          ?? (() => { throw new RpcError('not_found', AI_AUTOMATION_GONE, 404); })();
      },
      'ai_automation.price_source.set': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'A price source is kept from a paired webclient.', 401);
        }
        return await cases.setPriceSource(priceRequestOf(raw, true))
          ?? (() => { throw new RpcError('not_found', AI_AUTOMATION_GONE, 404); })();
      },
      // Slice 7, part 3 — its learned rules, for its page and for Contracts. An automation with none answers none.
      'ai_automation.learned.list': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'An AI automation\'s learned rules are read from a paired webclient.', 401);
        }
        return cases.learnedRules(learnedRequestOf(raw));
      },
      'ai_automation.action.wrong_call': async (raw, client) => {
        owner(client);
        const input = argsOf(raw, ['automation_id', 'action_id']);
        const result = cases.wrongCall(idOf(input.automation_id, 'the automation'), idOf(input.action_id, 'the action'));
        if (!result) throw new RpcError('not_found', 'There is no completed action to correct here.', 404);
        return result;
      },
      // …and End rule. A rule that had ended or lapsed already answers `ended: false`: nothing was left to end.
      'ai_automation.learned.end': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'An AI automation\'s rule is ended from a paired webclient.', 401);
        }
        return cases.endLearnedRule(endRequestOf(raw));
      },
      // Slice 9 (ruling 27) — what each preset would have done, beside its grid's choices on its page.
      'ai_automation.rehearsal.presets': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'An AI automation\'s rehearsal is read from a paired webclient.', 401);
        }
        const automation_id = idOf(argsOf(raw, ['automation_id'], 'Provide the automation.').automation_id, 'the automation');
        return cases.rehearsalPresets(automation_id) ?? (() => { throw new RpcError('not_found', AI_AUTOMATION_GONE, 404); })();
      },
      // Slice 9, part 3 — what it knows and reads, for its settings: its notes, the owner's others, and its lookups.
      'ai_automation.knowledge.read': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'What an AI automation knows is read from a paired webclient.', 401);
        }
        const args = argsOf(raw, ['automation_id', 'for_setup'], 'Provide the automation.');
        const read = await cases.knowledgeRead(setupOrId(args));
        if (read === null) throw new RpcError('not_found', AI_AUTOMATION_GONE, 404);
        return read;
      },
      // Slice 10 — every call held for its time, for Today. Asked with nothing.
      'ai_automation.waiting.list': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'What waits to go is read from a paired webclient.', 401);
        }
        if (raw !== undefined && raw !== null) argsOf(raw, [], 'Ask for what waits to go with nothing.');
        return cases.waitingList();
      },
      // D-410 part 5c, step 4a — what a booking app can book, for where an automation's bookings go.
      'ai_automation.template.suggest': async (raw, client) => {
        owner(client);
        const { description, model } = argsOf(raw, ['description', 'model'], 'Describe the automation.');
        if (!cases.suggestTemplate || !isChatModelSourceId(model) || typeof description !== 'string'
          || !description.trim() || description.length > 1600) {
          throw new RpcError('bad_request', 'Choose a model and describe the automation in up to 1,600 characters.', 400);
        }
        return cases.suggestTemplate({ model, description: description.trim() });
      },
      'ai_automation.booking.types': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'Where an AI automation books is chosen from a paired webclient.', 401);
        }
        const args = argsOf(raw, ['automation_id', 'for_setup', 'app'], 'Provide the automation and the booking app.');
        const automation_id = setupOrId(args);
        if (!isAiAutomationBookingApp(args.app)) throw new RpcError('bad_request', 'Name a booking app: calcom, acuity or calendly.', 400);
        const types = await cases.bookingTypes(automation_id === null ? { for_setup: true, app: args.app } : { automation_id, app: args.app });
        if (types === null) throw new RpcError('not_found', AI_AUTOMATION_GONE, 404);
        return types;
      },
      // D-410 slice 10, part 4 — what switching Auto on would let it do. Sets nothing.
      'ai_automation.auto.review': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'An AI automation\'s Auto is reviewed from a paired webclient.', 401);
        }
        const automation_id = idOf(argsOf(raw, ['automation_id'], 'Provide the automation.').automation_id, 'the automation');
        return await cases.autoReview(automation_id) ?? (() => { throw new RpcError('not_found', AI_AUTOMATION_GONE, 404); })();
      },
      // …the owner's yes to that review, refused when it no longer holds…
      'ai_automation.auto.switch_on': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'An AI automation\'s Auto is switched on from a paired webclient.', 401);
        }
        const args = argsOf(raw, ['automation_id', 'review_digest'], 'Provide the automation and the review you read.');
        const automation_id = idOf(args.automation_id, 'the automation');
        if (typeof args.review_digest !== 'string' || !/^[0-9a-f]{64}$/u.test(args.review_digest)) {
          throw new RpcError('bad_request', 'Provide the review you read (its review_digest).', 400);
        }
        const switched = await cases.switchAutoOn({ automation_id, review_digest: args.review_digest });
        if (switched === null) throw new RpcError('not_found', AI_AUTOMATION_GONE, 404);
        if ('on_at' in switched) return { on_at: switched.on_at };
        if (switched.refused === 'not_switched_over') throw new RpcError('conflict', AI_AUTOMATION_AUTO_NOT_SWITCHED_OVER, 409);
        if (switched.refused === 'moved') throw new RpcError('conflict', AI_AUTOMATION_AUTO_REVIEW_MOVED, 409);
        throw new RpcError('unavailable', 'Recued could not keep Auto on its settings. Nothing changed.', 503);
      },
      // …and Turn off Auto: every cell asks again, and its learned rules end.
      'ai_automation.auto.turn_off': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'An AI automation\'s Auto is turned off from a paired webclient.', 401);
        }
        const automation_id = idOf(argsOf(raw, ['automation_id'], 'Provide the automation.').automation_id, 'the automation');
        const turned = cases.turnAutoOff(automation_id);
        if (turned === null) throw new RpcError('not_found', AI_AUTOMATION_GONE, 404);
        if (turned === 'unwritable') throw new RpcError('unavailable', 'Recued could not turn Auto off on its settings. Nothing changed.', 503);
        return turned;
      },
      // D-410 slice 10, part 4 — what its limits follow, for its settings: its busiest hour and day. Sets nothing.
      'ai_automation.limits.history': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'An AI automation\'s limits are read from a paired webclient.', 401);
        }
        const automation_id = idOf(argsOf(raw, ['automation_id'], 'Provide the automation.').automation_id, 'the automation');
        return cases.limitsHistory(automation_id) ?? (() => { throw new RpcError('not_found', AI_AUTOMATION_GONE, 404); })();
      },
      // Step 4c-2b — the messages its Notify first cells wait for, for its settings: the owner's, so asked with nothing.
      // Sets nothing: a message is turned on by `yours.change`.
      'ai_automation.notify_first.messages': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'The messages Notify first waits for are read from a paired webclient.', 401);
        }
        if (raw !== undefined && raw !== null) argsOf(raw, [], 'Ask for the messages with nothing.');
        return cases.dayMessages();
      },
      // D-410 slice 12b, its fourth part — the mailboxes an automation's invoice reminders may go from, for its setting.
      'ai_automation.invoice_reminders.mailboxes': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'Where an AI automation\'s reminders go from is chosen from a paired webclient.', 401);
        }
        const automation_id = idOf(argsOf(raw, ['automation_id'], 'Provide the automation.').automation_id, 'the automation');
        const read = cases.reminderMailboxes(automation_id);
        if (read === 'unavailable') {
          throw new RpcError('unavailable', 'This server cannot remind clients about invoices.', 503);
        }
        return read ?? (() => { throw new RpcError('not_found', AI_AUTOMATION_GONE, 404); })();
      },
      // D-410 slice 12e, its fifth part — what an automation's tenants' setting offers, for its form.
      'ai_automation.tenant_requests.offers': async (raw, client) => {
        if (!client.instance_id || client.client_kind !== 'webclient') {
          throw new RpcError('unauthorized', 'An AI automation\'s tenants\' setting is chosen from a paired webclient.', 401);
        }
        const automation_id = idOf(argsOf(raw, ['automation_id'], 'Provide the automation.').automation_id, 'the automation');
        const read = cases.tenantRequestsOffers(automation_id);
        if (read === 'unavailable') throw new RpcError('unavailable', 'This server cannot chase rent.', 503);
        return read ?? (() => { throw new RpcError('not_found', AI_AUTOMATION_GONE, 404); })();
      },
    },
  };
};
