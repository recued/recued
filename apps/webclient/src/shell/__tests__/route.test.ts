/** §D.shell — the central `#surface/subview/item[/subtab]` router (R16).
 *
 *  Replaces the prior split scheme (`#surface` + a per-surface `?key=value`
 *  tail). These tests pin: surface resolution + the default fall-through, the
 *  decoded positional segment tail (incl. a `/`-bearing `publisher/name` id),
 *  serialize↔parse round-tripping, normalization, and the deep-link remount
 *  decision the shell's hash listener leans on.
 */
import { describe, expect, it } from 'vitest';
import {
  WEBCLIENT_DEFAULT_ROUTE,
  WEBCLIENT_DEEP_LINK_ROUTES,
  WEBCLIENT_ROUTE_IDS,
  kitchenEditRecipeId,
  kitchenNewRecipeSeed,
  kitchenPackDraftId,
  normalizeShellHash,
  parseChatAnswerAddress,
  parseChatCarryOnAddress,
  parseChatCasesAddress,
  parseChatPlanAddress,
  parseChatSessionAddress,
  parseDataEntityVerificationAddress,
  parseFileSourceSlug,
  parseAiAutomationLogCounted,
  parseLogsRunAddress,
  parseRouteFromHash,
  parseShellRoute,
  parseSourceRecordAddress,
  parseSourceRecordVerificationAddress,
  serializeAiAutomationLogAddress,
  serializeChatAnswerAddress,
  serializeChatCarryOnAddress,
  serializeChatCasesAddress,
  serializeChatPlanAddress,
  serializeChatSessionAddress,
  serializeDataEntityVerificationAddress,
  serializeLogsRunAddress,
  serializeRecipeRunsAddress,
  serializeShellRoute,
  serializeSourceRecordAddress,
  serializeSourceRecordVerificationAddress,
  shellItem,
  shellSubtab,
  shellSubview,
  shouldRemountForSameRoute,
} from '../route.js';

describe('§D.shell — parseShellRoute', () => {
  it('resolves a bare surface with no segments', () => {
    expect(parseShellRoute('#logs')).toEqual({ surface: 'logs', segments: [] });
  });

  it('tolerates a missing `#`, a leading `/`, and a `#/` combo', () => {
    expect(parseShellRoute('logs').surface).toBe('logs');
    expect(parseShellRoute('/logs').surface).toBe('logs');
    expect(parseShellRoute('#/logs').surface).toBe('logs');
  });

  it('splits the positional segment tail after the surface', () => {
    expect(parseShellRoute('#contracts/abc/ops')).toEqual({
      surface: 'contracts',
      segments: ['abc', 'ops'],
    });
    expect(parseShellRoute('#connections/mail/acct-1')).toEqual({
      surface: 'connections',
      segments: ['mail', 'acct-1'],
    });
  });

  it('URL-decodes each segment (space + a `/`-bearing publisher/name id)', () => {
    expect(parseShellRoute('#logs/run%202').segments).toEqual(['run 2']);
    // A `publisher/name` recipe id encodes its slash as %2F so it stays ONE
    // segment rather than splitting into two.
    expect(parseShellRoute('#recipes/recued-core%2Fmail-post').segments).toEqual([
      'recued-core/mail-post',
    ]);
  });

  it('collapses empty segments (a trailing or doubled slash)', () => {
    expect(parseShellRoute('#logs//run-1/').segments).toEqual(['run-1']);
  });

  it('degrades an unknown surface to the default route', () => {
    expect(parseShellRoute('#bogus/x').surface).toBe(WEBCLIENT_DEFAULT_ROUTE);
    expect(parseShellRoute('').surface).toBe(WEBCLIENT_DEFAULT_ROUTE);
    expect(parseShellRoute('#').surface).toBe(WEBCLIENT_DEFAULT_ROUTE);
  });

  it('tolerates a legacy `?query` tail on the surface but DROPS the value', () => {
    // No compat shim (pre-launch): the surface still resolves, but the old
    // query value is not recovered as a segment.
    expect(parseShellRoute('#reception?foo=bar')).toEqual({
      surface: 'reception',
      segments: [],
    });
    expect(parseShellRoute('#logs?run_id=run-1')).toEqual({
      surface: 'logs',
      segments: [],
    });
  });

  it('never throws on a malformed percent-escape — returns it raw', () => {
    expect(parseShellRoute('#logs/%').segments).toEqual(['%']);
  });
});

