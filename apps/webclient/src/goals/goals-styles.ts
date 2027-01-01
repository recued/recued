/** Styles for goals (`goals-view.ts`), beside the Automation page's own. The page draws every link as a control
 *  (`[data-recued-automation-route] a`): a goal's words are a name and a link in a sentence is a word of it, so both are
 *  set back to text here. On a phone the name keeps the app's touch height, in the room around it. */
export const GOALS_STYLES = `
.goals { display: grid; gap: 8px; min-width: 0; margin: 0 0 20px; }
.goals[hidden] { display: none; }
.goals-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.goals-head h2 { margin: 0; font-size: 15px; font-weight: 650; }
.goals :is(p, h2), .goal-page :is(p, h3) { margin: 0; overflow-wrap: anywhere; }
.goals-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; min-width: 0; }
.goals-list > li { display: grid; gap: 6px; min-width: 0; padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
.goals-list.goal-ideas > li { display: flex; align-items: center; justify-content: space-between; gap: 8px 14px; flex-wrap: wrap; }
.goal-ideas li > div { min-width: 0; flex: 1 1 15rem; overflow-wrap: anywhere; font-size: 14px; }
.goals .goal-ideas p { color: var(--muted); font-size: 13px; margin-top: 4px; }
.goal-examples { display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; }
[data-recued-automation-route] .goals > .automation-section-hint { margin: 0; }
.goal-line-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; min-width: 0; }
[data-recued-automation-route] .goal-line-head > a.goal-line-words {
  min-width: 0; min-height: 0; display: inline; flex: 1 1 12rem; font-size: 15px; font-weight: 600; color: var(--fg); overflow-wrap: anywhere;
}
[data-recued-automation-route] .goal-line-head > a.goal-line-words:hover { color: var(--accent); background: none; }
[data-recued-automation-route] :is(.goals, .goal-page) :is(p, .goal-lines span) > a { display: inline; min-height: 0; padding: 0; font-size: inherit; }
.goals-list > li > p { color: var(--muted); font-size: 13px; line-height: 1.5; }
.goals-list > li > p:is(.goal-line-waits, .goal-problem) { color: var(--fg); }
.goals-list > li > p.goal-line-waits { border-inline-start: 2px solid var(--accent); padding-inline-start: 8px; }
.goal-state { flex: none; margin: 0; font-size: 12px; font-weight: 600; color: var(--muted); }
.goal-state[data-tone="late"], .goal-problem::before { color: var(--danger); }
.goal-state[data-tone="good"] { color: var(--accent); }
.goal-bar { position: relative; display: block; block-size: 6px; border-radius: 3px; background: var(--border); }
.goal-bar > span { position: absolute; inset-block: 0; inset-inline-start: 0; border-radius: 3px; background: var(--accent); }
.goal-bar > i { position: absolute; inset-block: -3px; inline-size: 2px; margin-inline-start: -1px; background: var(--fg); }
.goals-ended > summary { font-size: 13px; color: var(--muted); cursor: pointer; padding-block: 6px; }
.goals-problem { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--danger); font-size: 13px; }
.goal-page, .goal-body, .goal-part { display: grid; gap: 20px; min-width: 0; }
.goal-page { padding-block: 8px; }
.goal-part { gap: 10px; }
:is(.goal-body, .goal-part)[hidden] { display: none; }
.goal-part h3 { font-size: 14px; font-weight: 650; }
.goal-part h3, [data-goal-heading] { justify-self: start; }
.goal-part h3:focus-visible, [data-goal-heading]:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
[data-recued-automation-route] .goal-page [data-goal-heading] { margin: 0; font-size: 22px; letter-spacing: -.02em; line-height: 1.25; }
.goal-where { font-size: 15px; line-height: 1.5; max-width: 46rem; }
.goal-actions, .goal-confirm, .goal-choice { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.goal-confirm > p { flex: 1 1 100%; }
.goal-ask > form { display: grid; gap: 10px; justify-items: start; padding: 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-sunk); }
.goal-ask > form[data-due] { border-color: var(--accent); }
.goal-again { display: grid; gap: 4px; justify-items: start; min-inline-size: 0; margin: 0; padding: 0; border: 0; }
.goal-again > legend { padding: 0; margin-block-end: 4px; }
.goal-tell > form { display: grid; gap: 8px; justify-items: start; max-width: 46rem; }
.goal-tell .goal-field { inline-size: 100%; }
.goal-tell .goal-field > strong { font-size: 14px; font-weight: 650; }
.goal-tell .goal-actions > span { color: var(--muted); font-size: 13px; }
.goal-chart { margin: 0; display: grid; gap: 4px; min-width: 0; }
.goal-chart-plot { position: relative; block-size: 180px; border-block: 1px solid var(--border); }
.goal-chart-plot > svg { display: block; inline-size: 100%; block-size: 100%; overflow: visible; }
.goal-chart-plot :is(line, polyline, path) { fill: none; vector-effect: non-scaling-stroke; stroke-linecap: round; stroke-linejoin: round; }
.goal-chart-target { stroke: var(--fg-muted); stroke-width: 1.5; stroke-dasharray: 5 5; }
.goal-chart-pace { stroke: var(--fg-muted); stroke-width: 1.5; stroke-dasharray: 1 5; }
.goal-chart-line { stroke: var(--accent); stroke-width: 2.5; }
.goal-chart-dot { stroke: var(--accent); stroke-width: 7; }
.goal-chart-dot--now { stroke-width: 11; }
.goal-chart-label { position: absolute; font-size: 12px; font-weight: 600; line-height: 1.4; white-space: nowrap; font-variant-numeric: tabular-nums;
  text-shadow: 0 0 2px var(--surface), 0 0 2px var(--surface), 0 0 3px var(--surface), 0 0 4px var(--surface), 0 0 5px var(--surface); }
.goal-chart-label--above { transform: translateY(calc(-100% - 7px)); }
.goal-chart-label--below { transform: translateY(7px); }
.goal-chart-label--target { inset-inline-end: 0; font-weight: 400; color: var(--muted); }
.goal-chart-days { display: flex; justify-content: space-between; gap: 8px; color: var(--muted); font-size: 12px; }
.goal-part h4 { margin: 8px 0 0; font-size: 13px; font-weight: 600; }
.goal-tasks { display: grid; gap: 4px; margin: 0; padding-inline-start: 18px; font-size: 14px; overflow-wrap: anywhere; }
.goal-tasks small { display: block; font-size: 13px; }
[data-recued-automation-route] :is(.goal-tasks > li, .goal-tasks small, .goal-tick > small) > a { display: inline; min-height: 0; padding: 0; font-size: inherit; }
[data-recued-automation-route] .goal-tasks small > a { display: inline-block; padding-block: 4px; }
.goals-list > li > .goal-confirm { margin-block-start: 6px; }
.goal-results summary { overflow-wrap: anywhere; }
.goal-results summary > small, .goal-lines small { color: var(--muted); font-size: 12px; font-weight: 400; }
.goal-lines small { display: block; }
.goal-results details[open] > summary { margin-block-end: 8px; }
.goal-result-text { min-width: 0; font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.goal-result-text > :first-child { margin-block-start: 0; }
.goal-result-text :is(h1, h2, h3, h4, h5, h6) { margin: 14px 0 4px; font-size: 14px; font-weight: 650; }
.goal-result-text p { margin-block: 8px; }
.goal-result-text :is(pre, table) { display: block; max-inline-size: 100%; overflow-x: auto; border-collapse: collapse; }
.goal-result-text :is(th, td) { padding: 4px 10px 4px 0; border-block-end: 1px solid var(--border); text-align: start; vertical-align: top; }
[data-recued-automation-route] .goal-result-text a { display: inline; min-height: 0; padding: 0; font-size: inherit; }
.goal-results details > :is(.goal-actions, .goal-confirm) { margin-block-start: 10px; }
.goal-results details > .goal-actions > span { color: var(--muted); font-size: 13px; }
.goal-waits .goals-list > li { padding: 0; border: 0; background: none; }
.goal-wait-from { color: var(--muted); font-size: 12px; }
.goal-lines { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
.goal-lines > li { display: grid; grid-template-columns: 9.5rem minmax(0, 1fr); gap: 2px 12px; padding-block: 8px; border-block-start: 1px solid var(--border); font-size: 13px; line-height: 1.5; }
.goal-lines > li > time { color: var(--muted); font-variant-numeric: tabular-nums; }
.goal-lines > li > span { overflow-wrap: anywhere; }
.goal-lines + button { justify-self: start; }
.goals-list details > summary { cursor: pointer; font-size: 13px; padding-block: 6px; }
.goal-form { display: grid; gap: 18px; min-width: 0; max-width: 44rem; }
.goal-form fieldset { display: grid; gap: 12px; min-width: 0; margin: 0; padding: 0; border: 0; }
.goal-form legend { padding: 0; margin-block-end: 8px; font-size: 14px; font-weight: 650; }
.goal-field { display: grid; gap: 4px; min-width: 0; font-size: 13px; }
.goal-field[hidden] { display: none; }
.goal-page :is(.goal-field > :is(input, select)) { box-sizing: border-box; inline-size: 100%; min-block-size: var(--wc-control-h, 40px); padding-inline: 10px;
  border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--fg); font: inherit; font-size: 14px; }
.goal-page .goal-field > textarea { box-sizing: border-box; inline-size: 100%; padding: 8px 10px; resize: vertical;
  border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--fg); font: inherit; font-size: 14px; line-height: 1.5; }
.goal-page :is(input, select, textarea, summary, button):focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.goal-form small { color: var(--muted); font-size: 12px; }
.goal-form fieldset.goal-target { grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); align-items: end; }
.goal-form .goal-target > legend { grid-column: 1 / -1; }
.goal-form fieldset.goal-choice { display: flex; }
.goal-form fieldset.goal-choice > legend { font-size: 13px; font-weight: 400; margin-block-end: 4px; }
.goal-tick { display: inline-flex; align-items: center; gap: 8px; min-block-size: 32px; font-size: 13px; }
.goal-tick > input { flex: none; inline-size: 16px; block-size: 16px; margin: 0; }
.goal-try, .goal-add { display: flex; flex-wrap: wrap; align-items: end; gap: 8px 12px; }
.goal-try { align-items: center; font-size: 13px; }
.goal-add > .goal-field { flex: 1 1 14rem; }
.goal-chosen { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.goal-chosen > li { display: grid; gap: 8px; padding: 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
.goal-chosen-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
.goal-chosen-head > strong { flex: 1 1 auto; min-width: 0; font-size: 14px; overflow-wrap: anywhere; }
.goal-off { color: var(--muted); font-size: 12px; }
.goal-mail-when { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); align-items: start; }
.goal-wakes > button, .goal-wakes li > button { justify-self: start; }
.goal-form fieldset.goal-choice > :is(small, details, .goal-actions) { flex: 1 1 100%; }
.goal-form details > summary { cursor: pointer; font-size: 13px; padding-block: 6px; }
.goal-quota { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); align-items: start; }
.goal-model-info { font-size: 13px; line-height: 1.55; color: var(--muted); overflow-wrap: anywhere; }
.goal-model-info[hidden] { display: none; }
.goal-model-info strong { color: var(--fg); }
.goal-model-info strong[data-ready="false"] { color: var(--danger); }
[data-recued-automation-route] .goal-model-info a { display: inline; min-height: 0; padding: 0; font-size: inherit; }
@media (max-width: 640px) {
  .goal-line-head { align-items: center; margin-block: -8px; }
  [data-recued-automation-route] .goal-line-head > a.goal-line-words { box-sizing: border-box; display: flex; align-items: center; justify-content: flex-start; padding-block: 8px; }
}
@media (max-width: 560px) {
  .goal-lines > li { grid-template-columns: minmax(0, 1fr); }
  .goal-form fieldset.goal-target { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .goal-form .goal-target > .goal-field:last-child { grid-column: 1 / -1; }
}
`;
