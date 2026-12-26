import { isIP } from 'node:net';
import sax from 'sax';
import { isPublicAddress, publicFetch, PublicFetchError } from './public-fetch.js';

const limit=512000;
export class FeedError extends Error {
  constructor(readonly reason:'address'|'malformed'|'oversized'|'unavailable') {
    super(({address:'Use a public HTTPS feed without sign-in details.',malformed:'This is not a supported RSS or Atom feed.',
      oversized:'This feed exceeds 512 KB.',unavailable:'Feed unavailable. Check the final HTTPS address.'})[reason]);
  }
}
export function feedAddress(raw:unknown) {
  try {
    if(typeof raw!=='string' || raw.length>500 || !/^https:\/\//i.test(raw) || /[\s\\#]/u.test(raw)) throw Error();
    const url=new URL(raw);
    const host=url.hostname.replace(/^\[|\]$|\.$/g,'');
    if(url.protocol!=='https:' || url.username || url.password || url.href.length>500 ||
      (isIP(host)?!isPublicAddress(host):!host.includes('.')||/(^|\.)(localhost|local|internal)$/.test(host)) ||
      [...url.searchParams.keys()].some(key=>/token|password|secret|signature|^key$|api[_-]?key|auth/i.test(key))) throw Error();
    return url.href;
  } catch {throw new FeedError('address');}
}
export interface FeedItem {title:string; url:string; excerpt:string; published?:number}
function parse(xml:string,base:string) {
  if(/<!\s*(?:doctype|entity)\b/i.test(xml)) throw new FeedError('malformed');
  const out:FeedItem[]=[];
  const path:string[]=[];
  let nodes=0,atom=false,root=false,closed=false,channel=false,depth=0;
  let title='',url='',excerpt='',date='';
  const clean=(value:string,n:number)=>value.replace(/<[^<>]{0,1000}>/g,' ').replace(/[\s\x00-\x1f]+/g,' ').trim().slice(0,n);
  const reject=():never=>{throw new FeedError('malformed');};
  const options={trim:false,strictEntities:true};
  const parser=sax.parser(true,options);
  parser.onerror=reject;
  parser.ondoctype=reject;
  parser.onsgmldeclaration=reject;
  parser.onopentag=tag=>{
    if(closed||++nodes>16000||path.length>=48) reject();
    const name=tag.name.toLowerCase().replace(/^atom:/,'');
    path.push(name);
    if(path.length===1){
      if(name!=='rss'&&name!=='feed') reject();
      root=true;
      atom=name==='feed';
    }
    if(path.join('/')==='rss/channel') channel=true;
    if(path.join('/')===(atom?'feed/entry':'rss/channel/item')){
      depth=path.length;
      title=url=excerpt=date='';
    } else if(depth && path.length===depth+1 && name==='link' && atom) {
      const {href,rel}=tag.attributes;
      if(typeof href==='string'&&(!rel||rel==='alternate')&&!url) url=href;
    }
  };
  parser.ontext=parser.oncdata=(part:string)=>{
    if(!depth || path.length<=depth) return;
    const field=path[depth];
    if(field==='title') title+=part;
    if(field==='link'&&!atom) url+=part;
    if(field==='description'||field==='summary'||field==='content') excerpt+=part;
    if(field==='pubdate'||field==='published'||field==='updated'||field==='dc:date') {
      if(!date || !Number.isFinite(Date.parse(date))) date+=part;
    }
  };
  parser.onclosetag=()=>{
    if(depth && path.length===depth) {
      depth=0;
      if(out.length<16&&clean(title,180)&&url.trim()) {
        try {
          const href=feedAddress(new URL(url.trim(),base).href);
          const published=Date.parse(date);
          out.push({title:clean(title,180),url:href,excerpt:clean(excerpt,350),
            ...(Number.isFinite(published)&&{published})});
        } catch { /* Omit unsuitable article links. Never visit them. */ }
      }
    }
    path.pop();
    if(!path.length) closed=true;
  };
  parser.write(xml).close();
  if(!root||!closed||(!atom&&!channel)) reject();
  return out;
}

/** Shared by the standalone recipe and Automation. No redirects, secondary
 * lookups of article links, external entities or partial feed parsing. */
export async function readFeedResponse(raw:unknown,fetchPublic=publicFetch) {
  const address=feedAddress(raw);
  const response=await fetchPublic(address,{maxBytes:limit,overflow:'fail',timeoutMs:8000,maxRedirects:0,httpsOnly:true,
    accept:'application/rss+xml, application/atom+xml, application/xml, text/xml',userAgent:'Recued/1.0 (audience research)'})
    .catch((error:unknown)=>{
      throw new FeedError(error instanceof PublicFetchError && error.code==='too_large'?'oversized':'unavailable');
    });
  if(response.status!==200 || response.redirects.length) throw new FeedError('unavailable');
  if(response.truncated||response.body.length>limit) throw new FeedError('oversized');
  try {
    const xml=new TextDecoder('utf-8',{fatal:true}).decode(response.body);
    return {items:parse(xml,address),response};
  } catch {throw new FeedError('malformed');}
}

export async function readPublicFeed(raw:unknown,fetchPublic=publicFetch) {
  return (await readFeedResponse(raw,fetchPublic)).items;
}