describe('§D.shell — parseRouteFromHash (route discriminator)', () => {
  it('returns just the surface of a deep link', () => {
    expect(parseRouteFromHash('#logs/run-1')).toBe('logs');
    expect(parseRouteFromHash('#settings/ai-models')).toBe('settings');
    expect(parseRouteFromHash('#contracts/<id>/ops')).toBe('contracts');
  });

  it('falls back to the default for empty / unknown hashes', () => {
    expect(parseRouteFromHash('')).toBe(WEBCLIENT_DEFAULT_ROUTE);
    expect(parseRouteFromHash('#nope')).toBe(WEBCLIENT_DEFAULT_ROUTE);
  });
});

describe('§D.shell — segment aliases', () => {
  it('names segments 0/1/2 as subview/item/subtab', () => {
    const route = parseShellRoute('#contracts/c-1/entities/data.mail');
    expect(shellSubview(route)).toBe('c-1');
    expect(shellItem(route)).toBe('entities');
    expect(shellSubtab(route)).toBe('data.mail');
  });

  it('returns null for an absent segment', () => {
    const route = parseShellRoute('#logs');
    expect(shellSubview(route)).toBeNull();
    expect(shellItem(route)).toBeNull();
    expect(shellSubtab(route)).toBeNull();
  });
});

describe('§D.shell — kitchenEditRecipeId (Edit→Kitchen)', () => {
  it('resolves the recipe id from `#kitchen/recipe/<id>`', () => {
    expect(kitchenEditRecipeId(parseShellRoute('#kitchen/recipe/daily-brief'))).toBe(
      'daily-brief',
    );
    // Slash-bearing publisher/name ids survive the encoded round-trip.
    expect(
      kitchenEditRecipeId(parseShellRoute(serializeShellRoute('kitchen', 'recipe', 'recued-core/mail-post'))),
    ).toBe('recued-core/mail-post');
  });

  it('returns null for the pack editor + bare kitchen (→ pack editor falls through)', () => {
    expect(kitchenEditRecipeId(parseShellRoute('#kitchen'))).toBeNull();
    expect(kitchenEditRecipeId(parseShellRoute('#kitchen/pack'))).toBeNull();
    expect(kitchenEditRecipeId(parseShellRoute('#kitchen/pack/draft-1'))).toBeNull();
    // `#kitchen/recipe` with no id → null (malformed; degrades to pack editor).
    expect(kitchenEditRecipeId(parseShellRoute('#kitchen/recipe'))).toBeNull();
  });

  it('returns null when the surface is not kitchen', () => {
    expect(kitchenEditRecipeId(parseShellRoute('#recipes/recipe/x'))).toBeNull();
  });
});

describe('§D.shell — kitchenNewRecipeSeed', () => {
  it('resolves a form-response seed without confusing it with an installed recipe', () => {
    const hash = serializeShellRoute(
      'kitchen',
      'new',
      'form-response',
      'forms/client intake',
    );
    const route = parseShellRoute(hash);
    expect(kitchenNewRecipeSeed(route)).toEqual({
      kind: 'form_response',
      form_definition_id: 'forms/client intake',
    });
    // D-219 item 2b — the sibling seed. ⚠ Narrowed on `kind` before either
    // payload is read: the seed became a UNION, and reading a member's field
    // off the union is exactly what the discriminator exists to prevent.
    const draftRoute = parseShellRoute(
      serializeShellRoute('kitchen', 'new', 'execution-case', 'abc123'),
    );
    expect(kitchenNewRecipeSeed(draftRoute)).toEqual({
      kind: 'execution_case',
      draft_key: 'abc123',
    });
    // …and an unknown seed kind is not a seed at all.
    expect(kitchenNewRecipeSeed(parseShellRoute(
      serializeShellRoute('kitchen', 'new', 'nonsense', 'x'),
    ))).toBeNull();
    expect(kitchenEditRecipeId(route)).toBeNull();
    expect(kitchenEditRecipeId(parseShellRoute('#kitchen/recipe/new'))).toBe('new');

    const paddedId = '  forms/client intake  ';
    expect(kitchenNewRecipeSeed(parseShellRoute(serializeShellRoute(
      'kitchen',
      'new',
      'form-response',
      paddedId,
    ))))
      .toEqual({ kind: 'form_response', form_definition_id: paddedId });
  });

  it('fails closed for incomplete, unrelated, and empty seed routes', () => {
    expect(kitchenNewRecipeSeed(parseShellRoute('#kitchen/new'))).toBeNull();
    expect(kitchenNewRecipeSeed(parseShellRoute('#kitchen/new/form-response'))).toBeNull();
    expect(kitchenNewRecipeSeed(parseShellRoute('#kitchen/new/other/form-1'))).toBeNull();
    expect(
      kitchenNewRecipeSeed(parseShellRoute('#kitchen/new/form-response/form-1/extra')),
    ).toBeNull();
    expect(kitchenNewRecipeSeed(parseShellRoute('#recipes/new/form-response/form-1'))).toBeNull();
  });
});

