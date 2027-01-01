import type { GrowthCommand, GrowthView } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { contractsListAddress } from '../contracts/contracts-navigation.js';
import { button } from './growth-setup.js';

type Share = Extract<GrowthCommand,{action:'share'}>;
const campaignName = (v:GrowthView) => v.campaigns?.find(c=>c.id===v.campaign)?.name
  ?? v.profile?.campaignName ?? v.profile?.business ?? v.campaign ?? 'this campaign';
const contract = (v:GrowthView,id:string) => v.sharing?.contracts.find(c=>c.id===id);
const canGrant = (v:GrowthView) => v.sharing?.enabled && v.can_read && !v.running && (v.state==='manual' || v.state==='active');
const identity = (v:GrowthView,id:string) =>
  `<strong>${e(contract(v,id)?.name ?? 'Name unavailable')}</strong> · <code>${e(id)}</code>`;
const read = 'Anyone with a key for this contract can read the campaign name and fresh groups of public finds, including titles, links and excerpts. This includes future finds. They cannot see your private notes.';
const decide = 'They can also keep a whole visible group, using weekly capacity, or reject one find with a reason.';
const lasting = 'This permission lasts until you remove it or save Setup again. The contract still needs separate grants for each recipe and its operation. Normal approvals still apply.';

// Reuse the contract picker and confirmation, never the other list of grants.
function scope(v:GrowthView,companies:boolean) {
  return companies ? {...v,sharing:v.companySharing} : v;
}
function wording(companies:boolean) {
  if(!companies) return {read,decide,lasting};
  return {
    read:'Anyone with this key can read the campaign name, saved companies, public evidence, fit and decisions. Search criteria, notes and public find groups stay separate.',
    decide:'They can also mark an undecided company as kept or dismissed. This creates no contact and sends nothing.',
    lasting:'Access ends when you remove it, save Setup, replace this sample or remove it. Grant the company recipes and their operations separately. Normal approvals still apply.',
  };
}

export function render(view:GrowthView,companies=false) {
  const v=scope(view,companies);
  const s=v.sharing;
  const {read,decide,lasting}=wording(companies);
  const action=companies?'share-companies/':'share/';
  const enabled=canGrant(v);
  if (!s || (!enabled && !s.grants.length)) return '';
  const available=enabled ? s.contracts.filter(c=>!s.grants.some(g=>g.contract_id===c.id)) : [];
  const saved=s.grants.map(({contract_id:id,access},i)=>{
    const change=enabled && contract(v,id);
    return `<div class="growth-between" role="group" aria-label="Contract ${e(id)}">
      <div>${identity(v,id)}<p>${access==='read'?'Read only':'Read and decide'}</p></div>
      <div class="growth-row">
        ${!change?'':access==='read'?button(action+'decide/'+i,'Allow decisions'):button(action+'read/'+i,'Switch to read only')}
        ${button(action+'remove/'+i,'Remove access')}
      </div></div>`;
  }).join('');
  const add=enabled && (available.length || !s.contracts.length) ? `<details>
    <summary>${companies?'Share the saved company sample':'Share this review'} with Marketing Desk</summary>
    ${available.length ? `<label>Active contract<select name="${companies?'company-contract':'desk-contract'}" required>
      <option value="">Choose a contract</option>
      ${available.map(c=>`<option value="${e(c.id)}">${e(c.name)} · ${e(c.id)}</option>`).join('')}
    </select></label>
    <p><strong>Read only.</strong> ${read}</p>
    <p><strong>Read and decide.</strong> ${decide}</p>
    <p>${lasting}</p>
    <div class="growth-row">${button(action+'read','Review read access')}${button(action+'decide','Review decision access')}</div>`
    : `<p>Marketing Desk needs an active, named MCP contract. In <a href="${contractsListAddress('others').hash}">Contracts → Others</a>,
      choose <strong>+ New contract</strong>, enter a name and select <strong>MCP tools</strong>.
      The new contract controls its key’s permissions. Grant the recipes and operations separately.</p>`}
    </details>` : '';
  if (!saved) return add;
  return `<section><h3>${companies?'Company sample access':'Marketing Desk access'} · ${e(campaignName(v))}</h3>
    ${enabled?'':'<p>Sharing is unavailable. You can still remove saved access.</p>'}
    ${saved}${add}</section>`;
}

// Resolve the chosen row against the displayed view. Never apply a row index to a later list.
export function propose(view:GrowthView,access:string,id:string,companies=false):Share {
  const v=scope(view,companies);
  const s=v.sharing;
  if (access==='remove') {
    if (!s?.grants.some(g=>g.contract_id===id)) throw new Error('Reload to check the saved access.');
  } else if ((access!=='read' && access!=='decide') || !canGrant(v) || !contract(v,id)) {
    throw new Error('Choose an active contract to share this review.');
  }
  return {action:'share',campaign:v.campaign,revision:v.revision,contract_id:id,access,...(companies && {scope:'companies' as const})};
}

export function confirmation(view:GrowthView,x:Share) {
  const companies=x.scope==='companies';
  const v=scope(view,companies);
  const {read,decide,lasting}=wording(companies);
  const remove=x.access==='remove';
  const label=remove?'Remove access':x.access==='read'?'Allow read access only':'Allow reading and decisions';
  return `<section><h3 tabindex="-1">${remove?'Remove Marketing Desk access':companies?'Confirm company access':'Confirm ongoing access'} · ${e(campaignName(v))}</h3>
    <p>${identity(v,x.contract_id)}</p>
    ${remove?`<p>This removes access to ${companies?'the saved company sample':'the public finds'} through this contract. Other permissions stay as they are.${v.running?' This also stops the running check.':''}</p>`
      : `<p>${read}</p><p>${x.access==='decide'?decide:companies?'They cannot decide on companies.':'They cannot keep or reject finds.'}</p><p>${lasting}</p>`}
    <div class="growth-row">${button(companies && v.companies?'companies':'review','Cancel')}${button('confirm-share',label,true)}</div></section>`;
}

// Contract names and eligibility can change without a new campaign revision.
export function check(view:GrowthView,x:Share,current:GrowthView) {
  const v=scope(view,x.scope==='companies'),fresh=scope(current,x.scope==='companies');
  if (fresh.campaign!==x.campaign || fresh.revision!==x.revision || !canGrant(fresh)
    || !contract(fresh,x.contract_id) || contract(fresh,x.contract_id)?.name!==contract(v,x.contract_id)?.name)
    throw new Error('The campaign or contract changed. Reload and review access again.');
}

export function resetNotice(v:GrowthView) {
  return v.sharing?.grants.length || v.companySharing?.grants.length
    ? '<p class="growth-note">Saving Setup removes all Marketing Desk access to this campaign. You can share it again from Review.</p>' : '';
}
