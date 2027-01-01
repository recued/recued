import { growthContactBlocked, growthRejections, type GrowthDecision, type GrowthCase, type GrowthChannel, type GrowthCheck, type GrowthCommand, type GrowthProfile, type GrowthView } from '@recued/contracts';
import { e, type RunModal } from '@recued/ui-shared';
import { WEBCLIENT_RUN_RPC_TIMEOUT_MS } from '../realtime/rpc-conn.js';
import { openWordPressReview } from './growth-wordpress.js';
import { serializeShellRoute } from '../shell/route.js';
import { aiAutomationModelChoices, type AiAutomationModelChoice } from './ai-automation-line.js';
import type { FlowCall } from './flow-model.js';
import { formSetup, openRecord, receipts } from './growth-reception.js';
import { recorded, resultEditor, weekly } from './growth-results.js';
import { contribution, readDestination } from './growth-work.js';
import { ideas, importPreview, readIdeaFile, selectedSections, sourcePicker } from './growth-ideas.js';
import { covers, filters } from './growth-daily.js';
import * as research from './growth-research.js';
import * as standout from './growth-standout.js';
import * as follow from './growth-follow.js';
import * as story from './growth-story.js';
import { mountProposal } from './growth-proposal.js';
import * as companies from './growth-companies.js';
import * as sharing from './growth-sharing.js';
import { bindFinds, inspect } from './growth-discovery.js';
import { button, explainModel, readSetup, setupForm } from './growth-setup.js';
import { bindDiscovery, validDiscovery } from './growth-criteria.js';
import { capture, caseDetail, handoff, history, review, samples, schedule, type GrowthDestinations } from './growth-review.js';

const styles = `
.growth-recipe {width:100vw;height:100dvh;max-width:none;max-height:none;padding:0;border:none;background:transparent}
.growth-recipe>:is(header,[role=alert],[role=status],[data-content]) {display:none}
.growth-dialog {width:min(760px,calc(100vw - 20px));max-width:none;max-height:calc(100dvh - 24px);padding:0;
 color:var(--fg);font:inherit;font-size:14px;line-height:1.5;overflow-wrap:anywhere;background:var(--surface);
 border:1px solid var(--border);border-radius:18px;box-shadow:0 16px 80px #0003;overscroll-behavior:contain}
.growth-dialog [hidden] {display:none!important}
.growth-dialog * {box-sizing:border-box;min-width:0;max-width:100%}
.growth-dialog::backdrop {background:#14203580}
.growth-dialog :is(h2,h3,h4,p,ol,ul) {margin:0}
.growth-dialog h2 {font-size:1.3em;line-height:1.25;letter-spacing:-.02em}
.growth-dialog h3 {font-size:1.12em}
.growth-dialog small {font-size:13px}
.growth-dialog :is(header,footer,.growth-row,.growth-between,nav) {display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.growth-dialog :is(header,.growth-between) {justify-content:space-between}
.growth-dialog :is(header,footer) {position:sticky;z-index:1;background:var(--surface);padding-block:10px}
.growth-dialog header {top:0;border-bottom:1px solid var(--border);padding-inline:clamp(12px,3vw,22px);flex-wrap:nowrap}
.growth-dialog footer {bottom:0;border-top:1px solid var(--border)}
.growth-dialog .growth-picker {display:flex;align-items:end;flex-wrap:wrap;gap:8px}
.growth-dialog .growth-picker label {flex:1 1 235px}
.growth-dialog :is([data-content],section,form,.growth-proof,.growth-note,.growth-plan) {display:grid;gap:12px}
.growth-dialog [data-content] {padding:clamp(12px,3vw,22px)}
.growth-dialog :is(section,.growth-note,details) {border:1px solid var(--border);border-radius:13px;padding:14px}
.growth-dialog .growth-note {background:color-mix(in srgb,var(--accent) 5%,var(--surface));gap:6px}
.growth-dialog .growth-columns {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));gap:12px}
.growth-dialog [data-github] {display:grid;gap:8px}
.growth-dialog [data-discovery] fieldset {display:grid;gap:10px;border:0;margin-inline:0;padding:0}
.growth-dialog [data-discovery] fieldset fieldset {border-top:1px solid var(--border);padding-top:10px;margin-top:6px}
.growth-dialog [data-discovery] legend {font-size:15px;font-weight:600;padding:0 8px 0 0;margin-bottom:6px}
.growth-dialog .growth-word {display:grid;gap:8px;align-items:end;grid-template-columns:1fr 128px auto}
.growth-dialog .growth-word+.growth-word {margin-top:10px}
.growth-dialog [data-discovery] :is(input,select,textarea) {scroll-margin-block:90px}
@media (max-width:560px) {
  .growth-dialog .growth-word {grid-template-columns:1fr auto}
  .growth-dialog .growth-word label:first-child {grid-column:1/-1}
}
.growth-dialog :is(button,input,select,textarea) {padding:9px 12px;border:1px solid var(--border);border-radius:9px;
 background:var(--surface);font:inherit;color:inherit;min-height:42px}
.growth-dialog :is(button,summary) {cursor:pointer;font-weight:550;white-space:normal}
.growth-dialog :is(button:hover,.primary) {border-color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,var(--surface))}
.growth-dialog :focus-visible {outline:2px solid var(--accent);outline-offset:2px}
.growth-dialog button:disabled {opacity:.55;cursor:wait}
.growth-dialog label {display:grid;gap:4px;font-weight:550}
.growth-dialog label.growth-toggle {display:flex;align-items:center;gap:8px;min-height:42px;padding-inline:4px}
.growth-dialog input[type=checkbox] {min-height:18px;height:18px;width:18px;flex-shrink:0}
.growth-dialog :is(input,select,textarea) {font-weight:400;font-size:16px}
.growth-dialog textarea {resize:vertical}
.growth-dialog details>*+* {margin-top:10px}
.growth-dialog .growth-case {display:grid;gap:5px;text-align:start;font-weight:400;width:100%;padding:14px}
.growth-dialog .growth-case b {font-size:1.1em}
.growth-dialog .growth-counts {width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.growth-dialog .growth-counts :is(th,td) {text-align:end;padding:8px 6px}
.growth-dialog .growth-counts tbody th,.growth-dialog .growth-counts thead th:first-child {text-align:start}
.growth-dialog .growth-counts tbody th {width:38%}
.growth-dialog .growth-counts tr:not(.growth-count-note)>* {border-bottom:1px solid var(--border)}
.growth-dialog .growth-counts td:nth-child(4) {font-weight:650;background:color-mix(in srgb,var(--accent) 8%,var(--surface))}
.growth-dialog .growth-count-note td {text-align:start;font-size:13px;color:var(--fg);padding-top:5px}
.growth-dialog [data-find-list] {display:grid;gap:8px}
.growth-dialog .growth-find {scroll-margin-top:72px}
.growth-dialog .growth-find summary small {font-weight:450}
.growth-dialog .growth-find summary b {display:block;font-size:1.05em;margin-top:4px}
@media (max-width:560px) {
  .growth-dialog .growth-counts thead {position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  .growth-dialog .growth-counts :is(tbody,tr) {display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}
  .growth-dialog .growth-counts tr,.growth-dialog .growth-counts tbody th,.growth-dialog .growth-count-note td {grid-column:1/-1;width:auto}
  .growth-dialog .growth-counts td[data-label] {text-align:center;padding:5px 0}
  .growth-dialog .growth-counts td[data-label]::before {content:attr(data-label);display:block;font-size:12px;font-weight:450}
}
.growth-dialog .growth-pre {white-space:pre-wrap}
.growth-dialog [role=alert]:empty,.growth-dialog [role=status]:empty {display:none}
.growth-dialog :is([role=alert],[role=status]) {padding:12px;margin:10px;border-inline-start:3px solid var(--accent)}
.growth-dialog [role=alert] {border-color:var(--danger,#ba472a)}
`;

