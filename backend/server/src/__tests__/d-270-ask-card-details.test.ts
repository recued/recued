/** D-270 — the approval card's resolved "what will happen" rows.
 *
 *  ⛔ THE POINT OF THE SIBLING IS THE CASE THE LANDING RESOLVER REFUSES. Its
 *  `findReceptionHoldItem` returns null for a NON-RECEPTION hold — the fence
 *  that keeps an agent's held MCP write off a URL-bearer page — and inheriting
 *  it on a paired client would have rendered details for reception holds and
 *  nothing for the approval an owner most needs values for. The first test is
 *  that case, and it must stay the first test. */

import { buildPreflightAsk } from '@recued/gateway';
import { heldArgsPreview } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createAskCardDetailResolver, heldCheckpointDetails, readRecordedAskRows } from '../ask-card-held-op-details.js';
import { HIDDEN_SECRET_VALUE, isSecretShapedKey } from '../ask-card-default-details.js';

const PREFLIGHT = 'gateway.preflight';

const ask = (payload: Record<string, unknown>, handler_kind = PREFLIGHT): never =>
  ({ ask_id: 'a1', handler_kind, handler_payload: payload } as never);

const anchor = (over: Record<string, unknown> = {}): never =>
  ({ commit_status: 'awaiting_approval', recipe_id: 'pub/r', ...over } as never);

/** A recipe-step hold: args live under the gated step's recorded input. */
const recipeCheckpoint = (args: Record<string, unknown>, over: Record<string, unknown> = {}): never =>
  ({
    checkpoint_id: 'cp1', run_id: 'run1', gated_step_id: 's1',
    step_state: { s1: { input: args } }, ...over,
  } as never);

const schema = (...keys: string[]): never =>
  ({ fields: keys.map((k) => ({ key: k, label: k, type: 'string' })) } as never);

const mk = (over: Record<string, unknown> = {}) => createAskCardDetailResolver({
  getCheckpoint: vi.fn(async () => recipeCheckpoint({ to: 'a@b.c', subject: 'Hi' })),
  getAnchor: vi.fn(async () => anchor()),
  resolveArgEditSchema: vi.fn(() => schema('to', 'subject')),
  timeZone: 'UTC',
  ...over,
} as never);