describe('§D.shell — kitchenPackDraftId (Edit→Kitchen pack editor)', () => {
  it('resolves the draft id from `#kitchen/pack/<draft_id>`', () => {
    expect(kitchenPackDraftId(parseShellRoute('#kitchen/pack/draft-1'))).toBe('draft-1');
  });

  it('returns null for `#kitchen/pack` (fresh) and bare `#kitchen`', () => {
    expect(kitchenPackDraftId(parseShellRoute('#kitchen/pack'))).toBeNull();
    expect(kitchenPackDraftId(parseShellRoute('#kitchen'))).toBeNull();
  });

  it('does not treat the recipe-editor marker as a pack draft', () => {
    expect(kitchenPackDraftId(parseShellRoute('#kitchen/recipe/r-1'))).toBeNull();
  });

  it('returns null when the surface is not kitchen', () => {
    expect(kitchenPackDraftId(parseShellRoute('#packs/pack/x'))).toBeNull();
  });
});

describe('§D.shell — serializeShellRoute', () => {
  it('builds a bare-surface hash', () => {
    expect(serializeShellRoute('chat')).toBe('#chat');
  });

  it('joins an ordered segment tail', () => {
    expect(serializeShellRoute('settings', 'ai-models')).toBe('#settings/ai-models');
    expect(serializeShellRoute('contracts', 'c-1', 'ops')).toBe('#contracts/c-1/ops');
  });

  it('drops null / undefined / empty segments', () => {
    expect(serializeShellRoute('logs', null, undefined, '')).toBe('#logs');
    expect(serializeShellRoute('logs', 'run-1', undefined)).toBe('#logs/run-1');
  });

  it('URL-encodes segment values so a `/` or space survives the path', () => {
    expect(serializeShellRoute('recipes', 'recued-core/mail-post')).toBe(
      '#recipes/recued-core%2Fmail-post',
    );
    expect(serializeShellRoute('logs', 'run 2')).toBe('#logs/run%202');
  });

  it('round-trips parse(serialize(...)) for slash + space bearing ids', () => {
    for (const id of ['recued-core/mail-post', 'run 2', 'plain-id', 'a/b/c']) {
      const route = parseShellRoute(serializeShellRoute('recipes', id));
      expect(route).toEqual({ surface: 'recipes', segments: [id] });
    }
  });
});

describe('Files source addresses', () => {
  it('decodes a source slug and keeps record addresses distinct', () => {
    expect(parseFileSourceSlug(parseShellRoute('#data/files/source/remote%3Aprojects%2F24'))).toBe('remote:projects/24');
    expect(parseFileSourceSlug(parseShellRoute('#data/files/source'))).toBeNull();
    expect(parseFileSourceSlug(parseShellRoute('#data/files/record/source/file-24'))).toBeNull();
  });
});

