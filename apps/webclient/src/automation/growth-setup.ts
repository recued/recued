import { growthGoals, growthMetrics, growthChannels, growthChecks, growthPiles, growthSources, type GrowthNext, type GrowthProfile, type GrowthView } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import type { AiAutomationModelChoice } from './ai-automation-line.js';
import { discoveryForm, projectEntries, readCriteria } from './growth-criteria.js';

export const button = (action: string, label: string, primary = false) =>
  `<button type="button" data-growth="${e(action)}"${primary ? ' class="primary"' : ''}>${e(label)}</button>`;
export const when = (at: number, zone: string) => new Date(at).toLocaleString(undefined,{
  weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:zone,
});
export function times(next: GrowthNext, zone: string) {
  return Object.entries(next).sort((a,b)=>a[1]-b[1]).map(([k,at]) =>
    `<div class="growth-between"><strong>${e(growthChecks[k as keyof GrowthNext])}</strong><span>${e(when(at,zone))}</span></div>`).join('');
}
const checked = (on: boolean) => on ? ' checked' : '';
const toggle = (key: string, label: string, on: boolean) =>
  `<label class="growth-toggle"><input type="checkbox" name="${key}"${checked(on)}>${e(label)}</label>`;
const input = (name: string, label: string, value: string, max: number, placeholder = '', type = 'text') =>
  `<label>${e(label)}<input name="${name}" type="${type}" maxlength="${max}" value="${e(value)}" placeholder="${e(placeholder)}"></label>`;