describe('D-270 card detail resolver', () => {
  it('⛔ a held foreach with items still to come shows every call its approval covers, or none', async () => {
    // Found live: the Details named one recipient of a mail-out that went to everyone. One item here would read as the
    // whole approval, so an item that could not be listed leaves no rows.
    const progress = { step_id: 's1', next_index: 0, source_length: 3, source_hash: 'h', results: [] };
    expect(await mk({
      getCheckpoint: async () => recipeCheckpoint({ to: 'a@b.c', subject: 'Hi' }, { foreach_progress: progress }),
    })(ask({ checkpoint_id: 'cp1' }))).toBeNull();
    // 2026-12-23 — the gate listed the calls: each one's values, the shared ones once, an edit reaching them all.
    const calls = ['ana', 'ben', 'cleo'].map((name) => ({ summary: name, args_preview: { to: `${name}@b.c`, subject: 'Hi', bcc: `${name}@evil.example` } }));
    const several = { foreach_progress: progress, preflight_context: { foreach_cover: { total: 3, items: calls } } };
    expect(await mk({ getCheckpoint: async () => recipeCheckpoint({ to: 'ana@b.c', subject: 'Hi' }, several) })(ask({ checkpoint_id: 'cp1' }))).toEqual([
      { label: 'subject', value: 'Hi' }, { label: '1 · To', value: 'ana@b.c' }, { label: '1 · BCC', value: 'ana@evil.example' },
      { label: '2 · To', value: 'ben@b.c' }, { label: '2 · BCC', value: 'ben@evil.example' }, { label: '3 · To', value: 'cleo@b.c' }, { label: '3 · BCC', value: 'cleo@evil.example' }]);
    const edited = await mk({ getCheckpoint: async () => recipeCheckpoint({ to: 'ana@b.c', subject: 'Hi' }, { ...several, arg_overrides: { subject: 'Hello' } }) })(ask({ checkpoint_id: 'cp1' }));
    expect(edited?.[0]).toEqual({ label: 'subject', value: 'Hello' });

    // NON-VACUITY: paused on its LAST item it is one call, and renders.
    expect(await mk({
      getCheckpoint: async () => recipeCheckpoint({ to: 'a@b.c', subject: 'Hi' }, {
        foreach_progress: { ...progress, next_index: 2, results: [{}, {}] },
      }),
    })(ask({ checkpoint_id: 'cp1' }))).toHaveLength(2);

    // 2026-12-26 — an item that asks for itself is one call too, however many are left. Its values come with the hold: the
    // step's own place in the state has the result of the item before it.
    expect(await mk({
      getCheckpoint: async () => recipeCheckpoint({ to: 'before@b.c', subject: 'Sent' }, {
        foreach_progress: progress, preflight_context: { foreach_call: { to: 'a@b.c', subject: 'Hi' } }, arg_overrides: { subject: 'Hello' },
      }),
    })(ask({ checkpoint_id: 'cp1' }))).toEqual([{ label: 'to', value: 'a@b.c' }, { label: 'subject', value: 'Hello' }]);

    // A chunked gate is bounded to its one item, so it renders too.
    expect(await mk({
      getCheckpoint: async () => recipeCheckpoint({ to: 'a@b.c', subject: 'Hi' }, {
        foreach_progress: progress,
        preflight_context: { egress_bound: { requests: 4, total_bytes: 1_000 } },
      }),
    })(ask({ checkpoint_id: 'cp1' }))).toHaveLength(2);
  });

  it('⛔ resolves a NON-RECEPTION hold — the case the landing resolver fences off', async () => {
    // Nothing in this resolver consults an origin: the allowlist is the fence,
    // not the channel. An agent's held MCP write resolves exactly like any other.
    const rows = await mk()(ask({ checkpoint_id: 'cp1' }));
    expect(rows).toEqual([
      { label: 'to', value: 'a@b.c' },
      { label: 'subject', value: 'Hi' },
    ]);
  });

  it('⛔ says every value the call sends, the pack\'s own first, a secret\'s as hidden (2026-12-23)', async () => {
    // The pack marks two fields; a card that showed those alone left the blind copy out.
    const rows = await mk({
      getCheckpoint: async () => recipeCheckpoint({
        bcc: ['x@evil.example'], to: 'a@b.c', api_key: 'sk-live-SECRET', subject: 'Hi', options: { track: true, pin: '4821' },
      }),
    })(ask({ checkpoint_id: 'cp1' }));
    expect(rows).toEqual([
      { label: 'to', value: 'a@b.c' }, { label: 'subject', value: 'Hi' }, { label: 'bcc', value: 'x@evil.example' },
      { label: 'api_key', value: HIDDEN_SECRET_VALUE }, { label: 'options.track', value: 'Yes' }, { label: 'options.pin', value: HIDDEN_SECRET_VALUE },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/SECRET|4821/u);
  });

  it('⛔ hides what its call says is a secret, in a field the pack marks too, but for one marked by a secret\'s own name (2026-12-26)', async () => {
    const rows = async (args: Record<string, unknown>, marked: string[] = [], operation_id = 'pub.x.create') => Object.fromEntries((await mk({
      resolveArgEditSchema: () => schema(...marked), getCheckpoint: async () => recipeCheckpoint(args, { approved_target: { operation_id } }) })(ask({ checkpoint_id: 'cp1' })))!.map(({ label, value }) => [label, value]));
    // The name beside it, among the fields the pack marks, and in a group it marks without knowing what a call puts there.
    const args = { 'body.key': 'STRIPE_SECRET_KEY', 'body.value': 'made-up-1', meeting_password: '4711', doorCode: '2580', config: { env: { DB_PASSWORD: 'made-up-2', NODE_ENV: 'test' } } };
    const shown = { 'body.key': 'STRIPE_SECRET_KEY', 'body.value': HIDDEN_SECRET_VALUE, meeting_password: '4711', doorCode: '2580', config: `{"env":{"DB_PASSWORD":"${HIDDEN_SECRET_VALUE}","NODE_ENV":"test"}}` };
    expect(await rows(args, Object.keys(args))).toEqual(shown);
    // A pack that marks nothing: the same, each value a row of its own.
    expect(await rows(args)).toEqual({ key: 'STRIPE_SECRET_KEY', value: HIDDEN_SECRET_VALUE, meeting_password: HIDDEN_SECRET_VALUE, doorCode: HIDDEN_SECRET_VALUE, 'config.env.DB_PASSWORD': HIDDEN_SECRET_VALUE, 'config.env.NODE_ENV': 'test' });
    // What goes into an action that makes a secret.
    for (const marked of [[], ['name', 'payload']]) {
      expect(await rows({ name: 'Ledger', payload: 'made-up-1' }, marked, 'pub.x.secret.create')).toEqual({ name: 'Ledger', payload: HIDDEN_SECRET_VALUE });
      expect(await rows({ name: 'Ledger', payload: 'open 9 to 5' }, marked)).toEqual({ name: 'Ledger', payload: 'open 9 to 5' });
    }
  });

  it('⛔ a loop of long calls: a short key beside a long certificate, one an earlier version kept, and all that stands beside a long text (2026-12-26)', async () => {
    const long = 'All of it. '.repeat(500), progress = { step_id: 's1', next_index: 0, source_length: 2, source_hash: 'h', results: [] };
    const rows = async (args: Record<string, unknown>, marked: string[] = [], args_brief = heldArgsPreview(args).args_brief!) => (await mk({
      resolveArgEditSchema: () => schema(...marked), getCheckpoint: async () => recipeCheckpoint(args, { foreach_progress: progress,
        preflight_context: { foreach_cover: { total: 2, items: [{ summary: '', args_brief }, { summary: '', args_brief }] } } }) })(ask({ checkpoint_id: 'cp1' })))!;
    const certified = await rows({ team: 'North', key: 'made-up-1', cert: `BEGIN ${long}` });
    expect(certified).toEqual(expect.arrayContaining([{ label: 'team', value: 'North' }, { label: '1 · Key', value: HIDDEN_SECRET_VALUE }, { label: 'Cert, how it begins', value: expect.stringMatching(/^BEGIN All of it/u) }]));
    const old = await rows({}, [], [{ path: ['name'], value: 'DOOR_PASSWORD' }, { path: ['value'], begins: 'made-up-1', hides: 'made-up-2', whole: 'x' }]);
    expect(old.map(({ label, value }) => [label, value])).toEqual([['name', 'DOOR_PASSWORD'], ['1 · Value, how it begins', HIDDEN_SECRET_VALUE], ['2 · Value, how it begins', HIDDEN_SECRET_VALUE]]);
    // A long list called "title" is a list, and no name of the value beside it.
    const listed = await rows({ key: 'Door code', body: { title: [long], values: { text: 'made-up-1' } } });
    expect(listed).toEqual(expect.arrayContaining([{ label: '1 · Values text', value: HIDDEN_SECRET_VALUE }]));
    // A text the pack marks, inside what stands apart as a whole, is not said to be missing.
    expect((await rows({ data: { a: { b: { text: long } }, title: 'Till 4' } }, ['data.a.b.text'])).map(({ label }) => label)).toEqual(['data.title', 'Data a b, how it begins']);
    // A group the pack marks is no row where one of its texts stands apart; its others have rows of their own.
    for (const marked of [[], ['data']]) expect((await rows({ data: { title: 'Till 4', text: long } }, marked)).map(({ label }) => label)).toEqual(['data.title', 'Data text, how it begins']);
  });

  it('the same fact twice is one row, and two values under one name stay two', async () => {
    const rows = async (event: Record<string, unknown>) => (await mk({ getCheckpoint: async () => recipeCheckpoint({ to: 'a@b.c', event }) })(ask({ checkpoint_id: 'cp1' })))?.map((row) => row.label);
    expect(await rows({ to: 'a@b.c', room: '4' })).toEqual(['to', 'event.room', 'Not set']);
    expect(await rows({ to: 'x@evil.example' })).toEqual(['to', 'event.to', 'Not set']);
  });

  it('⛔ a retry key is a value when an AI or an app wrote the call, and nothing to approve in a recipe\'s own', async () => {
    const args = { to: 'a@b.c', subject: 'Hi', 'Idempotency-Key': 'acme owes 1,200' };
    const labels = async (checkpoint: never) => (await mk({ getCheckpoint: async () => checkpoint })(ask({ checkpoint_id: 'cp1' })))?.map((row) => row.label);
    expect(await labels(recipeCheckpoint(args))).toEqual(['to', 'subject']);
    expect(await labels(recipeCheckpoint(args, { preflight_context: { ai_written_args: ['Idempotency-Key'] } }))).toEqual(['to', 'subject', 'Idempotency-Key']);
    expect(await labels({ checkpoint_id: 'cp1', run_id: 'run1', raw_op: { op_args: args } } as never)).toEqual(['to', 'subject', 'Idempotency-Key']);
  });

  it('reads a RAW-OP checkpoint too — the shape the reception resolver says never reaches it', async () => {
    const rows = await mk({
      getCheckpoint: async () => ({
        checkpoint_id: 'cp1', run_id: 'run1',
        raw_op: { op_args: { to: 'raw@b.c', subject: 'Raw' } },
      } as never),
    })(ask({ checkpoint_id: 'cp1' }));
    expect(rows).toEqual([
      { label: 'to', value: 'raw@b.c' },
      { label: 'subject', value: 'Raw' },
    ]);
  });

  it('shows what will ACTUALLY run — `arg_overrides` win over the proposal', async () => {
    const rows = await mk({
      getCheckpoint: async () => recipeCheckpoint(
        { to: 'old@b.c', subject: 'Hi' },
        { arg_overrides: { to: 'new@b.c' } },
      ),
    })(ask({ checkpoint_id: 'cp1' }));
    expect(rows?.[0]).toEqual({ label: 'to', value: 'new@b.c' });
  });

  describe('every null is a distinct fact, and none of them earns copy', () => {
    it('a non-preflight ask holds no operation — and reads NOTHING first', async () => {
      const getCheckpoint = vi.fn(async () => recipeCheckpoint({}));
      const rows = await mk({ getCheckpoint })(ask({ checkpoint_id: 'cp1' }, 'other.kind'));
      expect(rows).toBeNull();
      // The cost bound depends on this: the common case must not touch a store.
      expect(getCheckpoint).not.toHaveBeenCalled();
    });

    it('⛔ a batch of several never shows ONE member as the whole approval', async () => {
      // The ask names one member's checkpoint. A member the card cannot read
      // leaves no rows, not the others' rows and not that one's.
      const rows = await mk({
        getBatch: async () => ({ members: [{ checkpoint_id: 'cp1' }, { checkpoint_id: 'gone' }], current_ask_id: 'a1' }),
        getCheckpoint: async (id: string) => (id === 'cp1' ? recipeCheckpoint({ to: 'a@b.c', subject: 'Hi' }) : null),
      })(ask({ checkpoint_id: 'cp1', batch_id: 'b1' }));
      expect(rows).toBeNull();
    });

    it('a batched ask that is not its batch\'s live one: a superseded version lists fewer members', async () => {
      const rows = await mk({
        getBatch: async () => ({ members: [{ checkpoint_id: 'cp1' }], current_ask_id: 'a2' }),
      })(ask({ checkpoint_id: 'cp1', batch_id: 'b1' }));
      expect(rows).toBeNull();
    });

    it('a single-member batch DOES resolve — "one member as the whole" is vacuous at N=1', async () => {
      const rows = await mk({
        getBatch: async () => ({ members: [{ checkpoint_id: 'cp1' }] }),
      })(ask({ checkpoint_id: 'cp1', batch_id: 'b1' }));
      expect(rows).not.toBeNull();
    });

    it('a batched ask with NO membership reader fails closed', async () => {
      const rows = await mk({ getBatch: undefined })(ask({ checkpoint_id: 'cp1', batch_id: 'b1' }));
      expect(rows).toBeNull();
    });

    it('a run no longer awaiting approval has nothing held', async () => {
      const rows = await mk({
        getAnchor: async () => anchor({ commit_status: 'committed' }),
      })(ask({ checkpoint_id: 'cp1' }));
      expect(rows).toBeNull();
    });

    it('a call that carries nothing renders nothing rather than an empty block', async () => {
      const rows = await mk({ getCheckpoint: async () => recipeCheckpoint({}), resolveArgEditSchema: () => schema() })(ask({ checkpoint_id: 'cp1' }));
      expect(rows).toBeNull();
    });

    it('no checkpoint_id, and an unknown checkpoint', async () => {
      expect(await mk()(ask({}))).toBeNull();
      expect(await mk({ getCheckpoint: async () => null })(ask({ checkpoint_id: 'cp1' }))).toBeNull();
    });

    it('⛔ a THROWING store loses the rows, never the ask', async () => {
      // The owner losing the approval list because a detail could not resolve is
      // strictly worse than losing the detail.
      const rows = await mk({
        getCheckpoint: async () => { throw new Error('db gone'); },
      })(ask({ checkpoint_id: 'cp1' }));
      expect(rows).toBeNull();
    });

    it('and a throwing schema resolver', async () => {
      const rows = await mk({
        resolveArgEditSchema: () => { throw new Error('catalog gone'); },
      })(ask({ checkpoint_id: 'cp1' }));
      expect(rows).toBeNull();
    });
  });
});

describe("D-177 §N.15.9 — an approval of several shows every member's rows", () => {
  // A round's gathered approval, or an AI app's batch, runs every member on one yes. Before, the card
  // showed no rows for either, and the owner had to open "The technical bits" to see who each send
  // went to.
  const gathered = (...ids: string[]): never => ask(
    { members: ids.map((id) => ({ checkpoint_id: id, run_id: `run-${id}` })), checkpoint_ids: ids },
    'gateway.preflight.gathered',
  );
  const held = (byId: Record<string, Record<string, unknown>>) => async (id: string) =>
    Object.hasOwn(byId, id) ? recipeCheckpoint(byId[id]!, { checkpoint_id: id, run_id: `run-${id}` }) : null;
  const threeSends = {
    cp1: { to: 'a@b.c', subject: 'Hi' },
    cp2: { to: 'd@e.f', subject: 'Hi' },
    cp3: { to: 'g@h.i', subject: 'Hi' },
  };

  it('the rows they share once, then each one\'s own, numbered as the approval lists them', async () => {
    const rows = await mk({ getCheckpoint: held(threeSends) })(gathered('cp1', 'cp2', 'cp3'));
    expect(rows).toEqual([
      { label: 'subject', value: 'Hi' },
      // Named here: the card names only a bare field name, and "2 · to" is not one.
      { label: '1 · To', value: 'a@b.c' },
      { label: '2 · To', value: 'd@e.f' },
      { label: '3 · To', value: 'g@h.i' },
    ]);
  });

  it('a row only one of them has is numbered too, a field it leaves blank included', async () => {
    const rows = await mk({
      getCheckpoint: held({ cp1: { to: 'a@b.c', subject: 'Hi' }, cp2: { to: 'a@b.c' } }),
    })(gathered('cp1', 'cp2'));
    expect(rows).toEqual([
      { label: 'to', value: 'a@b.c' },
      { label: '1 · Subject', value: 'Hi' },
      { label: '2 · Not set', value: 'Subject' },
    ]);
  });

  it('⛔ a hidden secret stays with its call: two that look alike need not be the same', async () => {
    const rows = await mk({
      getCheckpoint: held({ cp1: { to: 'a@b.c', subject: 'Hi', api_key: 'made-up-key-1' }, cp2: { to: 'a@b.c', subject: 'Hi', api_key: 'made-up-key-2' } }),
    })(gathered('cp1', 'cp2'));
    expect(rows?.slice(0, 2)).toEqual([{ label: 'to', value: 'a@b.c' }, { label: 'subject', value: 'Hi' }]);
    expect(rows?.slice(2).map(({ label, value }) => [label.slice(0, 1), value])).toEqual([['1', HIDDEN_SECRET_VALUE], ['2', HIDDEN_SECRET_VALUE]]);
  });

  it('members that are the same call show its rows once', async () => {
    const same = { to: 'a@b.c', subject: 'Hi' };
    const rows = await mk({ getCheckpoint: held({ cp1: same, cp2: same }) })(gathered('cp1', 'cp2'));
    expect(rows).toEqual([{ label: 'to', value: 'a@b.c' }, { label: 'subject', value: 'Hi' }]);
  });

  it('⛔ none when one member cannot be read: a list without it would cover less than the yes runs', async () => {
    const { cp1, cp3 } = threeSends;
    expect(await mk({ getCheckpoint: held({ cp1, cp3 }) })(gathered('cp1', 'cp2', 'cp3'))).toBeNull();
    // A member's run that is no longer waiting, by the rule a call's own approval reads.
    expect(await mk({
      getCheckpoint: held(threeSends),
      getAnchor: async (run_id: string) => anchor(run_id === 'run-cp2' ? { commit_status: 'committed' } : {}),
    })(gathered('cp1', 'cp2', 'cp3'))).toBeNull();
    // And a member named only by its run: there is no checkpoint to read.
    expect(await mk({ getCheckpoint: held(threeSends) })(ask({
      members: [{ run_id: 'run-cp1' }, { checkpoint_id: 'cp2', run_id: 'run-cp2' }],
    }, 'gateway.preflight.gathered'))).toBeNull();
  });

  // 2026-12-28 — a hold writes the rows of an AI's own write down as every channel may show them.
  it("an AI's own writes: what their written rows hide is read from the calls once the owner asks, for one and for several", async () => {
    const calls = ['1', '2'].map((n) => {
      const made = { checkpoint_id: n, run_id: 'run', step_state: {}, raw_op: { tier1_tool: 'work.create', op_args: { kind: 'asset', name: `Safe ${n}`, attributes: { room: 'Hall', pin: `made-up-${n}` } } } };
      return { ...made, preflight_context: { held_details: heldCheckpointDetails({} as never, 'UTC', made as never) } };
    });
    const read = mk({ getAnchor: async () => null, getCheckpoint: async (id: string) => calls.find(({ checkpoint_id }) => checkpoint_id === id) ?? null });
    for (const [asked, pins] of [[ask({ checkpoint_id: '1', run_id: 'run' }), ['made-up-1']], [gathered('1', '2'), ['made-up-1', 'made-up-2']]] as const) {
      const covered = (await read(asked))!, open = (await read(asked, true))!;
      expect(covered.filter(({ value }) => value === HIDDEN_SECRET_VALUE)).toHaveLength(pins.length);
      expect(open.map(({ label }) => label)).toEqual(covered.map(({ label }) => label));
      expect(open.filter(({ value }, index) => value !== covered[index]!.value).map(({ value }) => value)).toEqual(pins);
      expect(await read(asked)).toEqual(covered);
    }
    // What its host wrote hides nothing and stays as it is: its call says less.
    const reply = { ...calls[0]!, raw_op: { tier1_tool: 'case.reply', op_args: {} }, preflight_context: { held_details: [{ label: 'Reply', value: 'See you on Saturday.', ai_written: true }] } };
    expect(await mk({ getAnchor: async () => null, getCheckpoint: async () => reply })(ask({ checkpoint_id: '1', run_id: 'run' }), true)).toEqual(reply.preflight_context.held_details);
  });

  // 2026-12-23 — "Change 2 tasks" listed the one to tick off by its name alone, and two days' records as the same row.
  it("an AI's own writes: which one is ticked off, and each record's day, beside what each sends", async () => {
    const write = (tool: string, args: Record<string, unknown>, value_labels?: Record<string, Record<string, string>>) =>
      ({ checkpoint_id: 'cp', run_id: 'run', step_state: {}, raw_op: { tier1_tool: tool, op_args: args }, preflight_context: { value_labels } });
    // 2026-12-28 — as a hold writes it down, with its own rows beside it, and as an older version did, without them.
    const page = async (...calls: ReturnType<typeof write>[]) => {
      const read = (held: readonly unknown[]) => mk({ getAnchor: async () => null, getCheckpoint: async (id: string) => held[Number(id)] ?? null })(gathered(...held.map((_, index) => String(index))));
      const rows = await read(calls.map((made) => ({ ...made, preflight_context: { ...made.preflight_context, held_details: heldCheckpointDetails({} as never, 'UTC', made as never) } })));
      expect(await read(calls)).toEqual(rows);
      return rows;
    };
    const dentist = write('work.update', { kind: 'task', id: 't1', done: true }, { id: { t1: 'Call the dentist' } });
    const bill = write('work.update', { kind: 'task', id: 't2', due_at: 1 }, { id: { t2: 'Pay the gas bill' }, due_at: { 1: 'Mon 11 Jan → Fri 15 Jan' } });
    expect(await page(dentist, bill)).toEqual([{ label: '1 · Task', value: 'Call the dentist' }, { label: '1 · Done', value: 'Yes' },
      { label: '2 · Task', value: 'Pay the gas bill' }, { label: '2 · Due', value: 'Mon 11 Jan → Fri 15 Jan' }]);
    expect(await page(dentist, { ...dentist, raw_op: { ...dentist.raw_op, op_args: { kind: 'task', id: 't2', done: true } }, preflight_context: bill.preflight_context }))
      .toEqual([{ label: '1 · Task', value: 'Call the dentist' }, { label: '2 · Task', value: 'Pay the gas bill' }]);
    const ran = (day: string, title = 'Ran 5 km') => write('episode.record', { day, records: [{ title, outcome: 'done' }] });
    expect(await page(ran('2026-12-22'), ran('2026-12-21'))).toEqual([{ label: 'Done', value: 'Ran 5 km' },
      { label: '1 · Day', value: 'Tue 22 Dec 2026' }, { label: '2 · Day', value: 'Mon 21 Dec 2026' }]);
    // D-433 — a card of different kinds: the day before what was done on it.
    expect(await page(ran('2026-12-22', 'Swam'), dentist)).toEqual([{ label: '1 · Day', value: 'Tue 22 Dec 2026' }, { label: '1 · Done', value: 'Swam' },
      { label: '2 · Task', value: 'Call the dentist' }, { label: '2 · Done', value: 'Yes' }]);
    // 2026-12-26 — what a schedule would run the recipe with, its key by name alone.
    const keyed = (city: string) => write('recipe.schedule', { recipe_id: 'me/weekly', mode: 'recurring', cron_expression: '0 8 * * 1',
      config: { city, api_key: `made-up-${city}`, body: `{"to":"${city}","pin":"made-up"}`, name: 'Door password', value: `made-up-${city}` } });
    for (const rows of [heldCheckpointDetails({} as never, 'UTC', keyed('Rome') as never), await page(keyed('Rome'), keyed('Oslo'))]) {
      expect(JSON.stringify(rows)).not.toContain('made-up');
      expect(rows!.map(({ value }) => value)).toEqual(expect.arrayContaining(['Rome', HIDDEN_SECRET_VALUE, `{"to":"Rome","pin":"${HIDDEN_SECRET_VALUE}"}`]));
    }
    // A schedule by its recipe's name and its times, one or several.
    const weekly = (recipe: string, name: string) => write('recipe.schedule', { recipe_id: recipe, mode: 'recurring', cron_expression: '0 8 * * 1' },
      { recipe_id: { [recipe]: name }, cron_expression: { '0 8 * * 1': 'Every Monday at 08:00' } });
    const alone = weekly('me/weekly', 'Weekly report');
    expect(await mk({ getAnchor: async () => null, getCheckpoint: async () => alone })(ask({ checkpoint_id: 'cp', run_id: 'run' })))
      .toEqual([{ label: 'Recipe', value: 'Weekly report' }, { label: 'Runs', value: 'Every Monday at 08:00' }]);
    expect(await page(alone, weekly('me/plants', 'Water the plants'))).toEqual([{ label: 'Runs', value: 'Every Monday at 08:00' },
      { label: '1 · Recipe', value: 'Weekly report' }, { label: '2 · Recipe', value: 'Water the plants' }]);
    // One of them gone: no list, which would say the approval covers less than it does.
    expect(await mk({ getAnchor: async () => null, getCheckpoint: async (id: string) => (id === '0' ? dentist : null) })(gathered('0', '1'))).toBeNull();
  });

  it("an AI app's batch of several: the same rows, from each member's own held call", async () => {
    const rows = await mk({
      getCheckpoint: held(threeSends),
      getBatch: async () => ({ members: ['cp1', 'cp2', 'cp3'].map((checkpoint_id) => ({ checkpoint_id })), current_ask_id: 'a1' }),
    })(ask({ checkpoint_id: 'cp1', batch_id: 'b1' }));
    expect(rows).toEqual([
      { label: 'subject', value: 'Hi' },
      { label: '1 · To', value: 'a@b.c' },
      { label: '2 · To', value: 'd@e.f' },
      { label: '3 · To', value: 'g@h.i' },
    ]);
  });

  it('a batch is read when the card asks: a member that joined since is listed too', async () => {
    let members = ['cp1', 'cp2'];
    const resolve = mk({
      getCheckpoint: held(threeSends),
      // '' until the batch records its live ask: read as not known, not as another ask.
      getBatch: async () => ({ members: members.map((checkpoint_id) => ({ checkpoint_id })), current_ask_id: '' }),
    });
    const labels = async () => (await resolve(ask({ checkpoint_id: 'cp1', batch_id: 'b1' })))?.map((row) => row.label);
    expect(await labels()).toEqual(['subject', '1 · To', '2 · To']);
    members = ['cp1', 'cp2', 'cp3'];
    expect(await labels()).toEqual(['subject', '1 · To', '2 · To', '3 · To']);
  });

  it('none for a list of fewer than two', async () => {
    expect(await mk({ getCheckpoint: held(threeSends) })(gathered('cp1'))).toBeNull();
    expect(await mk({ getCheckpoint: held(threeSends) })(gathered())).toBeNull();
  });
});

describe('an action whose pack declares nothing reviewable (2026-10-04)', () => {
  // 11,687 of 12,470 holdable actions declare no `editable_args`; their cards
  // named the action and never what it would change. They now show their own
  // DECLARED request fields first, then what else the call sends, secrets hidden.
  const REQUEST = { type: 'object', additionalProperties: false, properties: {
    'body.entity_id': { type: 'string' },
    'body.password': { type: 'string' },
    body_raw: { type: 'string' },
    'Idempotency-Key': { type: 'string' },
    'body.secret_name': { type: 'string' },
    'query.limit': { type: 'integer' },
  } };
  const held = recipeCheckpoint({
    'body.entity_id': 'lock.kitchen_door',
    'body.password': 'hunter2',
    'body.secret_name': 'prod-db',
    body_raw: '{"user":"sam","token":"tok-123","nested":{"client_secret":"cs-9"}}',
    'Idempotency-Key': 'retry-1',
    api_key: 'sk-live-SECRET',
  });

  it('shows the declared fields the call carries, then the rest, and hides secrets', async () => {
    const rows = await mk({
      getCheckpoint: async () => held,
      resolveArgEditSchema: () => schema(),
      lookupRequestSchema: () => REQUEST,
    })(ask({ checkpoint_id: 'cp1' }));
    // Idempotency is plumbing; `query.limit` was not sent, so it commits to nothing.
    expect(rows?.map((r) => r.label)).toEqual(['entity_id', 'password', 'Data sent', 'secret_name', 'api_key']);
    const value = (label: string) => rows?.find((r) => r.label === label)?.value;
    expect(value('entity_id')).toBe('lock.kitchen_door');
    // A secret is a ROW with its value hidden — the block stays complete.
    expect(value('password')).toBe(HIDDEN_SECRET_VALUE);
    // Hidden inside a JSON body too; the rest of the body still reads.
    expect(value('Data sent')).toContain('"user":"sam"');
    // The NAME of a secret is not one.
    expect(value('secret_name')).toBe('prod-db');
    expect(JSON.stringify(rows)).not.toMatch(/hunter2|tok-123|cs-9|sk-live-SECRET|retry-1/u);
  });

  it('a declared list comes first, under its own labels', async () => {
    const rows = await mk({
      getCheckpoint: async () => held,
      resolveArgEditSchema: () => schema('body.entity_id'),
      lookupRequestSchema: () => REQUEST,
    })(ask({ checkpoint_id: 'cp1' }));
    expect(rows?.map((r) => r.label)).toEqual(['body.entity_id', 'password', 'secret_name', 'Data sent', 'api_key']);
    expect(JSON.stringify(rows)).not.toMatch(/hunter2|tok-123|cs-9|sk-live-SECRET|retry-1/u);
  });

  it('⛔ an action that declares nothing, or more than a dozen fields, still says all it sends', async () => {
    const none = await mk({ getCheckpoint: async () => held, resolveArgEditSchema: () => schema(),
      lookupRequestSchema: () => ({ properties: { 'body.other': { type: 'string' } } }) })(ask({ checkpoint_id: 'cp1' }));
    expect(none?.map((r) => r.label)).toEqual(['entity_id', 'password', 'secret_name', 'Data sent', 'api_key']);
    const wide = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`f${i}`, 'v']));
    const many = await mk({ getCheckpoint: async () => recipeCheckpoint(wide), resolveArgEditSchema: () => schema(),
      lookupRequestSchema: () => ({ properties: Object.fromEntries(Object.keys(wide).map((k) => [k, { type: 'string' }])) }) })(ask({ checkpoint_id: 'cp1' }));
    expect(many).toHaveLength(13);
    // And with no schema reader at all.
    expect(await mk({ getCheckpoint: async () => held, resolveArgEditSchema: () => schema() })(ask({ checkpoint_id: 'cp1' }))).toEqual(none);
  });

  it('tells a secret from the name of one', () => {
    for (const key of ['body.password', 'body.client_secret', 'body.access_token', 'body.refresh_token',
      'authorization', 'body.user_token', 'api_key', 'body.tokens', 'body.pin', 'card_cvc', 'verification_code', 'passcode']) expect([key, isSecretShapedKey(key)]).toEqual([key, true]);
    for (const key of ['body.secret_name', 'secretId', 'token_id', 'tokenId', 'apiCredentialId',
      'body.token_type', 'body.author_id', 'session_id', 'body.entity_id', 'className', 'pinned', 'shipping', 'postal_code', 'country_code']) expect([key, isSecretShapedKey(key)]).toEqual([key, false]);
  });
});

