/** D-410 slice 4a — the pass over a reply's draft goes out on a copy of its case Chat's aliases (§3.4, 8; D-167).
 *
 *  A case turn's reply comes back from the model with the real values restored: the contact a lookup returned, shown
 *  to the turn's model as aliases, is in the draft by name. The pass is a call of its own, outside the turn, and a
 *  fresh ledger knows only what its own packet tags: the draft is free text, so the name and the phone would go out
 *  raw. On a copy of the session's ledger, they go out as the aliases the turn's model was shown.
 *
 *  Through the chat's real egress (`createPiiEgressPlanForSession` + `wrapExecuteAiCallForPii`, as a turn's call goes)
 *  and the server's real privacy resolver; only the model is scripted. Each claim is paired with the call made on a
 *  fresh ledger, so nothing passes by being aliased anyway. */
import Database from 'better-sqlite3';
import { PII_ENTITY_MARKER_KEY } from '@recued/contracts';
import { piiEgress } from '@recued/gateway';
import { afterEach, describe, expect, it } from 'vitest';

import { AI_AUTOMATION_DRAFT_READING_MANIFEST, buildAiAutomationDraftReadingInput } from '../ai-automation/draft-reading.js';
import { SUPPORT_DRAFT_VARIABLES } from '@recued/contracts';
import { createPiiEgressPlanForSession, wrapExecuteAiCallForPii } from '../chat-pii-egress.js';
import type { ExecuteChatAiCall } from '../chat-orchestrator.js';
import { createContactKnownValueIndexBuilder } from '../chat-recall-index.js';
import { CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS, CANONICAL_PII_ENTITY_SCHEMAS } from '../canonical-pii-schemas.js';
import { createLocalManifestStore } from '../ingredient-authoring/local-manifest-store.js';
import { mailFactAiCallThrough } from '../mail-facts/ai-pass.js';
import { createMetaFieldPrivacyResolverFromLocalManifestStore } from '../meta-field-privacy-resolver.js';
import { createPrivateAiCall, createSessionPrivateAiCall } from '../private-ai-call.js';
import { createContactStore } from '../storage/contact-store.js';

