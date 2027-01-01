import type { DishRunRow, PromptSchedule, PromptScheduleRun, RunDetail, WorkflowKnotView, WorkflowView } from '@recued/contracts';
import { actionNameOrId } from '@recued/contracts';
import { gatewayCallId } from '../logs/run-comparison.js';
import { historyOutcome, validRunYield } from '../logs/run-management.js';
import { serializeChatAnswerAddress, serializeChatPlanAddress, serializeChatSessionAddress, serializeLogsRunAddress, serializeRecipeRunsAddress, serializeShellRoute } from '../shell/route.js';
import { flowHref, settingsLink, words, type Flow, type FlowCall, type FlowSource, type FlowStep } from './flow-model.js';
import { runDecisionWords } from './run-decision-words.js';
import { knotExitWords, scheduleRunWords, workflowStateWords } from './workflow-view.js';

export const runStatus = (status: string): string => {
  switch (status) {
    case 'awaiting_peer': return 'Waiting for a peer';
    case 'awaiting_approval': return 'Waiting for approval';
    case 'in_doubt': return 'Outcome uncertain';
    case 'succeeded': return 'Completed';
    default: return words(status);
  }
};
const tone = (status: string): NonNullable<FlowStep['tone']> =>
  ['succeeded', 'finished', 'done'].includes(status) ? 'done'
    : ['needs_approval', 'awaiting_approval', 'awaiting_peer', 'pending', 'queued'].includes(status) ? 'waiting'
    : status === 'running' ? 'next' : 'stop';
// The engine can finish successfully even if every counted item failed.
export const recordedOutcome = (status: string, tally?: DishRunRow['run_yield']) => {
  if (status !== 'succeeded') return { title: runStatus(status), tone: tone(status), items: '' };
  const outcome = historyOutcome({ status, ...(tally && { run_yield: tally }) });
  if (outcome.kind === 'refused' || outcome.kind === 'partial') {
    return { title: outcome.label, tone: outcome.kind === 'refused' ? 'stop' as const : 'waiting' as const,
      items: outcome.note! };
  }
  if (outcome.kind === 'stopped') return { title: outcome.label, tone: 'waiting' as const, items: outcome.note! };
  const counted = validRunYield(tally);
  return { title: outcome.label, tone: counted ? 'done' as const : undefined,
    items: !counted ? 'Item results were not recorded.' : tally.items_total > 0
      ? `${tally.items_total} ${tally.items_total === 1 ? 'item' : 'items'} attempted · No item errors` : '' };
};

const approvalResult = {
  allow: 'Approved', deny: 'Denied', edit: 'Edited', dismiss: 'Dismissed', dismiss_unseen: 'Closed without looking',
} as const;

const logLink = (runId: string) => ({ href: serializeLogsRunAddress({ runId }), label: 'Open run in Logs' });

const actionWords = (id: string): string => {
  const name = actionNameOrId(id);
  return name === id ? words(id) : name;
};