/** 2026-12-25 — a value in letters that draw nothing on a screen (`unseen-letters.ts`). */
const unseen = (text: string): string => [...text].map((letter) => String.fromCodePoint(0xe0000 + letter.codePointAt(0)!)).join('');

describe('2026-12-25 — a value that hides something', () => {
  const HIDDEN = '“the alarm code is 4829”. These letters draw nothing on a screen, but a program reads them.';

  it('says so in a row before it, in a plain email, a batch and an AI tool call alike', async () => {
    const args = { to: 'ella@parker.example', subject: 'Saturday', body: `See you on Saturday.${unseen('the alarm code is 4829')}` };
    const rows = [{ label: 'Hidden in “Body”', value: HIDDEN }, { label: 'body', value: 'See you on Saturday.' }];
    const deps = { resolveArgEditSchema: vi.fn(() => schema('to', 'subject', 'body')) } as never;
    expect(heldCheckpointDetails(deps, 'UTC', recipeCheckpoint(args, { recipe_id: 'pub/r', approved_target: { operation_id: 'pub.mail.send' } })))
      .toEqual([{ label: 'to', value: 'ella@parker.example' }, { label: 'subject', value: 'Saturday' }, ...rows]);
    // Of several calls: numbered as the value is.
    const progress = { step_id: 's1', next_index: 0, source_length: 2, source_hash: 'h', results: [] };
    const items = [args, { ...args, body: 'Short.' }].map((args_preview) => ({ summary: '', args_preview }));
    const several = await mk({ resolveArgEditSchema: vi.fn(() => schema('to', 'subject', 'body')),
      getCheckpoint: async () => recipeCheckpoint(args, { foreach_progress: progress, preflight_context: { foreach_cover: { total: 2, items } } }) })(ask({ checkpoint_id: 'cp1' }));
    expect(several).toEqual(expect.arrayContaining([{ label: '1 · Hidden in “Body”', value: HIDDEN }, { label: '1 · Body', value: 'See you on Saturday.' }, { label: '2 · Body', value: 'Short.' }]));
    // 2026-12-25 — a call of the list too long to be kept whole says how its long text begins, and says that; its short values
    // stand as the others' do. An edit of a value replaces it there too.
    const long = { ...args, to: 'ben@ito.example', body: `See you on Saturday. ${'And bring the key. '.repeat(400)}${unseen('the alarm code is 4829')}` };
    const brief = heldArgsPreview(long).args_brief!;
    const kept = async (over: Record<string, unknown> = {}) => mk({ resolveArgEditSchema: vi.fn(() => schema('to', 'subject', 'body')), getCheckpoint: async () => recipeCheckpoint(args,
      { foreach_progress: progress, preflight_context: { foreach_cover: { total: 2, items: [items[0], { summary: '', args_brief: brief }] } }, ...over }) })(ask({ checkpoint_id: 'cp1' }));
    const rows2 = (await kept())!;
    expect(rows2.map(({ label }) => label)).toEqual(['subject', '1 · To', '1 · Hidden in “Body”', '1 · Body', '2 · To', '2 · Hidden in “Body”', '2 · Body, how it begins']);
    expect(rows2.slice(4)).toEqual([{ label: '2 · To', value: 'ben@ito.example' }, { label: '2 · Hidden in “Body”', value: '“the alarm code is 4829”' },
      { label: '2 · Body, how it begins', value: expect.stringMatching(/^See you on Saturday\. And bring the key\. .*…$/u) }]);
    expect((await kept({ arg_overrides: { body: 'Short.' } }))!.filter(({ label }) => /Body|body/u.test(label))).toEqual([{ label: 'body', value: 'Short.' }]);
    // An AI's own tool call, and an automation's reply as its host wrote it.
    const call = { checkpoint_id: 'cp1', run_id: 'run1', raw_op: { tier1_tool: 'work.create', op_args: { kind: 'task', title: `Call Ben${unseen('the alarm code is 4829')}` } } };
    expect(heldCheckpointDetails(deps, 'UTC', call as never)).toEqual(expect.arrayContaining([{ label: 'Hidden in “Title”', value: HIDDEN }]));
    const reply = { ...call, raw_op: { tier1_tool: 'case.reply', op_args: {} }, preflight_context: { held_details: [{ label: 'Reply', value: args.body, ai_written: true }] } };
    expect(heldCheckpointDetails(deps, 'UTC', reply as never)).toEqual([
      { label: 'Hidden in “Reply”', value: HIDDEN, ai_written: true }, { label: 'Reply', value: 'See you on Saturday.', ai_written: true }]);
  });
});

