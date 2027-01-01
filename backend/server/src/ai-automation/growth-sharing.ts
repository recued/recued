import { createHash } from 'node:crypto';
import {
  contractPermitsDoorType, derivedDoorType, isContractActive, isKeyAuthorityContract,
  isReservedOwnerContractId, isReservedPublicContractId, isStandingContractDefinition, RpcError,
  type GrowthCommand, type GrowthCompanyReview, type GrowthSharedCompany, type GrowthDeskDecision, type GrowthDeskReview, type GrowthSharing,
} from '@recued/contracts';
import type { ContractDefinitionStore } from '../storage/contract-definition-store.js';
import type { GrowthDeps } from './growth.js';
import type { GrowthBook } from './growth-checks.js';
import { conflict, type growthBooks } from './growth-books.js';
import { decideFind, deskFinds } from './growth-desk.js';
import { decideCompany, visibleCompanies } from './growth-company-review.js';
import { fields } from './resolve-request.js';

/** The Workshop installer creates standing MCP contracts with key_authority=contract.
 * The recipe and operation gates still run. A campaign has no sphere classification. */
export function deskContracts(store: Pick<ContractDefinitionStore,'list'>, at:number): GrowthSharing['contracts'] {
  return store.list().filter(d => isStandingContractDefinition(d) && isKeyAuthorityContract(d)
    && isContractActive(d,at) && contractPermitsDoorType(d,'mcp') && !derivedDoorType(d.door_types)
    && !isReservedOwnerContractId(d.contract_id) && !isReservedPublicContractId(d.contract_id)
    && d.read_spheres === undefined
    && (!d.scope.channels?.length || d.scope.channels.includes('mcp'))
    && (!d.scope.actors?.length || d.scope.actors.includes('contracted_user')))
    .map(d => ({id:d.contract_id,name:d.display_name}));
}

type Share = Extract<GrowthCommand,{action:'share'}>;
function denied():never {
  // No distinction between a missing campaign and another contract's campaign.
  throw new RpcError('forbidden','This campaign is unavailable to this contract.',403);
}

/** All reads go back to the current encrypted book. No second copy, lease or
 * background job. Only the owner RPC can call changeShare. */
