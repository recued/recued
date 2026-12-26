import type Database from 'better-sqlite3';
import { canonicalJSONStringify } from '@recued/contracts';
import { encryptSync, decryptSync } from '../../storage/secret-text.js';

// Reproduce the previous server's encrypted payload in the disposable database.
export function earlierSchedule(f:{db:Database.Database;key:Uint8Array},workspace:string,
  table:'automation_proposals'|'automation_chat_starts',id:string,version?:1) {
  const row=f.db.prepare('SELECT revision,payload FROM '+table+' WHERE id=?').get(id) as {revision:number;payload:string};
  const aad=canonicalJSONStringify(['automation-v3',workspace,id,row.revision]);
  const record=JSON.parse(decryptSync(row.payload,f.key,aad));
  if (version) record.schedule_version=version;
  else delete record.schedule_version;
  f.db.prepare('UPDATE '+table+' SET payload=? WHERE id=?').run(encryptSync(JSON.stringify(record),f.key,aad),id);
}