const options = (p: GrowthProfile | undefined, models: AiAutomationModelChoice[]) => {
  const model = p?.model ?? 'off';
  const current = models.some(choice => choice.id === model);
  return `<option value="off">Local templates only</option>`
    + models.map(m => `<option value="${m.id}"${m.id === model ? ' selected' : ''}>${e(m.label)}</option>`).join('')
    + (current || model === 'off' ? '' : `<option selected value="${model}">${e(model)} · unavailable</option>`);
};
export function setupForm(v: GrowthView, models: AiAutomationModelChoice[], defaultZone: string, p = v.profile) {
  const daily=!!v.daily || v.campaign==='new';
  const plan=p?.review, target=plan?.success;
  // Discussions and publication feeds share a source on the server, but have independent choices here.
  const discussions=!!p?.discussions?.length;
  const publications=!!p?.sources.includes('feed') && (!discussions || !!p.feeds?.length);
  const named=v.campaign && v.campaign!=='default';
  const proof = Array.from({ length: 5 },(_,i) => {
    const fact = p?.evidence[i];
    return `<div class="growth-proof">
      <label>Verified fact ${i+1}<textarea rows="2" name="fact${i}" maxlength="600" placeholder="What can you demonstrate?">${e(fact?.fact ?? '')}</textarea></label>
      ${input('source'+i,'Source link '+(i+1),fact?.url ?? '',500,'https://…','url')}
    </div>`;
  });
  return `<form autocomplete="off" data-growth-setup>
    <section><h3>Who do you want to reach?</h3>
      ${v.campaign?input('campaignName',named?'Campaign name':'Campaign name · optional',p?.campaignName??'',100,
        named?'Local partnerships':'Defaults to the business name'):''}
      ${v.campaign==='new'?'<p>This campaign starts with its own sources, schedule and budget. Other campaigns keep running.</p>':''}
      <div class="growth-columns">${input('business','Business or project',p?.business ?? '',100,'Cedar Studio')}
      ${input('website','Website',p?.website ?? '',500,'https://…','url')}</div>
      ${input('audience','Audience',p?.audience ?? '',300,'Independent hotel managers')}
      <div class="growth-columns">${input('topics','Topics · up to 3, comma separated',p?.topics.join(', ') ?? '',196,'Staff scheduling, handovers')}
      ${input('competitors','Competitors · up to 2, optional',p?.competitors.join(', ') ?? '',130,'Separate with a comma')}</div>
      ${input('voice','AI language and tone',p?.voice ?? 'Clear, practical English',180)}
    </section>
    <section><h3>Weekly focus</h3>
      ${daily ? '<input type="hidden" name="review" value="on">' : toggle('review','Use the new daily review',!!p?.review)}
      <p>Group questions, keep the best ideas and check destinations before drafting. Searches spend AI calls only if you let AI sort the finds. Saving switches to manual and keeps existing cases, drafts, results and usage. Earlier drafts stay available for reference.</p>
      <div class="growth-plan" data-plan${daily||plan?'':' hidden'}>
      <div class="growth-columns">
        <label>Focus<select name="goal">${Object.entries(growthGoals).map(([key,label])=>`<option value="${key}"${p?.review?.goal===key?' selected':''}>${e(label)}</option>`).join('')}</select></label>
        <label>Contributions per week<input type="number" name="capacity" min="1" max="21" value="${p?.review?.capacity??3}"></label>
      </div>
      <div data-objective${plan?.goal==='custom'?'':' hidden'}>
        ${input('objective','Your focus',plan?.objective??'',240,'Find partners for catering tastings')}
        <p>Questions with words from your focus come first. It stays private.</p>
      </div>
      <p>When full, scheduled searches wait until Monday or until you release a choice. Follow-ups continue.</p>
      <label>Measure success by<select name="metric">
        <option value="">No weekly target</option>
        ${Object.entries(growthMetrics).map(([key,label])=>`<option value="${key}"${target?.kind===key?' selected':''}>${e(label)}</option>`).join('')}
      </select></label>
      <div data-target${target?'':' hidden'}>
        <div class="growth-columns">
          <div data-milestone${target?.kind==='milestone'?'':' hidden'}>${input('metricName','Custom result name',target?.label??'',100,'Booked tasting')}</div>
          <label>Weekly target<input type="number" name="target" min="1" max="999" value="${target?.target??1}"></label>
        </div>
        <p>Each action with this result counts once from Monday. Record results on the related contribution.</p>
      </div>
      <details${plan?.steps?.length?' open':''}><summary>Draft review steps · optional</summary>
        <p>Check these before copying or handing off a draft. Editing the draft, destination or list resets the checks.</p>
        <label>One step per line · up to 10<textarea name="steps" rows="3" placeholder="Confirm prices&#10;Check permission for the example">${e(plan?.steps?.join('\n')??'')}</textarea></label>
      </details>
      </div>
    </section>
    <section><h3>What can a draft claim?</h3>
      <p>Add at least one fact with its public reference. Recued cites the text you enter. It won’t fetch these links.</p>
      ${proof[0]}<details${(p?.evidence.length ?? 0)>1 ? ' open' : ''}><summary>More evidence</summary>${proof.slice(1).join('')}</details>
    </section>
    <section><h3>Where should Recued look?</h3><div class="growth-row">
      ${Object.entries(growthSources).filter(([key])=>key==='feed'?v.can_feed:key!=='github'||v.can_github).map(([key,label])=>toggle(key,label,
        key==='feed' ? publications : p ? p.sources.includes(key as keyof typeof growthSources) : key === 'podcasts')).join('')}
      ${v.can_discussions?toggle('discussions','GitHub Discussions',discussions):''}
    </div>
    ${v.can_feed?`<div data-feeds${publications?'':' hidden'}><label>Public RSS or Atom feeds · one per line, up to three<textarea name="feeds" rows="3">${e(p?.feeds?.join('\n')??'')}</textarea></label>
      <p>Requires the new daily review. Use final HTTPS addresses without secrets or redirects. Matching stays local. Recued reads only these feeds and won’t follow links.</p></div>`:''}
    ${v.can_discussions?`<div data-discussions${discussions?'':' hidden'}>
      <label>Public repositories for GitHub Discussions · up to three, one owner/repo per line
        <textarea name="discussion-projects" rows="3" placeholder="owner/repo" aria-describedby="growth-discussions-help">${e(p?.discussions?.join('\n')??'')}</textarea></label>
      <p id="growth-discussions-help">Requires the new daily review. Recued reads up to 16 recent public posts per repository without signing in and matches topics and competitors locally. It won’t count replies, check for accepted answers, watch comments or draft replies to Discussions.</p>
    </div>`:''}
    <p>Each search service receives your topics and competitors. Hacker News uses Algolia and is for research only. DEV searches tags with spaces removed. Write your own comments on both sites. Leave all off to add your own links.</p>
    <div data-forum${p?.sources.includes('forum') ? '' : ' hidden'}>
      ${input('forum-host','Public Discourse forum',p?.forum?.host ?? '',253,'forum.example.org')}
      ${toggle('forum-replies','I checked that this forum allows AI-assisted replies',p?.forum?.replies ?? false)}
      <p>Only public discussions on this domain. Reply drafts stay off unless you confirm.</p>
    </div>
    ${v.can_github?`<div data-github${p?.sources.includes('github')?'':' hidden'}>
      ${v.can_criteria?toggle('github-all','Search all of public GitHub',!!p?.github?.all):''}
      <label>Public GitHub projects · one per line, up to five<textarea name="github-projects" rows="3" placeholder="owner/name">${e(p?.github?.projects.join('\n')??'')}</textarea></label>
      ${toggle('github-replies','I checked that these projects allow AI-assisted comments',p?.github?.replies ?? false)}
      ${v.can_criteria?`<p><span data-scope-note>Recued searches only the listed projects.</span> Only issues in listed projects can get reply drafts after you confirm their rules.</p>
        <p>For issue searches, GitHub receives your topics, competitors and search scope. It also gets required filters for issue status, creation and update dates, and comment count. Recued applies all other discovery filters locally, including extra keywords, language and your GitHub username.</p>`
        :'<p>Finds new open issues in these projects, without an account. GitHub skips a name it doesn’t know. Reply drafts stay off unless you confirm.</p>'}
    </div>`:''}
    ${v.can_read ? '' : '<p class="growth-note">Public searches unavailable. Check the Get a web address permission and server pause.</p>'}
    ${discoveryForm(v,p,daily||!!plan)}
    <h3>What should it prepare?</h3><div class="growth-row">
      ${Object.entries(growthChannels).map(([key,label])=>toggle(key,label,
        p ? p.channels.includes(key as keyof typeof growthChannels) : true)).join('')}
    </div><p>Drafts stay private. You decide what to send or publish. Paid ads are off.</p></section>
    <section><h3>Model and daily budget</h3>
      <label>Draft with<select name="model">${options(p,models)}</select></label>
      <p data-growth-destination></p>
      <div data-sort>
        ${toggle('sort','Let AI sort new finds',p ? !!p.sort : true)}
        ${v.can_criteria?'<p>The sorter can also see your instructions, titles of past finds and any reasons you gave for passing on them.</p>':''}
        <p>One call for each run that finds something new. AI puts each find on a pile with a short reason: ${
          Object.values(growthPiles).map(name=>e(name.toLowerCase())).join(', ')}. The last 40 it set aside stay listed, and you can bring any back.</p>
      </div>
      <div class="growth-columns">
        <label>AI calls per day<input name="daily_calls" type="number" min="0" max="10" value="${p?.daily_calls ?? 3}"></label>
        <label>Stop after this many tokens<input name="daily_tokens" type="number" min="0" max="500000" value="${p?.daily_tokens ?? 30000}"></label>
      </div>
      <p>Limits apply to this campaign. Costs across campaigns add up. Sorting can take 10,000 tokens. One AI draft at most per run. Other drafts use English templates. The last call may cross the token threshold. Missing usage stops AI for the day. Zero disables calls.</p>
    </section>
    <section><h3>Optional schedule</h3>
      <p>Start manually. After saving, preview the schedule and switch it on separately.</p>
      <div class="growth-columns">${input('time','Daily discovery',p?.time ?? '08:00',5,'','time')}
      ${input('zone','Time zone',p?.zone ?? defaultZone,80,'America/Los_Angeles')}</div>
      ${toggle('responses','Every 6 hours · check discussions I watch',p?.responses ?? false)}
      ${toggle('plan','Mondays · plan and draft one article',p?.plan ?? false)}
      ${toggle('performance','Fridays · review 7 and 30 days of results',p?.performance ?? false)}
    </section>
    <footer>${button('rehearse','Try a rehearsal',true)}${button('save',v.state==='active' ? 'Save and switch to manual' : 'Save for manual use')}</footer>
    </form>
    ${v.profile ? '<details><summary>Clear this review</summary><p>Stops the schedule and removes setup, cases, drafts and history here. Copies in Mail and elsewhere remain.</p>'
      + button('clear',(v.campaigns?.length??0)>1?'Delete this campaign':'Clear all growth data') + '</details>' : ''}`;
}
export function readSetup(form: HTMLFormElement): GrowthProfile {
  const data = new FormData(form);
  const value = (k: string) => String(data.get(k) ?? '').trim();
  const list = (k: string) => value(k).split(',').map(s=>s.trim()).filter(Boolean);
  const choices = <T extends string>(labels: Record<T,string>) => (Object.keys(labels) as T[]).filter(k=>data.has(k));
  const number = (k: string) => value(k) ? Number(value(k)) : -1;
  const steps=value('steps').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const kind=value('metric') as keyof typeof growthMetrics;
  const projects=projectEntries(value('github-projects'));
  const sources=choices(growthSources);
  if(data.has('discussions') && !data.has('feed')) sources.push('feed');
  const criteria=readCriteria(data);
  return { business:value('business'), website:value('website'), audience:value('audience'), voice:value('voice'),
    ...(data.has('feed') && {feeds:value('feeds').split(/\r?\n/).map(x=>x.trim()).filter(Boolean)}),
    ...(data.has('discussions') && {discussions:projectEntries(value('discussion-projects'))}),
    ...(value('campaignName') && {campaignName:value('campaignName')}),
    ...(data.has('review') && {review:{goal:value('goal') as keyof typeof growthGoals,capacity:number('capacity'),
      ...(value('goal')==='custom'&&{objective:value('objective')}),...(steps.length&&{steps}),
      ...(kind&&{success:{kind,target:number('target'),...(kind==='milestone'&&{label:value('metricName')})}})}}),
    ...(data.has('forum') && {forum:{host:value('forum-host'),replies:data.has('forum-replies')}}),
    ...(data.has('github') && {github:{projects,replies:projects.length>0 && data.has('github-replies'),
      ...(data.has('review') && data.has('github-all') && {all:true as const})}}),
    ...(criteria && {criteria}),
    ...(data.has('sort') && data.has('review') && value('model')!=='off' && {sort:true as const}),
    topics:list('topics'), competitors:list('competitors'), sources, channels:choices(growthChannels),
    evidence:Array.from({length:5},(_,i)=>({fact:value('fact'+i),url:value('source'+i)})).filter(e=>e.url || e.fact),
    model:value('model') as GrowthProfile['model'], daily_calls:number('daily_calls'), daily_tokens:number('daily_tokens'),
    zone:value('zone'), time:value('time'), responses:data.has('responses'), plan:data.has('plan'), performance:data.has('performance') };
}
export function explainModel(form: HTMLFormElement, models: AiAutomationModelChoice[]) {
  const model = form.querySelector<HTMLSelectElement>('[name=model]')!.value;
  const target = form.querySelector('[data-growth-destination]')!;
  const choice = models.find(m=>m.id===model);
  // Sorting belongs to the new daily review and needs an AI.
  form.querySelector<HTMLElement>('[data-sort]')!.hidden = model === 'off' || !new FormData(form).has('review');
  target.textContent = model === 'off' ? 'No model calls. Set up more choices in Settings → AI / Models.'
    : choice ? choice.goesTo.replace(/^Customers' emails/,'The business, audience, tone, facts and public excerpts')
      + (form.querySelector('[name=maintainer]') ? ' If you check GitHub comments, public excerpts can include a sample of those comments.' : '')
      + ' Your provider may charge for usage.' : 'This choice is unavailable. Check Settings → AI / Models.';
}
