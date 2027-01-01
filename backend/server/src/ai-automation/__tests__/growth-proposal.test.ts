import { randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import { beforeEach, expect, it, vi } from 'vitest';
import { publicFetch, type PublicFetchResult } from '../../http-toolkit/public-fetch.js';
import { createGrowth } from '../growth.js';
import { propose } from '../growth-proposal.js';

vi.mock('../../http-toolkit/public-fetch.js', async original => ({
  ...await original<typeof import('../../http-toolkit/public-fetch.js')>(), publicFetch:vi.fn(),
}));
const get=vi.mocked(publicFetch);
const description=(description:string)=>propose({kind:'description',description},vi.fn());
const website='https://supplier.example/about';
const fromPage={kind:'website',website} as const;
const reply=(html:string, partial:Partial<PublicFetchResult>={}):PublicFetchResult=>({
  url:website,status:200,status_text:'OK',headers:{'content-type':'text/html; charset=utf-8'},
  body:Buffer.from(html),truncated:false,redirects:[],...partial,
});
beforeEach(()=>{get.mockReset();});

it('offers distinct hypotheses without inferring company size, geography, competitors or buying intent',async()=>{
  const line='We help agencies manage approvals for CRM updates.';
  const view=await description(line+' Works with HubSpot and Salesforce. Visit https://supplier.example');
  const [agency,admin]=view.audiences;
  expect(view.evidence).toContain(line);
  expect(agency.audience).toMatch(/agencies/i);
  expect(admin.audience).toMatch(/administrator/i);
  expect(agency.problem).not.toEqual(admin.problem);
  expect(agency.topics).not.toEqual(admin.topics);
  expect(agency.exclusions.length).toBeGreaterThan(0);
  expect(view.competitors).toEqual([]);
  expect(JSON.stringify(view.audiences)).not.toMatch(/HubSpot|10.50|US\b/);
  expect(view.uncertainties.join(' ')).toMatch(/buying intent/);
  expect(get).not.toHaveBeenCalled();
});

it('uses the actual work and quotes explicit comparisons, leaving integrations and negated names out',async()=>{
  const view=await description('We help independent hotels track linen deliveries. An alternative to Blue Box and Parcel. Not an alternative to Green. Integrates with Suite.');
  expect(view.audiences[0]).toMatchObject({audience:'independent hotels',problem:'linen deliveries'});
  expect(view.audiences[1].audience).toMatch(/hotels/i);
  expect(view.competitors).toEqual(['Blue Box','Parcel']);
  expect(view.evidence).toContain('An alternative to Blue Box and Parcel.');
  expect(get).not.toHaveBeenCalled();
});

it('reads only the requested page, strips scripts and link targets, and reports incomplete evidence',async()=>{
  const guard=vi.fn();
  get.mockImplementationOnce(async url=>{
    expect(guard).toHaveBeenCalledOnce();
    return reply('<script>Competitors: Hidden</script><main><p>We help clinics book visits.</p>'
      +'<p>An alternative to <a href="https://other.example/">Clinic Suite</a>.</p></main>',{url,truncated:true});
  });
  const view=await propose(fromPage,guard);
  expect(get).toHaveBeenCalledExactlyOnceWith(website,expect.objectContaining({
    maxRedirects:0,httpsOnly:true,maxBytes:expect.any(Number),timeoutMs:expect.any(Number),
  }));
  expect(guard).toHaveBeenCalledTimes(2);
  expect(view.website).toBe(website);
  expect(view.competitors).toEqual(['Clinic Suite']);
  expect(view.uncertainties.join(' ')).toMatch(/beginning/);
  expect(JSON.stringify(view)).not.toMatch(/Hidden|other\.example/);
});

it('does not fetch on invalid addresses, surplus arguments or an ambiguous source',async()=>{
  for(const address of ['http://supplier.example','https://127.0.0.1/','https://u@site.example','https://site.example:8000',
    'https://site.example/#fragment','https://site.example/?q=hello']) {
    await expect(propose({kind:'website',website:address},vi.fn())).rejects.toThrow(/public HTTPS/);
  }
  const both={...fromPage,description:'Our campaign'};
  await expect(propose(both,vi.fn())).rejects.toThrow();
  await expect(description('a'.repeat(1501))).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
});

it('checks permission before dispatch and before returning any website content',async()=>{
  const revoked=():void=>{throw new Error('permission changed');};
  await expect(propose(fromPage,revoked)).rejects.toThrow('permission changed');
  expect(get).not.toHaveBeenCalled();
  get.mockResolvedValue(reply('We help travel agencies manage reservations.'));
  await expect(propose(fromPage,vi.fn(revoked).mockImplementationOnce(()=>undefined))).rejects.toThrow('permission changed');
});

it('keeps a new campaign unsaved, supports offline setup and honors revocation during a read',async()=>{
  const db=new Database(':memory:');
  try {
    const key=randomBytes(32);
    let reads=false;
    const growth=createGrowth({db,workspace:'unsaved',key:()=>key,installed:()=>6,available:()=>true,
      reads:()=>reads,activate:()=>false,ai:()=>false,
      fetch:async()=>{throw Error('Unexpected search');},generate:async()=>{throw Error('Unexpected AI call');}});
    const preview={action:'propose',campaign:'new',revision:0} as const;
    const page={...preview,change:fromPage};
    await expect(growth.command(page)).rejects.toMatchObject({code:'forbidden'});
    const draft=await growth.command({...preview,change:{kind:'description',description:'We help hotels schedule shifts.'}});
    expect(draft.proposal?.audiences[0].problem).toBe('shift coverage');
    expect(draft).toMatchObject({campaign:'new',revision:0,campaigns:[]});
    reads=true;
    await expect(growth.command({...page,revision:1})).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
    get.mockImplementationOnce(async()=>{
      reads=false;
      return reply('We help agencies approve client updates.');
    });
    await expect(growth.command(page)).rejects.toMatchObject({code:'forbidden'});
    expect(get).toHaveBeenCalledOnce();
    const current=await growth.command({action:'get'});
    expect(current.campaigns).toEqual([]);
    expect(current.profile).toBeUndefined();
    expect(current.proposal).toBeUndefined();
  } finally { db.close(); }
});

it('fails safely for an unavailable, non-text or empty page instead of making up an audience',async()=>{
  get.mockRejectedValueOnce(Error('Internal error from a site'))
    .mockResolvedValueOnce(reply('Unavailable',{status:404}))
    .mockResolvedValueOnce(reply('Not a page',{headers:{'content-type':'application/pdf'}}))
    .mockResolvedValueOnce(reply('<script>We help bakers schedule their deliveries</script>'));
  for(let i=0;i<4;i++) await expect(propose(fromPage,vi.fn())).rejects.toThrow(/description|Describe/);
});