function campaignPicker(v:GrowthView) {
  if(!v.campaigns?.length) return '';
  const state={active:'Scheduled',manual:'Manual',changed:'Check setup',paused:'Paused',unavailable:'Unavailable',setup:'Setup'};
  return `<div class="growth-picker">
    <label>Campaign<select name="campaign">
      ${v.campaign==='new'?'<option value="new" selected>New campaign · unsaved</option>':''}
      ${v.campaigns.map(c=>`<option value="${e(c.id)}"${c.id===v.campaign?' selected':''}>${e(c.name)} · ${state[c.state]}${c.ready?' · '+c.ready+' to review':''}${c.attention?' · Notice':''}</option>`).join('')}
    </select></label>
    ${v.campaign==='new'?button('switch/return','Cancel setup'):v.state!=='unavailable'?button('switch/new','New campaign'):''}
  </div>`;
}

export function openGrowth(doc: Document, call: FlowCall, zone: string, at: number, onClose: () => void) {
  const dialog = doc.createElement('dialog');
  dialog.className = 'growth-dialog';
  dialog.setAttribute('aria-labelledby','growth-title');
  dialog.innerHTML = `<style>${styles}</style>
    <header><h2 id="growth-title" tabindex="-1">Marketing &amp; Audience Growth</h2>${button('close','Close')}</header>
    <div role="alert" tabindex="-1"></div><div role="status" tabindex="-1"></div>
    <div data-content></div>`;
  doc.body.appendChild(dialog);
  const content = dialog.querySelector<HTMLElement>('[data-content]')!;
  const alert = dialog.querySelector<HTMLElement>('[role=alert]')!;
  const status = dialog.querySelector<HTMLElement>('[role=status]')!;
  const offset = at - Date.now();
  let busy = false;
  let unsaved=false;
  let previousCampaign:string|undefined;
  let v: GrowthView;
  let preview: GrowthView | undefined;
  let pendingShare: ReturnType<typeof sharing.propose> | undefined;
  let file: ReturnType<typeof readIdeaFile>|undefined;
  let formProfile: GrowthProfile | undefined;
  let screen = 'review';
  let selected = '';
  let correction = '';
  let focusIdea:string|undefined;
  let channel: GrowthChannel | undefined;
  let models: AiAutomationModelChoice[] = [];
  let destinations: GrowthDestinations = { mail:[], wordpress:false };
  let mailKey = '';
  let recipeReview: RunModal.RunModalHandle | undefined;
  const command = (args: GrowthCommand) => call('ai_automation.request.growth',
    v?.campaign?{campaign:v.campaign,...args}:args,{ timeout:WEBCLIENT_RUN_RPC_TIMEOUT_MS, replay:false });
  const currentCase = () => v.cases.find(c=>c.id===selected);
  const currentWork = () => v.daily?.work.find(w=>w.id===selected);
  const currentDraft = () => currentWork()?.draft??currentCase()?.drafts.find(d=>d.channel===channel);
  const value = (name:string) => content.querySelector<HTMLInputElement>('[name="'+name+'"]')!.value.trim();
  const form = () => content.querySelector<HTMLFormElement>('[data-growth-setup]')!;
  const announce = (message:string) => {
    status.textContent = message;
    status.focus();
  };
  function render() {
    if (!dialog.open) return;
    const p = v.profile;
    const now = Date.now()+offset;
    const item = currentCase();
    const navigation = p && v.state!=='changed' ? `<nav aria-label="Audience growth">
      ${button('review','Review · '+v.ready,screen==='review')}${v.daily?button('ideas','Ideas',screen==='ideas'):''}${v.companies?button('companies','Companies',screen==='companies'):''}${button('history','History',screen==='history')}
      ${button('setup','Setup',screen==='setup')}${button('schedule','Schedule',screen==='schedule')}
    </nav>` : '';
    let body: string;
    if (screen!=='share') pendingShare=undefined;
    if (pendingShare) body=sharing.confirmation(v,pendingShare);
    else if (v.state==='unavailable') body = sharing.render(v)+sharing.render(v,true)+`<section><h3>Saved growth data</h3>
      <p>The pack is unavailable. Checks have stopped. Reinstall the full pack to review your setup and drafts.</p>
      <p>Clearing removes the setup, cases, drafts and history here. Copies in Mail and elsewhere remain.</p>
      ${button('clear',(v.campaigns?.length??0)>1?'Delete this campaign':'Clear all growth data')}</section>`;
    else if (screen==='import' && file && v.daily) body=importPreview(file,v.daily);
    else if (screen==='ideas' && v.daily && p) body=ideas(v,p);
    else if (screen==='sample' && preview?.profile) body = sharing.resetNotice(v)+samples(preview,preview.profile);
    else if (!p || screen==='setup' || v.state==='changed')
      body = (v.state==='changed' ? '<p>Pack changed. Review the setup before saving again.</p>'+sharing.render(v)+sharing.render(v,true) : '')
        + sharing.resetNotice(v)
        + setupForm(v,models,zone,formProfile)+(v.daily&&p?formSetup(v,p)+sourcePicker()+filters(v.daily,v.cases):'');
    else if (screen==='companies' && v.companies) {
      const temporary=v.companies.preview || v.companies.sample;
      body=(temporary && v.companySharing?.grants.length
        ? '<p>Replacing this sample also removes company access for all apps.</p>'
        : temporary?'':sharing.render(v,true))+companies.render(v);
    }
    else if (screen==='finds') body=inspect(v,p.zone,selected==='saved');
    else if (screen==='research' && v.daily?.researchView) body=research.render(v,selected);
    else if (screen==='standout' && v.daily?.standoutView) body=standout.render(v,selected);
    else if (screen==='follow' && v.daily?.followView) body=follow.render(v,selected);
    else if (screen==='story' && v.daily) body=story.render(v,selected);
    else if (screen==='history') body = (v.daily?weekly(v.daily,p)+receipts(v,p):'')+history(v,p,now);
    else if (screen==='result' && v.daily) body=resultEditor(v.daily,currentWork(),v.daily.results?.find(x=>x.id===correction));
    else if (screen==='schedule') body = schedule(preview ? {...v,next_checks:preview.next_checks} : v,p);
    else if (screen==='capture') body = capture();
    else if (screen==='work' && currentWork()) body=contribution(v,currentWork()!,p);
    else if (screen==='handoff' && currentWork() && currentDraft()) body=button('back-work','Back to draft')+
      handoff(currentWork()!.route!,currentDraft()!,destinations,{...p,evidence:[currentWork()!.route!.proof]})+
      (v.daily?.replyReporting && currentDraft()!.channel==='reply'?recorded(v.daily,currentWork()):'');
    else if (screen==='case' && item) body = caseDetail(item,p,channel,now,v);
    else if (screen==='handoff' && item && currentDraft()) body = button('back-case','Back to draft') + handoff(item,currentDraft()!,destinations,p);
    else body = sharing.render(v)+review(v,p,now);
    unsaved=false;
    content.innerHTML = campaignPicker(v)+navigation+body;
    if(p && content.querySelector('[data-inspect]')) bindFinds(content,v,p.zone,selected==='saved');
    if (form()) {
      explainModel(form(),models);
      bindDiscovery(form());
      if (v.can_propose) mountProposal(form(),async change=>{
        const result=await command({action:'propose',revision:v.revision,change});
        if(!result.proposal) throw new Error('Reload Setup to try again.');
        return result.proposal;
      },v.can_read);
    }
    dialog.scrollTop=0;
    const idea=focusIdea && [...content.querySelectorAll<HTMLElement>('[data-idea]')].find(el=>el.dataset.idea===focusIdea);
    focusIdea=undefined;
    if(pendingShare) content.querySelector('h3')!.focus({preventScroll:true});
    else if(idea) {
      idea.focus({preventScroll:true});
      idea.scrollIntoView({block:'center'});
    } else dialog.querySelector('h2')!.focus();
  }
  function editPending() {
    const draft = currentDraft();
    return (screen==='case'||screen==='work') && draft && content.querySelector('[name=draft-text]') && (draft.text!==value('draft-text') || draft.title!==value('draft-title'));
  }
  function selectCase(item:GrowthCase) {
    selected = item.id;
    channel = item.drafts[0]?.channel;
    screen = 'case';
  }
  async function load(target?:string) {
    // Refresh from the index so a deleted selection can recover. Only switch
    // campaigns on navigation, never retry an edit against a different one.
    const [index,choices] = await Promise.all([
      command({action:'get',...(v?.campaign&&{campaign:target??'default'})}),
      call('server.getLLMConfig',undefined).then(result=>aiAutomationModelChoices(result.config)).catch(()=>[]),
    ]);
    const selectedId=target ?? index.campaigns?.find(c=>c.id===v?.campaign)?.id ?? index.campaigns?.[0]?.id;
    const view=selectedId && selectedId!==index.campaign ? await command({action:'get',campaign:selectedId}) : index;
    if(target==='new') previousCampaign=v.campaign;
    if(v?.campaign && !target && v.campaign!=='new' && v.campaign!==view.campaign)
      announce('The previous campaign was removed. Check the current selection.');
    v=view;
    models=choices;
    screen=!v.profile || v.state==='changed' ? 'setup' : 'review';
    selected=correction=mailKey='';
    file=channel=focusIdea=undefined;
    destinations={mail:[],wordpress:false};
    formProfile=undefined;
    preview=undefined;
  }
  async function action(name:string) {
    const [kind,arg,extra] = name.split('/');
    if (name==='refresh') { await load(); return; }
    const revision=v.revision;
    const id=selected;
    const requireCurrent=(current:GrowthView)=>{
      if (current.revision!==revision || current.state==='changed' || current.state==='unavailable' || current.running)
        throw new Error('The review changed. Reload before continuing.');
    };
    const checkReview=async(recipient?:string)=>{
      const current=currentWork()?await command({action:'work',work:id,revision,change:{kind:'check'}}):await command({action:'get'});
      requireCurrent(current);
      if(recipient && current.daily && growthContactBlocked(current.daily,recipient.split('@').pop()!.toLowerCase().replace(/^www\./,'')))
        throw new Error('This contact domain is blocked.');
    };
    if (name==='restore') return true;
    if (editPending() && name!=='edit' && name!=='edit-work') throw new Error('Save the edits first, or restore the saved draft.');
    const choose=async(decision:GrowthDecision)=>{
      v=await command({action:'choose',decision,revision});
      screen='review';
    };
    switch (kind) {
      case 'companies': {
        if (form() && unsaved && !doc.defaultView?.confirm('Discard unsaved Setup edits to review companies?')) return false;
        v=await command({action:'get'});
        screen='companies'; break;
      }
      case 'company': {
        if (arg==='back') {
          v=await command({action:'get'});
        } else {
          const change=companies.read(content,v,arg!,extra);
          v=await command({action:'company',revision,change});
          if (change.kind==='save') announce('Company sample saved for this campaign.');
          if (change.kind==='clear') announce('Company sample and its app access removed.');
        }
        screen='companies'; break;
      }
      case 'share-companies': case 'share': {
        if (form() && unsaved && !doc.defaultView?.confirm('Discard unsaved Setup edits to review access?')) return false;
        const company=kind==='share-companies';
        const access=company?v.companySharing:v.sharing;
        const contract=extra===undefined ? value(company?'company-contract':'desk-contract') : access!.grants[Number(extra)]!.contract_id;
        pendingShare=sharing.propose(v,arg!,contract,company);
        screen='share'; break;
      }
      case 'confirm-share': {
        if (!pendingShare) return false;
        if (pendingShare.access!=='remove') {
          const fresh=await command({action:'get'});
          if (!dialog.open) return false;
          sharing.check(v,pendingShare,fresh);
        }
        v=await command(pendingShare);
        screen=pendingShare.scope==='companies' && v.companies?'companies':'review';
        announce(pendingShare.access==='remove'?'Marketing Desk access removed.':'Marketing Desk access saved for this campaign.');
        break;
      }
      case 'story': {
        // Recheck the private book. The claim, proof or permissions may have changed in another tab.
        const fresh=await command({action:'get'});
        requireCurrent(fresh);
        v=fresh; selected=arg!; screen=kind; break;
      }
      case 'finds': case 'research': case 'standout': case 'follow':
        selected=arg??''; screen=kind; break;
      case 'save-research': {
        const change=research.read(arg!,content,v,id);
        if(!change) return false;
        v=await command({action:'research',revision,change});
        selected=''; announce(change.kind==='remove'?'Wording removed.':'Wording saved for this campaign.'); break;
      }
      case 'save-standout': {
        const change=standout.read(arg!,content,v,id);
        if(!change) return false;
        v=await command({action:'standout',revision,change});
        selected=''; announce(change.kind==='remove'?'Comparison removed.':'Comparison saved for this campaign.'); break;
      }
      case 'save-follow': {
        const change=follow.read(arg!,content,v,id);
        if(!change) return false;
        v=await command({action:'follow',revision,change});
        selected=''; announce(change.kind==='remove'?'Note removed.':change.kind==='done'?'Follow-up complete.':'Private follow-up saved.'); break;
      }
      case 'switch':
        if((unsaved||formProfile||file) && !doc.defaultView?.confirm('Discard unsaved changes and switch campaigns?')) return false;
        await load(arg==='return'?previousCampaign:arg);
        break;
      case 'step': {
        const index=Number(arg);
        const done=!currentWork()!.completedSteps?.includes(index);
        v=await command({action:'work',revision,work:id,change:{kind:'step',index,done}});
        break;
      }
      case 'forms': case 'connect': case 'disconnect':
        if(kind==='disconnect'&&!doc.defaultView?.confirm('Remove the form references and their attributions?')) return false;
        v=await command({action:'reception',revision,change:kind==='connect'?{kind,endpoint:value('endpoint')}:{kind}});
        if(kind!=='forms') announce(kind==='connect'?'Connected. Run Review performance to check this form.':'References removed.');
        break;
      case 'attribute': case 'receipt': {
        const form=v.daily!.form!;
        const row=form.receipts[Number(arg)]!;
        if(kind==='receipt'){
          const fresh=await command({action:'get'});
          if(fresh.revision!==revision||fresh.daily?.form?.unavailable) throw new Error('Review form access before continuing.');
          await openRecord(dialog,call,row.id,form.endpoint); return false;
        }
        const work=value('attribute-'+arg);
        v=await command({action:'reception',revision,change:{kind,id:row.id,...(work&&{work})}}); break;
      }
      case 'advice':
        v=await command({action:'advice',revision,decision:arg==='keep'?'keep':'dismiss'}); break;
      case 'record': case 'correct': {
        correction=kind==='correct'?arg!:'';
        selected=(kind==='correct'?v.daily!.results?.find(x=>x.id===arg)?.work:arg)??'';
        screen='result'; break;
      }
      case 'save-result': {
        const choice=value('result-kind');
        if(!choice) throw new Error('Choose what happened first.');
        const replyUse=choice==='as_written'||choice==='rewritten'?choice:undefined;
        const outcome=replyUse?'action':choice as import('@recued/contracts').GrowthResult['kind'];
        if(outcome==='optout'&&!doc.defaultView?.confirm('Close this contribution and block the domain across daily campaigns for this site?')) return false;
        v=await command({action:'outcome',revision,...(correction&&{corrects:correction}),entry:{
          kind:outcome,...(replyUse&&{replyUse}),...(id&&{work:id}),date:value('result-date'),note:value('result-note'),...(value('result-url')&&{url:value('result-url')})}});
        correction=''; screen=id?'work':'history'; announce('Saved as an owner report.'); break;
      }
      case 'work': case 'back-work':
        if(arg) selected=arg;
        channel=currentWork()?.route?.channel;
        screen='work'; break;
      case 'destination': case 'additional': {
        const w=currentWork()!;
        if(kind==='destination'&&w.draft&&!doc.defaultView?.confirm('Replace the destination and clear this unsubmitted draft?')) return false;
        v=await command({action:'work',revision,work:id,change:{kind:'destination',route:readDestination(v,w,value),additional:kind==='additional'}});
        if(kind==='additional') selected=v.daily!.work[0]!.id;
        channel=currentWork()!.route!.channel;
        break;
      }
      case 'edit-work': case 'prepare': case 'remind-work': case 'review-work': case 'close-work': case 'block-work':
        if(kind==='block-work'&&!doc.defaultView?.confirm('Close this contribution and block this domain across daily campaigns for this site?')) return false;
        v=await command({action:'work',revision,work:id,change:kind==='edit-work'?{kind:'edit',title:value('draft-title'),text:value('draft-text')}:
          kind==='remind-work'?{kind:'remind',days:3}:
          {kind:kind==='prepare'?'prepare':kind==='close-work'?'close':kind==='block-work'?'block':'reviewed'}});
        if(kind==='prepare') announce(v.history[0]?.issues[0]??'Private draft prepared. Check its facts before using it.');
        if(kind==='edit-work') announce('Edits saved privately.');
        break;
      case 'connect-question':
        await choose({kind:'keep',id:arg!,idea:extra!});
        selected=v.daily!.work.find(w=>w.idea===extra)!.id;
        channel=undefined;
        screen='work'; break;
      case 'publisher': await choose({kind,id:arg!,original:extra!}); break;
      case 'archive': await choose({kind,id:arg!}); announce('Archived. Read the saved source in History.'); break;
      case 'reject':
        if (!extra || !Object.hasOwn(growthRejections,extra)) return false;
        await choose({kind,id:arg!,reason:extra as keyof typeof growthRejections});
        break;
      case 'keep': case 'wrong': case 'undo': case 'split': case 'block':
        if(kind==='block' && !doc.defaultView?.confirm('Block '+covers(v.cases.find(c=>c.id===arg)!.url)+' across daily campaigns for this site? Undo in Setup.')) return false;
        await choose({kind,id:arg!}); break;
      case 'bring-back':
        await choose({kind:'bring_back',id:arg!});
        // The review can list it below other finds from the same place, so open it.
        selectCase(v.cases.find(c=>c.id===arg)!);
        announce('Back in your review.'); break;
      case 'covered': await choose({kind,id:arg!,...(value('article')&&{article:value('article')})}); break;
      case 'release':
        if(v.daily?.work.find(w=>w.id===arg)?.route && !doc.defaultView?.confirm('Release this choice and discard its private draft and reminder?')) return false;
        await choose({kind,work:arg!}); break;
      case 'mute': case 'unmute': case 'unblock':
        await choose({kind,value:kind==='mute'?value('mute'):(kind==='unmute'?v.daily!.muted:v.daily!.blocked)[Number(arg)]!});
        screen='setup'; break;
      case 'later':
        v=await command({action:'follow_up',revision,id:arg!,days:3}); screen='review'; break;
      case 'preview-ideas': {
        const input=content.querySelector<HTMLInputElement>('[name=idea-file]')!.files?.[0];
        if(!input || input.size>512000) throw new Error('Choose one Markdown file under 512 KB.');
        file=readIdeaFile(input.name,new Date(input.lastModified).toISOString(),await input.text());
        screen='import'; break;
      }
      case 'import-ideas':
        v=await command({action:'library',revision,change:{kind:'import',library:selectedSections(content,file!)}});
        file=undefined; screen='ideas'; announce('Saved privately. Check any changed claims.'); break;
      case 'new-idea': {
        const indexes=[...content.querySelectorAll<HTMLInputElement>('[name=entry]:checked')].map(x=>Number(x.value));
        v=await command({action:'library',revision,change:{kind:'idea',question:value('question'),audience:value('idea-audience'),
          indexes,...(value('story')&&{article:value('story')})}});
        focusIdea=v.daily!.ideas![0]!.id;
        announce('Saved in Your ideas. Verify a public claim before drafting.'); break;
      }
      case 'verify': {
        const row=[...content.querySelectorAll<HTMLElement>('[data-audience]')].find(el=>el.querySelector('[data-growth="verify/'+arg+'"]'))!;
        const field=(n:string)=>row.querySelector<HTMLInputElement>('[name="'+n+'"]')!.value.trim();
        v=await command({action:'library',revision,change:{kind:'verify',id:arg!,title:field('public-title'),
          fact:{fact:field('public-fact'),url:field('public-proof')}}});
        focusIdea=arg;
        announce('Saved the public wording for this idea.'); break;
      }
      case 'keep-idea':
        v=await command({action:'library',revision,change:{kind:'keep_idea',id:arg!}}); screen='review'; break;
      case 'ideas': file=undefined; focusIdea=arg; screen='ideas'; break;
      case 'review': case 'history': case 'setup': case 'capture':
        screen=kind; formProfile=undefined; break;
      case 'schedule':
        preview=v.state==='active' ? undefined : await command({action:'rehearse',revision,profile:v.profile!});
        screen='schedule'; break;
      case 'back-setup': screen='setup'; break;
      case 'rehearse':
        formProfile=readSetup(form());
        preview=await command({action:'rehearse',revision,profile:formProfile});
        screen='sample'; break;
      case 'save': case 'save-sample': {
        const shared=v.sharing?.grants.length || v.companySharing?.grants.length;
        if (shared && !doc.defaultView?.confirm('Save Setup and remove all Marketing Desk access to this campaign?')) return false;
        v=await command({action:'save',revision,profile:kind==='save' ? readSetup(form()) : preview!.profile!});
        screen='review'; formProfile=undefined; preview=undefined;
        announce('Saved for manual use. '+(shared?'Marketing Desk access removed. ':'')+'Preview the schedule to switch on recurring checks.'); break;
      }
      case 'clear': {
        const name=v.campaigns?.find(c=>c.id===v.campaign)?.name;
        if (!doc.defaultView?.confirm('Remove '+(name?'“'+name+'”':'this review')+' and its schedule, settings, contact blocks, drafts and history?')) return false;
        await command({action:'clear',revision});
        dialog.close();
        return false;
      }
      case 'start': case 'pause': case 'resume': case 'manual': case 'acknowledge':
        v=await command({action:kind,revision}); screen='review'; preview=undefined; break;
      case 'run':
        v=await command({action:'run',revision,check:arg as GrowthCheck});
        screen=arg==='performance' ? 'history' : 'review'; break;
      case 'case': case 'article': {
        const item=v.cases.find(c=>c.id===arg);
        if (!item) throw new Error('This case has left the review queue.');
        selectCase(item);
        if (kind==='article') channel='article';
        break;
      }
      case 'add':
        v=await command({action:'capture',revision,title:value('title'),url:value('url'),excerpt:value('excerpt')});
        selectCase(v.cases[0]!); break;
      case 'show': channel=arg as GrowthChannel; break;
      case 'draft':
        v=await command({action:'draft',revision,id,channel:arg as GrowthChannel});
        channel=arg as GrowthChannel;
        if (v.history[0]?.issues.length || v.usage.unknown) announce(v.history[0]?.issues[0] ?? 'AI usage is unavailable. Check History.');
        else if (currentDraft()?.author==='template' && v.profile?.model!=='off') announce('Local template used. Check your AI budget in History.');
        break;
      case 'edit':
        v=await command({action:'edit',revision,id,channel:channel!,title:value('draft-title'),text:value('draft-text')});
        announce('Edits saved privately.'); break;
      case 'conversation': {
        if (arg!=='needs_reply' && arg!=='waiting' && arg!=='promised' && arg!=='resolved') return false;
        const note=value('conversation-note');
        const days=Number(value('conversation-days'));
        v=await command({action:'conversation',id,revision,change:{state:arg,...(note&&{note}),
          ...((arg==='waiting'||arg==='promised') && {due:Date.now()+offset+days*86400000})}});
        announce('Saved in this campaign. Nothing sent to GitHub.');
        break;
      }
      case 'watch': case 'unwatch': case 'reviewed': case 'dismiss':
        v=await command({action:kind,revision,id});
        if (kind==='reviewed' || kind==='dismiss') screen='review';
        break;
      case 'result': v=await command({action:'result',revision,id,note:value('result')}); announce(v.daily?'Saved as a private case note.':'Outcome recorded.'); break;
      case 'follow_up': v=await command({action:'follow_up',revision,id,days:3}); announce('Reminder set for three days from now.'); break;
      case 'completed': v=await command({action:'completed',revision,id,channel:channel!,note:value('completed')});
        announce('Recorded as complete. Follow-up in 3 days.'); break;
      case 'handoff': {
        if(currentWork()) await checkReview();
        destinations={mail:[],wordpress:false};
        if (channel==='pitch') {
          const accounts=await call('collection.mail.list',undefined).catch(()=>undefined);
          destinations.mail=accounts?.instances.filter(m=>m.send_capable).map(m=>({slug:m.slug,address:m.account_email || m.slug})) ?? [];
        }
        if (channel==='article') {
          const packs=await call('packs.list',undefined).catch(()=>undefined);
          destinations.wordpress=!!packs?.installed_versions?.some(p=>p.slug==='wordpress' && p.publisher==='recued-core');
        }
        mailKey=crypto.randomUUID(); screen='handoff'; break;
      }
      case 'back-case': screen='case'; break;
      case 'wordpress': {
        if (!destinations.wordpress) return false;
        await checkReview();
        if (!dialog.open) return false;
        recipeReview=await openWordPressReview(dialog,call,currentDraft()!,checkReview,()=>{
          recipeReview=undefined;
          dialog.className='growth-dialog';
          dialog.querySelector('h2')!.focus();
        });
        return false;
      }
      case 'copy':
        await checkReview();
        if(!dialog.open) return false;
        try {
          await doc.defaultView!.navigator.clipboard.writeText(currentDraft()!.text);
        } catch {
          throw new Error('Clipboard access is unavailable. Review the draft before copying it manually.');
        }
        announce('Copied to your clipboard. Nothing was posted.'); return false;
      case 'mail': {
        const d=currentDraft()!;
        const recipient=content.querySelector<HTMLInputElement>('[name=recipient]')!;
        if (!recipient.value || !recipient.checkValidity()) throw new Error('Enter one editorial email address.');
        const sender=destinations.mail.find(m=>m.slug===value('sender'));
        const accounts=await call('collection.mail.list',undefined);
        if (!sender || !accounts.instances.some(m=>m.send_capable && m.slug===sender.slug && (m.account_email || m.slug)===sender.address))
          throw new Error('The sender changed. Return to the draft and review the mailbox again.');
        await checkReview(recipient.value.trim());
        if (!dialog.open) return false;
        await call('mail.drafts.create',{idempotency_key:mailKey,content:{sender_mail_instance:sender.slug,
          to:[recipient.value.trim()],subject:d.title,body:d.text,body_format:'text'}},{replay:false});
        status.innerHTML=`Saved a local draft. <a href="${serializeShellRoute('mail')}">Open Mail</a> to review and send it.`;
        screen=currentWork()?'work':'case'; break;
      }
    }
    return true;
  }
  async function perform(name:string) {
    if (busy || !dialog.open) return;
    if ((name==='save' || name==='rehearse') && !validDiscovery(form())) return;
    if ((name==='share/read' || name==='share/decide') && !content.querySelector<HTMLSelectElement>('[name=desk-contract]')!.reportValidity()) return;
    busy=true;
    alert.textContent='';
    status.textContent=name==='company/search' || name.startsWith('run/') || name.startsWith('draft/') ? 'Checking…' : '';
    content.setAttribute('inert','');
    content.setAttribute('aria-busy','true');
    try {
      if (await action(name)!==false) {
        content.removeAttribute('inert');
        render();
      }
    } catch (error) {
      if (!dialog.open) return;
      alert.textContent=error instanceof Error ? error.message : 'Unable to complete this step.';
      alert.insertAdjacentHTML('beforeend',' '+(v && editPending() ? button('restore','Restore draft') : button('refresh','Reload')));
      alert.focus();
    } finally {
      busy=false;
      content.removeAttribute('inert');
      content.removeAttribute('aria-busy');
    }
  }
  dialog.addEventListener('submit',event=>event.preventDefault());
  dialog.addEventListener('input',event=>{
    if((event.target as Element).closest('[data-inspect]')) return;
    if(!(event.target as Element).matches('[name=campaign],[name=desk-contract],[name=company-contract],[name=coverage],[name=filter-ideas]')) unsaved=true;
    if((event.target as Element).matches('[name=entry]')) {
      const selected=content.querySelector<HTMLInputElement>('[name=entry]:checked');
      const question=content.querySelector<HTMLInputElement>('[name=question]')!;
      if(selected && (!question.value || question.value===question.dataset.suggestion)) {
        const entry=v.daily!.library!.entries[Number(selected.value)]!;
        question.value=question.dataset.suggestion=('How can '+value('idea-audience')+' use '+entry.name+'?').slice(0,180);
      }
    }
    if((event.target as Element).matches('[name=filter-ideas],[name=coverage]')) {
      for(const row of content.querySelectorAll<HTMLElement>('[data-audience]')) row.hidden=
        !row.dataset.audience!.toLowerCase().includes(value('filter-ideas').toLowerCase()) ||
        (!!value('coverage')&&value('coverage')!==row.dataset.coverage);
    }
    if ((event.target as Element).matches('[name=forum-host]'))
      content.querySelector<HTMLInputElement>('[name=forum-replies]')!.checked=false;
    if ((event.target as Element).matches('[name=github-projects]'))
      content.querySelector<HTMLInputElement>('[name=github-replies]')!.checked=false;
  });
  dialog.addEventListener('change',event=>{
    const field=event.target as HTMLInputElement;
    if(field.name==='campaign') {
      const target=field.value;
      field.value=v.campaign!;
      void perform('switch/'+target);
      return;
    }
    if(field.name==='review') form().querySelector<HTMLElement>('[data-plan]')!.hidden=!field.checked;
    if(field.name==='goal') form().querySelector<HTMLElement>('[data-objective]')!.hidden=field.value!=='custom';
    if(field.name==='metric') {
      form().querySelector<HTMLElement>('[data-target]')!.hidden=!field.value;
      form().querySelector<HTMLElement>('[data-milestone]')!.hidden=field.value!=='milestone';
    }
    if ((event.target as Element).matches('[name=feed]')) {
      content.querySelector<HTMLElement>('[data-feeds]')!.hidden=!(event.target as HTMLInputElement).checked;
    }
    if ((event.target as Element).matches('[name=forum]')) {
      content.querySelector<HTMLElement>('[data-forum]')!.hidden=!(event.target as HTMLInputElement).checked;
    }
    if ((event.target as Element).matches('[name=github]')) {
      content.querySelector<HTMLElement>('[data-github]')!.hidden=!(event.target as HTMLInputElement).checked;
    }
    if ((event.target as Element).matches('[name=model],[name=review]')) explainModel(form(),models);
  });
  dialog.addEventListener('click',event=>{
    const name=(event.target as Element).closest<HTMLElement>('[data-growth]')?.dataset.growth;
    if (name==='close') dialog.close();
    else if (name) void perform(name);
  });
  dialog.addEventListener('cancel',event=>{ if (recipeReview) event.preventDefault(); });
  dialog.addEventListener('close',()=>{ recipeReview?.destroy(); dialog.remove(); onClose(); },{once:true});
  dialog.showModal();
  void perform('refresh');
  return dialog;
}