describe('§D.shell — Chat citation round-trip routes', () => {
  it('round-trips an account-qualified Data record with its Chat answer', () => {
    const href = serializeSourceRecordAddress({
      tab: 'mail',
      collectionSlug: 'gmail/work',
      recordId: 'mail:abc 123',
      returnToChat: {
        sessionId: 'chat/1',
        messageId: 'message 2',
      },
    });
    expect(href).toBe(
      '#data/mail/record/gmail%2Fwork/mail%3Aabc%20123/return/chat/'
      + 'chat%2F1/message%202',
    );
    expect(parseSourceRecordAddress(parseShellRoute(href))).toEqual({
      tab: 'mail',
      collectionSlug: 'gmail/work',
      recordId: 'mail:abc 123',
      returnToChat: {
        sessionId: 'chat/1',
        messageId: 'message 2',
      },
    });
  });

  it('round-trips an account-qualified source record back to its exact run', () => {
    const href = serializeSourceRecordAddress({
      tab: 'calendar',
      collectionSlug: 'work/calendar',
      recordId: 'event 42',
      returnToRun: {
        runId: 'run/one',
        returnToChat: {
          sessionId: 'chat 1',
          planId: 'plan/2',
        },
      },
      verificationRelationship: 'derived',
    });
    expect(href).toBe(
      '#data/calendar/record/work%2Fcalendar/event%2042/'
      + 'relationship/derived/return/logs/run%2Fone/return/chat/'
      + 'session/chat%201/plan/plan%2F2',
    );
    expect(parseSourceRecordAddress(parseShellRoute(href))).toEqual({
      tab: 'calendar',
      collectionSlug: 'work/calendar',
      recordId: 'event 42',
      returnToRun: {
        runId: 'run/one',
        returnToChat: {
          sessionId: 'chat 1',
          planId: 'plan/2',
        },
      },
      verificationRelationship: 'derived',
    });
  });

  it('round-trips an ordinary durable Chat session without claiming an answer target', () => {
    const href = serializeChatSessionAddress({ sessionId: 'chat/1' });
    expect(href).toBe('#chat/session/chat%2F1');
    expect(parseChatSessionAddress(parseShellRoute(href))).toEqual({
      sessionId: 'chat/1',
    });
    expect(parseChatSessionAddress(
      parseShellRoute('#chat/session/chat-1/answer/message-1'),
    )).toBeNull();
    expect(parseChatSessionAddress(parseShellRoute('#chat/session'))).toBeNull();
  });

  it('D-410 slice 4b — round-trips an AI automation\'s link to its cases, which names an automation and nothing else', () => {
    const href = serializeChatCasesAddress({ automationId: 'dsh_desk' });
    expect(href).toBe('#chat/cases/dsh_desk');
    expect(parseChatCasesAddress(parseShellRoute(href))).toEqual({ automationId: 'dsh_desk' });
    // Every automation's cases, as the Chats filter names them.
    expect(parseChatCasesAddress(parseShellRoute('#chat/cases/any'))).toEqual({ automationId: 'any' });
    for (const hash of ['#chat/cases', '#chat/cases/dsh_desk/more', '#chat/session/dsh_desk', '#chat/cases/all',
      `#chat/cases/${encodeURIComponent('dsh_desk; x')}`, '#chat/cases/desk']) {
      expect(parseChatCasesAddress(parseShellRoute(hash))).toBeNull();
    }
    // It names an automation, never a chat.
    expect(parseChatSessionAddress(parseShellRoute(href))).toBeNull();
  });

  it('D-402 slice E4b — round-trips a run carried on in Chat, the address the server links', () => {
    const href = serializeChatCarryOnAddress({ runId: 'run 1/a' });
    // The server's `carryOnLink` writes the same address (encodeURIComponent of the run id).
    expect(href).toBe(`#chat/carry-on/${encodeURIComponent('run 1/a')}`);
    expect(parseChatCarryOnAddress(parseShellRoute(href))).toEqual({ runId: 'run 1/a' });
    expect(parseChatCarryOnAddress(parseShellRoute('#chat/carry-on'))).toBeNull();
    expect(parseChatCarryOnAddress(parseShellRoute('#chat/carry-on/run-1/more'))).toBeNull();
    expect(parseChatCarryOnAddress(parseShellRoute('#chat/session/run-1'))).toBeNull();
    // It names a run, never a chat.
    expect(parseChatSessionAddress(parseShellRoute(href))).toBeNull();
  });

  it('round-trips a durable Chat answer and rejects incomplete route tails', () => {
    const href = serializeChatAnswerAddress({
      sessionId: 'chat/1',
      messageId: 'message 2',
    });
    expect(href).toBe('#chat/session/chat%2F1/answer/message%202');
    expect(parseChatAnswerAddress(parseShellRoute(href))).toEqual({
      sessionId: 'chat/1',
      messageId: 'message 2',
    });
    expect(parseChatAnswerAddress(
      parseShellRoute('#chat/session/chat-1'),
    )).toBeNull();
    expect(parseSourceRecordAddress(
      parseShellRoute('#data/mail/record/work'),
    )).toBeNull();
    expect(parseSourceRecordAddress(
      parseShellRoute('#data/contact/record/work/c-1'),
    )).toBeNull();
  });

  it('round-trips an exact Chat plan with an encoded answer fallback', () => {
    const href = serializeChatPlanAddress({
      sessionId: 'chat/1',
      planId: 'plan 2',
      messageId: 'answer #3',
    });
    expect(href).toBe(
      '#chat/session/chat%2F1/plan/plan%202/answer/answer%20%233',
    );
    expect(parseChatPlanAddress(parseShellRoute(href))).toEqual({
      sessionId: 'chat/1',
      planId: 'plan 2',
      messageId: 'answer #3',
    });
  });

  it('supports a plan-only address and rejects ambiguous plan tails', () => {
    expect(parseChatPlanAddress(parseShellRoute(
      serializeChatPlanAddress({
        sessionId: 'chat-1',
        planId: 'plan-1',
      }),
    ))).toEqual({
      sessionId: 'chat-1',
      planId: 'plan-1',
    });
    expect(parseChatPlanAddress(
      parseShellRoute('#chat/session/chat-1/plan/plan-1/message/msg-1'),
    )).toBeNull();
    expect(parseChatAnswerAddress(
      parseShellRoute('#chat/session/chat-1/plan/plan-1'),
    )).toBeNull();
  });

  it('round-trips a Data-review result to the exact Chat action without granting authority', () => {
    const href = serializeChatPlanAddress({
      sessionId: 'chat/1',
      planId: 'plan 2',
      messageId: 'answer #3',
      dataVerification: {
        result: 'needs_help',
        runId: 'run/one',
        relationship: 'involved',
      },
    });
    expect(href).toBe(
      '#chat/session/chat%2F1/plan/plan%202/answer/answer%20%233/'
      + 'verification/needs_help/run/run%2Fone/relationship/involved',
    );
    expect(parseChatPlanAddress(parseShellRoute(href))).toEqual({
      sessionId: 'chat/1',
      planId: 'plan 2',
      messageId: 'answer #3',
      dataVerification: {
        result: 'needs_help',
        runId: 'run/one',
        relationship: 'involved',
      },
    });
    expect(parseChatPlanAddress(parseShellRoute(
      '#chat/session/chat-1/plan/plan-1/verification/confirmed/run/run-1',
    ))).toBeNull();
    expect(parseChatPlanAddress(parseShellRoute(
      '#chat/session/chat-1/plan/plan-1/verification/reviewed/run/run-1/'
      + 'relationship/changed',
    ))).toBeNull();
  });
});

