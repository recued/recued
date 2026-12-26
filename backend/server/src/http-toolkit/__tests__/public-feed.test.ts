import { afterEach, expect, it, vi } from 'vitest';
import { httpGet } from '../http-actions.js';
import { feedAddress, readPublicFeed } from '../public-feed.js';
import * as network from '../public-fetch.js';

afterEach(()=>vi.restoreAllMocks());
const address='https://trade.example/atom.xml';
const response=(xml:string)=>({url:address,status:200,status_text:'OK',headers:{},redirects:[],body:Buffer.from(xml),truncated:false});

it('uses the same bounded public read for standalone and scheduled feeds and never opens items',async()=>{
  const fetch=vi.spyOn(network,'publicFetch').mockResolvedValue(response(
    '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Waste &amp; bread</title><link rel="self" href="/feed"/>'+
    '<link rel="alternate" href="/one"/><summary><![CDATA[<b>Baking</b> early]]></summary></entry>'+
    '<entry><title>Private</title><link href="https://127.0.0.1/"/></entry></feed>'));
  const items=await readPublicFeed(address);
  expect(items).toEqual([{title:'Waste & bread',url:'https://trade.example/one',excerpt:'Baking early'}]);
  expect(await httpGet({},{feed_address:address})).toMatchObject({json:items,url:address,status:200,headers:{}});
  expect(fetch).toHaveBeenCalledTimes(2);
  for(const [url,opts] of fetch.mock.calls) {
    expect(url).toBe(address);
    expect(opts).toMatchObject({maxRedirects:0,httpsOnly:true,overflow:'fail',maxBytes:512000,timeoutMs:8000});
  }
});

it('rejects redirects, oversized, malformed and entity-bearing XML without exposing partial entries',async()=>{
  for(const value of ['https://localhost/feed','http://public.example/rss','https://user:pass@paper.example/','https://a.example/rss?access_token=secret'])
    expect(()=>feedAddress(value)).toThrow();
  const fetch=vi.spyOn(network,'publicFetch');
  fetch.mockResolvedValueOnce({...response(''),status:302});
  await expect(readPublicFeed(address)).rejects.toMatchObject({reason:'unavailable'});
  fetch.mockResolvedValueOnce(response('x'.repeat(512001)));
  await expect(httpGet({},{feed_address:address})).rejects.toMatchObject({code:'TOO_LARGE'});
  for(const xml of ['<feed><entry>','<html/>','<!DOCTYPE rss [<!ENTITY t SYSTEM "file:///no">]><rss><channel/></rss>']){
    fetch.mockResolvedValueOnce(response(xml));
    await expect(readPublicFeed(address)).rejects.toMatchObject({reason:'malformed'});
  }
});