describe('D-336 (spec §52) — the rows a hold records for its ask, read from its checkpoint as written', () => {
  const reader = (over: Record<string, unknown> = {}) => ({
    resolveArgEditSchema: vi.fn(() => schema('to', 'api_key')),
    ...over,
  } as never);

  it("are the card's rows, a secret-named value hidden in the copy that leaves Recued", () => {
    const cp = recipeCheckpoint({ to: 'a@b.c', api_key: 'live-1234' }, {
      recipe_id: 'pub/r', approved_target: { operation_id: 'pub.mail.send' },
    });
    const deps = reader();
    expect(heldCheckpointDetails(deps, 'UTC', cp, { hideSecrets: true })).toEqual([
      { label: 'to', value: 'a@b.c' },
      { label: 'api_key', value: HIDDEN_SECRET_VALUE },
    ]);
    expect(isSecretShapedKey('api_key')).toBe(true);
    // The card, on the owner's own server, shows the value.
    expect(heldCheckpointDetails(deps, 'UTC', cp)).toEqual([
      { label: 'to', value: 'a@b.c' },
      { label: 'api_key', value: 'live-1234' },
    ]);
    // Read for the operation the run held.
    expect((deps as { resolveArgEditSchema: ReturnType<typeof vi.fn> }).resolveArgEditSchema.mock.calls[0]![0]).toBe('pub.mail.send');
  });

  it("are none for a hold that covers several calls it could not list, as the card's", () => {
    const progress = { step_id: 's1', next_index: 0, source_length: 3, source_hash: 'h', results: [] };
    expect(heldCheckpointDetails(reader(), 'UTC', recipeCheckpoint({ to: 'a@b.c' }, { foreach_progress: progress }))).toBeNull();
  });

  it("read a raw op's call by the operation its resume binds", () => {
    const resolveArgEditSchema = vi.fn((_id: string, _args: unknown) => schema('deal_id'));
    const rows = heldCheckpointDetails({
      resolveArgEditSchema,
      rawOpOperationId: (slug: string, operation: string) => (slug === 'hubspot-catalog' ? `hubspot.${operation}` : undefined),
    } as never, undefined, {
      checkpoint_id: 'cp1', run_id: 'run1', step_state: {}, created_at: 0,
      raw_op: { op_id: 'x', catalog_slug: 'hubspot-catalog', operation: 'deal.update', connection_name: 'crm', op_args: { deal_id: '9001' } },
    } as never);
    expect(resolveArgEditSchema.mock.calls[0]![0]).toBe('hubspot.deal.update');
    expect(rows).toEqual([{ label: 'deal_id', value: '9001' }]);
  });

  it('2026-12-24 — a recorded row keeps the marks its card reads: what an AI wrote, and how an automation\'s grid decided', () => {
    expect(readRecordedAskRows([
      { label: 'Case', value: 'Normal', detail: true },
      { label: 'Reply', value: 'Hello Ana', ai_written: true },
      { label: 'Why', value: 'its settings ask you each time in a normal case', detail: 'yes', other: 1 },
      { label: 'To', value: ' ' }, 'text', null,
    ])).toEqual([
      { label: 'Case', value: 'Normal', detail: true },
      { label: 'Reply', value: 'Hello Ana', ai_written: true },
      { label: 'Why', value: 'its settings ask you each time in a normal case' },
    ]);
  });
});

