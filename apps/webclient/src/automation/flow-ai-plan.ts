import { bookingDaysLabel } from '@recued/contracts';
import {
  ACTION_RANKS, AI_AUTOMATION_GRID_CELL_WORDS, AI_AUTOMATION_GRID_COLUMN_WORDS, BOOKING_APP_NAMES,
  HIRING_TRACKERS, INCIDENT_RANKS, aiAutomationAutoOn, aiAutomationCanBeSales, aiAutomationCanBook,
  aiAutomationPlaybookPickOf, aiAutomationSalesRequired, aiAutomationUsesModel, gridCells, gridPresetWords,
  type AiAutomationWhatLine, type AiAutomationWorks, type DishAiAutomation,
} from '@recued/contracts';
import { serializeShellRoute } from '../shell/route.js';
import { aiAutomationWhereHref } from './ai-automation-what-it-does.js';
import { caseConnections } from './flow-case-options.js';
import { aiAutomationSettingsHref } from './ai-automation-line.js';
import { flowHref, settingsLink, words, type FlowLink, type FlowSource, type FlowStep } from './flow-model.js';

const mailPaths = (settings: DishAiAutomation): FlowStep[] => {
  const pick = aiAutomationPlaybookPickOf(settings);
  const jobs: FlowStep[] = [];
  if (pick === 'support' || pick === 'per_case') jobs.push({
    title: 'Answer a question', text: 'Draft a reply or ask for the missing details.',
    facts: ['A question the automation cannot handle can come back to you.'],
  });
  if (aiAutomationCanBeSales(pick)) jobs.push({
    title: 'Prepare a quote', text: settings.sales?.price_source ? 'Check the price recipe.' : 'Use the prices you share.',
    facts: [`Check for ${aiAutomationSalesRequired(settings).join(' and ')} before qualifying a lead.`,
      ...(settings.sales?.crm ? ['Qualified leads can go to your connected CRM.'] : [])],
  });
  const booking = settings.booking;
  if (aiAutomationCanBook(pick)) jobs.push({
    title: 'Offer times', text: booking ? `Check availability in ${BOOKING_APP_NAMES[booking.app]}.` : 'Choose a booking app to offer real times.',
    facts: booking ? [`Appointment type · ${booking.event_type}`, 'Cancelling an appointment always needs your approval.',
      ...(booking.afternoons_only ? ['Only offer and book starts from noon to before 5 pm in your time zone.'] : []),
      ...(booking.allowed_days ? ['Only offer and book on these days · ' + bookingDaysLabel(booking)] : booking.weekdays_only ? ['Only offer and book weekdays.'] : []),
      ...(booking.prepare_alternatives ? ['If a requested time is gone, draft two alternatives on that day for review.'] : []),
      ...(booking.ask_first_booking ? ['A first booking always needs your approval.'] : [])] : [],
  });
  if (settings.hiring) jobs.push({
    title: 'Help a candidate', text: `Look up the sender in ${HIRING_TRACKERS[settings.hiring.tracker]}.`,
    facts: ['Only help with the hiring process. A stage change or an offer acceptance always needs your approval.',
      ...(settings.hiring.interview ? [`Interviews · ${BOOKING_APP_NAMES[settings.hiring.interview.app]}`] : [])],
  });
  if (settings.tenant_requests) jobs.push({ title: 'Tenant requests', text: 'Match the tenant and check what needs attention.' });
  if (settings.follows_up) jobs.push({ title: 'Follow up', text: 'Watch for a reply and check when to follow up.' });
  if (settings.reminds_invoices) jobs.push({ title: 'Invoice reminders', text: 'Check the invoice before sending a reminder.' });
  if (settings.handles_errands) jobs.push({ title: 'Errands', text: 'Check what is due and what needs your answer.' });
  jobs.push({ title: 'No answer needed', text: pick === 'per_case' ? 'Leave the message alone.' : 'Leave a newsletter or a receipt alone.', tone: 'stop' });
  return jobs;
};