describe('§D.shell — run outcome → Data verification routes', () => {
  const returnToRun = {
    runId: 'run/one',
    returnToChat: {
      sessionId: 'chat 1',
      planId: 'plan/2',
      messageId: 'answer #3',
    },
  } as const;

  it('round-trips an exact globally addressable Data item', () => {
    const href = serializeDataEntityVerificationAddress({
      tab: 'contact',
      entityId: 'person@example.com',
      returnToRun,
      verificationRelationship: 'action',
    });
    expect(href).toBe(
      '#data/contact/item/person%40example.com/relationship/action/'
      + 'return/logs/run%2Fone/'
      + 'return/chat/session/chat%201/plan/plan%2F2/answer/answer%20%233',
    );
    expect(parseDataEntityVerificationAddress(parseShellRoute(href))).toEqual({
      tab: 'contact',
      entityId: 'person@example.com',
      returnToRun,
      verificationRelationship: 'action',
    });
  });

  it('round-trips an account-unqualified source record for safe resolution', () => {
    const href = serializeSourceRecordVerificationAddress({
      tab: 'mail',
      recordId: 'message/42',
      returnToRun,
      verificationRelationship: 'derived',
    });
    expect(href).toBe(
      '#data/mail/verify/message%2F42/relationship/derived/'
      + 'return/logs/run%2Fone/'
      + 'return/chat/session/chat%201/plan/plan%2F2/answer/answer%20%233',
    );
    expect(
      parseSourceRecordVerificationAddress(parseShellRoute(href)),
    ).toEqual({
      tab: 'mail',
      recordId: 'message/42',
      returnToRun,
      verificationRelationship: 'derived',
    });
  });

  it('rejects malformed verification targets and incomplete return tails', () => {
    expect(parseDataEntityVerificationAddress(
      parseShellRoute('#data/mail/item/msg-1/return/logs/run-1'),
    )).toBeNull();
    expect(parseDataEntityVerificationAddress(
      parseShellRoute('#data/contact/item/person%40x.com/return/logs'),
    )).toBeNull();
    expect(parseSourceRecordVerificationAddress(
      parseShellRoute('#data/calendar/verify/event-1/return/logs'),
    )).toBeNull();
    expect(parseDataEntityVerificationAddress(
      parseShellRoute(
        '#data/contact/item/person%40x.com/relationship/changed/'
        + 'return/logs/run-1',
      ),
    )).toBeNull();
  });
});

