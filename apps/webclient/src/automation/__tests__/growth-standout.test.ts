import {describe, expect, it} from 'vitest';
import type {GrowthStandoutView, GrowthView} from '@recued/contracts';
import {priorCounts, render} from '../growth-standout.js';

const post:GrowthStandoutView['posts'][number]={
  id:'bread',url:'https://magazine.example.org/loaf',publisher:'<oven>',metric:'likes',ageHours:24,
  count:40,median:8,prior:[8,9,8,4,200],lower:4,tied:0,lesson:'Try a <picture> of the loaf',
};
const view=(item=post)=>({daily:{standoutView:{posts:[item]}}} as GrowthView);

describe('Manual post comparison',()=>{
  it('reads pasted counts in order, including genuine ties and zero',()=>{
    expect(priorCounts(' 8,9,8,\n0, 12 ')).toEqual([8,9,8,0,12]);
    expect(priorCounts('8\t9 8\r\n0 1200')).toEqual([8,9,8,0,1200]);
  });
  it('asks for clarification on mixed labels, holes, abbreviations or ambiguous grouped numbers',()=>{
    for(const raw of ['1 2 3 4','1,2,,3,4,5','8 9 ? 10 11 12','3 4 5 6 7K','8 9 10 11 1,200',
      '8 9 10 11 -1','1 2 3 4 2e6','1 2 3 4 5 likes','4 5 6 7 8 @other','0 1 2 3 4.2'])
      expect(()=>priorCounts(raw),raw).toThrow();
  });
  it('shows the sample, metric, age and observed comparison without rendering private text as markup',()=>{
    const page=render(view(),'');
    expect(page).toContain('40 likes at about 24 hours');
    expect(page).toContain('Median of 5 earlier posts · 8');
    expect(page).toContain('5× the median');
    expect(page).toContain('Higher than 4 of 5');
    expect(page).toContain('&lt;oven&gt;');
    expect(page).not.toContain('<picture>');
    expect(render(view(),'bread')).toContain('Try a &lt;picture&gt;');
    expect(render({daily:{}} as GrowthView,'')).toBe('');
  });
  it('shows actual differences and ties when the typical count is zero',()=>{
    const zeros={...post,count:0,median:0,prior:[0,0,0,0,0],tied:5,lower:0};
    const page=render(view(zeros),'');
    expect(page).toContain('Matches the median');
    expect(page).toContain('Tied with 5');
    expect(page).not.toMatch(/×|NaN|Infinity/);
    const above=render(view({...zeros,count:3,lower:5,tied:0}),'');
    expect(above).toContain('3 above the median');
    expect(above).not.toMatch(/×|NaN|Infinity/);
    expect(render(view({...post,count:0,lower:0}),'')).toContain('8 below the median');
  });
});
