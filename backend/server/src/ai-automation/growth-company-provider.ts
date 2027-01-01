import type { ContractStore } from '../storage/contract-store.js';
import type { ConnectionStoreSqlite } from '../storage/connection-store.js';
import { connectionIdentity, connectionRevision } from '../connection-revision.js';
import { getInstalledPack, installedPackInstalledAt } from '../pack-inventory.js';
import { currentPackConnection } from '../pack-update-carry-over.js';
import { connectionConfigOf } from '../work-entity-source-boot.js';
import { buildRpcUserExecutionSource, handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import type { WsClient } from '../ws-server.js';
import { conflict } from './growth-books.js';
import type { CompanyProvider } from './growth-company-review.js';

/** Resolve the same installed account again at confirmation and run admission.
 * The owner RPC supplies no executable recipe, account name or execution source. */
export function companyProvider(store:ContractStore,connections:ConnectionStoreSqlite|undefined,execution:ExecuteHandlerDeps) {
  function current() {
    if(!connections || getInstalledPack(store,'apollo')?.publisher!=='recued-core') return;
    const account=currentPackConnection(store,'apollo',name=>!!connections.get('api',name));
    if(!account) return;
    const row=connections.get('api',account);
    const config=row && connectionConfigOf(row);
    if(config?.vendor!=='apollo' || config.base_url!=='https://api.apollo.io') return;
    const revision=connectionRevision(connectionIdentity(row,connections.getAuthSourceId?.('api',account)));
    if (!revision) return;
    return {account,revision,binding:JSON.stringify([account,revision,installedPackInstalledAt(store,'apollo')])};
  }
  return (client:WsClient,guard:()=>void):CompanyProvider=>{
    const selected=current();
    if(!selected) return {};
    const {account,revision,binding}=selected;
    const check=()=>{
      guard();
      if(current()?.binding!==binding) conflict();
    };
    return {account,binding,execute:request=>{
      check();
      return handleExecute(execution,{...request,trigger_source:'manual',
        execution_source:buildRpcUserExecutionSource(client),connection_revisions:{[account]:revision}},
        {beforeRunStart:check});
    }};
  };
}
