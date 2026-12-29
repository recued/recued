import { RpcError, type ConversationChange, type ConversationFollowUp } from '@recued/contracts';
import { fields } from './resolve-request.js';

function invalid(reason:string):never {
  throw new RpcError('bad_request',reason,400);
}

/** Only an explicit owner decision replaces a pending promise. A due date
 * means "look again", never "I wrote to them" or "the fix shipped". */
export function decideFollowUp(
  previous:ConversationFollowUp|undefined, raw:ConversationChange, now:number, releases:boolean,
):ConversationFollowUp {
  const {state,note,due,tag}=fields(raw,['state','note','due','tag']);
  if (state!=='needs_reply' && state!=='waiting' && state!=='promised' && state!=='resolved')
    return invalid('Choose what happens next.');
  if (note!==undefined && (typeof note!=='string' || note.length>600))
    return invalid('Use up to 600 characters for your note.');
  if (due!==undefined && ((state!=='promised' && state!=='waiting') ||
    typeof due!=='number' || !Number.isSafeInteger(due) || due<=now || due>8640000000000000))
    return invalid('Choose a future reminder date for a wait or promise.');
  if (tag!==undefined && (!releases || state!=='promised' || typeof tag!=='string' ||
    !tag || tag.length>128 || /[\s\u0000-\u001f\u007f]/u.test(tag)))
    return invalid('Use an exact release tag for a promise in a connected repository.');
  if (state==='promised' && (!note?.trim() || (due===undefined)===(tag===undefined)))
    return invalid(releases?'Write your promise and choose either a date or a release tag.':'Write your promise and choose a date.');
  const change:ConversationChange={state,...(note?.trim() && {note:note.trim()}),...(due!==undefined&&{due}),...(tag && {tag})};
  return {...change,history:[{...change,at:now},...previous?.history??[]].slice(0,12)};
}

export function needsFollowUp(c:ConversationFollowUp,now:number):boolean {
  return c.state==='needs_reply' || c.updated!==undefined || c.released!==undefined || (c.due!==undefined && c.due<=now);
}