/** The run may predate today's recipe. Use only recorded calls, decisions and skipped steps. */
export type RecordedRun = Pick<DishRunRow, 'run_id' | 'decisions'> & Partial<Pick<DishRunRow, 'error'>>;
const runSteps = (run: RunDetail, row: RecordedRun) => {
  const { audit, gateway, approvals } = run;
  const links = [logLink(row.run_id)];
  const steps: FlowStep[] = [];
  for (const check of approvals.checkpoints) steps.push({
    title: 'Approval requested', text: words(check.gated_step_id), at: check.created_at, tag: 'Check', tone: 'done', links,
  });
  for (const decision of row.decisions ?? []) steps.push({
    role: 'decision', title: decision.step_id ? words(decision.step_id) : 'Decision', text: runDecisionWords([decision]) ?? words(decision.verdict),
    tone: decision.verdict === 'refused' ? 'stop' : 'done', at: decision.at, links,
  });
  for (const call of gateway.per_call_trace) steps.push({
    role: 'decision', title: call.does ?? words(call.tool || call.ingredient), text: call.decision === 'blocked' ? 'Blocked before dispatch' : runStatus(call.verdict),
    tone: call.decision === 'blocked' ? 'stop' : tone(call.verdict), at: call.dispatched_at,
    facts: [call.does === undefined ? call.ingredient : gatewayCallId(call), ...(call.cached ? ['Used a saved result.'] : []),
      ...(call.trigger_preapproval ? ['A pre-approval covered this call.'] : [])], links,
  });
  steps.sort((a, b) => a.at! - b.at!);
  const origin = run.started_by;
  steps.unshift({
    title: 'Run started', at: audit.started_at, text: origin ? `Started by ${origin.automation_name ?? 'another automation'}.`
      : audit.trigger_source ? words(audit.trigger_source) : 'The run was recorded.', tone: 'done',
    links: origin?.made.dish_id ? [{ label: 'View starting automation', href: flowHref('dishes', origin.made.dish_id) }, ...links] : links,
  });
  const result = audit.run_yield;
  const ended = ['failed', 'succeeded', 'cancelled', 'killed'].includes(audit.status);
  const decided = runDecisionWords(row.decisions ?? []);
  const outcome = recordedOutcome(audit.status, result);
  const counts = result && [result.steps_run, result.steps_skipped].every(n => Number.isSafeInteger(n) && n >= 0)
    ? `${result.steps_run} ${result.steps_run === 1 ? 'step' : 'steps'} ran · ${result.steps_skipped} skipped` : '';
  const reason = row.error || run.errors?.[0]?.message || audit.errors?.[0]?.message;
  const summary = run.waiting_for ? `Waiting for a colleague · ${run.waiting_for.name}`
    : audit.status === 'awaiting_approval' ? 'Open the run to check the request.'
    : audit.status === 'awaiting_peer' ? 'Only the peer can answer this request.'
    : audit.status === 'succeeded' ? outcome.items || counts || 'Execution completed.'
    : reason || decided || counts || 'Open the run for its recorded details.';
  const finished = audit.status === 'succeeded';
  steps.push({
    key: 'result', title: finished ? 'Execution finished' : outcome.title, text: finished && counts ? counts : summary,
    ...(outcome.tone && { tone: outcome.tone }),
    tag: finished ? outcome.title : ended ? 'Result' : 'Status', links,
    ...(ended && audit.finished_at ? { at: audit.finished_at } : {}),
    facts: [
      ...(finished && outcome.items ? [outcome.items] : []),
      ...(validRunYield(result) && result.items_mail_paused && result.items_mail_paused <= result.items_failed
        ? [`Mail paused · ${result.items_mail_paused}`] : []),
      ...(validRunYield(result) && result.items_refused && result.items_refused <= result.items_failed
        ? [`Refused at the record · ${result.items_refused}`] : []),
      ...(approvals.outcome ? [`Approval result · ${approvalResult[approvals.outcome]}`] : []),
      ...(result?.skipped_step_ids ?? []).map(step => `Skipped · ${words(step)}`),
      ...(result?.stopped_at ? [`Finished early at ${words(result.stopped_at)}`] : []),
      ...(run.made_or_changed ?? []).map(change => `${words(change.action)} · ${actionWords(change.operation_id)}`),
      ...(run.preapproved ?? []).map(write => `Pre-approved · ${actionWords(write.op)}`),
    ],
  });
  return { steps, result: {
    title: outcome.title, text: summary, tone: outcome.tone, at: audit.started_at, href: links[0]!.href,
  } };
};

const knotStep = (knot: WorkflowKnotView, source: FlowSource, workflow: WorkflowView): FlowStep => {
  const dish = source.dishes.find(row => row.dish_id === knot.dish_id);
  const decision = runDecisionWords(knot.decisions);
  const parent = workflow.branches.flatMap(b => b.knots).find(other => other.chain_id === knot.started_by);
  return { title: dish?.name || words(knot.recipe_id ?? 'Linked run'), text: knotExitWords(knot), at: knot.at,
    tone: knot.held ? 'waiting' : knot.ended_at === undefined ? 'next' : tone(knot.reason ?? 'done'),
    tag: 'Linked run', facts: [...(parent?.recipe_id ? [`Started by ${words(parent.recipe_id)}`] : []), ...(decision ? [decision] : [])],
    links: [logLink(knot.chain_id), ...(dish ? [{ label: 'View related flow', href: flowHref('dishes', dish.dish_id) }] : [])] };
};

