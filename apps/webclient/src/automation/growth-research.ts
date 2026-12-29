import {
  quoteLimit, researchLabels, researchLimit, type GrowthResearchChange, type GrowthView,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { external, sampleWords } from './growth-daily.js';
import { button, when } from './growth-setup.js';

export function render(v:GrowthView,selected:string) {
  const d=v.daily, rows=d?.researchView, p=v.profile;
  if(!rows || !p) return '';
  const heading='<h3>Audience research</h3>';
  const saved=rows.find(r=>r.id===selected);
  const source=d?.problems?.some(g=>g.cases.includes(selected)) && v.can_read
    ? v.cases.find(c=>c.id===selected) : undefined;
  if(!source && !saved) return heading+`
    <p>Use the words people chose to plan a future article. Your labels and notes stay in this campaign, outside AI requests and drafts.</p>
    <div class="growth-row">${button('review','Back to review')}<small>${rows.length} / ${researchLimit} saved</small></div>
    ${rows.length===0?'<p>Choose Save wording under Questions that keep coming up when two or more sources raise a similar question.</p>':''}
    ${rows.map(r=>`<section>
      <strong>${e(researchLabels[r.category])}</strong><p>“${e(r.quote)}”</p>
      <small>${external(r.url,r.title)} · found ${e(when(r.found,p.zone))}</small>
      ${r.note?`<p class="growth-pre">Private note · ${e(r.note)}</p>`:''}
      ${button('research/'+r.id,'Edit wording')}</section>`).join('')}`;
  const evidence=source??saved!;
  return heading+`<section>
    ${external(evidence.url,evidence.title)}
    ${source ? (source.excerpt?`<p>${e(source.excerpt)}</p>`:'') :
      '<p>This question has left the current group. You can still change the label or note, or remove it.</p>'}
    <label>Exact words from the title or excerpt
      <textarea name="research-quote" rows="3" maxlength="${quoteLimit}" ${source?'':'readonly'}>${e(saved?.quote??sampleWords(source!))}</textarea>
    </label>
    <label>What do these words describe?
      <select name="research-category"><option value="">Choose a label</option>
        ${Object.entries(researchLabels).map(([key,label])=>`<option value="${key}" ${saved?.category===key?'selected':''}>${e(label)}</option>`).join('')}
      </select>
    </label>
    <label>Private note for future content (optional)
      <textarea name="research-note" rows="3" maxlength="350">${e(saved?.note??'')}</textarea></label>
    <small>The label and note stay out of drafts and AI requests. Saving gives no permission to quote a person publicly.</small>
    <div class="growth-row">
      ${saved?button('save-research/correct','Save correction',true):button('save-research/save','Save wording',true)}
      ${button(saved?'research':'review','Cancel')}
      ${saved?button('save-research/remove','Remove wording'):''}
    </div>
  </section>`;
}

export function read(action:string,root:HTMLElement,v:GrowthView,id:string):GrowthResearchChange|undefined {
  if(!v.daily?.researchView || !id) return;
  if(action==='remove') {
    if(root.ownerDocument.defaultView?.confirm('Remove these saved words and your private note?'))
      return {kind:'remove',id};
    return;
  }
  if(action!=='save' && action!=='correct') return;
  const value=(name:string)=>root.querySelector<HTMLSelectElement|HTMLTextAreaElement>('[name=research-'+name+']')!.value.trim();
  const category=value('category'), quote=value('quote'), note=value('note');
  if(category!=='problem' && category!=='workaround' && category!=='objection') throw Error('Choose what these words describe.');
  return {kind:action,id,quote,category,...(note&&{note})};
}
