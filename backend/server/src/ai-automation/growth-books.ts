import type Database from 'better-sqlite3';
import { RpcError, growthSite } from '@recued/contracts';
import { encryptSync, decryptSync } from '../storage/secret-text.js';
import type { GrowthBook } from './growth-checks.js';
import { localDay } from './check-capability.js';

interface Row { revision: number; payload: string }
export const original = 'default';
export function conflict(): never {
  throw new RpcError('conflict','The review changed. Reload before continuing.',409);
}

function empty(): GrowthBook {
  return { revision: 0, mode: 'manual', next: {}, usage: { day: '', calls: 0, tokens: 0 },
    cases: [], history: [], seen: [], baseline: {} };
}

/** Leave the original encrypted row and its authenticated data byte-for-byte
 * compatible. Additional reviews have independent claims and due times.
 * A delayed completion may update an existing revision, never recreate a row. */
export function growthBooks(db:Database.Database, workspace:string, key:()=>Uint8Array, clock:()=>number) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS automation_growth (
      workspace TEXT PRIMARY KEY, revision INTEGER NOT NULL, next_at INTEGER, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS automation_growth_campaign (
      workspace TEXT NOT NULL, campaign TEXT NOT NULL, revision INTEGER NOT NULL,
      next_at INTEGER, payload TEXT NOT NULL, PRIMARY KEY (workspace, campaign)
    );
  `);
  const all=db.prepare(`SELECT 'default' AS id, revision, payload FROM automation_growth WHERE workspace=?
    UNION ALL SELECT campaign AS id, revision, payload FROM automation_growth_campaign WHERE workspace=? ORDER BY id`);
  const due=db.prepare(`SELECT 'default' AS id, next_at FROM automation_growth WHERE workspace=? AND next_at<=?
    UNION ALL SELECT campaign AS id, next_at FROM automation_growth_campaign WHERE workspace=? AND next_at<=?
    ORDER BY next_at, id`);
  function statements(extra:boolean) {
    const table=extra?'automation_growth_campaign':'automation_growth';
    const where='workspace=?'+(extra?' AND campaign=?':'');
    return {
      revision:db.prepare('SELECT revision FROM '+table+' WHERE '+where).pluck(),
      insert:db.prepare('INSERT INTO '+table+' (revision,next_at,payload,workspace'+(extra?',campaign':'')+
        ') VALUES (?,?,?,?'+(extra?',?':'')+') ON CONFLICT DO NOTHING'),
      update:db.prepare('UPDATE '+table+' SET revision=?, next_at=?, payload=? WHERE '+where+' AND revision=?'),
    };
  }
  const primary=statements(false), others=statements(true);
  const remove=db.prepare('DELETE FROM automation_growth_campaign WHERE workspace=? AND campaign=? AND revision=?');
  const aad=(id:string,rev:number)=>JSON.stringify(id===original?['growth-v1',workspace,rev]:['growth-campaign',workspace,id,rev]);
  function decode(id:string,row:Row) {
    const b=JSON.parse(decryptSync(row.payload,key(),aad(id,row.revision))) as GrowthBook;
    if(b.profile) {
      const day=localDay(clock(),b.profile.zone);
      if(day>b.usage.day) b.usage={day,calls:0,tokens:0};
    }
    return b;
  }
  // Keep explicit opt-outs effective for the same site across daily
  // campaigns. Never copy another campaign's block into the stored book.
  function records() {
    const rows=(all.all(workspace,workspace) as (Row & {id:string})[])
      .map(row=>({id:row.id,book:decode(row.id,row)}));
    const blocks=rows.flatMap(({id,book})=>book.profile && book.desk?.blocked.length
      ? [{id,site:growthSite(book.profile.website),name:book.profile.campaignName??book.profile.business,domains:book.desk.blocked}]
      : []);
    for(const {id,book} of rows) if(book.profile && book.desk && blocks.length) {
      const site=growthSite(book.profile.website);
      const others=blocks.filter(v=>v.site===site && v.id!==id)
        .flatMap(v=>v.domains.map(domain=>({domain,campaign:v.name})));
      if(others.length) book.desk.otherBlocks=others;
    }
    return rows;
  }
  const list=()=>records().filter(({book})=>!!book.profile);
  function open(id:string) {
    const query=id===original?primary:others;
    const args=id===original?[workspace]:[workspace,id];
    function read() {
      return records().find(row=>row.id===id)?.book??empty();
    }
    function save(b:GrowthBook) {
      const revision=b.revision+1;
      const times=Object.values(b.next);
      const next=times.length?Math.min(...times):null;
      const stored={...b,revision};
      if(b.desk?.otherBlocks) {
        stored.desk={...b.desk};
        delete stored.desk.otherBlocks;
      }
      const payload=encryptSync(JSON.stringify(stored),key(),aad(id,revision));
      const result=b.revision===0?query.insert.run(revision,next,payload,...args)
        :query.update.run(revision,next,payload,...args,b.revision);
      if(!result.changes) conflict();
      b.revision=revision;
    }
    function clear(b:GrowthBook) {
      const cleared={...empty(),revision:b.revision,usage:b.usage};
      if(id===original) save(cleared);
      else if(!remove.run(workspace,id,b.revision).changes) conflict();
      return cleared;
    }
    return {read,save,clear,revision:()=>query.revision.get(...args)};
  }
  return {open,list,due:(at:number)=>(due.all(workspace,at,workspace,at) as {id:string}[]).map(row=>row.id)};
}