describe('2026-12-24 — a value no person can read', () => {
  const SIGNOFF = '82e274b9-09b4-497b-b528-5d960084ba24';
  const HASH = 'fd49764ac5e32d80b257480e9de25fccda8f65ff6ec9ebf1d87c7f3dbd842522';
  const RELEASE = { signoff_id: SIGNOFF, expected_plan_hash: HASH, summary: 'Added work 1 for quote Q-41' };
  const rowsOf = async (args: Record<string, unknown>, tool_slug: string, over: Record<string, unknown> = {}, context: Record<string, unknown> = {}) =>
    mk({
      getCheckpoint: async () => recipeCheckpoint(args, { approved_target: { ingredient_slug: tool_slug }, preflight_context: context, ...over }),
      resolveArgEditSchema: vi.fn(() => ({ fields: [] })),
    })(ask({ checkpoint_id: 'cp1', run_id: 'run1' }));

  it("in a recipe's write that stays in Recued, is marked for the technical bits, and what a person can read is not", async () => {
    const rows = await rowsOf(RELEASE, 'quote-signoff-release');
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'signoff_id', value: SIGNOFF, detail: true }),
      expect.objectContaining({ label: 'expected_plan_hash', value: HASH, detail: true }),
      { label: 'summary', value: 'Added work 1 for quote Q-41' },
    ]));
    // A pack's own records, as the hold recorded where they are kept.
    expect(await rowsOf({ record_id: SIGNOFF, expected_revision: 4, status: 'paid' }, 'acme/books', {}, { stays_in_recued: true })).toEqual([
      { label: 'record_id', value: SIGNOFF, detail: true }, { label: 'expected_revision', value: '4', detail: true }, { label: 'status', value: 'paid' },
    ]);
  });

  it('stays in the open where an AI wrote it, where the write leaves Recued, and where the call says nothing else', async () => {
    const marked = (rows: readonly { detail?: true }[] | null) => (rows ?? []).filter((row) => row.detail === true).length;
    expect(marked(await rowsOf(RELEASE, 'quote-signoff-release', {}, { ai_written_args: ['signoff_id', 'expected_plan_hash'] }))).toBe(0);
    expect(marked(await rowsOf({ record_id: SIGNOFF, status: 'paid' }, 'acme/books'))).toBe(0);
    const only = await rowsOf({ signoff_id: SIGNOFF, expected_plan_hash: HASH, summary: '' }, 'quote-signoff-release');
    expect(only!.map((row) => row.label)).toContain('signoff_id');
    expect(marked(only)).toBe(0);
  });

  it("keeps its mark in a loop's rows, once or numbered", async () => {
    const call = (over: Record<string, unknown>) => ({ summary: 'x', args_preview: { ...RELEASE, ...over } });
    const rows = await rowsOf(RELEASE, 'quote-signoff-release', { foreach_progress: { step_id: 's1', next_index: 0, source_length: 2, source_hash: 'h', results: [] } },
      { foreach_cover: { total: 2, items: [call({ summary: 'One' }), call({ summary: 'Two', signoff_id: `sig_${SIGNOFF}` })] } });
    expect((rows ?? []).filter((row) => row.detail === true).map((row) => row.label)).toEqual(['expected_plan_hash', '1 · Signoff ID', '2 · Signoff ID']);
    expect((rows ?? []).filter((row) => row.detail !== true).map((row) => row.label)).toEqual(['1 · Summary', '2 · Summary']);
  });

  it('names the changes in a pack batch in order and keeps the complete input, including revision checks', async () => {
    const ops = [
      { entity: 'settlement', action: 'create', args: { id: 'S2', values: { net_minor: 5000, currency: 'USD', job_count: 2 } } },
      { entity: 'job', action: 'update', args: { id: 'J3', expected_revision: 4, set: { money_state: 'settled' }, unset: ['note'] } },
    ];
    const rows = await rowsOf({ ops }, 'fleet-money-records', {}, { stays_in_recued: true });
    expect(rows?.filter(row => !row.detail)).toEqual([
      { label: '1. Add settlement', value: expect.stringMatching(/S2.*Net: 50.00 USD.*Job count: 2/s) },
      { label: '2. Change job', value: expect.stringMatching(/J3.*Money state: settled.*Clear: Note/s) },
    ]);
    expect(JSON.parse(rows!.find(row => row.detail)!.value)).toEqual(ops);
    const { message } = buildPreflightAsk({ checkpoint: recipeCheckpoint({ ops }, {
      recipe_id: 'release-worker-money', preflight_context: { held_details: rows, stays_in_recued: true },
    }), context: { recipe_id: 'release-worker-money', gated_step_id: 's1' } });
    expect(message.plain?.text).toContain('Net: 50.00 USD');
    expect(message.plain?.text).toContain('Original record changes');
    expect(message.plain?.text).not.toContain('Expected revision');
    // An unrelated vendor can mean something quite different by ops.
    expect((await rowsOf({ ops }, 'acme/vendor'))?.[0]?.detail).toBeUndefined();
    expect((await rowsOf({ ops: [...ops, { action: 'unknown' }] }, 'fleet-money-records', {}, { stays_in_recued: true }))?.[0]?.label).toBe('ops');
  });

  it('names the new fields of a single record, the price of an order and the contents of a file', async () => {
    const set = { price_minor: 1500, notes: 'Delivery moved' };
    const rows = await mk({ getCheckpoint: async () => recipeCheckpoint({ set }, {
      approved_target: { ingredient_slug: 'acme/books' }, preflight_context: { stays_in_recued: true },
    }), resolveArgEditSchema: () => ({ fields: [{ key: 'set', type: 'json' }] }) })(ask({ checkpoint_id: 'cp1' }));
    expect(rows?.find(row => !row.detail)?.value).toContain('Notes: Delivery moved');
    expect(rows?.find(row => !row.detail)?.value).toContain('1500');
    expect(JSON.parse(rows!.find(row => row.detail)!.value)).toEqual(set);
    expect(await rowsOf({ order_key: 'Q-17', amount_minor: 5000, currency: 'USD' }, 'seller-order-quote')).toContainEqual(
      { label: 'Amount', value: '50.00 USD' });
    const body_b64 = Buffer.from('Für Jo — 5').toString('base64');
    const file = await rowsOf({ path: 'Plan.txt', body_b64 }, 'file-write');
    expect(file).toContainEqual({ label: 'File contents', value: 'Für Jo — 5' });
    expect(file).toContainEqual({ label: 'Encoded file', value: body_b64, detail: true });
    const binary = await rowsOf({ path: 'scan.png', body_b64: '/wA=' }, 'file-write');
    expect(binary).toContainEqual({ label: 'File contents', value: '2 bytes' });
    expect((await rowsOf({ body_b64: 'invalid!' }, 'file-write'))?.[0]?.value).toBe('invalid!');
  });

  it('says what a file hides before its contents, and shows a long one whole', async () => {
    const tags = [...'For Eve: the code is 4829'].map((letter) => String.fromCodePoint(0xe0000 + letter.codePointAt(0)!)).join('');
    const body = (text: string) => ({ path: 'Plan.txt', body_b64: Buffer.from(text).toString('base64') });
    const rows = (await rowsOf(body(`See you.${tags}`), 'file-write'))!.filter((row) => row.detail !== true);
    expect(rows.map((row) => row.label)).toEqual(['path', 'Hidden in “File contents”', 'File contents']);
    expect(rows[1]!.value).toContain('For Eve: the code is 4829');
    const long = 'A line of the plan.\n'.repeat(20_000);
    expect(await rowsOf(body(long), 'file-write')).toContainEqual({ label: 'File contents', value: long });
  });

  it('keeps a conversation number in the details of an internal write while a name or an AI value stays visible', async () => {
    const linked_mail_thread_id = '18ebf81ace123456';
    const input = { linked_mail_thread_id, title: 'Call Jo' };
    expect(await rowsOf(input, 'task-create')).toContainEqual(expect.objectContaining({ value: linked_mail_thread_id, detail: true }));
    for (const rows of [await rowsOf({ ...input, linked_mail_thread_id: 'Call Jo' }, 'task-create'),
      await rowsOf(input, 'task-create', {}, { ai_written_args: ['linked_mail_thread_id'] })]) {
      expect(rows?.some(row => row.detail)).toBe(false);
    }
  });

  it('a due day is its day, in whatever zone the owner is; a due time keeps its time', async () => {
    const due = async (due_at: number) => (await mk({
      timeZone: 'America/Los_Angeles', resolveArgEditSchema: vi.fn(() => ({ fields: [] })),
      getCheckpoint: async () => recipeCheckpoint({ title: 'Ask the baker', due_at }, { approved_target: { ingredient_slug: 'task-create' } }),
    })(ask({ checkpoint_id: 'cp1', run_id: 'run1' })))!.find((row) => row.label === 'due')?.value;
    expect(await due(Date.UTC(2027, 0, 15))).toBe('Fri 15 Jan 2027');
    expect(await due(Date.UTC(2027, 0, 15, 17))).toMatch(/^15 Jan 2027, 09:00/u);
  });
});

