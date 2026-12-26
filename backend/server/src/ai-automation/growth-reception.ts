import type Database from 'better-sqlite3';
import type { GrowthDesk, GrowthForm, GrowthReceipt, GrowthReceptionCommand } from '@recued/contracts';
import type { PublicEndpointRegistryStore } from '../storage/public-endpoint-registry-store.js';
import { localDay } from './check-capability.js';
import { invalid } from './growth-sources.js';
import { fields } from './resolve-request.js';

/** Only the private owner RPC can enroll an endpoint. A processed submission
 * can still be awaiting approval. Require the resolution stamped by Reception.
 * Never select a visitor blob, the resolved target itself, or a bearer link. */
export function growthReception(db:Database.Database,registry:Pick<PublicEndpointRegistryStore,'list'|'findById'>) {
  const active=(row:ReturnType<typeof registry.findById>,now:number)=>row?.kind==='intake_form' && row.enabled &&
    row.revoked_at===null && (row.expires_at===null || row.expires_at>now);
  const allowed=(id:string,now:number)=>active(registry.findById(id),now);
  return {
    allowed,
    list:(now:number)=>registry.list({kind:'intake_form',enabled:true}).filter(row=>active(row,now)).map(row=>{
      const name=row.metadata.display_name;
      return {id:row.endpoint_id,name:typeof name==='string'?name.slice(0,120):'Form '+row.endpoint_id.slice(0,8)};
    }),
    read:(id:string,since:number,now:number)=>{
      if(!allowed(id,now)) return;
      return db.prepare(`SELECT submission_id AS id, submitted_at AS at FROM reception_form_submission
        WHERE endpoint_id=? AND submitted_at>? AND submitted_at<=? AND form_definition_id IS NOT NULL
        AND processing_outcome='processed' AND resolved_target_kind IS NOT NULL AND resolved_target_id IS NOT NULL
        ORDER BY submitted_at DESC, submission_id DESC LIMIT 501`).all(id,since,now) as GrowthReceipt[];
    },
  };
}
export type GrowthReception=ReturnType<typeof growthReception>;

export function reconcile(form:GrowthForm,reader:GrowthReception|undefined,now:number) {
  const rows=reader?.read(form.endpoint,Math.max(form.since,now-31*86400000),now);
  if(!rows) return false;
  const links=new Map(form.receipts.map(row=>[row.id,row.work]));
  const unique=new Map(rows.map(r=>[r.id,r.at]));
  form.truncated=unique.size>500;
  form.receipts=[...unique].slice(0,500).map(([id,at])=>{
    const work=links.get(id);
    return {id,at,...(work&&{work})};
  });
  return true;
}
export function updateForm(d:GrowthDesk,reader:GrowthReception|undefined,x:GrowthReceptionCommand,now:number,zone:string) {
  if(!x || typeof x.kind!=='string') return invalid('Choose a form action.');
  if(x.kind==='disconnect') {
    fields(x,['kind']);
    delete d.form;
    return;
  }
  if(!reader) return invalid('Reception is unavailable.');
  if(x.kind==='forms') {
    fields(x,['kind']);
    return reader.list(now);
  }
  if(x.kind==='connect') {
    fields(x,['kind','endpoint']);
    if(d.form || typeof x.endpoint!=='string' || !reader.allowed(x.endpoint,now))
      return invalid('Choose an enabled public intake form. Disconnect the current form before replacing it.');
    d.form={endpoint:x.endpoint,since:now,receipts:[]};
  } else if(x.kind==='attribute') {
    fields(x,['kind','id','work']);
    const form=d.form;
    if(!form || !reconcile(form,reader,now)) return invalid('Check form access.');
    const receipt=form.receipts.find(r=>r.id===x.id);
    if(!receipt) return invalid('This submission is no longer available.');
    if(x.work===undefined) delete receipt.work;
    else {
      const action=d.results?.find(r=>r.kind==='action' && r.work===x.work);
      if(!action || action.date>localDay(receipt.at,zone)) return invalid('Choose an action on or before the submission date.');
      receipt.work=x.work;
    }
  } else invalid('Choose a form action.');
}