describe('§D.shell — Logs run → Chat action round-trip routes', () => {
  it('round-trips an exact run with its encoded Chat plan and answer fallback', () => {
    const href = serializeLogsRunAddress({
      runId: 'run/one',
      returnToChat: {
        sessionId: 'chat/1',
        planId: 'plan 2',
        messageId: 'answer #3',
      },
    });
    expect(href).toBe(
      '#logs/run%2Fone/return/chat/session/chat%2F1/plan/plan%202/'
      + 'answer/answer%20%233',
    );
    expect(parseLogsRunAddress(parseShellRoute(href))).toEqual({
      runId: 'run/one',
      returnToChat: {
        sessionId: 'chat/1',
        planId: 'plan 2',
        messageId: 'answer #3',
      },
    });
  });

  it('preserves legacy run-only links and supports a plan-only return', () => {
    expect(parseLogsRunAddress(parseShellRoute('#logs/run-1'))).toEqual({
      runId: 'run-1',
    });
    expect(parseLogsRunAddress(parseShellRoute(
      serializeLogsRunAddress({
        runId: 'run-2',
        returnToChat: {
          sessionId: 'chat-1',
          planId: 'plan-1',
        },
      }),
    ))).toEqual({
      runId: 'run-2',
      returnToChat: {
        sessionId: 'chat-1',
        planId: 'plan-1',
      },
    });
  });

  it('opens the runs of one workflow, and all of Logs when that workflow is not known', () => {
    expect(serializeRecipeRunsAddress('me/daily brief')).toBe('#logs/recipe/me%2Fdaily%20brief');
    expect(parseLogsRunAddress(parseShellRoute(serializeRecipeRunsAddress('mail-send')))).toBeNull();
    for (const unknown of [undefined, null, '']) expect(serializeRecipeRunsAddress(unknown)).toBe('#logs');
  });

  it('rejects Logs subviews and incomplete or ambiguous Chat return tails', () => {
    expect(parseLogsRunAddress(parseShellRoute('#logs'))).toBeNull();
    expect(parseLogsRunAddress(parseShellRoute('#logs/active'))).toBeNull();
    expect(parseLogsRunAddress(
      parseShellRoute('#logs/recipe/mail-send'),
    )).toBeNull();
    expect(parseLogsRunAddress(parseShellRoute('#logs/contract/door_alpha'))).toBeNull();
    expect(parseLogsRunAddress(
      parseShellRoute('#logs/run-1/return/chat/session/chat-1'),
    )).toBeNull();
    expect(parseLogsRunAddress(
      parseShellRoute(
        '#logs/run-1/return/chat/session/chat-1/plan/plan-1/message/msg-1',
      ),
    )).toBeNull();
  });
});