const jobPaths = (works: AiAutomationWorks, settings: DishAiAutomation): FlowStep[] => {
  switch (works) {
    case 'mail': return mailPaths(settings);
    case 'paid_documents': return [{ title: 'Prepare the document', text: 'Check the paid order, then prepare and deliver its document as permitted.' }];
    case 'store_orders': return [{ title: 'Check the order', text: 'Follow changes in the store and flag what needs attention.' }];
    case 'discord': case 'comments': return [
      { title: 'Draft a public reply', text: works === 'discord' ? 'Read the Discord thread.' : 'Read the YouTube discussion.' },
      { title: 'Leave it for you', text: 'Hand over when the discussion needs you.', tone: 'waiting' },
    ];
  }
};

/** The grid describes possible choices. Only a recorded decision can say which cell actually decided a call. */
export const aiPlan = (source: FlowSource, settings: DishAiAutomation, works: AiAutomationWorks): FlowStep[] => {
  const id = source.dish!.dish_id;
  const line = serializeShellRoute('automation', source.recipeId);
  const edit = { href: aiAutomationSettingsHref(id), label: 'Edit AI settings' };
  const sections = source.what?.sections ?? [];
  const lines = (...keys: string[]) => sections.filter(s => keys.includes(s.key)).flatMap(s => s.lines);
  const describe = (items: AiAutomationWhatLine[], extra: FlowLink[] = []) => {
    const links = new Map([[edit.href, edit], ...extra.map(link => [link.href, link] as const)]);
    for (const { where } of items) {
      if (!where) continue;
      const href = where.kind === 'automation' && where.automation_id
        ? flowHref('dishes', where.automation_id) : aiAutomationWhereHref(where, line);
      if (href && !links.has(href)) links.set(href, { href, label: where.words });
    }
    return { facts: items.map(line => line.text), links: [...links.values()] };
  };
  const steps: FlowStep[] = [];
  const missing = lines('missing', 'out_of_date');
  const reads = lines('reads');
  const stops = missing.filter(line => ['model', 'source'].includes(line.key));
  const modelMissing = aiAutomationUsesModel(works) && !settings.model_source_id;
  const blocked = modelMissing || stops.length > 0 || settings.paused;
  if (blocked) steps.push({
    role: 'setup', title: settings.paused ? 'The automation is paused' : 'Setup needs attention',
    text: stops[0]?.text ?? (modelMissing ? 'Choose where the AI runs.' : 'Actions are on hold.'),
    tone: 'stop', ...describe([...stops, ...lines('tells_you').filter(line => line.key === 'pause')]),
  });
  const jobs = jobPaths(works, settings);
  const notes = settings.knowledge?.memory_ids.length ?? 0;
  const notesText = notes ? `Check ${notes === 1 ? 'your saved note' : `your ${notes} saved notes`} and the case.` : 'Check the case and the information you allow.';
  const evidence = reads.find(item => item.key === 'knowledge' || item.key === 'lookups');
  steps.push({
    role: 'check', title: works === 'mail' ? 'Check the message' : 'Check the case',
    text: notes || !evidence ? notesText : evidence.text,
    ...describe(reads, (settings.knowledge?.memory_ids ?? []).map((memory, n) => ({
      href: serializeShellRoute('data', 'memory', memory), label: notes === 1 ? 'Open shared note' : `Open note ${n + 1}`,
    }))),
  });
  steps.push({
    role: 'job', title: jobs.length === 1 ? jobs[0]!.title : 'Choose the matching job',
    text: jobs.length === 1 ? jobs[0]!.text : 'The case determines which path applies.',
    ...describe(reads.filter(line => ['playbook', 'hiring', 'booking', 'tenant_requests'].includes(line.key))),
    ...(jobs.length === 1 ? { facts: [...(jobs[0]!.facts ?? []), ...reads.filter(row => row.key === 'playbook').map(row => row.text)] }
      : { paths: jobs.map(job => ({ ...job, links: [edit] })) }),
  });
  if (works === 'store_orders') {
    steps.push({ title: 'Watch and notify', text: 'Recued reports changes. It cannot change an order or contact the customer.',
      ...describe(lines('on_its_own', 'tells_you', 'others', 'missing')) });
    return steps;
  }
  if (works === 'comments' || works === 'discord') {
    steps.push({ title: 'Ask before posting', text: 'Every public reply needs your approval, even with Auto on.',
      ...describe(lines('on_its_own', 'always_asks', 'tells_you', 'others', 'missing')),
      paths: [
        { title: 'Approve', text: 'Post the reviewed reply if the original question is still open.', links: [edit] },
        { title: 'Edit in Chat', text: 'Check the revised reply before posting.', links: [edit] },
        { title: 'Decline', text: 'Leave the reply unsent.', links: [edit] },
      ] });
    return steps;
  }
  if (settings.draft_only) {
    steps.push({ title: 'Save a draft in Chat', text: 'Only new mail. This automation cannot send replies, change records or start other work.' });
    return steps;
  }
  const auto = aiAutomationAutoOn(settings);
  const grid = gridCells(settings.grid);
  const cells = INCIDENT_RANKS.flatMap(rank => grid[rank].slice(1));
  const details = describe(lines('on_its_own', 'always_asks', 'tells_you'));
  const paths: FlowStep[] = [];
  if (cells.some(cell => cell !== 'not_allowed')) paths.push({
    title: 'Ask you', text: 'Review the request in Approvals.',
    paths: [
      { title: 'Approve', text: 'Continue if the final checks pass.', links: [edit] },
      ...(works === 'mail' ? [{ title: 'Edit a reply', text: 'Review the new draft before sending.', links: [edit] }] : []),
      { title: 'Decline', text: 'Stop the action. The case comes back to you.', links: [edit] },
    ],
    tone: 'waiting', ...describe(lines('always_asks'), [{ href: '#approvals', label: 'Open Approvals' }]),
  });
  if (auto && cells.some(cell => cell === 'auto' || cell === 'ask_until_learned')) paths.push({
    title: 'Act if allowed', text: 'Only within the rules, learned permissions and limits.', ...describe(lines('on_its_own')),
  });
  if (auto && cells.includes('notify_first')) paths.push({
    title: 'Notify first', text: 'You can stop it before its time comes.', ...describe(lines('tells_you')),
  });
  paths.push({ title: 'Stop', text: 'A blocked action cannot go ahead.', tone: 'stop', links: [edit] });
  steps.push({
    role: 'permission', title: auto ? 'Check your approval rules' : 'Ask before acting',
    text: auto ? `${gridPresetWords(settings.grid.preset)} grid. The action and the case decide what is allowed.`
      : 'Auto is off. Recued can look and draft. An allowed action still needs your approval.',
    tag: auto ? 'Auto on' : 'Rehearsal', links: [...details.links.filter(link => link.href !== line),
      { label: 'Review Auto and pause controls', href: line }], paths,
    facts: ['Your grid before any extra checks. Rehearsal, limits and stricter rules can override these choices.',
      ...ACTION_RANKS.map(action => `${AI_AUTOMATION_GRID_COLUMN_WORDS[action]} · ` +
        INCIDENT_RANKS.map(rank => `${words(rank)} — ${AI_AUTOMATION_GRID_CELL_WORDS[grid[rank][action - 1]!]}`).join(' · ')),
      ...details.facts],
  });
  if (works === 'mail') steps.push(...caseConnections(source, settings));
  const others = lines('others');
  const linked = others.filter(row => row.key.startsWith('starts:') || row.where?.kind === 'automation');
  if (linked.length || others.some(row => row.unreadable || row.key === 'starts_deeper')) {
    steps.push({
      role: 'related', title: 'Related automations', text: 'Some share a source. Others can start when a record changes.',
      ...describe(others),
      paths: linked.map(row => {
        const triggerId = row.key.startsWith('starts:') ? row.key.slice(7) : undefined;
        const destination = row.where?.automation_id ? flowHref('dishes', row.where.automation_id)
          : triggerId ? flowHref('triggers', triggerId) : undefined;
        return { title: row.where?.words ?? (triggerId ? 'Record rule' : 'Another automation'), text: row.text,
          tag: triggerId ? 'May start' : 'Shared source',
          links: destination ? [{ label: 'View related flow', href: destination }] : [] };
      }),
    });
  }
  if (missing.some(row => !stops.includes(row))) {
    const gaps = missing.filter(row => !stops.includes(row));
    steps.push({ role: 'setup', title: 'Check your setup', text: gaps[0]!.text, tag: 'Settings',
      ...describe(gaps, [settingsLink('dishes', id)]) });
  }
  return steps;
};
