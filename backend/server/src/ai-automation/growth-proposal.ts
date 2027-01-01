import { isPrivateHost, type GrowthProposalChange, type GrowthProposalView, type GrowthProposedAudience } from '@recued/contracts';
import { feedAddress } from '../http-toolkit/public-feed.js';
import { publicFetch } from '../http-toolkit/public-fetch.js';
import { readableText } from '../http-toolkit/readable-text.js';
import { invalid, text } from './growth-sources.js';
import { fields } from './resolve-request.js';

// This is the only lookup. No links, redirects, subresources, provider or model calls.
async function page(input: string, guard: () => void) {
  let website: string;
  try {
    website = feedAddress(input);
    const url = new URL(website);
    if (isPrivateHost(url.hostname) || url.port || /[?\u0000-\u001f\u007f]/.test(input)) throw Error();
  } catch {
    return invalid('Use a public HTTPS page without sign-in details, a custom port, a query or a fragment.');
  }
  guard();
  const response = await publicFetch(website, {
    httpsOnly:true, maxRedirects:0, maxBytes:256_000, overflow:'truncate', timeoutMs:8_000,
    accept:'text/html, text/plain',
  }).catch(() => undefined);
  guard();
  if (response?.status !== 200)
    return invalid('Could not read this public page. Use its final HTTPS address or enter a description.');
  const type = response.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'text/html' && type !== 'text/plain')
    return invalid('Choose a web page or plain text, or enter a description.');
  const body = response.body.toString('utf8');
  const content = type === 'text/html' ? readableText(body, website).text : body;
  return { website, content, truncated:response.truncated };
}

