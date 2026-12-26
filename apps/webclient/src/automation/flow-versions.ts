import { bookingDaysLabel } from '@recued/contracts';
import { INCIDENT_RANKS, gridCells, gridPresetWords, caseAlertLabel, isAiAutomationGrid,
  type DishAiAutomation, type PlaybookHistory, type PlaybookRules, type VersionGuard } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { caseLinkPattern } from '@recued/warehouse-events';
import { when, type FlowSource } from './flow-model.js';
import { gridDiff } from './flow-preview.js';
import { liveButton } from './flow-live-view.js';

export const versionGuard=(history:PlaybookHistory):VersionGuard=>({
  version:history.versions[0]!.id, draft:history.draft?.id??null,
});

export const versionPicker=(history?:PlaybookHistory)=>{
  if (!history) return '<p>Paired drafts and versions are unavailable. Check the connection or update the paired server.</p>';
  const [latest,...older]=history.versions;
  return `${liveButton('results','Compare results')}<details class="lc-line"><summary>Playbook versions (${history.versions.length}${history.more?'+':''})</summary>
    <p>Current · ${e(when(latest!.at))}</p>
    ${older.length?older.map((v,i)=>`<p>${v.rules?liveButton('version:'+String(i+1),when(v.at)+' · '+gridPresetWords(v.rules.grid.preset)):
      e(when(v.at))+' · Settings unavailable'}</p>`).join(''):'<p>Earlier versions will appear after you change settings.</p>'}
    ${history.more?'<small>Showing the latest 50 versions.</small>':''}</details>`;
};

/** Only same-playbook rules. Keep protected settings, approved connections and all stricter cells. */
export const compareVersion=(source:FlowSource,history:PlaybookHistory,index:number)=>{
  const was=source.dish!.ai_automation!;
  const previous=history.versions[index];
  if (!previous?.rules || index<1) throw new Error('Choose a saved version.');
  const then:PlaybookRules=previous.rules;
  const patch:{-readonly [P in keyof DishAiAutomation]?:DishAiAutomation[P]}={};
  const lines=[
    'Current settings compared with '+when(previous.at)+'.',
    'Your inbox, model, connections, Auto, pause status, knowledge and other settings stay as they are.',
  ];
  const same=(was.playbook??'support')===(then.playbook??'support');
  if (!same) lines.push('This version used a different playbook. Its rules cannot be applied to this one.');
  const grid=gridCells(was.grid), other=gridCells(then.grid);
  let protectedCells=0;
  const cells=Object.fromEntries(INCIDENT_RANKS.map(rank=>[rank,grid[rank].map((cell,i)=>{
    const earlier=other[rank][i]!;
    if (cell===earlier || earlier==='not_allowed' || (earlier==='ask_every_time' && cell!=='not_allowed')) return earlier;
    ++protectedCells;
    return cell;
  })]));
  const next={...was.grid,preset:'custom',cells};
  if (protectedCells) lines.push(`Keeping your current approval checks in ${protectedCells} cells that could lose protection.`);
  if (same && isAiAutomationGrid(next)) {
    const differences=gridDiff(was.grid,next);
    if (differences.length) {patch.grid=next;lines.push(...differences);}
  }
  const old=then.booking, current=was.booking;
  if (same && old && current && old.app===current.app && old.event_type===current.event_type) {
    const booking={...old,...(current.ask_first_booking && {ask_first_booking:true as const})};
    const words=(b:typeof old)=>[
      bookingDaysLabel(b), b.afternoons_only?'noon to before 5 pm':'any available hour',
      b.ask_first_booking?'ask on first booking':'use grid for first booking',
      b.prepare_alternatives?'draft alternatives':'no automatic draft', (b.notice_hours??24)+' hours’ notice',
    ].join(' · ');
    if (words(booking)!==words(current)) {
      lines.push('Now · '+words(current),'Restore · '+words(booking));
      patch.booking=booking;
    }
  } else if (current||old) lines.push('Appointment type or connection changed. Booking rules stay as they are.');
  const existing=was.case_alerts??[], alerts=then.case_alerts??[];
  if (same && JSON.stringify(existing)!==JSON.stringify(alerts)) {
    const linked=source.warnings.length || source.triggers.some(rule=>rule.enabled &&
      [...existing,...alerts].some(a=>rule.pattern===caseLinkPattern(source.dish!.dish_id,a.on)));
    if (linked) lines.push('Reminders stay as they are. Check connected automations in case settings.');
    else {
      lines.push('Current reminders · '+(existing.map(caseAlertLabel).join(', ')||'None'),
        'Restore reminders · '+(alerts.map(caseAlertLabel).join(', ')||'None'),
        'Old reminder times retire. Future sends and appointments use the restored times.');
      patch.case_alerts=alerts;
    }
  }
  const changed=!!Object.keys(patch).length;
  lines.push(`${history.open} open cases. New steps use the resulting rules. Existing approvals keep their own checks.`,
    'No message will be sent again. Payments, bookings and past approvals stay as recorded.');
  if (!changed) lines.push('No compatible rules to restore.');
  return {lines,changed,patch};
};
