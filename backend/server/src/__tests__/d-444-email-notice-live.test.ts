/** D-444 — "+ Add a step" with "An email is read", from the owner's choice to what it starts. The web client's own code
 *  makes the changes and the server's own handlers take them, over the server's real contexts; only Gmail is scripted
 *  (`helpers/mail-facts-live-server.ts`). What each part refuses is in `d-444-email-step.test.ts` and the web client's
 *  `flow-email-step.test.ts`. */
import type { MailFactTypeSpec, RecipeDefinition } from '@recued/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { noticeChange } from '../../../../apps/webclient/src/automation/flow-changes.js';
import { emailBranchChange, emailStart } from '../../../../apps/webclient/src/automation/flow-email-step.js';
import { readFlowSource, readMailKinds, type FlowCall } from '../../../../apps/webclient/src/automation/flow-model.js';
import { plannedFlow } from '../../../../apps/webclient/src/automation/flow-plan.js';
import { safeNotifyLink } from '../../../../apps/webclient/src/notify-toasts.js';
import { makeDishHandlers } from '../dish-handler.js';
import { makeRecipeSaveHandlers } from '../recipe-save-handler.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { makeTriggersHandlers } from '../triggers/handler.js';
import { bootMailFactsServer, mailRecordId, OWNER, type GmailMessage } from './helpers/mail-facts-live-server.js';

afterEach(() => { vi.unstubAllGlobals(); });

const recipe = (recipe_id: string, steps: unknown[]): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 60, metadata: { name: recipe_id, description: 'For this test.', author: 'local', supported_platforms: [] },
  variables: {}, prefetch_steps: [], steps, output: { render: [], sidebar: [] },
}) as unknown as RecipeDefinition;

const answer = (id: string, minutesAgo: number, subject: string, line: string): GmailMessage => {
  const at = Date.now() - minutesAgo * 60_000;
  return { id, at, raw: ['From: "The gate" <gate@club.example>', `To: ${OWNER}`, `Subject: ${subject}`, `Message-ID: <${id}@club.example>`,
    `Date: ${new Date(at).toUTCString()}`, 'Content-Type: text/plain; charset=utf-8', '', line, ''].join('\r\n') };
};

/** The rpc as the page reaches it: every request and answer goes through JSON. What this server does not compose here
 *  answers as an empty one would. */
const rpc = (live: Awaited<ReturnType<typeof bootMailFactsServer>>): FlowCall => {
  const own = Object.assign({}, ...[
    makeRecipeSaveHandlers({ store: live.storage.recipeStore }),
    makeDishHandlers({ ...live.dishDeps, recipeAiAutomation: () => false }),
    makeTriggersHandlers(live.triggers.triggersDeps),
  ].map((slice) => slice!.handlers), live.screens) as Record<string, (args: unknown, client: unknown) => Promise<unknown>>;
  const wire = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)) as T);
  return (async (method: string, args: { recipe_id: string }) => {
    if (method === 'schedules.list') return { schedules: [] };
    if (method === 'auto_run.list') return { entries: [] };
    if (method === 'dishes.conflicts') return { automations: [] };
    if (method === 'recipe.get') return { recipe: { recipe: live.storage.recipeStore.get(args.recipe_id) } };
    return wire(await own[method]!(wire(args), live.client));
  }) as unknown as FlowCall;
};

