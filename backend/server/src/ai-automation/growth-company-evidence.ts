import { randomUUID } from 'node:crypto';
import { isPrivateHost, type GrowthCompany, type GrowthCompanyEvidence, type GrowthCompanyFilters } from '@recued/contracts';
import { feedAddress } from '../http-toolkit/public-feed.js';
import { countryCode } from '../situations/country-place.js';

/** D-440. Group results by host. Use structured fields returned by Apollo,
 * never query arguments. Supply each dated announcement with its own URL.
 * A website is a reference with the listing, not a page Recued visited. */
export interface GrowthCompanyCandidate {
  domain: string;
  name?: string;
  sources: {
    url:string; title:string; text?:string; published?:number;
    origin?:GrowthCompanyEvidence['origin'];
    industry?:string; location?:string; employees?:number; technologies?:string[];
  }[];
}

// Check the returned evidence locally. A search term never supplies a missing fact.
const words = (text:string) => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+[+#]*/gu) ?? [];
const plain = (raw:unknown) => typeof raw==='string' ? raw.slice(0,3000)
  .replace(/<[^<>]{0,500}>/g,' ').replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu,' ').trim() : '';
const host = (name:string) => name.toLowerCase().replace(/^www\./,'').replace(/\.$/,'');
const contact = (s:string) => /@|https?:\/\/|\+?\d[\d() .-]{6,}\d/i.test(s.replace(/\b\d{4}-\d\d-\d\d\b/g,''));
type Passage = Omit<GrowthCompanyEvidence,'field'>;

function page(source:GrowthCompanyCandidate['sources'][number], now:number) {
  let url:URL;
  try {
    url = new URL(feedAddress(source.url));
  } catch { return; }
  if (isPrivateHost(url.hostname) || url.port) return;
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|gclid$|fbclid$)/i.test(key)) url.searchParams.delete(key);
  if (url.search || /@|%40/i.test(url.pathname)) return;
  const date = source.published;
  const published = typeof date==='number' && Number.isSafeInteger(date) && date>0 && date<=now ? date : undefined;
  const stamp = { url:url.href, observed:now, ...(source.origin && {origin:source.origin}), ...(published && {published}) };
  const title = plain(source.title).slice(0,180);
  const lines = [title, ...plain(source.text).split(/(?<!\b[A-Z]\.)(?<=[.!?;])\s+/)]
    .filter(value=>value && value.length<=350 && !contact(value))
    .map(value=>({ ...stamp,value }));
  if (lines.length) return { host:host(url.hostname), lines, source, stamp };
}

// A spelling check, never proof of ownership. A name in a path or subdomain
// cannot by itself make an unrelated host look like the company's website.
function sameName(name:string, domain:string) {
  const labels = domain.toLowerCase().replace(/\.$/,'').split('.');
  const double = labels.at(-1)?.length===2 && /^(co|com|org|net)$/.test(labels.at(-2)??'');
  const label = words(labels.at(double ? -3 : -2)??'').join('');
  const parts = words(name);
  if (!label || !parts.length) return;
  if (parts.join('')===label) return true;
  while (/^(inc|corporation|corp|llc|co|ltd|limited|plc|gmbh)$/.test(parts.at(-1)??'')) parts.pop();
  const brand = parts.join('');
  if (brand===label) return true;
  if (brand.length<3 || brand.startsWith(label) || label.startsWith(brand)) return;
  return false;
}

// A workforce range is evidence for its whole interval. A company serving
// firms with 20 employees has said nothing about the size of its own team.
function headcount(line:string): [number,number] | undefined {
  if (negative.test(line) || activity.test(line) || /\b(customers?|clients?|for companies|for teams?|your|former|plans? to|grew from|nearly|almost|roughly|about|around|in \d{4})\b/i.test(line)) return;
  const counts = line.replace(/(\d),(?=\d{3}\b)/g,'$1');
  const count = counts.match(/\b(our|we (?:have|employ|are)|our team has|our team of|(?:company size|staff count|employees|team size):)\s+(?:(over|more than|at least|fewer than|less than|up to|under|at most)\s+)?(\d{1,8})(?:\s*(?:[-–—]|to)\s*(\d{1,8})|(\+))?(?:\s*(employees?|staff(?: members?)?|team members?|-person team)\b|[.!?]?$)/i);
  if (!count || (!count[6] && !/of$|employ$|:$/i.test(count[1]))) return;
  const [, , limit='', low, high=low, plus] = count;
  if (+low===0 || +low > +high || ((plus || high !== low) && limit)) return;
  if (plus || /at least/i.test(limit)) return [+low,Infinity];
  if (/over|more than/i.test(limit)) return [+low+1,Infinity];
  if (/up to|at most/i.test(limit)) return [0,+low];
  if (/under|fewer than|less than/i.test(limit) && +low>0) return [0,+low-1];
  return [+low,+high];
}