const databases: Database.Database[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

const NAME = 'Ana Ruiz';
const PHONE = '+44 20 7946 0958';
const CASE_CHAT = 'chat-case-1';
const DRAFT = `Dear ${NAME}, we will call you on ${PHONE} about the refund.`;

/** The server's privacy layer over an empty warehouse: the contact a lookup returns is known to no contact index. */
const layer = () => {
  const db = new Database(':memory:');
  databases.push(db);
  const contacts = createContactStore(db);
  const resolver = createMetaFieldPrivacyResolverFromLocalManifestStore(createLocalManifestStore(db),
    CANONICAL_PII_ENTITY_SCHEMAS, CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS);
  return { resolver, getContactKnownValueIndex: createContactKnownValueIndexBuilder(() => contacts) };
};

/** A model that keeps each request as it left the server and answers as the pass would: the fix it read, naming the
 *  sender by whatever stands for them in the draft it was shown. */
const scriptedModel = () => {
  const sent: string[] = [];
  const execute: ExecuteChatAiCall = async (_manifest, input) => {
    const prompt = String(input['llm.prompt']);
    sent.push(prompt);
    const draft = (JSON.parse(prompt) as { prior_tool_calls: Array<{ tool_name: string; result: { draft?: string } }> })
      .prior_tool_calls.find((call) => call.tool_name === 'draft.read')?.result.draft ?? '';
    const sender = draft.slice('Dear '.length, draft.indexOf(','));
    return { body: { promises: [], variables: { fix_offered: `a call to ${sender} about the refund` } } } as never;
  };
  return { sent, execute };
};

/** The case turn's own call, through the chat's egress on the session's ledger: a lookup returned the sender's
 *  contact record, whose name and phone its model was shown as aliases. Returns those aliases. */
const turnShownLookup = async (lp: ReturnType<typeof layer>, sessions: piiEgress.SessionLedgerStore) => {
  const plan = createPiiEgressPlanForSession({ ledgerStore: sessions, resolver: lp.resolver }, CASE_CHAT, 'chat');
  let shown: { name: string; phone: string } | undefined;
  const execute: ExecuteChatAiCall = async (_manifest, input) => {
    const packet = JSON.parse(String(input['llm.prompt'])) as { prior_tool_calls: Array<{ result: { name: string; phone: string } }> };
    shown = { name: packet.prior_tool_calls[0]!.result.name, phone: packet.prior_tool_calls[0]!.result.phone };
    return { body: 'Noted.' } as never;
  };
  await wrapExecuteAiCallForPii(execute, plan)(AI_AUTOMATION_DRAFT_READING_MANIFEST, {
    'llm.system_prompt': 'Work the case.',
    'llm.prompt': JSON.stringify({
      user_message: 'Look up the sender.',
      prior_tool_calls: [{
        tool_name: 'case.lookup', status: 'ok', args: {}, started_at: 1, completed_at: 1,
        result: { [PII_ENTITY_MARKER_KEY]: 'contact', name: NAME, phone: PHONE, email: 'ana.ruiz@shop.example' },
      }],
    }),
  });
  return shown!;
};

const draftInput = () => buildAiAutomationDraftReadingInput({
  ref: { slug: 'work', record_id: 'mail:1' },
  email: { from: 'ana.ruiz@shop.example', to: ['me@owner.example'], cc: [], subject: 'Charged twice', date: '2026-12-02T10:00:00.000Z',
    body_text: 'I was charged twice. Please call me.' },
  knowledge: [], variables: SUPPORT_DRAFT_VARIABLES, draft: DRAFT, model_source_id: 'free_pool', now: 1,
});
const draftOf = (prompt: string): string =>
  (JSON.parse(prompt) as { prior_tool_calls: Array<{ tool_name: string; result: { draft: string } }> })
    .prior_tool_calls.find((call) => call.tool_name === 'draft.read')!.result.draft;

describe('the pass over a reply\'s draft, on a copy of its case Chat\'s aliases (D-167)', () => {
  it('sends the name and phone the turn\'s model was shown as aliases as those aliases; on a fresh ledger they go out raw', async () => {
    const lp = layer();
    const sessions = piiEgress.createSessionLedgerStore();
    const shown = await turnShownLookup(lp, sessions);
    // The turn's model was shown aliases, never the contact.
    expect(shown.name).not.toContain('Ruiz');
    expect(shown.phone).not.toContain('7946');

    const seeded = scriptedModel();
    const call = createSessionPrivateAiCall({ ...lp, execute: seeded.execute, sessionLedgers: sessions })(CASE_CHAT)!;
    const answer = await mailFactAiCallThrough(call, AI_AUTOMATION_DRAFT_READING_MANIFEST)(draftInput(), { timeout_ms: 1_000 });
    const sentDraft = draftOf(seeded.sent[0]!);
    expect(sentDraft).toBe(`Dear ${shown.name}, we will call you on ${shown.phone} about the refund.`);
    expect(seeded.sent[0]).not.toContain('Ruiz');
    expect(seeded.sent[0]).not.toContain('7946');
    // Its answer is mapped back before the automation reads it.
    expect(answer).toEqual({ promises: [], variables: { fix_offered: `a call to ${NAME} about the refund` } });

    // The same pass on a ledger of its own: the draft is free text, and its values go out as written.
    const fresh = scriptedModel();
    await mailFactAiCallThrough(createPrivateAiCall({ ...lp, execute: fresh.execute }), AI_AUTOMATION_DRAFT_READING_MANIFEST)(
      draftInput(), { timeout_ms: 1_000 });
    expect(draftOf(fresh.sent[0]!)).toContain('Ruiz');
    expect(draftOf(fresh.sent[0]!)).toContain(PHONE);
  });

  it('a copy, read and never written: the call adds nothing to the conversation\'s aliases', async () => {
    const lp = layer();
    const sessions = piiEgress.createSessionLedgerStore();
    await turnShownLookup(lp, sessions);
    const live = sessions.get(CASE_CHAT)!;
    const before = [...live.byKindRealValue.keys()].sort();
    // The pass's own packet holds values the turn's never did (the owner's address in the email's To).
    const seeded = scriptedModel();
    await mailFactAiCallThrough(createSessionPrivateAiCall({ ...lp, execute: seeded.execute, sessionLedgers: sessions })(CASE_CHAT)!,
      AI_AUTOMATION_DRAFT_READING_MANIFEST)(draftInput(), { timeout_ms: 1_000 });
    expect(seeded.sent[0]).not.toContain('me@owner.example');
    expect(sessions.get(CASE_CHAT)).toBe(live);
    expect([...live.byKindRealValue.keys()].sort()).toEqual(before);
  });

  it('is not made for a Chat with no aliases in this process: nothing says what its model was shown', () => {
    const lp = layer();
    const sessions = piiEgress.createSessionLedgerStore();
    expect(createSessionPrivateAiCall({ ...lp, execute: scriptedModel().execute, sessionLedgers: sessions })(CASE_CHAT)).toBeUndefined();
  });
});
