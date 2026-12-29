import { chatReviewLanguage, reviewWords } from './chat-review-language.js';
import { taskReport } from './chat-report-text.js';
import { createHmac, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { runDueChecks } from './run-due-checks.js';
import {
  AUTOMATION_REVIEW_VERSION, RECUED_BUILTIN_SOURCE_ID, RpcError, canonicalJSONStringify,
  changesChatEnd, combineAutomationTime, type AutomationEarlierDraft,
  type AutomationCapabilityRequest, type AutomationControl, type AutomationPreview,
  type AutomationPreviewInput, type AutomationSavedPreview, type AutomationPrivateResult, type AutomationReceipt, type AutomationRef,
  type AutomationRequest, type AutomationReview, type AutomationStart, type AutomationStatus, type AutomationWatch,
} from '@recued/contracts';
import { encryptSync, decryptSync } from '../storage/secret-text.js';
import { checkCapability, connectedTaskLists, connectedTaskProviders, inspectTasks, localDay, shiftDay, mentionsNotifyingRecipe, type AutomationDiscovery } from './check-capability.js';
import { createPrivateMonitors, type MonitorDeps } from './private-monitors.js';
import type { ChatCalendarRef, MonitorCommand, MonitorSelection } from '@recued/contracts';
import { createReportSuggestions } from './report-suggestions.js';
import { rehearsal } from './chat-rehearsal.js';
import { describePrevious, readRefinement } from './refine-request.js';
import { completeTaskTime, readTimeChoice, fields, nextCheck, pastReportEnd, readPreview, readRef, readTiming, reference, resolveRequest } from './resolve-request.js';
import type { AutomationHistoryEstimate, AutomationTaskScope, ChatMailRef, ReminderMailReference } from '@recued/contracts';
import type { MailFollowUpService } from '../mail-follow-up-service.js';
import type { WsClient } from '../ws-server.js';
import { connectedTaskSource } from './chat-clarification.js';
import { emptyTaskQuestion, meetingLabel, meetingReviewTitle, proposalTool, proposedTime, reusableTaskIds, startScope, type ChatProposal, type ReportKind } from './chat-proposal.js';
import type { TaskScheduleSource } from './task-schedule-change.js';
import { freshLocalTask } from './selected-task-status.js';

export interface AutomationRequestDeps extends AutomationDiscovery {
  github?: import('./github-conversations.js').GithubConversations;
  growth?: import('./growth.js').GrowthService;
  db: Database.Database;
  workspace: string;
  key: () => Uint8Array | null;
  owner: (client: WsClient) => void;
  reply?: Pick<MailFollowUpService, 'draftReview' | 'startDraftOnly' | 'rehearseDraftOnly'>;
  mayReadMail?: () => boolean;
  suggestions?: () => boolean;
  monitors?: Pick<MonitorDeps,'work'|'allowed'|'meeting'|'invoices'|'protection'|'replies'>;
  now?: () => number;
  allow: (operation: 'preview' | 'activate' | 'tasks' | 'connected') => boolean;
}

interface ReviewedScope { source_id: string; binding: string; identities: string[] }
// Only inside the sealed record. Old Chat proposals could mistake a list
// source for a start date or the end of a reporting week for a cutoff.
interface Draft { review: AutomationReview; scope: ReviewedScope; schedule_version?: 1 | 2 }
interface Job { view: AutomationWatch; scope: ReviewedScope; original?: string }
interface Origin { start: AutomationStart; schedule_version?: 1 | 2; zone?: string; binding?: string; identities?: string[]; mail?: ReminderMailReference; invoiceRef?:string }
interface Row { id: string; revision: number; payload: string }
const day = 86_400_000;
const checkSchedule = 'Check the schedule in Edit before approving this earlier Chat draft.';
function earlierRepeat({start,schedule_version}:Origin) {
  if (schedule_version===2 || start.kind!=='request' || start.monitor || start.reply || start.saved_report) return false;
  const t=start.timing ?? start.incomplete;
  // Version 1 checked frequency but could miss the end of a daily run.
  if (schedule_version===1) return t?.kind==='daily';
  return !!t && (t.kind==='weekly' || t.kind==='daily' || !!start.incomplete?.weekday ||
    !!start.incomplete?.through || !!start.incomplete?.skip_dates || !!start.incomplete?.choose_dates);
}
function earlierReview({review,schedule_version}:Draft) {
  if (!review.session_id || review.saved_report || schedule_version===2) return false;
  return schedule_version===1 ? review.request.timing.kind==='daily' : review.request.timing.kind!=='once';
}

const changed = (message = 'This review changed. Open the latest version.'): never => {
  throw new RpcError('conflict', message, 409);
};
const unavailableHere = (): never => {
  throw new RpcError('forbidden', 'This check is unavailable. Check your permissions and server settings.', 403);
};

/** Scoped jobs have no generic schedule or prompt representation. Older servers
 * leave them inert. Every state transition and its private result share a
 * single immediate transaction, with no network, callbacks or await between. */
export const createAutomationRequests = (deps: AutomationRequestDeps) => {
  const { db, workspace } = deps;
  const clock = deps.now ?? Date.now;
  const chat = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chat_messages'").get();
  if (chat) db.exec(`
    CREATE TABLE IF NOT EXISTS automation_chat_starts (
      workspace TEXT NOT NULL, id TEXT PRIMARY KEY, revision INTEGER NOT NULL,
      message_id TEXT NOT NULL UNIQUE REFERENCES chat_messages(message_id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL, payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS automation_chat_recent ON automation_chat_starts(workspace, expires_at);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS automation_proposals (
      workspace TEXT NOT NULL, id TEXT PRIMARY KEY, revision INTEGER NOT NULL,
      submission TEXT NOT NULL, fingerprint TEXT NOT NULL, state TEXT NOT NULL,
      expires_at INTEGER NOT NULL, payload TEXT NOT NULL, UNIQUE(workspace, submission)
    );
    CREATE TABLE IF NOT EXISTS automation_private_jobs (
      workspace TEXT NOT NULL, id TEXT PRIMARY KEY, proposal_id TEXT NOT NULL UNIQUE,
      revision INTEGER NOT NULL, pattern TEXT NOT NULL, state TEXT NOT NULL,
      next_at INTEGER, changed_at INTEGER NOT NULL, payload TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS automation_private_pattern ON automation_private_jobs(workspace,pattern)
      WHERE state IN ('active','paused','held');
    CREATE INDEX IF NOT EXISTS automation_private_due ON automation_private_jobs(workspace,state,next_at);
    CREATE TABLE IF NOT EXISTS automation_private_results (
      job_id TEXT NOT NULL, due_at INTEGER NOT NULL, checked_at INTEGER NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY(job_id,due_at)
    );
  `);
  const key = () => deps.key() ?? unavailableHere();
  const aad = (id: string, revision: number) => canonicalJSONStringify(['automation-v3', workspace, id, revision]);
  const seal = (id: string, revision: number, value: unknown) =>
    encryptSync(JSON.stringify(value), key(), aad(id, revision));
  const open = <T>(row: Row): T => JSON.parse(decryptSync(row.payload, key(), aad(row.id, row.revision))) as T;
  const hash = (value: unknown) => createHmac('sha256', key()).update(canonicalJSONStringify([workspace, value])).digest('hex');
  const pattern = (request: AutomationRequest) => hash(request.scope.kind === 'selected'
    ? { ...request, scope: { kind: 'selected', ids: [...request.scope.ids].sort() } } : request);
  // A pending selection may outlive a connection or its read permission.
  const taskAccess = ():AutomationDiscovery => deps.connected && !deps.allow('connected')
    ? {...deps,connected:undefined} : deps;
  const mayRun = (scope: ReviewedScope) => deps.allow('tasks') && deps.mayRead()
    && (scope.source_id === RECUED_BUILTIN_SOURCE_ID('task') || deps.allow('connected'));
  const activatable = (scope: ReviewedScope) => deps.allow('activate') && deps.allow('preview') && mayRun(scope);
  const mayShow = (request: AutomationRequest, scope: ReviewedScope, now: number) => {
    if (!deps.mayRead()) return false;
    if (scope.source_id === RECUED_BUILTIN_SOURCE_ID('task')) return true;
    if (!deps.allow('connected')) return false;
    try {
      const current = inspectTasks(taskAccess(), request.scope, now, scope);
      return !('verdict' in current) && current.proof.tasks.every(t => t.status !== 'unknown');
    } catch { return false; }
  };
  const visibleJob = ({view,scope}:Job, now:number): AutomationWatch => {
    if (mayShow(view.request,scope,now)) return view;
    return {
      restricted:true, id:view.id, revision:view.revision, status:view.status, receipt:view.receipt,
      source:'Task access unavailable', titles:[], request:{...view.request,scope:{kind:'selected',ids:[]}},
      ...(view.next_at && {next_at:view.next_at}),
      ...(view.last && {last:{...view.last,tasks:[],issue:'Review task access in Settings.'}}),
    };
  };
  const getDraft = (ref: AutomationRef, now: number): Draft => {
    const row = db.prepare(`SELECT * FROM automation_proposals WHERE workspace=? AND id=? AND revision=?
      AND state='review' AND expires_at>?`).get(workspace, ref.id, ref.revision, now) as Row | undefined;
    if (!row) return changed('This review changed or expired. Start a new review.');
    const draft = open<Draft>(row);
    if (earlierReview(draft)) draft.review.needs_schedule_review=true;
    draft.review.can_activate = !draft.review.needs_schedule_review && activatable(draft.scope);
    return draft;
  };
  const equivalent = (request: AutomationRequest): Job | null => {
    const row = db.prepare(`SELECT * FROM automation_private_jobs WHERE workspace=? AND pattern=?
      AND state IN ('active','paused','held')`).get(workspace, pattern(request)) as Row | undefined;
    return row ? open<Job>(row) : null;
  };
  const finishDraft = (id: string, state: 'activated' | 'discarded' | 'superseded') => {
    db.prepare("UPDATE automation_proposals SET state=?, payload='' WHERE workspace=? AND id=? AND state='review'")
      .run(state, workspace, id);
  };
  const collect = (now: number) => {
    suggestions?.collect(now);
    if (chat) db.prepare('DELETE FROM automation_chat_starts WHERE workspace=? AND expires_at<=?').run(workspace, now);
    db.prepare('DELETE FROM automation_proposals WHERE workspace=? AND expires_at<=?').run(workspace, now);
    db.prepare(`DELETE FROM automation_private_results WHERE checked_at<? AND job_id IN
      (SELECT id FROM automation_private_jobs WHERE workspace=?)`).run(now - 30 * day, workspace);
  };
  const canPropose = (kind: 'task' | 'reply' | MonitorSelection['kind'] = 'task') => chat && deps.allow('preview') && !!deps.key()
    && (kind === 'reply' ? !!deps.reply && !!deps.mayReadMail?.() : kind === 'task' ? deps.mayRead() : !!deps.monitors?.allowed(kind));
  const mayReview = (scope: ChatProposal['scope']) => {
    if (scope==='invoice_once' || scope==='invoice_overdue_once') return canPropose('invoices') && !!deps.monitors?.invoices?.claims.canSendOnce()
      && !!deps.monitors.invoices.claims.senders().length;
    if (scope==='saved_once') return deps.allow('tasks') && canPropose() && hasActiveReport();
    if (scope === 'draft_on_no_reply') return canPropose('reply');
    if (scope === 'meeting' || scope === 'protection' || scope === 'project' || scope === 'invoices' || scope === 'commitments')
      return canPropose(scope);
    return deps.allow('tasks') && canPropose();
  };
  const bookPattern = () => {
    const source = canPropose('invoices') && deps.monitors?.invoices?.source();
    return source ? hash(['overdue',source,deps.zone(),'owner']) : undefined;
  };
  const offerAllowed = () => !!deps.suggestions?.() && (canPropose() || canPropose('invoices'));
  const suggestions = chat ? createReportSuggestions(db, workspace, offerAllowed, clock, bookPattern) : null;
  const reportKey = (scope: AutomationTaskScope) => hash(['report', scope, deps.zone(), 'owner']);
  const reportNow = (kind: ReportKind, ownerWords?: string) => {
    const lang=chatReviewLanguage(ownerWords);
    const say=reviewWords(lang);
    if (kind === 'invoices' || kind === 'invoice_clients') {
      try {
        if (canPropose('invoices') && deps.monitors?.invoices) {
          const {text,proof} = db.transaction(()=>deps.monitors!.invoices!.current(clock(),deps.zone(),kind === 'invoice_clients',ownerWords))();
          return proof ? {text,revision:hash(proof)} : {text};
        }
      } catch { return {text:say('I couldn’t verify every invoice. Choose specific invoice numbers in Automation.','No pude verificar todas las facturas. Elige números concretos en Automatización.',
        'すべての請求書を確認できませんでした。自動化で請求書番号を指定してください。','無法核對每張發票。請在自動化中指定發票號碼。')}; }
      return {text:say('Connect Invoice Book and allow invoice reads to check overdue balances.','Conecta Invoice Book y permite leer facturas para comprobar los saldos vencidos.',
        '期限切れの残高を確認するには Invoice Book に接続し、請求書の読み取りを許可してください。','請連接 Invoice Book 並允許讀取發票，才能查看逾期餘額。')};
    }
    if (!canPropose() || !deps.allow('tasks')) return { text: say('Task reports are unavailable.','Los informes de tareas no están disponibles.',
      'タスクレポートは利用できません。','目前無法使用任務報告。') };
    const now = clock(), zone = deps.zone();
    const read = inspectTasks(taskAccess(), { kind, source_id: RECUED_BUILTIN_SOURCE_ID('task') }, now);
    if ('verdict' in read) return { text: read.message };
    const { tasks, revision } = read.proof;
    return {text:taskReport(lang,kind,zone,now,tasks,read.deadlines),revision};
  };
  const currentSchedule=(session:string,source:NonNullable<ChatProposal['schedule_source']>,
    scope:string|undefined,zone:string|undefined,timing:AutomationStart['timing'])=>{
    const current=taskScheduleSource(session,source.answer);
    return !!current && current.version===source.version && current.zone===zone &&
      current.scope===scope && !!timing && nextCheck(timing,current.zone,clock())!==null;
  };
  const remember = db.transaction((origin: Origin, request?: string, source?: ChatProposal['schedule_source']) => {
    const { id, session_id, message_id } = origin.start;
    // The owner may have edited, discarded or approved the source while
    // Chat saved its answer. The new draft must still refer to that revision.
    if (source && (origin.start.reply_to!==source.answer ||
      !currentSchedule(session_id,source,origin.start.scope?.kind,origin.zone,origin.start.timing))) return false;
    if (request && !db.prepare("SELECT 1 FROM chat_messages WHERE session_id=? AND message_id=? AND role='user'")
      .get(session_id, request)) return false;
    const stored = db.prepare(`INSERT OR IGNORE INTO automation_chat_starts (workspace,id,revision,message_id,expires_at,payload)
      SELECT ?,?,1,message_id,?,? FROM chat_messages WHERE session_id=? AND message_id=? AND role='assistant'`)
      .run(workspace, id, clock() + day, seal(id, 1, origin), session_id, message_id).changes;
    if (stored && request) db.prepare('INSERT INTO automation_request_sources VALUES (?,?)').run(id, request);
    return stored === 1;
  }).immediate;
  const fromAnswer = (session_id: string, message_id: string, proposal: ChatProposal | undefined,
    results: Parameters<typeof reusableTaskIds>[0], mail?: readonly ChatMailRef[], request?: string, calendar?: readonly ChatCalendarRef[], replyTo?:string) => {
    if (emptyTaskQuestion(proposal)) return;
    if (proposal?.schedule_source) {
      if (replyTo && replyTo!==proposal.schedule_source.answer || mail?.length || calendar?.length ||
        proposal.report || !currentSchedule(session_id,proposal.schedule_source,proposal.scope,deps.zone(),proposal.timing)) return;
      replyTo=proposal.schedule_source.answer;
    }
    if (proposal?.scope==='invoice_once' || proposal?.scope==='invoice_overdue_once' || proposal?.scope==='saved_once') {
      if (mail?.length || calendar?.length || !mayReview(proposal.scope) || proposal.timing || proposal.report) return;
      const start:AutomationStart={id:randomUUID(),session_id,message_id,kind:'request',titles:[]};
      if (proposal.scope!=='saved_once') {
        if (proposal.incomplete) return;
        const binding=bookPattern();
        if (binding) remember({start:{...start,monitor:{kind:'invoices',
          ...(proposal.scope==='invoice_once' ? {one_reminder:true} : {overdue_once:true})}},binding},request);
      } else {
        const date=proposal.incomplete?.date;
        remember({start:{...start,saved_report:date ? {date} : {}},zone:deps.zone()},request);
      }
      return;
    }
    if (proposal && (proposal.scope === 'meeting' || proposal.scope === 'protection' || proposal.scope === 'project' || proposal.scope === 'commitments' || proposal.scope === 'invoices')) {
      const kind = proposal.scope;
      if (!canPropose(kind) || mail?.length || (kind === 'meeting' || kind === 'protection' ? calendar?.length !== 1 : calendar?.length)) return;
      if (proposal.report && (kind !== 'invoices' || !['invoices','invoice_clients'].includes(proposal.report)
        || !proposal.verified || proposal.verified !== reportNow(proposal.report).revision)) return;
      const event = calendar?.[0];
      const binding = kind === 'invoices' ? bookPattern() : undefined;
      if (kind === 'invoices' && !binding) return;
      if (proposal.reminders && (kind!=='invoices' || proposal.report || proposal.timing)) return;
      const limit=proposal.invoice_limit, when=proposal.timing;
      if (limit) {
        if (kind!=='invoices' || proposal.invoice_zone!==deps.zone() || proposal.report || proposal.reminders) return;
        if (limit.kind==='new_overdue') {
          if (when || proposal.invoice_ref) return;
        } else {
          if (!proposal.invoice_ref || when && (when.kind!=='daily' || when.skip_dates)) return;
          if (limit.kind==='unpaid' ? !when || when.through
            : limit.time ? !when || when.through!==limit.through || when.time!==limit.time : when!==undefined) return;
        }
      }
      const title = kind==='meeting' && event ? meetingReviewTitle(event,results) : undefined;
      const start: AutomationStart = {id:randomUUID(),session_id,message_id,kind:proposal.report ? 'result' : 'request',titles:title?[title]:[],
        monitor:{ kind,...(event ? {event:{slug:event.slug,record_id:event.record_id}} : {}),
          ...(proposal.reminders && {reminders:proposal.reminders}),
          ...(proposal.invoice_limit && {invoice_limit:proposal.invoice_limit}),
          ...(proposal.minutes !== undefined && {minutes:proposal.minutes}) },
        ...(when && {timing:when}) };
      const constraint=proposal.invoice_limit && {zone:proposal.invoice_zone,...(proposal.invoice_ref && {invoiceRef:proposal.invoice_ref})};
      if (remember({start,...constraint,...(binding && {binding})},request) && request && proposal.report === 'invoices' && binding)
        suggestions?.record(start,request,binding,localDay(clock(),deps.zone()));
      return;
    }
    if (calendar?.length) return;
    if (mail?.length || proposal?.scope === 'draft_on_no_reply') {
      if (!canPropose('reply') || mail?.length !== 1 || proposal?.scope !== 'draft_on_no_reply') return;
      return deps.reply!.draftReview(mail[0]!).then(checked => {
        if (!checked || !canPropose('reply') || (proposal.existingOnly && (!checked.reply.existing || proposal.timing))) return;
        remember({ start: { id: randomUUID(), session_id, message_id, kind: 'request', titles: [],
          reply: checked.reply, ...(proposal.timing ? { timing: proposal.timing } : {}) },
          binding: checked.fingerprint, mail: checked.ref, zone: deps.zone() }, request);
      });
    }
    if (!canPropose()) return;
    const ids = reusableTaskIds(results);
    if (!proposal && !ids.length) return;
    const scope = startScope(proposal, ids);
    const now = clock();
    const checked = scope ? inspectTasks(taskAccess(), scope, now) : null;
    if (checked && 'verdict' in checked) return;
    if (proposal?.report && (!checked || proposal.verified !== checked.proof.revision)) return;
    // The records can change while Chat saves its answer. Never attach
    // a different selection or a newer status to the earlier readout.
    if (!proposal && checked && results.every(call=>call.tool_name==='work.read')) {
      const tasks=checked.proof.tasks;
      if (!mayReview('selected') || tasks.length!==results.length || results.some((call,i)=>{
        const row=freshLocalTask(call.result);
        return !row || row.title!==tasks[i]!.title || (row.done?'done':'open')!==tasks[i]!.status;
      })) return;
    }
    const id = randomUUID();
    const start: AutomationStart = {
      id, session_id, message_id, kind: proposal && !proposal.report ? 'request' : 'result',
      ...(scope ? { scope } : {}), ...(proposal?.timing ? { timing: proposal.timing } : {}),
      ...(proposal && !proposal.report && {
        revision:1, ...(proposal.incomplete && {incomplete:proposal.incomplete}),
        ...(proposal.scope==='selected' && !scope && {selection_needed:true as const}), ...(replyTo && {reply_to:replyTo}),
      }),
      titles: scope?.kind === 'selected' && checked ? checked.proof.tasks.map(task => task.title) : [],
    };
    const origin: Origin = { start, schedule_version:2, zone:deps.zone(), ...(checked ? { identities: checked.identities, binding: checked.binding } : {}) };
    if (remember(origin, request, proposal?.schedule_source) && proposal?.report && request && scope && checked && checked.proof.tasks.length <= 50)
      suggestions?.record(start, request, reportKey(scope), localDay(now, deps.zone()));
  };
  const readOrigin = (id: string, now: number): Origin => {
    if (!chat) return changed();
    const row = db.prepare('SELECT * FROM automation_chat_starts WHERE workspace=? AND id=? AND expires_at>?')
      .get(workspace, id, now) as Row | undefined;
    if (!row) return changed('The original result expired or was removed. Choose the source again.');
    const origin = open<Origin>(row);
    if (origin.start.monitor?.kind === 'invoices' && (!origin.binding || origin.binding !== bookPattern()))
      return changed('Invoice Book changed. Check the current book again.');
    if (origin.start.monitor?.invoice_limit && origin.zone!==deps.zone()) return changed();
    return origin;
  };
  const monitors = deps.monitors && createPrivateMonitors({ ...deps.monitors, db, workspace, key:deps.key, now:clock,
    zone:deps.zone, preview:()=>deps.allow('preview'), activate:() => deps.allow('activate') && deps.allow('preview'),
    // Called inside the monitor transaction. Keep the original Chat links
    // and expiry. A failed review must leave the previous choice intact.
    changeMeeting:(start,selection,title)=>{
      if (!canPropose('meeting')) return unavailableHere();
      const prior=start.revision ?? 1, revision=prior+1, label=meetingLabel(title);
      const next:Origin={start:{...start,revision,monitor:selection,titles:label?[label]:[]}};
      const saved=db.prepare('UPDATE automation_chat_starts SET revision=?,payload=? WHERE workspace=? AND id=? AND revision=? AND expires_at>?')
        .run(revision,seal(start.id,revision,next),workspace,start.id,prior,clock());
      if (saved.changes!==1) return changed();
    },
    origin:(id,selection) => {
      const origin=readOrigin(id,clock());
      // A number in the request may veto a different invoice. It never selects one.
      const limit=origin.start.monitor?.invoice_limit;
      if (selection && limit && limit.kind!=='new_overdue' &&
        (selection.kind!=='invoices' || selection.action!=='watch' || selection.refs[0]!==origin.invoiceRef))
        return changed('Enter the same invoice number as in your request.');
      return origin.start;
    } });
  const replyChoice = (raw: unknown, client: WsClient, preview=false) => {
    const { start_id, timing, time_zone, recipient } = fields(raw, ['start_id', 'timing', 'time_zone', 'recipient']);
    const id = reference(start_id), token = client.client_token_id;
    const authorized = () => {
      deps.owner(client);
      if (!token || token !== client.client_token_id || !canPropose('reply') || (!preview && !deps.allow('activate'))) unavailableHere();
      if (time_zone !== deps.zone() || !readOrigin(id, clock()).mail) changed();
    };
    authorized();
    const origin = readOrigin(id, clock()), review = origin.start.reply;
    if (!origin.mail || !origin.binding || !review || (review.existing && (preview || review.existing.id !== 'mfw_' + id)))
      return changed('Open the current reply watch in Mail.');
    const when = readTiming(timing);
    const check_at = when.kind === 'once' ? nextCheck(when, deps.zone(), 0) : null;
    if (!check_at || typeof recipient !== 'string' || !review.recipients.includes(recipient))
      throw new RpcError('bad_request', 'Choose one recipient and an unambiguous date and time.', 400);
    const input={creation_id:id,mail_ref:origin.mail,check_at,waiting_for:{address:recipient,recipients:review.recipients}};
    return {origin,review,input,token:token!,authorized,binding:origin.binding};
  };
  const rehearse = async (raw:unknown,client:WsClient) => {
    deps.owner(client);
    if (!deps.allow('preview')) return unavailableHere();
    const {kind}=fields(raw,['kind','review','choice']);
    if (kind==='overdue_reminders' && monitors)
      return monitors.previewOverdue(fields(raw,['kind','choice']).choice);
    if (kind==='monitor' && monitors)
      return monitors.rehearse(fields(raw,['kind','review']).review);
    if (kind!=='reply') return unavailableHere();
    const {input,review,token,authorized,binding}=replyChoice(fields(raw,['kind','choice']).choice,client,true);
    await deps.reply!.rehearseDraftOnly(input.mail_ref,input.check_at,input.waiting_for,token,authorized,binding);
    authorized();
    const zone=deps.zone();
    const deadline=new Intl.DateTimeFormat('en-US',{timeZone:zone,dateStyle:'medium',timeStyle:'short'}).format(input.check_at);
    return rehearsal({heading:'No newer messages in this saved conversation',
      items:['Waiting for '+input.waiting_for.address+' · '+review.subject,
        'If they reply by '+deadline+' · '+zone+', the watch stops.',
        'Otherwise, prepare one private draft for your review.'],
      detail:'Based on indexed mail. No watch started. No draft saved or sent.'},clock(),zone);
  };
  const reply = async (raw: unknown, client: WsClient) => {
    const {origin,review,input,token,authorized,binding}=replyChoice(raw,client);
    const id=input.creation_id;
    const watch = await deps.reply!.startDraftOnly(input,token,authorized,binding);
    authorized();
    review.existing = { id: watch.id, at: watch.check_at, automated: watch.automation_follows_up === true };
    db.prepare('UPDATE automation_chat_starts SET revision=2,payload=? WHERE workspace=? AND id=? AND revision=1')
      .run(seal(id, 2, origin), workspace, id);
    return watch;
  };
  const visibleStart=(origin:Origin,now:number):AutomationStart|undefined=>{
    const s=earlierRepeat(origin) ? {...origin.start,needs_schedule_review:true as const} : origin.start;
    if (!canPropose(s.reply?'reply':s.monitor?.kind ?? 'task')) return;
    if (s.kind!=='request' || s.scope?.kind!=='selected') return s;
    try {
      const read=inspectTasks(taskAccess(),s.scope,now);
      if ('verdict' in read || read.binding!==origin.binding || hash(read.identities)!==hash(origin.identities)) return;
      return {...s,titles:read.proof.tasks.map(t=>t.title),
        ...(read.proof.completion!=='recued' && {selected_source:read.proof.source})};
    } catch {return;}
  };
  // A completed answer can supply the subject of a *question*. Keep its
  // IDs, titles and old authority out of Chat. The original answer remains
  // the only place to begin its review, with the normal source checks.
  const quotedReport = (session:string,message:string) => {
    if (!chat || !deps.allow('preview') || !deps.key()) return;
    const now=clock();
    const row=db.prepare('SELECT id FROM automation_chat_starts WHERE workspace=? AND message_id=? AND expires_at>?')
      .get(workspace,message,now) as {id:string}|undefined;
    if (!row) return;
    try {
      const origin=readOrigin(row.id,now), s=origin.start;
      if (s.kind!=='result' || s.session_id!==session || s.message_id!==message || !visibleStart(origin,now)) return;
      if (s.monitor?.kind==='invoices') return 'invoices' as const;
      if (!s.scope || !deps.allow('tasks') || origin.zone!==deps.zone()) return;
      const current=inspectTasks(taskAccess(),s.scope,now);
      if ('verdict' in current || current.binding!==origin.binding ||
        s.scope.kind==='selected' && hash(current.identities)!==hash(origin.identities)) return;
      return s.scope.kind;
    } catch { return; }
  };
  // A correction can check the hour of a still-pending draft. It can't
  // reuse a different email, an existing watch or a previous time zone.
  const pendingReplyTime=(session:string,message:string,mail:Pick<ChatMailRef,'slug'|'record_id'>) => {
    if (!canPropose('reply')) return;
    const row=db.prepare('SELECT * FROM automation_chat_starts WHERE workspace=? AND message_id=? AND expires_at>?')
      .get(workspace,message,clock()) as Row|undefined;
    if (!row) return;
    const {start:s,mail:ref,zone}=open<Origin>(row);
    if (s.kind!=='request' || s.session_id!==session || s.message_id!==message || zone!==deps.zone() ||
        ref?.slug!==mail.slug || ref.record_id!==mail.record_id || !s.reply || s.reply.existing) return;
    return s.timing?.kind==='once' ? s.timing.time : undefined;
  };
  // A relative delay may only refer to this event's own private review.
  // The words of an earlier assistant answer cannot supply a duration.
  const meetingDelay=(session:string,message:string,event:Pick<ChatCalendarRef,'slug'|'record_id'>) => {
    if (!canPropose('meeting')) return;
    const row=db.prepare('SELECT * FROM automation_chat_starts WHERE workspace=? AND message_id=? AND expires_at>?')
      .get(workspace,message,clock()) as Row|undefined;
    if (!row) return;
    const s=open<Origin>(row).start;
    const check=s.monitor;
    if (s.kind!=='request' || s.session_id!==session || s.message_id!==message || check?.kind!=='meeting'
      || check.event?.slug!==event.slug || check.event.record_id!==event.record_id) return;
    return check.minutes;
  };
  // Preview consumes the start. An edit replaces the review while keeping
  // its link to the answer. Read only the settings, never the task contents.
  const taskAtAnswer=(session:string,message:string,expected?:import('./prepare-chat.js').PendingTaskTiming)=>{
    if (!canPropose() || !deps.allow('tasks')) return;
    // A change in View flow can supersede an earlier owner message.
    // A short edit must not discard exclusions or undo a later change.
    const compatible=(timing:AutomationStart['timing'])=>!expected || (expected.kind==='unchanged'
      ? !!timing && canonicalJSONStringify(timing)===canonicalJSONStringify(expected.timing)
      : expected.kind==='weekly'
      ? timing?.kind==='weekly' && timing.weekday===expected.weekday &&
        (expected.time===undefined || timing.time===expected.time) && !timing.through && !timing.skip_dates?.length
      : timing?.kind==='daily' && timing.time===expected.time && timing.through===expected.through && !timing.skip_dates?.length);
    const now=clock();
    const rows=db.prepare(`SELECT 'start' AS kind,id,revision,payload FROM automation_chat_starts
      WHERE workspace=? AND message_id=? AND expires_at>?
      UNION ALL
      SELECT 'review',p.id,p.revision,p.payload FROM automation_review_evidence e
      JOIN automation_proposals p ON p.id=e.review_id
      WHERE p.workspace=? AND e.answer_id=? AND p.state='review' AND p.expires_at>? LIMIT 2`)
      .all(workspace,message,now,workspace,message,now) as (Row & {kind:'start'|'review'})[];
    if (rows.length!==1) return;
    const row=rows[0]!;
    const version=()=>hash([row.kind,row.id,row.revision]);
    if (row.kind==='start') {
      const origin=open<Origin>(row);
      if (earlierRepeat(origin)) return;
      const {start:s,zone}=origin;
      if (s.session_id!==session || s.message_id!==message || s.reply || s.monitor ||
        s.saved_report || zone!==deps.zone() || !compatible(s.timing)) return;
      const builtin=s.scope && s.scope.kind!=='selected' && s.scope.source_id===RECUED_BUILTIN_SOURCE_ID('task');
      if (s.kind==='result') return s.scope ? {kind:'result' as const,scope:s.scope.kind,zone,builtin,version} : undefined;
      if (s.kind!=='request') return;
      const scope=s.scope?.kind ?? (s.selection_needed ? 'selected' : 'ask');
      return {kind:'draft',scope,timing:s.timing,zone,builtin,version} as const;
    }
    const draft=open<Draft>(row);
    if (earlierReview(draft)) return;
    const {review,scope}=draft;
    if (review.session_id!==session || review.message_id!==message || review.saved_report ||
      review.request.time_zone!==deps.zone() || !mayRun(scope) || !compatible(review.request.timing)) return;
    return {kind:'review' as const,scope:review.request.scope.kind,timing:review.request.timing,zone:review.request.time_zone,
      builtin:scope.source_id===RECUED_BUILTIN_SOURCE_ID('task'),version};
  };
  // A fresh open or due-week list has no record IDs to carry over.
  // Other task lists must stay in their own editor.
  const taskScheduleSource=(session:string,message:string):TaskScheduleSource|null|undefined=>{
    const current=taskAtAnswer(session,message);
    if (!current) return;
    const {scope,zone}=current;
    if (!current.builtin || !zone || (scope!=='open' && scope!=='due_week')) return null;
    const timing=current.kind==='result' ? undefined : current.timing;
    if (current.kind!=='result' && !timing) return null;
    return {answer:message,version:current.version(),scope,zone,timing};
  };
  const pendingTaskScope=(session:string,message:string,expected?:import('./prepare-chat.js').PendingTaskTiming)=>{
    const current=taskAtAnswer(session,message,expected);
    return current?.kind==='result' ? undefined : current?.scope;
  };
  // Recheck the exact answer after a failed change. The owner may have
  // edited, approved or discarded it on a second client during the call.
  const taskChangeNotice=(session:string,message:string)=>{
    const current=taskAtAnswer(session,message);
    if (!current) return;
    if (current.kind==='result')
      return 'This request didn’t schedule a check. To repeat the earlier result, choose “Do this regularly” on that answer.';
    const {timing,zone}=current;
    const when=timing ? ' '+proposedTime(timing,zone).trim() : '';
    const skips=timing && timing.kind!=='once' && timing.skip_dates?.length ? ' Check the skipped dates too.' : '';
    return 'Your change didn’t go through. The earlier '+current.kind+' is still pending.'
      +when+skips+' Edit or discard it if those settings are no longer right.';
  };
  // Look up the exact assistant reply. A quote in owner text, a nearby job
  // or an old result is never a pending draft. Keep IDs and titles local.
  const quotedTask = (session:string,message:string):import('./prepare-chat.js').QuotedTask|undefined => {
    if (!chat || !deps.allow('tasks') || !canPropose()) return;
    const at=clock();
    const row=db.prepare('SELECT * FROM automation_chat_starts WHERE workspace=? AND message_id=? AND expires_at>?')
      .get(workspace,message,at) as Row|undefined;
    if (!row) return;
    const origin=open<Origin>(row), s=origin.start;
    if (earlierRepeat(origin) || s.session_id!==session || s.message_id!==message || s.kind!=='request' || s.reply || s.monitor || s.saved_report ||
      !origin.zone || origin.zone!==deps.zone() || !visibleStart(origin,at)) return;
    return {zone:origin.zone,scope:s.scope?.kind ?? 'ask',
      timing:s.timing ?? s.incomplete ?? {}};
  };
  // Only a still undecided task list can supply a schedule for a list
  // answer. A fixed selection with no IDs yet is not an undecided list.
  const pendingList = (session:string,message:string) =>
    pendingTaskScope(session,message)==='ask' ? quotedTask(session,message) : undefined;
  // A second request may be independent. Only the paired owner's explicit
  // choice can retire another proposal. No running job is accepted here.
  const priorTask = (ref: AutomationEarlierDraft | undefined, origin:Origin|undefined, now:number) => {
    const earlier = ref && 'review' in ref ? getDraft(ref.review, now) : undefined;
    const earlierOrigin = ref && 'start_id' in ref ? readOrigin(ref.start_id,now) : undefined;
    if (ref) {
      const start=earlierOrigin?.start, old=earlier?.review ?? start;
      if (origin?.start.kind!=='request' || !old || old.session_id!==origin.start.session_id
        || !old.message_id || old.message_id===origin.start.message_id
        || (origin.start.reply_to && old.message_id!==origin.start.reply_to)
        || (earlierOrigin && !visibleStart(earlierOrigin,now))
        || (start && (start.kind!=='request' || start.monitor || start.reply || start.saved_report))
        || earlier?.review.saved_report
        || ('start_id' in ref && (start?.revision ?? 1)!==(ref.revision ?? 1))
        || (earlier && (!mayShow(earlier.review.request,earlier.scope,now)
          || earlier.review.request.time_zone!==deps.zone()))) return changed();
    }
    return {earlier,earlierOrigin};
  };
  const refine = db.transaction((raw: unknown): AutomationStart => {
    const change=readRefinement(raw);
    if (!canPropose() || !deps.allow('tasks')) return unavailableHere();
    const now=clock(), zone=deps.zone(), origin=readOrigin(change.id,now);
    const s=origin.start;
    if (!visibleStart(origin,now) || change.time_zone!==zone || s.kind!=='request' || s.reply || s.monitor || s.saved_report || origin.mail
      || change.revision!==(s.revision ?? 1)) return changed();
    const {earlier,earlierOrigin}=priorTask(change.field==='combine' ? change.previous : undefined,origin,now);
    // A partial edit must neither copy an unchecked repeat from another
    // draft nor clear this draft's warning before its owner reviews it.
    if (earlier?.review.needs_schedule_review || (earlierOrigin && earlierRepeat(earlierOrigin)))
      return changed(checkSchedule);
    const old=earlier?.review.request ?? earlierOrigin?.start;
    const before=old ?? s;
    const choice=s.timing ?? s.incomplete;
    const priorTime=old?.timing ?? earlierOrigin?.start.incomplete;
    if (priorTime?.kind==='once' && choice && !choice.kind && (choice.choose_dates || choice.skip_dates || choice.through))
      return changed('Only repeating checks can skip dates.');
    const combined=old ? combineAutomationTime(priorTime ?? {}, choice ?? {}) : choice;
    const plan=change.field==='schedule' ? change.schedule : combined && readTimeChoice(combined);
    const timing=plan && completeTaskTime(plan);
    if (timing) {
      const next=nextCheck(timing,zone,now);
      if (next===null) return changed('Choose a future check outside the dates you skip.');
    }
    const priorScope=old?.scope;
    const scope=change.field==='scope' ? change.scope : s.scope ??
      (s.selection_needed && priorScope?.kind!=='selected' ? undefined : priorScope);
    const evidence=scope && inspectTasks(taskAccess(),scope,now);
    if (evidence && 'verdict' in evidence) return changed(evidence.message);
    const source=s.scope ? origin : earlier?.scope ?? earlierOrigin;
    if (scope && evidence && source?.binding && change.field!=='scope' &&
      (source.binding!==evidence.binding || (scope.kind==='selected' && hash(source.identities)!==hash(evidence.identities))))
      return changed('The original task selection changed. Check the list again.');
    const next:AutomationStart = {
      id:s.id, revision:change.revision+1, session_id:s.session_id, message_id:s.message_id,kind:'request',
      titles:scope?.kind==='selected' && evidence ? evidence.proof.tasks.map(t=>t.title) : [],
      ...(scope && {scope}), ...(timing ? {timing} : plan && {incomplete:plan}),
      ...(!scope && (s.selection_needed || earlierOrigin?.start.selection_needed) && {selection_needed:true as const}),
      ...((s.separate || change.field==='combine' || change.field==='separate') && {separate:true as const}),
      ...(s.reply_to && {reply_to:s.reply_to}),
      previous:describePrevious(zone,before,hash(scope ?? null)!==hash(before.scope ?? null)),
    };
    const value:Origin={start:next,zone,schedule_version:origin.schedule_version,...(evidence && {identities:evidence.identities,binding:evidence.binding})};
    const saved=db.prepare('UPDATE automation_chat_starts SET revision=?,payload=? WHERE workspace=? AND id=? AND revision=?')
      .run(next.revision,seal(s.id,change.revision+1,value),workspace,s.id,change.revision);
    if (saved.changes!==1) return changed();
    if (earlier) finishDraft(earlier.review.id,'superseded');
    if (earlierOrigin) db.prepare('DELETE FROM automation_chat_starts WHERE workspace=? AND id=?').run(workspace,earlierOrigin.start.id);
    return earlierRepeat(value) ? {...next,needs_schedule_review:true as const} : next;
  }).immediate;
  // Only a live, local weekly report can supply a clock and a query. A
  // transcript, earlier result or label cannot select a report for the owner.
  const reusable = (job:Job) => job.view.status==='active' && job.view.request.timing.kind==='weekly'
    && job.view.request.time_zone===deps.zone() && job.view.request.scope.kind!=='selected'
    && job.scope.source_id===RECUED_BUILTIN_SOURCE_ID('task') && mayRun(job.scope);
  const hasActiveReport = (id?:string) => {
    const rows=id===undefined
      ? db.prepare("SELECT * FROM automation_private_jobs WHERE workspace=? AND state='active'").iterate(workspace)
      : db.prepare("SELECT * FROM automation_private_jobs WHERE workspace=? AND state='active' AND id=?").iterate(workspace,id);
    for (const row of rows) if (reusable(open<Job>(row as Row))) return true;
    return false;
  };
  const copyReport=(ref:AutomationRef,date:string):AutomationRequest=>{
    const row=db.prepare('SELECT * FROM automation_private_jobs WHERE workspace=? AND id=? AND revision=?')
      .get(workspace,ref.id,ref.revision) as Row|undefined;
    const job=row && open<Job>(row), t=job?.view.request.timing;
    if (!job || !reusable(job) || t?.kind!=='weekly') return changed('Choose a current weekly task report.');
    const timing=readTiming({kind:'once',date,time:t.time});
    if (t.skip_dates?.includes(date) || (t.through && date>t.through))
      return changed('That date is outside the saved report’s allowed days.');
    // Another schedule can already cover this occurrence even though its
    // stored pattern differs. Paused checks must stay paused too.
    const weekday=new Date(date).getUTCDay() || 7;
    const rows=db.prepare("SELECT * FROM automation_private_jobs WHERE workspace=? AND state IN ('active','held','paused')");
    for (const candidate of rows.iterate(workspace)) {
      const r=open<Job>(candidate as Row).view.request, other=r.timing;
      if (other.kind==='once' || other.time!==t.time || r.time_zone!==job.view.request.time_zone
        || hash(r.scope)!==hash(job.view.request.scope) || (other.through && date>other.through)
        || other.skip_dates?.includes(date)) continue;
      if (other.kind==='daily' || other.weekday===weekday) return changed('Another check already covers this day and time.');
    }
    return {...job.view.request,timing};
  };
  const preview = db.transaction((input: AutomationPreviewInput | AutomationSavedPreview): AutomationPreview => {
    if (!deps.allow('preview') || !deps.mayRead()) return unavailableHere();
    const saved=input && typeof input==='object' && 'saved_report' in input
      ? fields(input,['saved_report','date','submission_id','start_id']) : undefined;
    const source=saved && readRef(saved.saved_report);
    const { request, submission_id, replaces, start_id, start_revision, fresh_from_result, previous_chat, confirm_schedule } = readPreview(
      saved && source ? {submission_id:saved.submission_id,start_id:saved.start_id,
        request:copyReport(source,reference(saved.date))} : input);
    const now = clock();
    collect(now);
    const submission = hash(['submission', submission_id]);
    const fingerprint = hash([request, start_id ?? null, replaces ?? null, ...(fresh_from_result ? ['fresh'] : []),
      ...(confirm_schedule ? ['schedule_checked'] : []), ...(previous_chat ? [previous_chat] : []), ...(start_revision ? [start_revision] : []), ...(source ? ['saved',source] : [])]);
    const previous = db.prepare('SELECT * FROM automation_proposals WHERE workspace=? AND submission=?')
      .get(workspace, submission) as (Row & { fingerprint: string }) | undefined;
    if (previous) {
      if (previous.fingerprint !== fingerprint) return changed();
      const draft = getDraft(previous, now);
      return mayShow(draft.review.request,draft.scope,now) ? draft.review : unavailableHere();
    }
    const prior = replaces ? getDraft(replaces, now) : null;
    const origin = start_id ? readOrigin(start_id, now) : undefined;
    if (origin?.mail || origin?.start.monitor || (prior && origin)) return changed();
    if (prior?.review.saved_report || (origin && (!!origin.start.saved_report!==!!source ||
      source && origin.zone!==deps.zone()))) return changed();
    if (origin && (origin.start.revision ?? 1)!==(start_revision ?? 1)) return changed();
    const mustCheck = !!prior?.review.needs_schedule_review || (!!origin && earlierRepeat(origin))
      || changesChatEnd(origin?.start, request.timing);
    if (mustCheck !== !!confirm_schedule) return changed(checkSchedule);
    if (origin?.start.incomplete?.choose_dates) return changed('Choose the dates to skip before reviewing.');
    if (origin?.start.selection_needed && request.scope.kind!=='selected') return changed('Choose the task list explicitly.');
    const {earlier, earlierOrigin} = priorTask(previous_chat,origin,now);
    const earlierStart=earlierOrigin?.start;
    const time = resolveRequest(request, deps.zone(), now);
    if ('verdict' in time) return time;
    if (fresh_from_result) {
      // A new query needs an owner choice and a still-verifiable source answer.
      // Never carry a lookup, filter or grant from Chat into the fresh check.
      if (origin?.start.kind !== 'result' || origin.start.scope?.kind !== 'selected'
        || request.scope.kind === 'selected' || request.scope.source_id !== RECUED_BUILTIN_SOURCE_ID('task')) return changed();
      const original = inspectTasks(taskAccess(), origin.start.scope, now);
      if ('verdict' in original || original.proof.completion !== 'recued' || origin.binding !== original.binding
        || hash(origin.identities) !== hash(original.identities)) return changed('The saved selection changed. Start a new check.');
    }
    const check = inspectTasks(taskAccess(), request.scope, now);
    if ('verdict' in check) return check;
    const source_id = request.scope.kind === 'selected'
      ? deps.work.readTask(request.scope.ids[0]!)!.source_id : request.scope.source_id;
    const scope = { binding: check.binding, identities: check.identities, source_id };
    if (origin?.start.scope && ((!fresh_from_result && hash(origin.start.scope) !== hash(request.scope))
      || origin.binding !== scope.binding || (request.scope.kind === 'selected' && hash(origin.identities) !== hash(scope.identities))))
      return changed('The original selection changed. Choose tasks for a new check.');
    const existing = equivalent(request);
    if (existing) return { status: 'existing', job: visibleJob(existing,now) };
    const id = randomUUID();
    const previousReview = prior?.review ?? earlier?.review;
    const before = previousReview?.request ?? earlierStart ?? (origin?.start.kind === 'request' ? origin.start : undefined);
    const revision = (previousReview?.revision ?? 0) + 1;
    const session = prior?.review.session_id ?? origin?.start.session_id;
    const message = prior?.review.message_id ?? origin?.start.message_id;
    const review: AutomationReview = {
      id, revision, status: 'review', request, next_at: time.next_at, proof: check.proof,
      ...(source && {saved_report:source}),
      can_activate: activatable(scope), expires_at: now + day, ...(session ? { session_id: session } : {}),
      ...(message && {message_id:message}),
      ...(!source && before && { previous: origin?.start.previous && !earlierStart && !previousReview
        && before.timing && hash(before.timing)===hash(request.timing)
        ? origin.start.previous : describePrevious(previousReview?.request.time_zone ?? deps.zone(),before,
          !before.scope || hash(before.scope)!==hash(request.scope)) }),
    };
    if (previousReview) finishDraft(previousReview.id, 'superseded');
    if (earlierStart) db.prepare('DELETE FROM automation_chat_starts WHERE workspace=? AND id=?').run(workspace, earlierStart.id);
    const pending = db.prepare("SELECT count(*) FROM automation_proposals WHERE workspace=? AND state='review'")
      .pluck().get(workspace) as number;
    if (pending >= 100) return changed('Finish or discard pending reviews before starting another.');
    db.prepare("INSERT INTO automation_proposals VALUES (?,?,?,?,?,'review',?,?)")
      .run(workspace, id, revision, submission, fingerprint, review.expires_at, seal(id, revision, { review, scope, schedule_version:2 }));
    if (origin) db.prepare(`INSERT INTO automation_review_evidence VALUES (?,?,(
      SELECT request_id FROM automation_request_sources WHERE start_id=?))`).run(id, origin.start.message_id, start_id);
    if (prior && chat) db.prepare(`INSERT INTO automation_review_evidence SELECT ?,answer_id,request_id
      FROM automation_review_evidence WHERE review_id=?`).run(id, prior.review.id);
    if (start_id) db.prepare('DELETE FROM automation_chat_starts WHERE workspace=? AND id=?').run(workspace, start_id);
    return review;
  }).immediate;

  const activate = db.transaction((ref: AutomationRef): AutomationReceipt => {
    const now = clock();
    const prior = db.prepare('SELECT * FROM automation_private_jobs WHERE workspace=? AND proposal_id=?')
      .get(workspace, ref.id) as Row | undefined;
    if (prior) {
      const { receipt } = open<Job>(prior).view;
      if (receipt.proposal_revision !== ref.revision) return changed();
      return receipt;
    }
    const { scope, review } = getDraft(ref, now);
    if (review.needs_schedule_review) return changed(checkSchedule);
    if (!activatable(scope)) return unavailableHere();
    const { request } = review;
    if (review.saved_report && (request.timing.kind!=='once'
      || hash(copyReport(review.saved_report,request.timing.date))!==hash(request))) return changed();
    const resolved = resolveRequest(request, deps.zone(), now);
    if ('verdict' in resolved || resolved.next_at !== review.next_at) return changed('The time changed. Review the next check.');
    const check = inspectTasks(taskAccess(), request.scope, now);
    if ('verdict' in check || check.proof.revision !== review.proof.revision)
      return changed('The tasks or their source changed. Review them again.');
    if (equivalent(request)) return changed('This check already exists. Open it in Automation.');
    const id = randomUUID();
    const receipt = { job_id: id, proposal_id: ref.id, proposal_revision: ref.revision,
      activated_at: now, first_at: resolved.next_at };
    const view: AutomationWatch = {
      id, revision: 1, request, receipt, status: 'active', next_at: resolved.next_at, source: check.proof.source,
      titles: request.scope.kind === 'selected' ? check.proof.tasks.map(t => t.title) : [],
      ...(review.session_id ? { session_id: review.session_id } : {}),
      ...(review.message_id && {message_id:review.message_id}),
    };
    db.prepare("INSERT INTO automation_private_jobs VALUES (?,?,?,1,?,'active',?,?,?)")
      .run(workspace, id, ref.id, pattern(request), view.next_at, now, seal(id, 1, { scope, view,
        ...(review.saved_report && {original:review.saved_report.id}) }));
    finishDraft(ref.id, 'activated');
    return receipt;
  }).immediate;

  const save = (job: Job, now: number): AutomationWatch => {
    const view = job.view;
    const before = view.revision++;
    const result = db.prepare(`UPDATE automation_private_jobs SET revision=?,state=?,next_at=?,changed_at=?,payload=?
      WHERE workspace=? AND id=? AND revision=?`).run(view.revision, view.status, view.next_at ?? null, now,
        seal(view.id, view.revision, job), workspace, view.id, before);
    if (result.changes !== 1) return changed();
    return view;
  };
  const control = db.transaction((input: AutomationControl): AutomationWatch => {
    const row = db.prepare('SELECT * FROM automation_private_jobs WHERE workspace=? AND id=? AND revision=?')
      .get(workspace, input.id, input.revision) as Row | undefined;
    if (!row) return changed();
    const now = clock();
    const job = open<Job>(row);
    const { view, scope } = job;
    if (input.action === 'acknowledge' && view.last) {
      view.last.seen = true;
    } else if (input.action === 'stop' && ['active', 'paused', 'held'].includes(view.status)) {
      view.status = 'stopped';
      delete view.next_at;
    } else if (input.action === 'pause' && view.status === 'active') {
      view.status = 'paused';
      delete view.next_at;
    } else if (input.action === 'resume' && (view.status === 'paused' || view.status === 'held')) {
      if (!activatable(scope)) return unavailableHere();
      const check = inspectTasks(taskAccess(), view.request.scope, now, scope);
      if ('verdict' in check || check.proof.tasks.some(t => t.status === 'unknown')) return changed('Check the source again.');
      const next = resolveRequest(view.request, deps.zone(), now);
      if ('verdict' in next) return changed(next.message);
      view.next_at = next.next_at;
      view.status = 'active';
    } else return changed();
    save(job, now);
    return visibleJob(job,now);
  }).immediate;

  const run = db.transaction((id: string, now: number) => {
    const row = db.prepare(`SELECT * FROM automation_private_jobs WHERE workspace=? AND id=? AND state='active'
      AND next_at<=?`).get(workspace, id, now) as Row | undefined;
    if (!row) return;
    const job = open<Job>(row);
    const { view, scope } = job;
    const due_at = view.next_at!;
    const { timing, time_zone } = view.request;
    // Waking after downtime must not turn yesterday's missed run into
    // a read on an excluded date. Resume at the next eligible minute.
    if (timing.kind!=='once' && timing.skip_dates?.includes(localDay(now,time_zone))) {
      const next=nextCheck(timing,time_zone,now);
      if (next===null) { delete view.next_at; view.status='ended'; }
      else view.next_at=next;
      save(job,now);
      return;
    }
    if (pastReportEnd(timing, time_zone, now)) {
      delete view.next_at;
      view.status = 'ended';
      save(job, now);
      return;
    }
    let problem: string | undefined;
    let tasks: AutomationPrivateResult['tasks'] = [];
    try {
      if (!deps.allow('activate') || !mayRun(scope)) problem = 'The check is on hold. Check your permissions and settings.';
      else if (deps.zone() !== time_zone) problem = 'Your time zone changed. Review the time.';
      else if (job.original && (timing.kind!=='once' || localDay(now,time_zone)!==timing.date ||
        !hasActiveReport(job.original)))
        problem = 'The saved report is no longer active or the chosen day passed. No extra check ran.';
      else {
        const check = inspectTasks(taskAccess(), view.request.scope, now, scope);
        if ('verdict' in check) problem = check.message;
        else {
          tasks = check.proof.tasks;
          if (tasks.some(t => t.status === 'unknown')) problem = 'I couldn’t verify every task. Check access and the selection.';
        }
      }
    } catch { problem = 'I couldn’t check the source. Review the connection and try again.'; }
    const result: AutomationPrivateResult = {
      id: id + '/' + due_at, due_at, checked_at: now, tasks, ...(problem ? { issue: problem } : {}),
    };
    db.prepare('INSERT INTO automation_private_results VALUES (?,?,?,?)')
      .run(id, due_at, now, seal(id, due_at, result));
    view.last = result;
    // No replay of missed days. Report what was observed now, once.
    const next = nextCheck(timing, time_zone, now);
    if (next !== null && !problem) view.next_at = next;
    else {
      delete view.next_at;
      view.status = next === null ? 'ended' : 'held';
    }
    save(job, now);
  }).immediate;

  const tick = (closed: () => boolean) => {
    if (closed() || !deps.key()) return;
    const now = clock();
    collect(now);
    const due = db.prepare(`SELECT id FROM automation_private_jobs WHERE workspace=? AND state='active'
      AND next_at<=? ORDER BY next_at,id LIMIT 50`).pluck().all(workspace, now) as string[];
    runDueChecks(due, () => closed() || !deps.key(), id => run(id, clock()));
  };
  const history = (ref: AutomationRef): AutomationHistoryEstimate => {
    const through = clock(), from = through - 30 * day;
    const { review, scope } = getDraft(ref, through);
    if (!mayRun(scope) || !deps.allow('preview') || scope.source_id !== RECUED_BUILTIN_SOURCE_ID('task')
      || review.request.time_zone !== deps.zone()) return unavailableHere();
    const sample: AutomationHistoryEstimate = { from, through, eligible: 0, excluded: 0, unknown: 0, limited: false, examples: [] };
    const prior = db.prepare(`SELECT r.job_id AS id,r.due_at AS revision,r.payload,r.checked_at,
      j.payload AS job,j.revision AS version FROM automation_private_results r
      JOIN automation_private_jobs j ON r.job_id=j.id WHERE j.workspace=? AND r.checked_at BETWEEN ? AND ?
      ORDER BY r.checked_at DESC,r.job_id LIMIT 201`).all(workspace, from, through) as Array<Row & { job: string; version: number; checked_at: number }>;
    sample.limited = prior.length > 200;
    const today = localDay(through, review.request.time_zone);
    const monday = shiftDay(today, -((new Date(today).getUTCDay()+6)%7));
    const previousMonday = shiftDay(monday,-7);
    for (const row of prior.slice(0, 200)) {
      const job = open<Job>({ id: row.id, revision: row.version, payload: row.job });
      if (job.scope.binding !== scope.binding || job.view.request.time_zone !== review.request.time_zone
        || hash(job.view.request.scope) !== hash(review.request.scope)
        || (review.request.scope.kind === 'selected' && hash(scope.identities) !== hash(job.scope.identities))) continue;
      const result = open<AutomationPrivateResult>(row);
      const outcome = result.issue || result.tasks.some(t => t.status === 'unknown') ? 'unknown'
        : result.tasks.some(t => t.status === 'open') ? 'eligible' : 'excluded';
      sample[outcome]++;
      const dayOfCheck = localDay(row.checked_at, review.request.time_zone);
      if (!sample.last_week && dayOfCheck >= previousMonday && dayOfCheck < monday) {
        sample.last_week = { at: row.checked_at, tasks: result.tasks, ...(result.issue && { issue: result.issue }) };
      }
      if (!sample.examples.some(e => e.outcome === outcome))
        sample.examples.push({ job_id: row.id, at: row.checked_at, outcome });
    }
    return sample;
  };
  const status = (): AutomationStatus => {
    const now = clock();
    key();
    const can_preview = deps.allow('preview') && deps.mayRead();
    const reviews = (db.prepare(`SELECT * FROM automation_proposals WHERE workspace=?
      AND state='review' AND expires_at>? ORDER BY expires_at DESC`).all(workspace, now) as Row[])
      .flatMap(row => {
        const draft = getDraft(row,now);
        return can_preview && mayShow(draft.review.request,draft.scope,now) ? [draft.review] : [];
      });
    const jobs = (db.prepare(`SELECT * FROM automation_private_jobs WHERE workspace=?
      AND (state IN ('active','paused','held') OR changed_at>=?) ORDER BY changed_at DESC`)
      .all(workspace, now - 30 * day) as Row[]).map(row => visibleJob(open<Job>(row),now));
    const book = bookPattern();
    const starts = chat && deps.allow('preview') ? (db.prepare(`SELECT * FROM automation_chat_starts WHERE workspace=? AND expires_at>?
      ORDER BY expires_at DESC LIMIT 100`).all(workspace, now) as Row[]).map(row => open<Origin>(row))
      .filter(o => o.start.monitor?.kind !== 'invoices' || !!book && book === o.binding)
      .flatMap(o=>visibleStart(o,now) ?? []) : [];
    const active = [...reviews, ...jobs.filter(j => ['active','held','paused'].includes(j.status))].map(j => j.request.scope);
    const lists = can_preview && deps.allow('connected') ? connectedTaskLists(deps,now) : [];
    const overview = monitors?.status();
    const growth = deps.growth?.summary();
    const github = deps.github?.summary();
    const patterns = active.map(reportKey);
    if (book && overview?.entries.some(m=>m.kind === 'invoices' && m.state !== 'ended')) patterns.push(book);
    return { version: AUTOMATION_REVIEW_VERSION, zone: deps.zone(), now, can_preview, guided_tasks:true, ...(deps.allow('preview') && {can_rehearse:true as const}), reviews, jobs, starts,
      ...(can_preview && deps.allow('tasks') && {saved_reports:true as const}),
      ...(lists.length && {connected_task_lists:lists}),
      ...(overview && {monitors:overview}),
      ...(growth && { growth }),
      ...(github && { github }),
      ...(suggestions && offerAllowed() ? { suggestions: suggestions.status(starts,patterns,
        start => start.scope ? reportKey(start.scope) : start.monitor?.kind === 'invoices' ? book : undefined) } : {}) };
  };
  return {
    taskProposalTool: (ownerWords?:string) => {
      if (!canPropose() || !deps.allow('tasks')) return proposalTool;
      const tool = ownerWords && mentionsNotifyingRecipe(deps,ownerWords)
        ? { ...proposalTool, unavailableTaskSource:'recipe' as const, description:
          'An installed recipe matching this topic has its own timer and can send notifications, even through an optional step. '
          + 'If asked to use that recipe privately or add another timer to it, return tool_calls=[] and explain why the owner must review the timer and notification settings in Automation. '
          + 'A task check cannot run the recipe. Never substitute one or promise privacy. ' + proposalTool.description }
        : proposalTool;
      const requested = ownerWords && connectedTaskSource(ownerWords);
      const providers = deps.allow('connected') ? connectedTaskProviders(deps,clock()) : [];
      if (requested && (requested === 'multiple' || !providers.includes(requested)))
        return { ...tool, unavailableTaskSource:'account' as const };
      const names = [providers.includes('google-tasks') && 'Google Tasks', providers.includes('todoist') && 'Todoist'].filter(Boolean);
      if (!names.length) return tool;
      return { ...tool, description: tool.description
        + ' The owner can pick specific tasks from ' + names.join(' or ') + ' in review. For a later check of those tasks use selected. '
        + 'Only a verified selection from one list works. If the account or list is unclear, ask which one without calling. Never combine sources or claim full coverage.' };
    },
    sendOnce: (input:MonitorCommand,client:WsClient) => (monitors ?? unavailableHere()).sendOnce(input,()=>deps.owner(client)),
    monitor: (input:MonitorCommand) => {
      if (!monitors || (!deps.allow('preview') && (input.action === 'review' || input.action === 'change_meeting' || input.action === 'refresh'))) return unavailableHere();
      return monitors.command(input);
    },
    growth: deps.growth,
    github: deps.github,
    tick: (closed:()=>boolean) => {
      try { tick(closed); } finally { monitors?.tick(closed); }
    },
    owner: deps.owner, rehearse, refine, preview, activate, control, status, canPropose, mayReview, pendingTaskScope, taskScheduleSource, taskChangeNotice,
    quotedTask, pendingList, quotedReport, pendingReplyTime, meetingDelay, fromAnswer, reply, reportNow, history,
    preferences: (raw: unknown) => {
      if (!suggestions) return unavailableHere();
      suggestions.preferences(raw);
    },
    check: (request: AutomationCapabilityRequest) => checkCapability(taskAccess(), request, clock()),
    discard: db.transaction((ref: AutomationRef) => {
      getDraft(ref, clock());
      finishDraft(ref.id, 'discarded');
      return { discarded: true as const };
    }).immediate,
  };
};
export type AutomationRequests = ReturnType<typeof createAutomationRequests>;
