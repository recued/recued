import { githubDiscussionProject, type GrowthCriteria, type GrowthPreference, type GrowthProfile, type GrowthView } from '@recued/contracts';
import { e } from '@recued/ui-shared';

const languages = { '':'Any language', en:'English', es:'Spanish', fr:'French', de:'German', pt:'Portuguese', zh:'Chinese', ja:'Japanese', ko:'Korean' };
const preferences:Record<GrowthPreference,string> = {ignore:'Ignore',require:'Require',prefer:'Prefer',exclude:'Exclude'};
const wordLimit=12;
const select = (name:string, label:string, choices:Record<string,string>, selected:string) =>
  `<label>${label}<select name="${name}">${Object.entries(choices).map(([key,text])=>
    `<option value="${key}"${key===selected?' selected':''}>${text}</option>`).join('')}</select></label>`;
const preference = (name:string, label:string, selected:GrowthPreference='ignore') =>
  select(name,label,preferences,selected);
const count = (name:string, label:string, value:number|undefined, max:number, placeholder:string) =>
  `<label>${label}<input type="number" inputmode="numeric" name="${name}" min="0" max="${max}" step="1"
     value="${value??''}" placeholder="${placeholder}"></label>`;

function keyword(text='', mode:GrowthPreference='prefer') {
  return `<div class="growth-word" role="group">
    <label>Keyword or phrase<input name="keyword" maxlength="80" value="${e(text)}" placeholder="e.g. shift handover"></label>
    ${preference('keywordMode','Match',mode)}
    <button type="button" data-remove-word>Remove</button>
  </div>`;
}

function issueCriteria(v:GrowthView, c:GrowthCriteria) {
  if(!v.can_github) return '';
  return `<fieldset data-issues>
    <legend>GitHub issues</legend>
    <div class="growth-columns">
      ${select('state','Issue status',{open:'Open',closed:'Closed',any:'Open or closed'},c.state??'open')}
      ${preference('stateMode','Status match',c.stateMode??'require')}
      ${count('activeHours','Hours since last activity',c.activeHours,87600,'0 for any time')}
      ${preference('activityMode','Activity match',c.activityMode??'require')}
    </div>
    <div class="growth-columns">
      ${count('minReplies','Minimum replies',c.minReplies,100000,'No minimum')}
      ${count('maxReplies','Maximum replies',c.maxReplies,100000,'No maximum')}
      ${preference('repliesMode','Reply count match',c.repliesMode??'require')}
      ${preference('human','Written by a person',c.human??'require')}
    </div>
    ${v.can_github_comments ? `<p>Choosing a check below reads a sample of public comments. Leave all three on Ignore to skip this step.</p>
      <div class="growth-columns">
        ${preference('maintainer','A maintainer replied',c.maintainer)}
        ${preference('solved','Looks solved',c.solved)}
        ${preference('contacted','I already commented',c.contacted)}
        <label>My public GitHub username<input name="login" maxlength="39" placeholder="Without the @ sign"
          value="${e(c.login??'')}" required pattern="[A-Za-z0-9](?:-?[A-Za-z0-9]){0,38}"></label>
      </div>` : '<p>Update the Marketing &amp; Audience Growth pack to check public comments.</p>'}
  </fieldset>`;
}

