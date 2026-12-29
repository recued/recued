import type { GrowthDaily, GrowthIdea, GrowthView, GrowthWork } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { external } from './growth-daily.js';
import { button } from './growth-setup.js';

type Claim = NonNullable<GrowthIdea['public']>;

// The proof is a reference for the owner. Keep even that link out of the post.
function proofLink(raw:string) {
  try {
    const url = new URL(raw);
    if (url.protocol==='https:' && !url.username && !url.password)
      return external(url.href,'Check your proof on '+url.hostname);
  } catch { /* Ask the owner to verify the source again. */ }
}

// The reader question, source excerpts, destination notes and any existing draft
// are private. Only the two strings the owner wrote for public use belong here.
function post(question:string,fact:string,assisted:boolean) {
  return `<article class="growth-note" aria-label="Short post">
    <strong>${e(question)}</strong>
    <p class="growth-pre">${e(fact)}</p>
    ${assisted?'<p>Try it with one example, then change one detail. Does the answer change?</p>':''}
  </article>`;
}

function film(question:string,proof:string) {
  return `<section>
    <h3>Short plan · 30 seconds</h3>
    <p>Private filming notes. Keep names, messages and addresses off screen.</p>
    <ol>
      <li><strong>Question · 0–4 s</strong><br>Open on one made-up case. Ask <q>${e(question)}</q></li>
      <li><strong>Demonstration · 4–15 s</strong><br>Show the starting point, then the one action that answers the question.</li>
      <li><strong>Result · 15–23 s</strong><br>Pause on the detail that supports your fact. ${proof} before recording.</li>
      <li><strong>Limit · 23–30 s</strong><br>Name one condition the example depends on. Leave anything you haven’t tested as a question.</li>
    </ol>
  </section>`;
}

function allowed(d:GrowthDaily,w:GrowthWork,claim:Claim) {
  const r=w.route;
  return r?.channel==='article' && r.policy==='assisted' && w.checked!==undefined && !w.closed &&
    !w.invalidated && d.holds && !d.holds[w.id] && r.proof.fact===claim.fact.fact && r.proof.url===claim.fact.url;
}

/** Opening the plan needs a fresh campaign view. Another tab may have changed the proof or rules. */
export function render(v:GrowthView,selected:string):string {
  const d=v.daily, idea=d?.ideas?.find(i=>i.id===selected);
  if (!d || !idea) return '<p>Choose a saved idea to plan a story or Short.</p>'+button('ideas','Open Ideas');
  const back=button('ideas/'+idea.id,'Back to idea');
  const claim=idea.public;
  const proof=claim && proofLink(claim.fact.url);
  if (idea.stale || !claim?.title.trim() || !claim.fact.fact.trim() || !proof)
    return '<p>Verify a current public title, fact and proof in Ideas first.</p>'+back;
  const work=d.work.filter(w=>w.idea===idea.id);
  const routes=work.filter(w=>allowed(d,w,claim));
  const human=work.some(w=>w.route?.policy==='human');
  if (human && !routes.length)
    return '<p>Human writing only. Check the proof and write your own story and script.</p>'+proof+back;
  if (!routes.length && work.some(w=>w.route?.channel==='article' && !w.closed))
    return '<p>Review the destination rules and current proof in the contribution before planning a story.</p>'+back;
  if (/@|:\/\/|\bwww\.|\b(?:mailto|tel):/i.test(claim.title+' '+claim.fact.fact))
    return '<p>Keep names, contact details and links out of the public wording. Put the source in Public proof and verify the claim again.</p>'+back;
  const question = /[?？]$/u.test(claim.title) ? claim.title : 'What does “'+claim.title+'” look like in practice?';
  return `<section>
    <h3>Short post idea</h3>
    <p>${routes.length?'Public wording for review. Use it only for the publications listed below.':'Private planning only. Confirm a destination and its writing rules before using this idea.'}</p>
    ${post(question,claim.fact.fact,!!routes.length)}
  </section>
  ${film(question,proof)}
  ${human?'<p>Write your own contribution for human-only destinations.</p>':''}
  <p>This plan leaves your drafts and coverage unchanged. It publishes nothing.</p>
  <div class="growth-row">${back}${routes.map(w=>button('work/'+w.id,'Review contribution · '+w.route!.name)).join('')}</div>`;
}