export const runFlow = async (call: FlowCall, source: FlowSource, row: RecordedRun): Promise<Flow> => {
  const { run } = await call('execution.get', { run_id: row.run_id });
  if (run.audit.run_id !== row.run_id || source.recipeId !== run.audit.recipe_id) throw new Error('The run has changed. Refresh to check again.');
  const warnings: string[] = [];
  if (source.target.section !== 'dishes') {
    try {
      const { decisions } = await call('execution.decisions.get', { run_id: row.run_id });
      row = { ...row, decisions };
    } catch { warnings.push('The approval history could not be read.'); }
  }
  const { steps, result: outcome } = runSteps(run, row);
  if (run.workflow_id) {
    const result = await call('execution.workflows.get', { workflow_id: run.workflow_id }).catch(() => undefined);
    const view = result?.workflow;
    const branch = view?.branches.find(b => b.knots.some(knot => knot.chain_id === row.run_id));
    if (!view || view.workflow.workflow_id !== run.workflow_id || !branch) warnings.push('The linked workflow could not be read.');
    else {
      const index = branch.knots.findIndex(knot => knot.chain_id === row.run_id);
      const linked = (knot: WorkflowKnotView) => knotStep(knot, source, view);
      steps.unshift(...branch.knots.slice(0, index).map(linked));
      steps.push(...branch.knots.slice(index + 1).map(linked));
      const state = workflowStateWords(view, { recipeName: words });
      steps.push({ title: `Workflow · ${state.label}`, text: state.detail ?? 'Open the workflow to see every version.',
        tag: 'Now', tone: view.workflow.state === 'ended' ? 'done' : view.workflow.state === 'waiting' ? 'waiting' : 'next',
        links: [{ label: 'Open entire workflow', href: serializeShellRoute('automation', 'workflows', view.workflow.workflow_id) }] });
    }
  }
  return { title: 'Run history', note: '', result: outcome, steps, warnings };
};

export const promptFlow = (row: PromptSchedule, run: PromptScheduleRun): Flow => {
  const { outcome } = run;
  const sessionId = row.session_id;
  const href = outcome.plan_id ? serializeChatPlanAddress({ sessionId, planId: outcome.plan_id,
    ...(outcome.message_id ? { messageId: outcome.message_id } : {}) }) : outcome.message_id
    ? serializeChatAnswerAddress({ sessionId, messageId: outcome.message_id }) : serializeChatSessionAddress({ sessionId });
  const links = [{ href, label: outcome.status === 'needs_approval' ? 'Review approval' : 'Open conversation' }];
  const steps: FlowStep[] = [{ title: run.trigger === 'scheduled' ? 'Scheduled' : 'Requested by hand',
    text: `Prompt version ${run.revision} · ${run.time_zone}`, tone: 'done', at: run.due_at, links }];
  if (run.queued_at !== null) steps.push({ title: 'Queued', text: 'Added to the conversation queue.', tone: 'done', at: run.queued_at, links });
  steps.push({ title: words(outcome.status), text: run.turn_id === null ? 'The queue did not confirm this run. Check the conversation.'
    : outcome.reason ? words(outcome.reason) : 'See the conversation for the steps taken.', tone: tone(outcome.status), links });
  return { title: 'Prompt history', note: 'Recorded times and the latest outcome of this occurrence.', steps, warnings: [] };
};

/** Old records may lack the rule stamp. Show the rule's last known activity separately. */
export const ruleActivity = (source: FlowSource): Flow => {
  const { id, section } = source.target;
  const t = source.triggers.find(row => section === 'triggers' && row.trigger_id === id);
  const s = source.schedules.find(row => section === 'schedules' && row.schedule_id === id);
  const a = source.timers.find(row => section === 'auto-run' && (row.dish_id ?? row.recipe_id) === id);
  const at = t?.last_fired_at ?? s?.last_run_at ?? a?.last_started_at;
  const links = [settingsLink(section, id), { label: 'Open Logs', href: serializeRecipeRunsAddress(source.recipeId) }];
  const steps: FlowStep[] = at ? [{
    title: t ? 'Last triggered' : 'Last run', text: t?.last_error || s?.last_error || (s?.last_status ? words(scheduleRunWords(s)!) : 'Started'),
    at, links,
  }] : [];
  return { title: 'Latest activity', note: 'No saved run could be linked to this rule. Check Logs for other activity.', steps, warnings: [] };
};