// Use words in context. "Contact us" and "serving US customers" cannot
// locate the company. A how-to article can mention a tool without using it.
function mentions(value:string, term:string) {
  const phrase = (s:string) => ' '+words(s).map(w=>w==='agencies'?'agency':w).join(' ')+' ';
  return phrase(value).includes(phrase(term));
}

// "CA" can be a state or a country. Do not reject a city from an
// incomplete address, or match York to New York.
function locationFit(address:string, term:string) {
  const places = address.split(',').map(s=>s.trim().replace(/\./g,''));
  const requested = term.replace(/\./g,'');
  if ([...places,places.join(', ')].some(p=>p.toLowerCase()===requested.toLowerCase())) return true;
  const country = (s:string) => s.length>2 || /^(US|UK|GB)$/i.test(s) ? countryCode(s) : undefined;
  const wanted = country(requested);
  const found = country(places.at(-1)??'');
  if (wanted && found) return wanted===found;
}

const negative = /\?|\b(no|not|without|never|doesn['’]t|don['’]t|aren['’]t|isn['’]t|how to|guide to|tips for|looking for)\b/i;
const activity = /\b(hiring|recruiting|launched|released|new project|project launch)\b/i;
function stated(value:string,field:'industry'|'location'|'technology',term:string) {
  if (negative.test(value) || activity.test(value) || /\b(clients?|customers?|serving|serves?|help|helps|helping)\b/i.test(value)) return;
  if (field==='location') {
    const address = value.match(/\b(?:headquartered|based|located) in (?:the )?([^.;]+)/i)?.[1];
    if (address && locationFit(address,term)) return address;
    return;
  }
  const at = value.toLowerCase().indexOf(term.toLowerCase());
  if (at<0 || !mentions(value,term)) return;
  const claim = field==='industry' ? /\b(we are|we['’]re|is an?|our company|our agency|we speciali[sz]e in)\s+(?:an? )?$/i
    : /\b(we (use|implement|deploy|integrate)|our (team|agency) (uses|implements|deploys)|our tech stack includes)\s+$/i;
  if (claim.test(value.slice(0,at))) return value.slice(at,at+term.length);
}

// An explicit event date stays in the quotation. Never relabel it as
// a publication date, or turn the day of the lookup into a recent event.
function signalDate({value,published}:Passage, now:number, topics:string[]) {
  if (negative.test(value) || !activity.test(value) || /\b(advice|tips|closed|ended|paused|planning|might|could)\b/i.test(value)
    || (topics.length && !topics.some(term=>mentions(value,term)))) return;
  const dates = value.match(/\b\d{4}-\d\d-\d\d\b/g)??[];
  if (dates.length>1 || (!dates.length && /\b(?:19|20)\d\d\b/.test(value))) return;
  const date = dates[0];
  const at = date ? Date.parse(date) : published;
  if (at===undefined || !Number.isFinite(at) || at>now || now-at>90*86_400_000) return;
  if (date && new Date(at).toISOString().slice(0,10)!==date) return;
  return at;
}

/** Read only public snippets already returned by the approved lookup. A
 * search result can lack evidence for every requested field. */
export function assess(candidate:GrowthCompanyCandidate, filters:GrowthCompanyFilters, now:number):GrowthCompany|undefined {
  const domain = host(candidate.domain);
  if (isPrivateHost(domain) || !/^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(domain)) return;
  const pages = candidate.sources.slice(0,20).map(s=>page(s,now)).filter(p=>p!==undefined);
  if (!pages.length) return;
  const own = pages.filter(p=>p.host===domain || p.host.endsWith('.'+domain));
  const lines = own.flatMap(p=>p.lines);
  const supplied = plain(candidate.name);
  const name = supplied && supplied.length<=100 && !contact(supplied) ? supplied : undefined;
  const reasons:string[] = [];
  const evidence:GrowthCompanyEvidence[] = [];
  const company:GrowthCompany = { id:randomUUID(), name:name??domain, domain, fit:'unknown', reasons, evidence };
  const identity = name && lines.find(l=>mentions(l.value,name));
  evidence.push({field:'identity', ...(identity || lines[0] || pages[0].lines[0])});
  const agrees = name && sameName(name,domain);
  if (!own.length || agrees===false) {
    company.fit = 'mismatch';
    reasons.push(!own.length ? 'The source is on a different website. Check the company address.'
      : 'The company name and website address differ. Check the identity before using these details.');
    return company;
  }
  if (!identity || !agrees) {
    reasons.push('The result does not clearly tie a company name to this website.');
    return company;
  }
  company.fit = 'match';
  reasons.push('The name and address in Apollo agree. This alone cannot establish ownership.');

  // Prefer a second page. Two different statements in the same listing
  // may both matter, but are never independent confirmation.
  function cite(field:GrowthCompanyEvidence['field'], rows:Passage[]) {
    const first = rows[0];
    if (!first) return;
    evidence.push({field,...first});
    const different = rows.filter(row=>row.value!==first.value);
    const other = different.find(row=>row.url!==first.url) ?? different[0];
    if (other) evidence.push({field,...other});
  }
  const descriptions = lines.filter(l=>l!==identity && l.value!==name);
  const missing = (reason:string) => {
    if (company.fit!=='mismatch') company.fit = 'unknown';
    reasons.push(reason);
  };
  const labels = {industry:'Industry',location:'Headquarters',technology:'Technology'};
  for (const field of ['industry','location','technology'] as const) {
    const term = filters[field];
    if (!term) continue;
    const contrary:Passage[] = [];
    const hits = own.flatMap(({source,stamp})=>{
      const values = field==='technology' ? source.technologies?.slice(0,100)??[] : [source[field]];
      return values.map(plain).flatMap(value=>{
        if (!value || value.length>220 || contact(value)) return [];
        const match = field==='location' ? locationFit(value,term)
          : field==='technology' ? words(value).join(' ')===words(term).join(' ') : mentions(value,term);
        const row = {...stamp,value:labels[field]+' · '+value};
        if (field==='location' && match===false) contrary.push(row);
        return match ? [{fact:value,row}] : [];
      });
    });
    for (const row of descriptions) {
      const fact = stated(row.value,field,term);
      if (fact) hits.push({fact,row});
    }
    if (contrary.length) {
      evidence.push({field,...contrary[0]});
      if (hits.length) {
        evidence.push({field,...hits[0].row});
        missing('The locations disagree. Check the headquarters.');
      } else {
        company.fit = 'mismatch';
        reasons.push('Apollo lists headquarters in another country.');
      }
    } else if (hits.length) {
      company[field] = hits[0].fact;
      cite(field,hits.map(hit=>hit.row));
    } else missing('The result does not establish the requested '+field+'.');
  }
  if (company.industry || company.location) reasons.push(company.industry && company.location
    ? 'The reported industry and headquarters match.'
    : company.industry ? 'The reported industry matches.' : 'The reported location matches.');
  if (company.technology) {
    const implementsTool = evidence.some(e=>e.field==='technology' && /\b(we implement|our (team|agency) implements)\b/i.test(e.value));
    reasons.push(implementsTool ? 'The description specifically mentions implementation.'
      : 'The listing mentions this technology. Check whether the company implements it for customers.');
  }
  if (filters.minEmployees!==undefined || filters.maxEmployees!==undefined) {
    const low = filters.minEmployees??0, high = filters.maxEmployees??Infinity;
    const sizes = own.flatMap(({source:{employees:n},stamp})=>typeof n==='number' && Number.isSafeInteger(n) && n>0 && n<=100_000_000
      ? [{line:{...stamp,value:'Apollo estimate · '+n+' employees'},low:n,high:n}] : []);
    sizes.push(...descriptions.flatMap(line=>{
      const range = headcount(line.value);
      return range ? [{line,low:range[0],high:range[1]}] : [];
    }));
    const lowest = sizes.toSorted((a,b)=>a.high-b.high)[0];
    const highest = sizes.toSorted((a,b)=>b.low-a.low)[0];
    if (lowest && highest && lowest.high<highest.low) {
      evidence.push({field:'employees',...lowest.line},{field:'employees',...highest.line});
      missing('The staff counts disagree. Check the sources.');
    } else if (!sizes.length) {
      missing('The result gives no clear staff count.');
    } else {
      sizes.sort((a,b)=>(a.high-a.low)-(b.high-b.low));
      cite('employees',sizes.map(s=>s.line));
      const exact = sizes.find(s=>s.low===s.high);
      if (exact) company.employees = exact.low;
      if (sizes.some(s=>s.high<low || s.low>high)) {
        company.fit = 'mismatch';
        reasons.push('The staff count is outside the requested range.');
      } else if (!sizes.some(s=>s.low>=low && s.high<=high)) {
        missing('Only part of the reported staff range fits.');
      } else reasons.push('The reported staff count fits the requested range.');
    }
  }

  const topics = [filters.technology,filters.industry].filter(t=>t!==undefined);
  const signals = descriptions.flatMap(line=>{
    const at = signalDate(line,now,topics);
    return at===undefined ? [] : [{at,line}];
  });
  cite('signal',signals.sort((a,b)=>b.at-a.at).map(s=>s.line));
  return company;
}
