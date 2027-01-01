import type { GrowthProposalChange, GrowthProposalView } from '@recued/contracts';
import { e } from '@recued/ui-shared';

type Request = (change:GrowthProposalChange) => Promise<GrowthProposalView>;
const input = (el:Element,name:string) => el.querySelector<HTMLInputElement | HTMLSelectElement>('[name="'+name+'"]')!;
const field = (name:string) => '[data-suggest="'+name+'"]';
const edit = (name:string,label:string,value:string,max:number) =>
  `<label>${label}<input data-suggest="${name}" maxlength="${max}" value="${e(value)}"></label>`;

function preview(view:GrowthProposalView) {
  return `<div class="growth-note">
      <h4>${view.website?'From the public page':'From your description'}</h4>
      ${view.website?`<bdi>${e(view.website)}</bdi>`:''}
      ${view.evidence.map(s=>`<p>“<bdi>${e(s)}</bdi>”</p>`).join('')}
      <small>${e(view.uncertainties.join(' '))}</small>
    </div>
    <h4>Choose an audience</h4>
    <p>Edit either suggestion. Apply replaces Audience and Topics in this form. Named competitors replace Competitors. Leave them blank to keep yours.</p>
    ${edit('rivals','Possible competitors · up to 2',view.competitors.join(', '),130)}
    <small>The problem, other topics and competitors can become public searches through the sources you choose. Exclusions stay on this server.</small>
    <div class="growth-columns">
      ${view.audiences.map((a,i)=>`<section data-option>
        <h4>Audience ${i+1}</h4>
        <p>${e(a.question)}</p>
        <label>Who to reach<textarea rows="2" maxlength="300" data-suggest="audience">${e(a.audience)}</textarea></label>
        ${edit('problem','Problem · first search',a.problem,64)}
        ${edit('terms','Other searches · up to 2',a.topics.join(', '),130)}
        ${edit('exclude','Add exclusions',a.exclusions.join(', '),200)}
        <small data-skip hidden>Exclusions need daily review. Applying now skips them.</small>
        <small>Separate entries with commas.</small>
        <p role="alert"></p>
        <button type="button" class="primary" data-apply>Apply audience ${i+1}</button>
      </section>`).join('')}
    </div>
    <p>Nothing is saved or shared until you save Setup. Review your sources and add your own verified facts.</p>`;
}

function list(value:string, count:number, size:number, label:string) {
  const parts=value.split(',').map(s=>s.trim()).filter(Boolean);
  if(parts.length>count || parts.some(s=>s.length>size || !/[\p{L}\p{N}]/u.test(s)))
    throw Error('Use up to '+count+' '+label+' of '+size+' characters each.');
  return parts;
}

// Match the discovery form's existing keyword rules. Never switch an owner's
// preference or partially apply a proposal when the list is already full.
function exclusions(form:HTMLFormElement, additions:string[]) {
  if(!additions.length) return;
  const normalized=(s:string)=>' '+(s.normalize('NFKC').toLowerCase()
    .replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu,' $& ')
    .match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:\+\+?|#)?/gu)??[]).join(' ')+' ';
  const rows=[...form.querySelectorAll<HTMLElement>('[data-keywords] .growth-word')];
  const empty=rows.filter(row=>!input(row,'keyword').value.trim());
  const current=rows.filter(row=>!empty.includes(row)).map(row=>({
    key:normalized(input(row,'keyword').value),mode:input(row,'keywordMode').value,
  }));
  const pending=new Map<string,string>();
  for(const word of additions) {
    const key=normalized(word);
    if(current.some(c=>c.mode==='require'&&c.key.includes(key) || c.key===key && c.mode!=='exclude'))
      throw Error('An exclusion conflicts with your keywords. Edit the exclusions or clear them to keep your criteria.');
    if(!current.some(c=>c.key===key)) pending.set(key,word);
  }
  if(current.length+pending.size>12) throw Error('Keep up to 12 keywords including your existing choices.');
  for(const word of pending.values()) {
    const row=empty.shift();
    if(!row) form.querySelector<HTMLButtonElement>('[data-add-word]')!.click();
    const entry=row??form.querySelector<HTMLElement>('[data-keywords] .growth-word:last-child')!;
    input(entry,'keyword').value=word;
    input(entry,'keywordMode').value='exclude';
  }
}