describe('§D.shell — normalizeShellHash', () => {
  it('canonicalizes leading slash, query tail, and doubled slashes', () => {
    expect(normalizeShellHash('#/logs?run_id=x')).toBe('#logs');
    expect(normalizeShellHash('logs//run-1/')).toBe('#logs/run-1');
    expect(normalizeShellHash('#recipes/mail%2Fsend')).toBe('#recipes/mail%2Fsend');
  });
});

describe('§D.shell — shouldRemountForSameRoute', () => {
  it('re-mounts a deep-link surface when the segment changes', () => {
    expect(shouldRemountForSameRoute('logs', '#logs/a', '#logs/b')).toBe(true);
    // list → detail (no segment → a segment) also re-mounts.
    expect(shouldRemountForSameRoute('logs', '#logs', '#logs/a')).toBe(true);
    // R18 — Data is a deep-link surface (`#data/<tab>/<entity_id>`).
    expect(shouldRemountForSameRoute('data', '#data', '#data/mail')).toBe(true);
    expect(shouldRemountForSameRoute('data', '#data/mail', '#data/mail/m-1')).toBe(true);
    // Chat setup can return to an addressable durable session; bare #chat
    // must remount it back to a blank draft when New chat is selected.
    expect(
      shouldRemountForSameRoute('chat', '#chat/session/chat-1', '#chat'),
    ).toBe(true);
    // Contracts list categories are addressable tabs on the same surface.
    expect(
      shouldRemountForSameRoute(
        'contracts',
        '#contracts/view/built-in',
        '#contracts/view/customer',
      ),
    ).toBe(true);
    // R22 — Packs is a deep-link surface (`#packs/<slug>`).
    expect(shouldRemountForSameRoute('packs', '#packs', '#packs/x')).toBe(true);
    // Edit→Kitchen — Kitchen re-mounts to swap the pack editor (`#kitchen`) for
    // the recipe editor (`#kitchen/recipe/<id>`) and back.
    expect(shouldRemountForSameRoute('kitchen', '#kitchen', '#kitchen/recipe/r-1')).toBe(true);
    expect(shouldRemountForSameRoute('kitchen', '#kitchen/recipe/r-1', '#kitchen')).toBe(true);
  });

  it('does NOT re-mount when the normalized hash is unchanged', () => {
    expect(shouldRemountForSameRoute('logs', '#logs/a', '#logs/a')).toBe(false);
    expect(shouldRemountForSameRoute('logs', '#logs/a', '#/logs/a')).toBe(false);
  });

  it('does NOT re-mount a non-deep-link surface even if the tail differs', () => {
    expect(
      shouldRemountForSameRoute('approvals', '#approvals', '#approvals/x'),
    ).toBe(false);
  });

  it('re-mounts the connections surface when the lane tab changes', () => {
    expect(
      shouldRemountForSameRoute('connections', '#connections', '#connections/file'),
    ).toBe(true);
    expect(
      shouldRemountForSameRoute('connections', '#connections/mail', '#connections/mail'),
    ).toBe(false);
  });

  it('R19 — re-mounts the reception surface when the section changes', () => {
    expect(
      shouldRemountForSameRoute('reception', '#reception/inbox', '#reception/abuse'),
    ).toBe(true);
    expect(
      shouldRemountForSameRoute('reception', '#reception', '#reception/endpoints'),
    ).toBe(true);
    expect(
      shouldRemountForSameRoute('reception', '#reception/inbox', '#reception/inbox'),
    ).toBe(false);
  });
});

describe('§D.shell — registry invariants', () => {
  it('the default route is a known route id', () => {
    expect(WEBCLIENT_ROUTE_IDS).toContain(WEBCLIENT_DEFAULT_ROUTE);
  });

  it('every deep-link route is a known route id', () => {
    for (const route of WEBCLIENT_DEEP_LINK_ROUTES) {
      expect(WEBCLIENT_ROUTE_IDS).toContain(route);
    }
  });
});