describe('an email of the owner’s kind, as a step', () => {
  it('starts what the owner put after it once, tells them which email it was, and stands in the flow', async () => {
    const live = await bootMailFactsServer([]);
    try {
      const told: Array<{ text: string; link_url?: string }> = [];
      live.storage.eventBus!.subscribe('test-notices', { kinds: ['notification.notify'], cursor_since: 0 }, (event) => {
        if (event.kind === 'notification.notify') told.push(event);
      });
      const kind: MailFactTypeSpec = { id: 'custom_gate_answer', name: 'Answer at the gate', description: 'Whether we may come in.',
        variables: [{ name: 'pass', kind: 'id', required: true }, { name: 'answer', kind: 'boolean', required: true }, { name: 'note', kind: 'text', required: false }],
        states: [], notices: [], identity: [['pass']] };
      await live.screens['mail_fact.type.create']({ spec: kind }, live.client);
      await live.screens['mail_fact.template.create']({ definition: {
        name: 'The gate', type: kind.id,
        entrance: { conditions: [{ field: 'from', op: 'is', value: 'gate@club.example' }], variables: ['pass'] },
        rules: [
          { target: { variable: 'pass' }, source: 'subject', find: { kind: 'pattern', pattern: '(P-[0-9]+)' } },
          { target: { variable: 'answer' }, source: 'body', find: { kind: 'keyword_map', cases: [{ contains: 'Come in', value: 'yes' }, { contains: 'Not today', value: 'no' }] } },
          { target: { variable: 'note' }, source: 'body', find: { kind: 'after_label', label: 'Note:' } },
        ],
        html: false, ai: { enabled: false },
      } }, live.client);

      const call = rpc(live);
      live.storage.recipeStore.save(recipe('ask-at-the-gate', []), 'local', 'inline');
      // It reads the answer it was woken for, and fails on any other pass.
      live.storage.recipeStore.save(recipe('go-in', [{ id: 'read', op: 'core.mail.fact.get', args: { id: '{{context.event.payload.record_id}}' },
        fail_on: '{{step.read.thing.variables.pass}} not_equal P-1' }]), 'local', 'inline');
      const make = async (recipe_id: string, name: string) => (await call('dishes.create', { recipe_id, publisher_id: 'local', name, enabled: true })).dish;
      const ask = await make('ask-at-the-gate', 'Ask at the gate');
      const goIn = await make('go-in', 'Go in');
      const read = async () => (await readFlowSource({ section: 'dishes', id: ask.dish_id }, call))!;

      const kinds = await readMailKinds(call);
      const yes = emailStart(kinds, kind.id, 'answer', 'true');
      await emailBranchChange(call, await read(), goIn, yes).apply();
      await noticeChange(call, await read(), yes, 'We can go in.', 0).apply();
      await noticeChange(call, await read(), yes, 'Leave again.', 30).apply();

      const flow = plannedFlow(await read()).steps.find((step) => step.title === 'When an email is read');
      expect(flow?.paths?.map(({ title, tag, text }) => [title, tag, text])).toEqual([
        ['Go in', 'By email', 'An answer at the gate read from mail, when answer becomes yes'],
        ['Notification · Ask at the gate · Answer at the gate', 'By email', 'An answer at the gate read from mail, when answer becomes yes'],
        ['Reminder · Ask at the gate · Answer at the gate', 'By email', 'An answer at the gate read from mail, when answer becomes yes'],
      ]);

      const mailbox: GmailMessage[] = [];
      await live.firstSync(mailbox);
      await live.receive(mailbox, answer('no', 9, 'Re: P-2', 'Not today.'));
      expect(await live.fired()).toEqual([]);
      await live.receive(mailbox, answer('yes', 6, 'Re: May we come in? P-1', 'Come in.'));
      const starts = async () => (await live.fired()).map((run) => [run.recipe_id, run.detail]);
      const first = await starts();
      expect(first).toHaveLength(3);
      expect(first.every(([, detail]) => detail === 'completed')).toBe(true);
      expect(first).toContainEqual(['go-in', 'completed']);
      // All of it went through, so none of it waits for the owner under "Needs you" a day later.
      const started = () => (['moving', 'waiting', 'stalled', 'ended'] as const).map((state) => live.storage.workflowStore!.inState(state).length);
      await vi.waitFor(() => expect(started()).toEqual([0, 0, 0, 3]));
      // Another email about the same pass, still a yes: what came next is done, and is not done again.
      await live.receive(mailbox, answer('later', 3, 'Re: May we come in? P-1', 'Come in.\r\nNote: bring boots'));
      expect(live.facts.listThings({ type: kind.id }).find(({ variables }) => variables.pass === 'P-1')?.variables).toMatchObject({ note: 'bring boots', answer: true });
      expect(await starts()).toHaveLength(3);

      expect(told).toHaveLength(1);
      expect(told[0]!.text).toContain('We can go in.\nEmail: Re: May we come in? P-1');
      expect(told[0]!.link_url).toBe(`#data/mail/record/work/${encodeURIComponent(mailRecordId('yes'))}`);
      expect(safeNotifyLink(told[0]!.link_url)).toBe(told[0]!.link_url);
      const [reminder, ...others] = createReminderStore(live.storage.db!).listPending(10);
      expect(others).toEqual([]);
      // A reminder is one line.
      expect(reminder?.text).toBe('Leave again. Email: Re: May we come in? P-1');
    } finally {
      await live.close();
    }
  }, 60_000);
});