/** D-431. The original review can opt in without leaving this form. */
export function discoveryForm(v:GrowthView, p:GrowthProfile|undefined, daily:boolean) {
  if(!v.can_criteria) return '';
  const c=p?.criteria??{};
  return `<details data-discovery${daily?'':' hidden'}>
    <summary>Discovery criteria · optional</summary>
    <fieldset data-discovery-fields${daily?'':' disabled'}>
      <legend>All sources</legend>
      <p>Require keeps matches. Exclude removes matches. Both skip uncertain results. Prefer moves matches up the list. Ignore skips the check.</p>
      <div class="growth-columns">
        ${count('createdDays','Maximum age in days',c.createdDays,3650,'Default · 30')}
        ${preference('ageMode','Age match',c.ageMode??'require')}
      </div>
      <div class="growth-columns">
        ${select('language','Language',languages,c.language??'')}
        ${preference('languageMode','Language match',c.languageMode??'require')}
      </div>
      <p>Leave age blank for 30 days with no limit on podcasts. Enter 0 for any age. Recued checks extra keywords and estimates the language on this server.</p>
      <div data-keywords>${c.keywords?.length?c.keywords.map(w=>keyword(w.text,w.mode)).join(''):keyword()}</div>
      <div class="growth-row"><button type="button" data-add-word>Add keyword</button><small>Up to 12 phrases of 80 characters each.</small></div>
      ${issueCriteria(v,c)}
      <fieldset>
        <legend>AI sorting</legend>
        <label>Instructions for the sorter<textarea name="instructions" rows="3" maxlength="1000"
          placeholder="Prefer questions where a small working example would help.">${e(c.instructions??'')}</textarea></label>
        ${count('maxDaily','Finds for AI to sort per day',c.maxDaily,120,'No extra limit')}
        <p>Only the AI sorter uses these instructions. Leave the limit blank to use your usual budget or enter 0 to skip sorting.</p>
      </fieldset>
    </fieldset>
  </details>`;
}

/** Blank numbers mean no override. Zero is a real choice, including for the daily cap. */
export function readCriteria(data:FormData): GrowthCriteria|undefined {
  if(!data.has('review') || !data.has('createdDays')) return;
  const c:GrowthCriteria={};
  const get=(name:string)=>String(data.get(name)??'').trim();
  const mode=(name:string)=>get(name) as GrowthPreference;
  const number=(name:'createdDays'|'maxDaily'|'activeHours'|'minReplies'|'maxReplies')=>{
    if(get(name)) c[name]=Number(get(name));
  };
  number('createdDays');
  if(c.createdDays && mode('ageMode')) c.ageMode=mode('ageMode');
  number('maxDaily');
  if(get('instructions')) c.instructions=get('instructions');
  if(get('language')) {
    c.language=get('language');
    c.languageMode=mode('languageMode')||'require';
  }
  const modes=data.getAll('keywordMode');
  const keywords=data.getAll('keyword').map((raw,i)=>({text:String(raw).trim(),mode:modes[i] as GrowthPreference}))
    .filter(word=>word.text);
  if(keywords.length) c.keywords=keywords;
  if(data.has('github')) {
    // Open and required is the original search. Do not opt an unchanged campaign into any rules.
    const state=get('state'), stateMode=mode('stateMode')||'require';
    if(state==='any') c.state='any';
    else if(state==='closed' || stateMode!=='require') {
      c.state=state==='closed'?'closed':'open';
      c.stateMode=stateMode;
    }
    number('activeHours');
    number('minReplies');
    number('maxReplies');
    if(c.activeHours && mode('activityMode')) c.activityMode=mode('activityMode');
    if((c.minReplies!==undefined || c.maxReplies!==undefined) && mode('repliesMode')) c.repliesMode=mode('repliesMode');
    if(mode('human') && mode('human')!=='require') c.human=mode('human');
    for(const check of ['maintainer','solved','contacted'] as const)
      if(mode(check) && mode(check)!=='ignore') c[check]=mode(check);
    if(c.contacted) c.login=get('login');
  }
  return Object.keys(c).length ? c : undefined;
}

export const projectEntries=(value:string)=>value.split(/[\s,]+/).filter(Boolean);

