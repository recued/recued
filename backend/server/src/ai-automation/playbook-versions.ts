import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { RpcError, validTemplateDraft, type DishAiAutomation, type PlaybookCopy, type PlaybookSaveRequest,
  type PlaybookShelf, type PlaybookHistory, type RuleDraftRequest, type VersionGuard } from '@recued/contracts';
import type {PreapprovalCodec} from '../storage/preapproval-codec.js';

const stale=()=>new RpcError('conflict','This playbook changed on another device. Open the latest version and review it again.',409);
const invalid=()=>new RpcError('bad_request','Check the selected playbook and its steps.',400);
type Db=Database.Database;
type Draft={id:string;base:string;at:number;snapshot:string};
const draft=(db:Db,id:string)=>db.prepare('SELECT * FROM ai_playbook_drafts WHERE dish_id=?').get(id) as Draft|undefined;
const assertVersion=(db:Db,id:string,expected:VersionGuard)=>{
  const row=db.prepare('SELECT id FROM ai_playbook_versions WHERE dish_id=? ORDER BY seq DESC LIMIT 1').get(id) as {id:string}|undefined;
  if (!row || !expected || row.id!==expected.version || (draft(db,id)?.id??null)!==expected.draft) throw stale();
};

/** Consume an editable draft in the transaction that creates its dish. Two devices cannot both start the copy. */
export function checkedStart<T>(db:Db|undefined,copy:unknown,write:()=>T):T {
  if (copy===undefined) return write();
  const {id,revision}=(copy??{}) as Partial<PlaybookCopy>;
  if (!db || typeof id!=='string' || typeof revision!=='string') throw stale();
  return db.transaction(()=>{
    if (!db.prepare('DELETE FROM ai_playbook_templates WHERE id=? AND revision=? AND reusable=0').run(id,revision).changes) throw stale();
    return write();
  }).immediate();
}

/** Enforce the reviewed version even if another owner changed settings and then changed them back. */
export function checkedVersion<T>(db:Db|undefined,id:string,guard:unknown,write:()=>T):T {
  if (guard===undefined) return write();
  if (!db) throw stale();
  return db.transaction(()=>{
    assertVersion(db,id,guard as VersionGuard);
    const result=write();
    if ((guard as VersionGuard).consume===true) db.prepare('DELETE FROM ai_playbook_drafts WHERE dish_id=?').run(id);
    return result;
  }).immediate();
}