export function growthSharing(deps:GrowthDeps, books:ReturnType<typeof growthBooks>, clock:()=>number) {
  function ready() {
    if (!deps.available() || !deps.key() || !deps.supportsDesk?.() || !deps.reads()) return;
    return deps.installed();
  }
  function connected(b:GrowthBook,binding:number|undefined,now:number) {
    return binding!==undefined && b.binding===binding && b.mode!=='paused'
      && !!b.profile?.review && !!b.desk && !(b.lease && b.lease>now);
  }
  function ownerSharing(b:GrowthBook):{sharing?:GrowthSharing;companySharing?:GrowthSharing} {
    if (!b.shares?.length && !b.companyShares?.length && (!b.profile?.review || !deps.supportsDesk?.())) return {};
    const enabled=!!deps.deskContracts && connected(b,ready(),clock());
    const contracts=enabled?deps.deskContracts!():[];
    const companies=!!b.companies && !!deps.supportsCompanies?.();
    return {sharing:{enabled,contracts,grants:b.shares??[]},
      ...((companies || b.companyShares?.length) && {
        companySharing:{enabled:enabled && companies,contracts,grants:b.companyShares??[]},
      })};
  }
  function changeShare(b:GrowthBook,request:Share) {
    const {access,contract_id}=request;
    if (typeof contract_id!=='string' || !contract_id) denied();
    if (request.scope!==undefined && request.scope!=='companies') denied();
    const key=request.scope==='companies'?'companyShares':'shares';
    const grants=b[key]??[];
    const next=grants.filter(g=>g.contract_id!==contract_id);
    if (access==='remove') {
      if (next.length===grants.length) conflict();
      // Revocation takes effect even during a run. The new revision fences
      // its next fetch/save, just as pausing the campaign does.
      delete b.lease;
    } else {
      if (request.scope==='companies' && (!b.companies || !deps.supportsCompanies?.())) denied();
      if ((access!=='read' && access!=='decide') || !connected(b,ready(),clock())
        || !deps.deskContracts?.().some(c=>c.id===contract_id)) denied();
      next.push({contract_id,access});
    }
    if (next.length) b[key]=next;
    else delete b[key];
  }

  function authorized(contractId:string, now:number, companies=false) {
    if (companies && !deps.supportsCompanies?.()) denied();
    const binding=ready();
    if (binding===undefined || typeof contractId!=='string' || !contractId
      || !deps.deskContracts?.().some(c=>c.id===contractId)) denied();
    return (b:GrowthBook) => {
      if (!connected(b,binding,now)) return;
      if (companies && !b.companies) return;
      const grants=companies?b.companyShares:b.shares;
      const access=grants?.find(g=>g.contract_id===contractId)?.access;
      return access==='read'||access==='decide' ? access : undefined;
    };
  }
  // An expiry or a contact block in another campaign can change the group
  // Keep would take without editing this book. Map all six-byte values
  // to positive safe integers from 1 through 2^48, including an all-zero prefix.
  function revisionOf(b:GrowthBook,rows:unknown) {
    return createHash('sha256').update(JSON.stringify([b.revision,rows])).digest().readUIntBE(0,6)+1;
  }
  function snapshot(b:GrowthBook,now:number) {
    const finds=deskFinds(b,b.profile!,now);
    return {revision:revisionOf(b,finds),finds};
  }
  function list(accessFor:ReturnType<typeof authorized>) {
    return {campaigns:books.list().flatMap(({id,book})=>{
      const access=accessFor(book);
      return access?[{id,name:book.profile!.campaignName??book.profile!.business,access}]:[];
    })};
  }
  function deskReview(contractId:string,campaign:string):GrowthDeskReview {
    const now=clock(), accessFor=authorized(contractId,now);
    if (campaign==='list') return list(accessFor);
    if (typeof campaign!=='string' || !campaign) denied();
    const b=books.open(campaign).read(), access=accessFor(b);
    if (!access) denied();
    const p=b.profile!;
    return {campaign,name:p.campaignName??p.business,access,...snapshot(b,now)};
  }
  function deskDecide(contractId:string,input:GrowthDeskDecision) {
    fields(input,['campaign','revision','id','decision']);
    const {campaign,revision,id,decision}=input;
    if (typeof campaign!=='string' || !campaign) denied();
    const now=clock(), accessFor=authorized(contractId,now);
    const store=books.open(campaign), b=store.read();
    if (accessFor(b)!=='decide') denied();
    if (revision!==snapshot(b,now).revision) conflict();
    decideFind(b,b.profile!,now,id,decision);
    // save checks the underlying revision in SQLite. A retry cannot take a
    // second place in the week's plan or overwrite a later decision.
    store.save(b);
    return {accepted:true as const,revision:snapshot(b,now).revision};
  }
  function companySnapshot(b:GrowthBook) {
    // Only project facts with a source. Never fall back to the owner's
    // query, even when a directory used it to select every returned row.
    const sample=visibleCompanies(b)!;
    const companies:GrowthSharedCompany[]=sample.companies.map(c=>{
      const {id,name,domain,fit,reasons,evidence,decision}=c;
      const row:GrowthSharedCompany={id,name,domain,fit,reasons,
        evidence:evidence.map(({field,value,url,observed,published})=>({field,value,url,observed,...(published && {published})})),
        ...(decision && {decision}),
      };
      for(const key of ['industry','location','technology'] as const) {
        const fact=c[key];
        if(fact && evidence.some(e=>e.field===key && e.value.includes(fact))) row[key]=fact;
      }
      if(c.employees!==undefined && evidence.some(e=>e.field==='employees')) row.employees=c.employees;
      return row;
    });
    return {revision:revisionOf(b,['companies',companies]),at:sample.at,companies};
  }
  function companyRead(contractId:string,campaign:string):GrowthCompanyReview {
    const accessFor=authorized(contractId,clock(),true);
    if(campaign==='list') return list(accessFor);
    if(typeof campaign!=='string' || !campaign) denied();
    const b=books.open(campaign).read(),access=accessFor(b);
    if(!access) denied();
    return {campaign,name:b.profile!.campaignName??b.profile!.business,access,...companySnapshot(b)};
  }
  function companyDecide(contractId:string,input:GrowthDeskDecision) {
    fields(input,['campaign','revision','id','decision']);
    const {campaign,revision,id,decision}=input;
    if(typeof campaign!=='string' || !campaign || (decision!=='keep' && decision!=='dismiss')) denied();
    const accessFor=authorized(contractId,clock(),true);
    const store=books.open(campaign),b=store.read();
    if(accessFor(b)!=='decide') denied();
    if(companySnapshot(b).revision!==revision) conflict();
    decideCompany(b,id,decision);
    store.save(b);
    return {accepted:true as const,revision:companySnapshot(b).revision};
  }
  return {ownerSharing,changeShare,deskReview,deskDecide,companyRead,companyDecide};
}
