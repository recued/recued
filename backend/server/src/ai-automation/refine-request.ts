import {
  canonicalizeIanaZone, RpcError,
  type AutomationRefinement, type AutomationTaskScope, type AutomationTimeChoice, type AutomationTiming,
  type AutomationReview,
} from '@recued/contracts';
import { fields, readEarlier, readRef, readScope, readTimeChoice } from './resolve-request.js';

export function readRefinement(raw: unknown): AutomationRefinement {
  const common = ['id','revision','time_zone','field'];
  const {id,revision,time_zone,field}=fields(raw,[...common,'scope','schedule','previous']);
  const zone=canonicalizeIanaZone(time_zone);
  if (!zone) throw new RpcError('bad_request','Choose a time zone.',400);
  const base = {...readRef({id,revision}),time_zone:zone};
  if (field==='scope') return {...base,field,scope:readScope(fields(raw,[...common,'scope']).scope)};
  if (field==='schedule') {
    const schedule=readTimeChoice(fields(raw,[...common,'schedule']).schedule);
    if (Object.keys(schedule).length) return {...base,field,schedule};
  }
  if (field==='combine') return {...base,field,previous:readEarlier(fields(raw,[...common,'previous']).previous)};
  if (field==='separate') {
    fields(raw,common);
    return {...base,field};
  }
  throw new RpcError('bad_request','Choose one change to the draft.',400);
}

/** Retain a comparison, never the previous selection or its authority. */
export function describePrevious(zone:string, before:{scope?:AutomationTaskScope;timing?:AutomationTiming;incomplete?:AutomationTimeChoice},
  different_list:boolean): NonNullable<AutomationReview['previous']> {
  return {zone,...(before.timing && {timing:before.timing}),...(before.incomplete && {incomplete:before.incomplete}),
    ...(before.scope && {list:before.scope.kind}),different_list};
}