export function bindDiscovery(form:HTMLFormElement) {
  const discussions=form.querySelector<HTMLInputElement>('[name=discussions]');
  if(discussions) {
    const group=form.querySelector<HTMLElement>('[data-discussions]')!;
    const projects=group.querySelector('textarea')!;
    const refresh=()=>{
      group.hidden=projects.disabled=!discussions.checked;
      const entries=projectEntries(projects.value);
      const valid=entries.length>=1 && entries.length<=3 && entries.every(githubDiscussionProject);
      projects.setCustomValidity(projects.disabled || valid ? '' : 'Enter one to three public GitHub repositories as owner/repo.');
    };
    discussions.addEventListener('change',refresh);
    projects.addEventListener('input',refresh);
    refresh();
  }
  const panel=form.querySelector<HTMLDetailsElement>('[data-discovery]');
  if(!panel) return;
  const input=(name:string)=>form.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  const select=(name:string)=>form.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
  const words=panel.querySelector<HTMLElement>('[data-keywords]')!;
  const add=panel.querySelector<HTMLButtonElement>('[data-add-word]')!;
  const enableMatch=(name:string,enabled:boolean)=>{
    const choice=select(name)!;
    choice.closest('label')!.hidden=choice.disabled=!enabled;
  };
  const refresh=()=>{
    const review=input('review')!;
    const daily=review.type==='hidden' || review.checked;
    panel.hidden=!daily;
    panel.querySelector<HTMLFieldSetElement>('[data-discovery-fields]')!.disabled=!daily;
    const all=input('github-all');
    if(all) {
      all.closest('label')!.hidden=!daily;
      all.disabled=!daily;
      const note=form.querySelector<HTMLElement>('[data-scope-note]')!;
      note.textContent=daily && all.checked ? 'Recued searches all public projects. The list is optional.'
        : 'Recued searches only the listed projects.';
      const issues=panel.querySelector<HTMLFieldSetElement>('[data-issues]')!;
      issues.hidden=issues.disabled=!input('github')!.checked;
      const replies=input('github-replies')!;
      replies.disabled=!form.querySelector<HTMLTextAreaElement>('[name=github-projects]')!.value.trim();
      const min=input('minReplies')!, max=input('maxReplies')!;
      enableMatch('stateMode',select('state')!.value!=='any');
      enableMatch('activityMode',input('activeHours')!.valueAsNumber>0);
      enableMatch('repliesMode',min.value!=='' || max.value!=='');
      max.setCustomValidity(max.valueAsNumber<min.valueAsNumber?'Maximum replies must be at least the minimum.':'');
      const login=input('login');
      if(login) login.closest('label')!.hidden=login.disabled=select('contacted')!.value==='ignore';
    }
    enableMatch('ageMode',input('createdDays')!.valueAsNumber>0);
    enableMatch('languageMode',!!select('language')!.value);
  };
  const numberWords=()=>{
    [...words.children].forEach((row,i)=>row.setAttribute('aria-label','Keyword '+(i+1)));
    add.hidden=words.childElementCount>=wordLimit;
  };
  numberWords();
  refresh();
  form.addEventListener('input',event=>{
    if((event.target as Element).matches('[name=github-projects],[name=createdDays],[name=activeHours],[name=minReplies],[name=maxReplies]')) refresh();
  });
  form.addEventListener('change',refresh);
  panel.addEventListener('click',event=>{
    const target=event.target as Element;
    if(target===add && words.childElementCount<wordLimit) {
      words.insertAdjacentHTML('beforeend',keyword());
      numberWords();
      words.lastElementChild!.querySelector('input')!.focus();
    } else if(target.matches('[data-remove-word]')) {
      const row=target.closest('.growth-word')!;
      const next=row.nextElementSibling??row.previousElementSibling;
      row.remove();
      numberWords();
      (next?.querySelector('input')??add).focus();
      words.dispatchEvent(new Event('input',{bubbles:true}));
    }
  });
}

/** Setup actions are buttons rather than a form submission. Reveal an invalid control before the dialog becomes inert. */
export function validDiscovery(form:HTMLFormElement) {
  const invalid=form.querySelector<HTMLInputElement|HTMLTextAreaElement>('[name=discussion-projects]:invalid, [data-discovery] input:invalid');
  if(!invalid) return true;
  const panel=invalid.closest<HTMLDetailsElement>('[data-discovery]');
  if(panel) panel.open=true;
  invalid.scrollIntoView({block:'center'});
  return invalid.reportValidity();
}
