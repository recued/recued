import { isPreapprovalEmail, isPreapprovalEmailFile, preapprovalDetail, PREAPPROVAL_RISK_WORDS, preapprovalShown,
  preapprovalUncoveredName, renderResourceReview,
  type PreapprovalExecutionStatus, type PreapprovalMemberReview,
  type PreapprovalMemberStatus, type PreapprovalReview } from '@recued/contracts';

type Member = PreapprovalMemberReview;
type Material = Pick<PreapprovalReview, 'members' | 'selected_member_ids' | 'uncovered'>;

/** Where an email you send yourself stands, in the words for an email instead of those for a run. */
export const MAIL_SEND_WORDS: Readonly<Partial<Record<PreapprovalExecutionStatus | PreapprovalMemberStatus, string>>> = {
  prepared: 'Not sent yet', active: 'Waiting to send', available: 'Waiting to send', running: 'Sending', dispatching: 'Sending',
  succeeded: 'Sent', in_doubt: 'Delivery needs checking',
  failed: 'Not sent', skipped: 'Not sent', cancelled: 'Not sent', expired: 'Not sent', invalidated: 'Not sent',
};

/** Why an action is outside the yes. The server's own reason is written for the AI that prepared the run: it is folded. */
const NOT_IN_ADVANCE = 'It cannot be approved in advance. If it needs your yes, it asks when its turn comes.';

export const savedSelection = (review: Material): Set<string> => {
  const saved = new Set(review.selected_member_ids);
  return new Set(review.members.filter(member => !member.parent_member_id && saved.has(member.member_id)).map(member => member.member_id));
};

/** Only the independent actions go on the wire. Project their required steps
 * for the draft, then show the server's exact set again once saved. */
export const reviewSelection = (review: Material, selected: ReadonlySet<string>) => {
  const byId = new Map(review.members.map(member => [member.member_id, member]));
  const roots = review.members.filter(member => !member.parent_member_id);
  const saved = new Set(review.selected_member_ids);
  const dirty = roots.some(member => selected.has(member.member_id) !== saved.has(member.member_id));
  const included = dirty ? new Set<string>() : saved;
  const include = (id: string): void => {
    if (included.has(id)) return;
    included.add(id);
    byId.get(id)?.required_child_ids.forEach(include);
  };
  if (dirty) selected.forEach(include);

  const selectable = (id: string, ancestors = new Set<string>()): boolean => {
    const member = byId.get(id);
    if (!member?.eligible || ancestors.has(id)) return false;
    const next = new Set(ancestors).add(id);
    return member.required_child_ids.every(child => selectable(child, next));
  };
  const covered = review.members.filter(member => included.has(member.member_id));
  const required = covered.filter(member => member.parent_member_id).length;
  const risks = [];
  if (covered.some(member => member.risk === 'destructive')) risks.push('permanent changes');
  if (covered.some(member => member.risk === 'admin')) risks.push('account or workspace changes');
  return {
    dirty, included, selectable, required,
    count: `${selected.size} of ${roots.length} selected`,
    warning: risks.length ? `Includes ${risks.join(' and ')}.` : '',
  };
};

