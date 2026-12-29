import {
  growthStandoutLimits as limits, growthStandoutMetrics as metrics, type GrowthStandoutChange,
  type GrowthStandoutInput, type GrowthStandoutView, type GrowthView,
} from '@recued/contracts';
import {e} from '@recued/ui-shared';
import {button} from './growth-setup.js';
import {external} from './growth-daily.js';

type Post=GrowthStandoutView['posts'][number];
const number=(n:number)=>n.toLocaleString('en-US',{maximumFractionDigits:2});

function summary(post:Post) {
  const {count,median,lower,tied,ageHours,prior}=post;
  const delta=count-median;
  const difference=delta===0?'Matches the median':
    number(Math.abs(delta))+(delta>0?' above':' below')+' the median';
  const multiple=median===0?'No multiple for a zero median.':
    delta>0 && count/median>=1.01?(count%median===0?'':'About ')+number(count/median)+'× the median':'';
  return `<section>
    <div class="growth-between"><h3>${e(post.publisher)}</h3>${external(post.url,'Open public post')}</div>
    <div class="growth-note">
      <strong>${number(count)} ${metrics[post.metric].toLowerCase()} at about ${number(ageHours)} ${ageHours===1?'hour':'hours'}</strong>
      <p>Median of ${prior.length} earlier posts · ${number(median)}<br>${difference}${multiple?' · '+multiple:''}</p>
      <small>Higher than ${lower} of ${prior.length}${tied?' · Tied with '+tied:''}</small>
    </div>
    ${post.lesson?`<p class="growth-pre" dir="auto">${e(post.lesson)}</p>`:''}
    <details><summary>Earlier counts</summary><p>${prior.join(' · ')}</p></details>
    <div class="growth-row">${button('standout/'+post.id,'Edit comparison')}</div>
  </section>`;
}

function editor(post?:Post) {
  return `<section>
    <h3>${post?'Edit comparison':'Compare a public post'}</h3>
    <label>Public post link<input name="post-url" type="url" maxlength="500" autocomplete="off" placeholder="https://…" value="${e(post?.url??'')}"></label>
    <label>Publisher or @handle · optional for X links<input name="post-publisher" maxlength="80" value="${e(post?.publisher??'')}"></label>
    <div class="growth-columns">
      <label>Count to compare<select name="post-metric">
        <option value="">Choose a metric</option>
        ${Object.entries(metrics).map(([key,label])=>`<option value="${key}"${post?.metric===key?' selected':''}>${label}</option>`).join('')}
      </select></label>
      <label>Age in hours for all posts<input name="post-hours" inputmode="numeric" placeholder="24" value="${post?.ageHours??''}"></label>
    </div>
    <label>Count on this post<input name="post-count" inputmode="numeric" placeholder="40" value="${post?.count??''}"></label>
    <label>Counts on ${limits.min}–${limits.max} earlier posts<textarea name="post-prior" rows="2" placeholder="8 9 8 4 12">${post?.prior.join(' ')??''}</textarea></label>
    <small>Use the previous comparable posts, including quiet ones. Paste whole numbers separated by spaces, commas or new lines.
      Enter 0 only for a visible zero. Leave out posts with unknown counts.</small>
    <label class="growth-toggle"><input type="checkbox" name="post-comparable">
      I counted each earlier post once, from this publisher on the same site, using the same metric at about the same age.</label>
    <label>What stood out about the question or format? · optional<textarea name="post-lesson" rows="2" maxlength="${limits.lesson}">${e(post?.lesson??'')}</textarea></label>
    <div class="growth-row">${button('save-standout/save',post?'Save changes':'Save comparison',true)}
      ${post?button('standout','Cancel')+button('save-standout/remove','Remove comparison'):''}</div>
  </section>`;
}

export function render(v:GrowthView,selected:string):string {
  const posts=v.daily?.standoutView?.posts;
  if (!posts) return '';
  const intro=`<div class="growth-note"><h3>Compare posts</h3>
    <p>Compare a post with the median of earlier posts from the same publisher. Recued uses only your counts.
    It won’t open links, send examples to AI or change your rankings.</p></div>`;
  if (selected) {
    const item=posts.find(p=>p.id===selected);
    return intro+(item?editor(item):button('standout','Back to comparisons'));
  }
  if (!posts.length) return intro+editor();
  return intro+(posts.length<limits.posts?`<details><summary>Compare another post</summary>${editor()}</details>`:
    '<p>Remove a comparison to make room for another post.</p>')+posts.map(summary).join('');
}

function whole(raw:string,label:string,max:number,min=0) {
  const n=Number(raw);
  if (!/^\d+$/.test(raw) || n<min || n>max) throw new Error('Enter '+label+' as a whole number from '+min+' to '+number(max)+'.');
  return n;
}

export function priorCounts(raw:string):number[] {
  // A pasted “1,200” could be one post or two. Ask, never guess.
  if (/\b\d{1,3},\d{3}\b/.test(raw)) throw new Error('Check the commas. Use 1200 for one count or 1 200 for two.');
  const counts=raw.trim().split(/\s*,\s*|[ \t]*\r?\n[ \t]*|[ \t]+/);
  if (counts.length<limits.min || counts.length>limits.max)
    throw new Error(`Enter counts for ${limits.min} to ${limits.max} distinct earlier posts.`);
  return counts.map(value=>whole(value,'each earlier count',limits.count));
}

export function read(action:string,root:HTMLElement,v:GrowthView,selected:string):GrowthStandoutChange|undefined {
  const view=v.daily?.standoutView;
  if (!view || (selected && !view.posts.some(post=>post.id===selected))) throw new Error('Reload this campaign before continuing.');
  if (action==='remove' && selected) return root.ownerDocument.defaultView?.confirm('Remove this comparison and its private note?')
    ? {kind:'remove',id:selected}:undefined;
  if (action!=='save') throw new Error('Choose a comparison to save.');
  const value=(name:string)=>root.querySelector<HTMLInputElement>('[name="post-'+name+'"]')!.value.trim();
  const metric=value('metric');
  if (!Object.hasOwn(metrics,metric)) throw new Error('Choose a metric to compare.');
  const input:GrowthStandoutInput={
    url:value('url'),publisher:value('publisher'),metric:metric as GrowthStandoutInput['metric'],
    ageHours:whole(value('hours'),'the age in hours',limits.ageHours,1),
    count:whole(value('count'),'the post count',limits.count),prior:priorCounts(value('prior')),lesson:value('lesson'),
  };
  if (!root.querySelector('[name="post-comparable"]:checked'))
    throw new Error('Confirm that the earlier posts are distinct and comparable.');
  return {kind:'save',...(selected && {id:selected}),input,comparable:true};
}