export const playbookVersions=(db:Db,codec:PreapprovalCodec,now:()=>number,
  observe:(id:string,settings:DishAiAutomation)=>string)=>{
  db.exec(`CREATE TABLE IF NOT EXISTS ai_playbook_templates(
    id TEXT PRIMARY KEY, revision TEXT NOT NULL, at INTEGER NOT NULL, reusable INTEGER NOT NULL, snapshot TEXT NOT NULL
  )`);
  // Receipts outlive deletion and start. An old retry must never recreate a consumed draft.
  // Keep only opaque IDs here. The encrypted template is the authority on its contents.
  db.exec(`CREATE TABLE IF NOT EXISTS ai_playbook_creates(
    request_id TEXT PRIMARY KEY, copy_id TEXT NOT NULL, revision TEXT NOT NULL
  )`);
  const shelf=async():Promise<PlaybookShelf>=>{
    codec.assertUnlocked();
    const rows=db.prepare('SELECT * FROM ai_playbook_templates ORDER BY at DESC,rowid DESC').all() as
      {id:string;revision:string;at:number;reusable:number;snapshot:string}[];
    const copies:PlaybookCopy[]=[];
    for (const row of rows) {
      const saved=await codec.open(row.snapshot) as Pick<PlaybookCopy,'draft'|'base'>;
      if (!validTemplateDraft(saved?.draft) || !validTemplateDraft(saved?.base)) throw invalid();
      copies.push({id:row.id,revision:row.revision,at:row.at,reusable:!!row.reusable,draft:saved.draft,base:saved.base});
    }
    codec.assertUnlocked();
    return {copies,create_request_ids:true};
  };
  const save=(r:PlaybookSaveRequest):Promise<PlaybookShelf>=>{
    codec.assertUnlocked();
    const request='request_id' in r ? r.request_id : undefined;
    if (request!==undefined && (typeof request!=='string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(request)
        || 'remove' in r || r.id!==undefined || r.revision!==undefined)) throw invalid();
    let originalRevision:string|undefined;
    const saved_id=db.transaction(()=>{
      if ('remove' in r) {
        if (!db.prepare('DELETE FROM ai_playbook_templates WHERE id=? AND revision=?').run(r.id,r.revision).changes) throw stale();
        return;
      }
      if (JSON.stringify(r).length>32_768 || typeof r.reusable!=='boolean' || !validTemplateDraft(r.draft)
          || !validTemplateDraft(r.base) || r.base.kind!==r.draft.kind) throw invalid();
      if (r.reusable && [r.draft,r.base].some(d=>d.inbox || d.model || d.note || d.app || d.event || d.tracker || d.link)) throw invalid();
      if (request) {
        const receipt=db.prepare('SELECT copy_id,revision FROM ai_playbook_creates WHERE request_id=?')
          .get(request) as {copy_id:string;revision:string}|undefined;
        if (receipt) {
          originalRevision=receipt.revision;
          return receipt.copy_id;
        }
      }
      const snapshot=codec.sealSync({draft:r.draft,base:r.base});
      if (r.id!==undefined || r.revision!==undefined) {
        if (r.reusable || !r.id || !r.revision || !db.prepare(`UPDATE ai_playbook_templates SET revision=?,at=?,snapshot=?
          WHERE id=? AND revision=? AND reusable=0`).run(randomUUID(),now(),snapshot,r.id,r.revision).changes) throw stale();
        return r.id;
      }
      if ((db.prepare('SELECT count(*) AS n FROM ai_playbook_templates').get() as {n:number}).n>=100)
        throw new RpcError('conflict','Remove an unused copy before saving another. This server holds 100.',409);
      const id=randomUUID(),revision=randomUUID();
      if (request) db.prepare('INSERT INTO ai_playbook_creates(request_id,copy_id,revision) VALUES(?,?,?)')
        .run(request,id,revision);
      db.prepare('INSERT INTO ai_playbook_templates(id,revision,at,reusable,snapshot) VALUES(?,?,?,?,?)')
        .run(id,revision,now(),Number(r.reusable),snapshot);
      return id;
    }).immediate();
    return shelf().then(result=>{
      if (originalRevision && !('remove' in r)) {
        const row=result.copies.find(copy=>copy.id===saved_id);
        if (!row || row.revision!==originalRevision || row.reusable!==r.reusable ||
            !isDeepStrictEqual([row.draft,row.base],JSON.parse(JSON.stringify([r.draft,r.base])))) throw stale();
      }
      return saved_id ? {...result,saved_id} : result;
    });
  };
  const history=async(id:string,settings:DishAiAutomation):Promise<PlaybookHistory>=>{
    codec.assertUnlocked();
    const current=observe(id,settings);
    const saved=draft(db,id);
    const open=(db.prepare("SELECT count(*) AS n FROM ai_automation_cases WHERE dish_id=? AND state='open'").get(id) as {n:number}).n;
    const rows=db.prepare('SELECT * FROM ai_playbook_versions WHERE dish_id=? ORDER BY seq DESC LIMIT 51')
      .all(id) as {id:string;at:number;setup:number;snapshot:string|null}[];
    const versions:PlaybookHistory['versions']=[];
    for (const row of rows.slice(0,50)) {
      const ai=row.snapshot ? await codec.open(row.snapshot) as DishAiAutomation : undefined;
      versions.push({id:row.id,at:row.at,setup:!!row.setup,...(ai && {rules:{
        grid:ai.grid,booking:ai.booking,case_alerts:ai.case_alerts,playbook:ai.playbook}})});
    }
    const rule=saved && await codec.open(saved.snapshot) as string;
    codec.assertUnlocked();
    assertVersion(db,id,{version:current,draft:saved?.id??null});
    return {automation_id:id,versions,more:rows.length>50,open,
      ...(saved && rule && {draft:{id:saved.id,at:saved.at,base:saved.base,rule}})};
  };
  const saveRule=(r:RuleDraftRequest,settings:DishAiAutomation)=>{
    codec.assertUnlocked();
    db.transaction(()=>{
      assertVersion(db,r.automation_id,r);
      if (r.rule===null) db.prepare('DELETE FROM ai_playbook_drafts WHERE dish_id=?').run(r.automation_id);
      else {
        if (!/^(alternatives|afternoons|day|two_days|grid-(routine|normal|important|critical)-[2-5])$/.test(r.rule)) throw invalid();
        db.prepare(`INSERT INTO ai_playbook_drafts(dish_id,id,base,at,snapshot) VALUES(?,?,?,?,?)
          ON CONFLICT(dish_id) DO UPDATE SET id=excluded.id,base=excluded.base,at=excluded.at,snapshot=excluded.snapshot`)
          .run(r.automation_id,randomUUID(),r.version,now(),codec.sealSync(r.rule));
      }
    }).immediate();
    return history(r.automation_id,settings);
  };
  return {shelf,save,history,saveRule};
};