// Only quote visible text. Neither a link target nor an email is a search suggestion.
function passages(content: string) {
  return content.slice(0, 12_000)
    .replace(/\]\(https?:\/\/[^\s)]*\)/gi, ']')
    .replace(/https?:\/\/\S+|[^\s@]{1,80}@[^\s@]+|\[image:[^\]\n]*\]/gi, ' ')
    .replace(/[\p{Cf}\x00-\x08\x0b\x0c\x0e-\x1f\x7f\[\]<>]/gu, '')
    .split(/[\r\n]+|(?<=[.!?])\s+/u)
    .map(s => s.replace(/^[-#* ]+/, '').replace(/\s+/g, ' ').trim().slice(0, 240))
    .filter(s => /\p{L}/u.test(s) && !/\b(cookie policy|privacy policy|accept all|sign in|skip to content|enable javascript|access denied|page not found)\b/i.test(s));
}

const relation = /\b(?:alternatives? to|competes? with|competitors?(?: include| are| is|:))\s+/i;
function rivals(lines: string[]) {
  const names = new Set<string>();
  const evidence = new Set<string>();
  for (const line of lines) {
    if (!relation.test(line) || /\b(not|never|no|isn't|aren't|without|might|could)\b|\?/i.test(line)) continue;
    const list = line.split(relation)[1]!.split(/\s+(?:for|to|that|with)\s/i)[0]!.replace(/[.!]$/, '');
    for (const part of list.split(/\s*(?:,|&|\band\b|\bor\b)\s*/i)) {
      const name = part.trim();
      // A product mentioned alongside an integration is not enough.
      if (!/^\p{Lu}[\p{L}\p{N}-]+(?: \p{Lu}[\p{L}\p{N}-]+){0,3}$/u.test(name) || name.length > 64) continue;
      names.add(name);
      evidence.add(line);
      if (names.size === 2) break;
    }
    if (names.size === 2) break;
  }
  return { competitors:[...names], evidence:[...evidence] };
}

const target = /\b(?:helps?|enables?|lets?)\s+(.+?)\s+(?:to\s+)?(?:manage|track|save|automate|run|sell|plan|keep|schedule|build|avoid|reduce|find|handle|review|coordinate|send|create|approve|organize|collect|get|book|grow|cut|improve|prepare|share|monitor|protect|deliver|simplify|prevent|compare|process|use)\b/i;
const forWhom = /\b(?:for|serving|selling to)\s+(.+?)(?=\s+(?:that|who|with|to|using|in)\b|[,.!?;:|]|$)/i;
const crm = /\b(CRM|HubSpot|Salesforce|Pipedrive)\b/i;
const approval = /\b(approv(?:e|es|ing|als?)|sign[ -]?offs?)\b/i;
const choice = (audience:string, question:string, problem:string, topics:string[], exclusion:string):GrowthProposedAudience =>
  ({ audience, question, problem, topics, exclusions:['job opening', exclusion] });

/** Two hypotheses from the same passage. Search terms and exclusions are suggestions,
 * never treated as facts about the business or a prospect. */
function suggestions(line: string): GrowthProposalView['audiences'] {
  const start = target.exec(line);
  const who = (start?.[1] ?? forWhom.exec(line)?.[1])?.trim();
  const group = who && who.length <= 70 && /^[\p{L}\p{N} &’'–-]+$/u.test(who) && !/^(you|us|them|me)$/i.test(who) ? who : undefined;
  if (crm.test(line) && approval.test(line)) {
    const system = line.match(/\b(HubSpot|Salesforce|Pipedrive)\b/i)?.[0] ?? 'CRM';
    return [
      choice(group && !crm.test(group) ? group + ' handling client changes in ' + system : system + ' implementation partners',
        'Do updates stall while the client reviews them?', system + ' approvals', ['client sign-off',system + ' updates'], 'certification course'),
      choice('In-house ' + system + ' administrators', 'Can the team tell who approved a change?',
        system + ' permissions', ['approval workflow','change history'], 'exam prep'),
    ];
  }

  // Prefer the work described over a brand, preamble or repeated navigation.
  const work = start ? line.slice(start.index + start[0].length) : line.split(forWhom)[0]!;
  if (/\b(shifts?|rotas?|staff schedules?)\b/i.test(work)) {
    return [
      choice(group ? 'Shift managers at ' + group : 'Shift managers', 'Who fills gaps after a last-minute swap?',
        'shift coverage', ['shift swaps','staff scheduling'], 'job fair'),
      choice(group ? 'Payroll teams at ' + group : 'Payroll teams', 'Do changed hours reach payroll on time?',
        'overtime errors', ['time tracking','timesheet corrections'], 'payroll course'),
    ];
  }
  const words = (work.match(/[\p{L}\p{N}-]+/gu) ?? []).filter(word =>
    word.length > 1 && word.length <= 28 && /\p{L}/u.test(word) && !/^(we|our|at|the|an|on|to|with|and|or|is|from|this|their|your|you|of|all|software|tools?|platform|helps?|more|by|for|that|are|provide|offer|make|sell|build|create|supply)$/i.test(word));
  const topic = words.slice(0, 2).join(' ');
  if (topic.length < 3) return invalid('Describe who you help and the problem you solve in a sentence.');
  const short = words[0]!;
  const focus = topic.length > 46 ? short : topic;
  return [
    choice(group ?? 'Teams responsible for ' + topic, 'What takes the most time when dealing with ' + topic + '?',
      topic, [short + ' workflow',focus + ' issues'], 'training course'),
    choice(group ? 'Consultants advising ' + group : 'Consultants helping clients with ' + topic,
      'Where do clients need help getting started with ' + topic + '?', short + ' setup',
      [focus + ' implementation',short + ' integration'], 'consultant jobs'),
  ];
}

export async function propose(change: GrowthProposalChange, guard: () => void): Promise<GrowthProposalView> {
  fields(change, ['kind','description','website']);
  let content: string, website: string | undefined, truncated = false;
  if (change.kind === 'website') {
    fields(change, ['kind','website']);
    ({ content, website, truncated } = await page(change.website,guard));
  } else if (change.kind === 'description') {
    fields(change, ['kind','description']);
    content = text(change.description, 1500, 'a short description');
  } else return invalid('Choose a description or a public page.');

  const lines = passages(content);
  const candidates = lines.filter(s => s.length >= 10 && (!relation.test(s) || target.test(s) || approval.test(s)));
  const basis = candidates.find(s => crm.test(s) && approval.test(s))
    ?? candidates.find(s => target.test(s)) ?? candidates.find(s => forWhom.test(s)) ?? candidates[0];
  if (!basis) return invalid('No useful description found. Describe who you help and the problem you solve.');
  const { competitors, evidence } = rivals(lines);
  return {
    ...(website && { website }), evidence:[...new Set([basis,...evidence])], competitors, audiences:suggestions(basis),
    uncertainties:[
      'Check the suggested roles, location and company size. The source cannot establish buying intent.',
      competitors.length ? 'Check whether the named alternatives really compete with you.' : 'No clear competitor names found.',
      ...(truncated || content.length > 12_000 ? ['Only the beginning of the page was considered.'] : []),
    ],
  };
}