export const reviewActions = (
  doc: Document,
  review: Material & Pick<PreapprovalReview, 'activation'>,
  scope: ReturnType<typeof reviewSelection>,
  options: {
    disabled: boolean;
    change?: (check: HTMLInputElement, memberId: string) => void;
  },
): HTMLElement[] => {
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => {
    const value = doc.createElement(tag);
    if (text !== undefined) value.textContent = text;
    return value;
  };
  const operation = (member: Member): HTMLElement => {
    const id = member.member_id;
    const included = scope.included.has(id);
    const inEmail = isPreapprovalEmail(member) || isPreapprovalEmailFile(review, member);
    const row = element('article');
    row.className = 'run-operation';
    row.setAttribute('aria-label', member.label);
    const label = element('label');
    if (!member.parent_member_id && options.change) {
      const check = element('input');
      check.type = 'checkbox';
      check.checked = included;
      check.disabled = options.disabled || !scope.selectable(id);
      check.dataset.reviewFocus = 'member:' + id;
      check.dataset.preapprovalMember = id;
      check.onchange = () => options.change?.(check, id);
      label.append(check);
    }
    label.append(element('span', member.label));
    row.append(label);
    if (member.parent_member_id || !included) {
      const note = element('p', included ? 'Required by the action above'
        : member.reason !== null ? NOT_IN_ADVANCE
          : member.parent_member_id ? 'Excluded with its parent action' : 'Outside this selection');
      note.className = 'run-inclusion';
      row.append(note);
    }
    const tier = element('p', PREAPPROVAL_RISK_WORDS[member.risk]);
    tier.dataset.preapprovalRisk = member.risk;
    row.append(tier);
    if (member.conditional) row.append(element('p', 'Runs only when the condition you saw is true.'));
    const line = preapprovalDetail(member);
    if (line !== undefined) row.append(element('p', line));
    const facts = element('dl');
    const { rows, source } = preapprovalShown(review, member);
    for (const [name, value] of rows) facts.append(element('dt', name), element('dd', value));
    if (facts.childElementCount) row.append(facts);
    if (source !== undefined) {
      const exact = element('details');
      const title = element('summary', 'Exactly as it is sent (HTML)');
      title.dataset.reviewFocus = 'source:' + id;
      exact.append(title, element('p', 'Above are its words, and where its links and pictures lead. Its layout is only in here.'), element('pre', source));
      row.append(exact);
    }
    if (member.resource_review) {
      const changes = element('pre', renderResourceReview(member.resource_review));
      changes.dataset.preapprovalResourceReview = id;
      changes.setAttribute('role', 'region');
      changes.setAttribute('aria-label', 'Reviewed changes for ' + member.label);
      changes.tabIndex = 0;
      row.append(changes);
    }

    const details = element('details');
    const summary = element('summary', 'Technical details');
    summary.dataset.reviewFocus = 'details:' + id;
    details.append(summary, element('p', member.op_id));
    if (!included && member.reason !== null) details.append(element('p', member.reason));
    if (inEmail && member.account_id) details.append(element('p', `Account: ${member.account_id}`));
    if ((inEmail || member.account_id) && member.connection_id) details.append(element('p', `Connection: ${member.connection_id}`));
    details.append(element('pre', JSON.stringify(member.arguments, null, 2)));
    if (Object.keys(member.output).length) details.append(element('p', 'Output'), element('pre', JSON.stringify(member.output, null, 2)));
    for (const resource of member.resource_review?.resources ?? []) {
      details.append(element('p', `${resource.label} · ${resource.key} · version ${resource.version}`));
    }
    for (const resource of member.resources) {
      details.append(element('p', `${resource.kind}: ${resource.key} · version ${resource.revision} · ${resource.content_hash}`));
    }
    row.append(details);
    return row;
  };

  // Keep each dependency beside its parent even when the engine lists it later.
  const children = new Map<string, Member[]>();
  for (const member of review.members) {
    if (member.parent_member_id) {
      const group = children.get(member.parent_member_id) ?? [];
      group.push(member);
      children.set(member.parent_member_id, group);
    }
  }
  const rows: HTMLElement[] = [];
  const shown = new Set<string>();
  const append = (group: HTMLElement, member: Member): void => {
    if (shown.has(member.member_id)) return;
    shown.add(member.member_id);
    group.append(operation(member));
    for (const child of children.get(member.member_id) ?? []) append(group, child);
  };
  const group = (member: Member): void => {
    if (shown.has(member.member_id)) return;
    const card = element('div');
    card.className = 'run-action';
    append(card, member);
    rows.push(card);
  };
  for (const member of review.members) if (!member.parent_member_id) group(member);
  // Never drop evidence from an older or incomplete review.
  review.members.forEach(group);
  for (const [index, call] of review.uncovered.entries()) {
    const row = element('div');
    row.className = 'run-uncovered';
    const details = element('details');
    const summary = element('summary', 'Technical details');
    summary.dataset.reviewFocus = `uncovered:${index}`;
    details.append(summary, ...(call.op_id === null ? [] : [element('p', call.op_id)]), element('p', call.reason));
    row.append(element('p', `Not covered: ${preapprovalUncoveredName(call.op_id)}. ${NOT_IN_ADVANCE}`), details);
    rows.push(row);
  }
  return rows;
};