// The preview inputs have no names. FormData cannot send research, source text
// or the unselected option with a rehearsal or a save.
export function mountProposal(form:HTMLFormElement, request:Request, canRead:boolean) {
  const website=input(form,'website');
  const panel=form.ownerDocument.createElement('details');
  website.closest('.growth-columns')!.after(panel);
  panel.innerHTML=`<summary>Suggest two audiences</summary>
    <label>What do you offer and who do you help?
      <textarea rows="3" maxlength="1500" placeholder="We help agencies manage approvals for CRM updates."></textarea></label>
    <p>Recued looks for phrases on this server. No AI calls or public searches.</p>
    <button type="button" data-describe>Use description</button>
    ${canRead ? `<p data-address></p><button type="button" data-read>Read this public page</button>`
      : '<p>Public website reads are off. Use a description, or allow public reads in Settings.</p>'}
    <p role="status"></p>
    <div class="growth-plan" data-preview></div>`;
  const description=panel.querySelector('textarea')!;
  const describe=panel.querySelector<HTMLButtonElement>('[data-describe]')!;
  const read=panel.querySelector<HTMLButtonElement>('[data-read]');
  const status=panel.querySelector<HTMLElement>('[role=status]')!;
  const result=panel.querySelector<HTMLElement>('[data-preview]')!;
  const daily=()=>!!form.querySelector('[data-discovery-fields]:enabled');
  function refresh() {
    for(const msg of result.querySelectorAll<HTMLElement>('[data-skip]')) msg.hidden=daily();
    for(const box of result.querySelectorAll<HTMLInputElement>(field('exclude'))) box.disabled=!daily();
  }
  let pending=false;
  let source:GrowthProposalChange | undefined;
  function update() {
    if(source && (source.kind==='website' ? website.value.trim()!==source.website : description.value.trim()!==source.description)) {
      source=undefined;
      result.replaceChildren();
      status.textContent='The source changed. Ask for suggestions again.';
    }
    describe.disabled=pending || !description.value.trim();
    if(!read) return;
    // Show the resolved spelling (including the real host) before the owner chooses to read.
    const address=panel.querySelector<HTMLElement>('[data-address]')!;
    const raw=website.value.trim();
    let url:URL | undefined;
    try { url=new URL(raw); } catch { /* incomplete address */ }
    if(!url || !/^https:\/\//i.test(raw) || url.username || url.password || url.port || /[?#\\\s]/u.test(raw)) {
      address.textContent='Or enter a public HTTPS address in Website above, without a login, custom port, query or fragment.';
      read.disabled=true;
      return;
    }
    read.disabled=pending;
    address.textContent='Or request just this address from the site, without sign-in or your description. '+url.href;
  }
  update();
  input(form,'review').addEventListener('change',()=>queueMicrotask(refresh));
  website.addEventListener('input',update);
  description.addEventListener('input',update);
  async function show(change:GrowthProposalChange) {
    if(pending) return;
    pending=true;
    source=change;
    update();
    result.replaceChildren();
    status.textContent=change.kind==='website'?'Reading the public page…':'Preparing suggestions…';
    try {
      const view=await request(change);
      if(!form.isConnected || source!==change) return;
      result.innerHTML=preview(view);
      refresh();
      status.textContent='Two suggestions ready to edit.';
    } catch(error) {
      if(source===change) status.textContent=error instanceof Error?error.message:'Could not prepare suggestions. Check the source and try again.';
    } finally {
      pending=false;
      update();
    }
  }
  describe.onclick=()=>void show({kind:'description',description:description.value.trim()});
  if(read) read.onclick=()=>void show({kind:'website',website:website.value.trim()});
  result.addEventListener('click',event=>{
    const option=(event.target as Element).closest('[data-apply]')?.closest<HTMLElement>('[data-option]');
    if(!option) return;
    const value=(name:string)=>option.querySelector<HTMLInputElement>(field(name))!.value.trim();
    try {
      const audience=value('audience').replace(/\s+/g,' '),problem=value('problem');
      if(!audience || !problem || problem.includes(',')) throw Error('Enter an audience and one problem to search for.');
      const topics=[problem,...list(value('terms'),2,64,'other searches')];
      const rivals=list(result.querySelector<HTMLInputElement>(field('rivals'))!.value,2,64,'competitors');
      if(daily()) exclusions(form,list(value('exclude'),12,80,'exclusions'));
      input(form,'audience').value=audience;
      input(form,'topics').value=topics.join(', ');
      if(rivals.length) input(form,'competitors').value=rivals.join(', ');
      input(form,'audience').dispatchEvent(new Event('input',{bubbles:true}));
      option.querySelector<HTMLElement>('[role=alert]')!.textContent='';
      panel.open=false;
      input(form,'audience').focus();
    } catch(error) {
      option.querySelector<HTMLElement>('[role=alert]')!.textContent=(error as Error).message;
    }
  });
}