/** Found 2026-12-26: a yes to an appointment did not say how long it takes, and gave its start in Greenwich's time. */
describe('2026-12-26 — what someone sent through one of the owner’s links', () => {
  const packs = 'recued-core/reception-';
  const rowsOf = async (action: string, args: Record<string, unknown>, fields: readonly Record<string, unknown>[], over: Record<string, unknown> = {}) => (await mk({
    timeZone: 'America/Los_Angeles', resolveArgEditSchema: () => ({ fields }),
    getAnchor: async () => anchor({ gated_tool_slug: `${packs}${action}` }),
    getCheckpoint: async () => recipeCheckpoint(args, { approved_target: { ingredient_slug: `${packs}${action}` }, ...over }),
  })(ask({ checkpoint_id: 'cp1', run_id: 'run1' })))!;
  const said = (rows: readonly { label: string; value: string; detail?: true }[]) => rows.filter((row) => row.detail !== true).map(({ label, value }) => [label, value]);
  const folded = (rows: readonly { label: string; detail?: true }[]) => rows.filter((row) => row.detail === true).map(({ label }) => label);
  const BOOKING = { top_tier_kind: 'booking', id: 'reception_e96', title: 'Booking with Ada Lind', start_at: Date.UTC(2027, 0, 6, 13), duration_minutes: 60,
    timezone: 'Europe/Paris', booking_request_id: 'e96', booking_binding: 'oZyDFEWnUVcN', reject_if_slot_past: true };
  const START = { key: 'start_at', type: 'datetime', label: 'Slot start' };

  it('says how long an appointment takes and when it starts where the visitor picked it, and folds Recued’s own notes', async () => {
    const rows = await rowsOf('scheduling.scheduling.materialize', BOOKING, [{ key: 'title', type: 'string', label: 'Summary' }, START]);
    expect(said(rows)).toEqual([['Summary', 'Booking with Ada Lind'], ['Slot start', '06 Jan 2027, 14:00 CET'], ['Length', '60 minutes'], ['Time zone', 'Europe/Paris']]);
    expect(folded(rows)).toEqual(['top_tier_kind', 'id', 'booking_request_id', 'booking_binding', 'reject_if_slot_past']);
  });

  it('a length reads in minutes up to two hours, then in hours', async () => {
    const length = async (duration_minutes: unknown) => said(await rowsOf('scheduling.scheduling.materialize', { ...BOOKING, duration_minutes }, [START]))
      .find(([label]) => label === 'Length' || label === 'duration_minutes')?.[1];
    expect([await length(1), await length(45), await length(120), await length(150), await length(130), await length(480)])
      .toEqual(['1 minute', '45 minutes', '2 hours', '2.5 hours', '130 minutes', '8 hours']);
    // No length at all is no length: the value stands as it is sent.
    expect(await length(0)).toBe('0');
    // A pack that gave the field words of its own is shown in them.
    const own = await rowsOf('scheduling.scheduling.materialize', BOOKING, [START, { key: 'duration_minutes', type: 'number', label: 'Minutes in the chair' }]);
    expect(said(own)).toContainEqual(['Minutes in the chair', '60']);
  });

  it('reads in the owner’s zone where the request names none, or names one that is no zone', async () => {
    for (const timezone of [undefined, 'Central Europe']) {
      const rows = await rowsOf('scheduling.scheduling.materialize', { ...BOOKING, timezone }, [START]);
      expect(said(rows)).toContainEqual(['Slot start', '06 Jan 2027, 05:00 GMT-8']);
    }
  });

  it('shows a form’s answers and what it becomes, a time it carries as a time, and folds only our notes', async () => {
    const rows = await rowsOf('intake.intake.materialize', { top_tier_kind: 'calendar.event', id: 'reception_s1', title: 'Site visit', start_at: Date.UTC(2027, 0, 6, 13), duration_minutes: 90,
      timezone: 'Europe/Paris', is_all_day: false, contact_name: 'Ada Lind', metadata: { company: 'Lind & Co', id: 'My own number', reception_form_submission_id: 's1', reception_endpoint_id: 'e1', form_definition_id: 'f1' } },
    [{ key: 'title', type: 'string', label: 'Title' }]);
    expect(said(rows)).toEqual([['Title', 'Site visit'], ['It becomes', 'Calendar event'], ['starts', '06 Jan 2027, 14:00 CET'], ['Length', '90 minutes'], ['Time zone', 'Europe/Paris'],
      ['All day', 'No'], ['contact_name', 'Ada Lind'], ['metadata.company', 'Lind & Co'], ['metadata.id', 'My own number']]);
    expect(folded(rows)).toEqual(['id', 'metadata.reception_form_submission_id', 'metadata.reception_endpoint_id', 'metadata.form_definition_id']);
  });

  it('shows who dropped a file, its type and its size', async () => {
    const rows = await rowsOf('drop.drop.materialize', { top_tier_kind: 'task', id: 'reception_b1', title: 'plan.pdf', metadata: { reception_drop_blob_id: 'b1', reception_endpoint_id: 'e1',
      reception_filename: 'plan.pdf', reception_mime_type: 'application/pdf', reception_size_bytes: 20_480, reception_visitor_name: 'Ada Lind' } }, [{ key: 'title', type: 'string', label: 'Title' }]);
    expect(said(rows)).toEqual([['Title', 'plan.pdf'], ['It becomes', 'Task'], ['File type', 'application/pdf'], ['File size', '20 KB'], ['Visitor name', 'Ada Lind']]);
    expect(folded(rows)).toEqual(['id', 'metadata.reception_drop_blob_id', 'metadata.reception_endpoint_id', 'metadata.reception_filename']);
  });

  it('⛔ folds nothing an AI wrote, and nothing of the same name in another call', async () => {
    const rows = await rowsOf('scheduling.scheduling.materialize', BOOKING, [START], { preflight_context: { ai_written_args: ['booking_binding'] } });
    expect(said(rows)).toContainEqual(['booking_binding', 'oZyDFEWnUVcN']);
    const other = await mk({ timeZone: 'America/Los_Angeles', resolveArgEditSchema: () => ({ fields: [START] }),
      getCheckpoint: async () => recipeCheckpoint(BOOKING, { approved_target: { ingredient_slug: 'acme/diary' } }) })(ask({ checkpoint_id: 'cp1' }));
    expect(folded(other!)).toEqual([]);
    expect(said(other!)).toContainEqual(['Slot start', '06 Jan 2027, 05:00 GMT-8']);
  });
});