describe('D-410 part 5d, step 4a — a stored file opened to read it', () => {
  const FILE = `file:${'a'.repeat(32)}`;
  it('round-trips a Saved files record with its preview open, exactly as the server links it', () => {
    const href = serializeSourceRecordAddress({ tab: 'files', collectionSlug: 'received', recordId: FILE, preview: true });
    // The server's `aiAutomationFileLink` writes this string, and the composed server's test pins it there.
    expect(href).toBe(`#data/files/record/received/file%3A${'a'.repeat(32)}/preview`);
    expect(parseSourceRecordAddress(parseShellRoute(href))).toEqual({ tab: 'files', collectionSlug: 'received', recordId: FILE, preview: true });
  });

  it('round-trips a Saved files record with the version somebody sent for it, and only of a file', () => {
    const href = serializeSourceRecordAddress({ tab: 'files', collectionSlug: 'received', recordId: FILE, newVersion: true });
    expect(href).toBe(`#data/files/record/received/file%3A${'a'.repeat(32)}/new-version`);
    expect(parseSourceRecordAddress(parseShellRoute(href))).toEqual({ tab: 'files', collectionSlug: 'received', recordId: FILE, newVersion: true });
    expect(parseSourceRecordAddress(parseShellRoute('#data/mail/record/work/m-1/new-version'))).toBeNull();
    expect(parseSourceRecordAddress(parseShellRoute(`${href}/more`))).toBeNull();
  });

  it('only a file opens with its preview: another tab\'s, or anything after it, is no address; a source named so is a source', () => {
    expect(parseSourceRecordAddress(parseShellRoute('#data/mail/record/gmail/mail%3A1/preview'))).toBeNull();
    expect(parseSourceRecordAddress(parseShellRoute('#data/files/record/received/file%3A1/preview/more'))).toBeNull();
    expect(parseSourceRecordAddress(parseShellRoute('#data/files/record/received/file%3A1'))).toEqual({
      tab: 'files', collectionSlug: 'received', recordId: 'file:1',
    });
    expect(parseFileSourceSlug(parseShellRoute('#data/files/source/preview'))).toBe('preview');
  });
});

describe('D-410 slice 10 — an AI automation\'s log, showing what a digest counted (§17.1)', () => {
  it('its address names what it counted, its span and when; it is read back as written, and the whole log is `…/log`', () => {
    for (const counted of [{ kind: 'on_its_own', span: 'day', at: 0 }, { kind: 'refused', span: 'week', at: 1_800_000_000_000 }] as const) {
      const href = serializeAiAutomationLogAddress('dsh_desk', counted);
      expect(href).toBe(`#automation/dishes/dsh_desk/log/${counted.kind}/${counted.span}/${String(counted.at)}`);
      expect(parseRouteFromHash(href)).toBe('automation');
      expect(parseAiAutomationLogCounted(parseShellRoute(href).segments)).toEqual(counted);
    }
    expect(serializeAiAutomationLogAddress('dsh_desk')).toBe('#automation/dishes/dsh_desk/log');
    expect(parseAiAutomationLogCounted(parseShellRoute('#automation/dishes/dsh_desk/log').segments)).toBeUndefined();
    // Each is its own page: from one to the whole log, the page is made again.
    expect(shouldRemountForSameRoute('automation', serializeAiAutomationLogAddress('dsh_desk', { kind: 'refused', span: 'week', at: 5 }),
      '#automation/dishes/dsh_desk/log')).toBe(true);
  });

  it('nothing else is read as one', () => {
    for (const hash of [
      '#automation/dishes/dsh_desk/settings/refused/week/5', '#automation/schedules/dsh_desk/log/refused/week/5',
      '#automation/dishes/dsh_desk/log/refused/week', '#automation/dishes/dsh_desk/log/refused/week/5/more',
      '#automation/dishes/dsh_desk/log/resolved/week/5', '#automation/dishes/dsh_desk/log/refused/month/5',
      '#automation/dishes/dsh_desk/log/refused/week/-5', '#automation/dishes/dsh_desk/log/refused/week/5.5',
      '#automation/dishes/dsh_desk/log/refused/week/9007199254740992',
    ]) expect(parseAiAutomationLogCounted(parseShellRoute(hash).segments)).toBeUndefined();
  });
});
