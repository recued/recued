/** D-182 slice 3a — kernel op registry.
 *
 *  Pins the per-op enumeration of the Tier-K closed-kind kernel ops: every
 *  `core.<domain>.<op>` is well-formed (the load-bearing SLUG_RE legality
 *  check) and lands in a registered closed-kind domain; the ai dedup rule; the
 *  per-domain coverage + counts; the load-time
 *  integrity assertion (positive + each negative branch). The risk-vs-backing-manifest
 *  drift guard now lives in backend/server (the manifests are inlined there). */

import { describe, expect, it } from 'vitest';
import {
  KERNEL_OP_REGISTRY,
  type KernelOpEntry,
  getKernelOp,
  isGrantableKernelOp,
  isNativeKernelOp,
  isRegisteredKernelOp,
  kernelOpForMcpTool,
  kernelOpsInDomain,
  kernelOpBackingSlug,
  kernelOpForBackingSlug,
  assertKernelOpRegistry,
} from '../kernel-op-registry.js';
import { parseOpId } from '../op-model.js';
import { KERNEL_DOMAINS, getKernelDomain } from '../kernel-ops.js';
import { CORE_CAPABILITY_SLUGS, stripCorePrefix } from '../core-pack.js';

/** The expected per-domain op counts — a snapshot so an accidental add/drop is
 *  caught (the test asserts their sum equals the live registry length). NATIVE
 *  (backing-slug-less) verb-ops: `data` +3
 *  (`core.data.enrichment.{read,vector-search,describe}`, slice 3), `contact` +1
 *  (`core.contact.engagements.read`, slice 3b), `audit` +1
 *  (`core.audit.read`, slice 3b — renamed from `core.memory.audit.read`), and
 *  `customer` +1 (`core.customer.status`, D-196 S2b). */
const EXPECTED_DOMAIN_COUNTS: Record<string, number> = {
  ai: 11,
  // D-210 §7 — + core.mail.notify-booking-visitor (8 → 9).
  // D-239 — + the four write-back ops (9 → 13): mark / flag / move / delete.
  // `data.mail` mutates an EXISTING message for the first time here; the prior
  // nine were reads plus the two send-side verbs, which only ever created.
  // D-261 — four individually governed durable draft operations.
  // D-315 — + core.mail.fact.get / .list, the mail-fact reads (18 → 20).
  // D-410 slice 3 — + core.mail.hand-to-ai-automation, an AI automation's step (20 → 21).
  // D-348 slice 1 — + core.mail.forward-compose / .attachments-read, a recipe's forward and its files (21 → 23).
  // D-417 slice 2 — + core.mail.file-compose, an email that carries one stored file (23 → 24).
  mail: 26,
  // D-336 slice F — + the NATIVE `core.contact.write`, the grant of the Tier-1 contact write (4 → 5).
  contact: 5,
  customer: 1,
  notification: 2,
  preapproval: 1,
  // D-192 F1 added core.work-entity.commitment.propose (the review-then-
  // approve proposal surface). 2026-07-16 added the NATIVE `core.work-entity.read`
  // verb-op (15 writes → +1 read): the domain's READ half had no grant handle at
  // all, so `work.search` / `work.read` were default-ON for every door.
  // D-210 added the 3 `core.work-entity.booking.*` CRUD ops (16 → 19).
  // D-221 added the list/get backing ingredients for pack-owned Records
  // reachability (19 → 21).
  'work-entity': 38,
  situation: 5,
  // D-198 follow-on — `core.memory.audit.read` moved OUT of `memory` (13→12)
  // into its own `audit` domain: run history is not the knowledge pool.
  // 12 → 10 on 2026-09-23: `core.memory.annotate` / `core.memory.link` retired
  // (never wired on the server, unused, duplicates of annotation/link.create).
  memory: 10,
  audit: 1,
  // D-234 § 234.4 — `peer` is a NEW closed-kind domain: what one server may put
  // in front of another server's owner. Its own domain rather than folded under
  // `storage` for the same reason `audit` left `memory` — a capability-scoped
  // surface whose name must not imply a hierarchy that gates nothing.
  // D-234 § 234.4 return leg — +1 for `core.peer.receive-answer`, the door the
  // peer's ANSWER comes back through (gated by CORRELATION, where `receive-ask`
  // is gated by the LABEL GRANT — two doors, two grants, deliberately not one).
  // D-234 § 234.4j — 6→3: `expose` / `revoke` / `exposures` deleted. They wrote a
  // second per-(peer, label) flag store beside the contract that already answers
  // that question; the label is a `peer.label.*` contract grant now.
  peer: 3,
  /** ⛔ D-213's interaction-recall corpus gets its OWN domain, not a `core.memory.*`
   *  id — the two are different stores and an id saying `memory` would re-conflate
   *  them. One op: the grant handle that finally makes `recall.search` revocable. */
  recall: 1,
  // D-324 — a NEW closed-kind domain: the owner's reminders, their own store
  // (a reminder was a task until D-324). create / list / update / cancel.
  reminder: 4,
  // D-210 closeout — + form-response-list. 18 → 16 on 2026-10-10:
  // core.data.webhook.get / .list went with the Phase D webhook collection.
  data: 16,
  webhook: 2,
  // D-232 § 23 — +1 for `core.storage.exchange.status`, the asker's own
  // "what happened to my letter" read.
  // 19 → 23 on 2026-08-16: D-244 csv.filter/columns/stats, D-245 file.put-ref.
  // 25 → 26 on 2026-09-23: csv.rows, the reading twin of csv.filter.
  // 26 → 27 on 2026-09-28: shared.patch, the field-level update of one record.
  // 27 → 28 on 2026-10-07: ics.read, a stored calendar file read as an invite
  // (D-315 slice 7).
  // 28 → 30 on 2026-10-15: file.folders and file.save-to-folder, so chat files an
  // emailed attachment into a folder the owner names (D-318 follow-up 11).
  // 32 → 33 on 2026-12-22: file.describe, one stored file's details by its id (D-417 slice 2).
  // 33 → 34 the same day: file.scan, the virus check a recipe asks for before it uses a file (D-417).
  storage: 34,
  schedule: 2,
  kitchen: 5,
  // D-207 §4.5 — 14 offer/order + the 4 D-196 `customer-access` ops merged in
  // from their retired top-level domain (`core.seller.customer-access.*`), + the
  // `order.link-customer` edge that binds a paid order to the customer it issued,
  // + the D-196 ingress `tier.get`/`tier.list` vendor-neutral reads, + the D-196
  // renewal `order.confirm-renewal-payment` (the second specialized `paid`
  // writer — an invoice-keyed renewal order cannot satisfy the session-shaped
  // confirm's correlation honestly).
  seller: 22,
  // mail / file / calendar / webhook / recipe retired 2026-10-05.
  watch: 3,
  // + D-335 slice A `core.dom.inspect`, the page read for an AI, slice B
  // `core.dom.click`, slice C `core.dom.tabs` and `core.dom.open`, slice H
  // `core.dom.wait`, `core.dom.table` and `core.dom.screenshot`, slice J
  // `core.dom.act`, a sequence of steps approved once, slice U `core.dom.scroll`, and slice AP
  // `core.dom.download`, a file a page links to kept among the owner's files.
  // `core.dom.read-image-line` reads labeled visual evidence using OCR and a vision model.
  dom: 14,
  // D-345 — the server's own fetch of a public web address: `core.http.get`, `.read`, `.download`.
  http: 3,
};

describe('D-182 slice 3a — kernel op registry', () => {
  it('every op is a well-formed closed-kind kernel op whose domain matches', () => {
    for (const e of KERNEL_OP_REGISTRY) {
      const parsed = parseOpId(e.op);
      expect(parsed, e.op).not.toBeNull();
      expect(parsed?.tier, e.op).toBe('kernel');
      if (parsed?.tier === 'kernel') {
        expect(parsed.domain, e.op).toBe(e.domain);
      }
      const dom = getKernelDomain(e.domain);
      expect(dom, e.op).toBeDefined();
      expect(dom?.class, e.op).toBe('closed_kind');
      // D-187 slice 3 — an ORDINARY op carries a non-empty backing slug; a NATIVE
      // verb-op carries none (no backing ingredient) but still lives in a closed-kind
      // domain (assertion item 2 above still holds for it).
      if (e.native === true) {
        expect(e.backing_slug, e.op).toBeUndefined();
      } else {
        expect((e.backing_slug ?? '').length, e.op).toBeGreaterThan(0);
      }
    }
  });

  it('op ids are unique', () => {
    const ids = KERNEL_OP_REGISTRY.map((e) => e.op);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('the registered op id uses the hyphenated verb segment; the underscore form parses but is not registered', () => {
    // the multi-word verb survives as a hyphenated segment …
    expect(parseOpId('core.work-entity.task.mark-done')?.tier).toBe('kernel');
    expect(isRegisteredKernelOp('core.work-entity.task.mark-done')).toBe(true);
    // … the underscore form PARSES post-`17f3e9c0` (the OPERATION-remainder
    // segment admits `_` — the `ledger_account` gap fix, `OP_SEGMENT_RE`) but
    // is NOT in the registry, which keys the canonical hyphenated `mark-done`.
    expect(parseOpId('core.work-entity.task.mark_done')?.tier).toBe('kernel');
    expect(isRegisteredKernelOp('core.work-entity.task.mark_done')).toBe(false);
  });

  it('lookup helpers resolve / reject as expected', () => {
    expect(getKernelOp('core.mail.get')?.backing_slug).toBe('mail-get');
    expect(kernelOpBackingSlug('core.notification.send')).toBe('core-notification-send');
    // a canonical-convention op is NOT in this registry (slice 2 handles it)
    expect(isRegisteredKernelOp('core.crm.deal.search')).toBe(false);
    expect(getKernelOp('core.crm.deal.search')).toBeUndefined();
    // malformed / unknown
    expect(getKernelOp('garbage')).toBeUndefined();
    expect(kernelOpBackingSlug('core.mail.nope')).toBeUndefined();
  });

  it('kernelOpForBackingSlug inverts kernelOpBackingSlug (slice 2b reverse map)', () => {
    // known backing slugs → their core.* op id (the value a simple-form kernel
    // dispatch recovers at the gateway, having no surface op key)
    expect(kernelOpForBackingSlug('mail-send')).toBe('core.mail.send');
    expect(kernelOpForBackingSlug('data-file-read')).toBe('core.storage.data-file-read');
    expect(kernelOpForBackingSlug('core-ai-classify')).toBe('core.ai.classify');
    // a non-kernel / unknown slug → undefined (stays op-unprovable → fail-closed)
    expect(kernelOpForBackingSlug('not-a-kernel-slug')).toBeUndefined();
    expect(kernelOpForBackingSlug('')).toBeUndefined();
    // exact inverse of kernelOpBackingSlug for every ORDINARY (ingredient-backed) op
    // (round-trip). NATIVE verb-ops carry no slug → excluded from the reverse map.
    for (const e of KERNEL_OP_REGISTRY) {
      if (e.native === true) {
        // a native op resolves to NO backing slug, and nothing reverse-maps to it
        expect(kernelOpBackingSlug(e.op), e.op).toBeUndefined();
        continue;
      }
      expect(kernelOpForBackingSlug(e.backing_slug!), e.op).toBe(e.op);
      expect(kernelOpBackingSlug(e.op), e.op).toBe(e.backing_slug);
    }
  });

  it('per-domain counts match the snapshot; convention/unknown domains are empty', () => {
    for (const [domain, count] of Object.entries(EXPECTED_DOMAIN_COUNTS)) {
      expect(kernelOpsInDomain(domain).length, domain).toBe(count);
    }
    expect(KERNEL_OP_REGISTRY.length).toBe(
      Object.values(EXPECTED_DOMAIN_COUNTS).reduce((a, b) => a + b, 0),
    );
    expect(kernelOpsInDomain('crm')).toEqual([]); // canonical convention — slice 2
    expect(kernelOpsInDomain('acct')).toEqual([]);
    expect(kernelOpsInDomain('nope')).toEqual([]);
  });

  it('registry identity is frozen (catches an in-domain swap / rename / backing-slug change)', () => {
    // `<op>|<domain>|<backing_slug>|<risk>`, sorted. The per-domain counts above
    // catch an add/drop; this pins identity so a same-count substitution (a
    // rename, a backing-slug swap, a risk change) can't slip through silently.
    // approval is not a field — it derives at the enforcement point (see the
    // retirement pin below).
    // Regenerate deliberately when the kernel op surface intentionally changes.
    const FROZEN = [
      'core.ai.classify|ai|core-ai-classify|read',
      'core.ai.compare|ai|core-ai-compare|read',
      'core.ai.embed|ai|core-ai-embed|read',
      'core.ai.extract|ai|core-ai-extract|read',
      'core.ai.generate|ai|core-ai-generate|read',
      'core.ai.prompt|ai|core-ai-prompt|read',
      'core.ai.rewrite|ai|core-ai-rewrite|read',
      'core.ai.score|ai|core-ai-score|read',
      'core.ai.sentiment|ai|core-ai-sentiment|read',
      'core.ai.summarize|ai|core-ai-summarize|read',
      'core.ai.translate|ai|core-ai-translate|read',
      // D-187 slice 3b — NATIVE verb-op for `recued_getAudit`. D-198 follow-on
      // moved it OUT of the `memory` domain (it was `core.memory.audit.read`):
      // run history is its own kernel surface, not the knowledge pool.
      'core.audit.read|audit|(native)|read',
      // D-187 slice 3b — NATIVE verb-op for `recued_contactEngagementsList`.
      'core.contact.business-context|contact|contact-business-context|read',
      'core.contact.engagements.read|contact|(native)|read',
      'core.contact.resolve|contact|contact-resolve|read',
      'core.contact.upsert|contact|contact-upsert|write',
      // D-336 slice F — NATIVE verb-op for the Tier-1 `contact.write`.
      'core.contact.write|contact|(native)|write',
      'core.customer.status|customer|(native)|read',
      'core.data.calendar.create|data|calendar-create|write',
      'core.data.calendar.delete|data|calendar-delete|destructive',
      'core.data.calendar.get|data|calendar-get|read',
      'core.data.calendar.list|data|calendar-list|read',
      'core.data.calendar.rsvp|data|calendar-rsvp|write',
      'core.data.calendar.search|data|calendar-search|read',
      'core.data.calendar.stat|data|calendar-stat|read',
      'core.data.calendar.update|data|calendar-update|write',
      // D-187 slice 3 — NATIVE verb-ops: no backing ingredient (rendered `(native)`).
      'core.data.enrichment.describe|data|(native)|read',
      'core.data.enrichment.list|data|enrichment-list|read',
      'core.data.enrichment.read|data|(native)|read',
      'core.data.enrichment.upsert|data|enrichment-upsert|write',
      'core.data.enrichment.vector-search|data|(native)|read',
      'core.data.form-response.get|data|form-response-get|read',
      'core.data.form-response.list|data|form-response-list|read',
      // D-210 A.8 slice 2 — the lifecycle write. `write`, not `read`: it moves
      // a visitor's state and must sit behind the same approval a write gets.
      'core.data.form-response.set-state|data|form-response-set-state|write',
      // `core.data.webhook.get` / `.list` went 2026-10-10 with the Phase D
      // webhook collection they read.
      // D-335 slice J — a sequence of steps on one page, approved once.
      'core.dom.act|dom|dom-act|write',
      'core.dom.bridges|dom|dom-bridges|read',
      'core.dom.click|dom|dom-click|write',
      // D-335 slice AP — a file a page links to, kept among the owner's files.
      'core.dom.download|dom|dom-download|read',
      'core.dom.inspect|dom|dom-inspect|read',
      'core.dom.open|dom|dom-open|read',
      'core.dom.read-image-line|dom|dom-read-image-line|read',
      'core.dom.read|dom|dom-read|read',
      'core.dom.screenshot|dom|dom-screenshot|read',
      // D-335 slice U — a page scrolled a screen at a time.
      'core.dom.scroll|dom|dom-scroll|read',
      'core.dom.table|dom|dom-table|read',
      'core.dom.tabs|dom|dom-tabs|read',
      'core.dom.wait|dom|dom-wait|read',
      'core.dom.write|dom|dom-write|write',
      // D-345 — the HTTP Toolkit, the server's own fetch of a public web address.
      'core.http.download|http|http-download|read',
      'core.http.get|http|http-get|read',
      'core.http.read|http|http-read|read',
      'core.kitchen.draft.from_job|kitchen|kitchen-draft-from-job|write',
      'core.kitchen.draft.get|kitchen|kitchen-draft-get|read',
      'core.kitchen.draft.import|kitchen|kitchen-draft-import|write',
      'core.kitchen.draft.list|kitchen|kitchen-draft-list|read',
      'core.kitchen.draft.update|kitchen|kitchen-draft-update|write',
      'core.mail.attachments-read|mail|mail-attachments-read|read',
      'core.mail.body-read|mail|mail-body-read|read',
      // D-239 — the write-back four. `delete` is destructive; D-261 adds
      // draft deletion with the same risk. Mark / flag / move are writes that stay
      // silent at the owner ceiling and surface under a contract.
      'core.mail.delete|mail|mail-delete|destructive',
      // 2026-12-24 — a reminder about missing documents: the send makes the upload link its email carries.
      'core.mail.document-reminder.send|mail|mail-document-reminder-send|write',
      'core.mail.document-reminder.status|mail|mail-document-reminder-status|read',
      'core.mail.draft.create|mail|mail-draft-create|write',
      'core.mail.draft.delete|mail|mail-draft-delete|destructive',
      'core.mail.draft.read|mail|mail-draft-read|read',
      'core.mail.draft.save-to-mailbox|mail|mail-draft-save-to-mailbox|write',
      'core.mail.draft.update|mail|mail-draft-update|write',
      'core.mail.email.get|mail|email-get|read',
      'core.mail.email.list|mail|email-list|read',
      'core.mail.email.search|mail|email-search|read',
      'core.mail.fact.get|mail|mail-fact-get|read',
      'core.mail.fact.list|mail|mail-fact-list|read',
      'core.mail.file-compose|mail|mail-file-compose|read',
      'core.mail.flag|mail|mail-flag|write',
      'core.mail.forward-compose|mail|mail-forward-compose|read',
      'core.mail.get|mail|mail-get|read',
      'core.mail.hand-to-ai-automation|mail|mail-hand-to-ai-automation|write',
      'core.mail.mark|mail|mail-mark|write',
      'core.mail.move|mail|mail-move|write',
      'core.mail.notify-booking-visitor|mail|notify-booking-visitor|write',
      'core.mail.send|mail|mail-send|write',
      'core.mail.sent.reconcile|mail|mail-sent-reconcile|write',
      'core.mail.thread-read|mail|mail-thread-reader|read',
      'core.memory.annotation.create|memory|annotation-create|write',
      'core.memory.annotation.delete|memory|annotation-delete|write',
      'core.memory.annotation.list|memory|annotation-list|read',
      'core.memory.annotation.search|memory|annotation-search|read',
      'core.memory.link.create|memory|link-create|write',
      'core.memory.link.delete|memory|link-delete|write',
      'core.memory.link.list|memory|link-list|read',
      // D-198 Slice 4 — NATIVE collective-memory write/read verb-ops.
      'core.memory.read|memory|(native)|read',
      'core.memory.timeline.read|memory|timeline-read|read',
      'core.memory.write|memory|(native)|write',
      'core.notification.recipe-callback|notification|core-notification-recipe-callback|write',
      // ⛔ `read`, not `write` — owner ruling 2026-08-20. This op authors no
      // recipient (its input is `{channels, text, title, link_url}`), the only
      // reader is the owner, and gating it made the approval prompt a SECOND
      // notification on the same channels. It also left
      // `OUTBOUND_SEND_INGREDIENT_SLUGS` in the same commit — both halves are
      // needed and they fix disjoint cells. See
      // `d-177-notification-send-is-not-a-send.test.ts`.
      'core.notification.send|notification|core-notification-send|read',
      // D-234 § 234.4 — the ASKING half. `write` because it spends another
      // person's attention and suspends the run until they answer.
      // ⛔ § 234.4j DELETED `core.peer.expose` / `.revoke` / `.exposures` FROM
      // HERE. Do not restore them: the contract grant `peer.label.<label>` is the
      // one place a peer's standing is recorded, and a second store would be the
      // same question with a second answer.
      'core.peer.ask|peer|peer-ask|write',
      // D-234 § 234.4 — the inbound door a peer calls on us.
      // D-234 § 234.4 — NATIVE: the receiver installs nothing, so the door
      // exists on every server rather than only where a pack was added.
      'core.peer.receive-answer|peer|(native)|write',
      'core.peer.receive-ask|peer|(native)|write',
      'core.preapproval.request|preapproval|preapproval-request|read',
      // ⛔ NATIVE, own domain — the grant handle for `recall.search`. It buys the ROW
      // without touching the WIRE: the tool stays hand-built into the chat registry
      // view, so no door gains it. Adding it to `TIER1_TOOL_NAMES` would have bought
      // the row by also exposing it, which inverts D-213.
      'core.recall.search|recall|(native)|read',
      // D-324 — `create` is `read`, as `core.notification.send` is: its only
      // effect is a notification to the owner, later. Moving or withdrawing one
      // changes what the owner asked for, so those two are `write`.
      'core.reminder.cancel|reminder|reminder-cancel|write',
      'core.reminder.create|reminder|reminder-create|read',
      'core.reminder.list|reminder|reminder-list|read',
      'core.reminder.update|reminder|reminder-update|write',
      // NATIVE since 2026-10-05 — no recipe step may schedule another recipe; chat
      // schedules through its own Tier-1 `recipe.schedule` tool, granted by this id.
      'core.schedule.prompt|schedule|(native)|write',
      'core.schedule.recipe|schedule|(native)|write',
      // D-207 §4.5 — the op path moved under `seller`; the backing capability
      // slug (`customer-access-*`) is deliberately unchanged.
      'core.seller.customer-access.close|seller|customer-access-close|write',
      'core.seller.customer-access.extend|seller|customer-access-extend|write',
      'core.seller.customer-access.issue|seller|customer-access-issue|write',
      'core.seller.customer-access.swap-tier|seller|customer-access-swap-tier|write',
      'core.seller.offer.attach-fulfillment|seller|seller-offer-attach-fulfillment|write',
      'core.seller.offer.ensure|seller|seller-offer-ensure|write',
      'core.seller.offer.get|seller|seller-offer-get|read',
      'core.seller.offer.list|seller|seller-offer-list|read',
      'core.seller.order.attach-artifact|seller|seller-order-attach-artifact|write',
      'core.seller.order.attach-payment|seller|seller-order-attach-payment|write',
      'core.seller.order.confirm-payment|seller|seller-order-confirm-payment|write',
      'core.seller.order.confirm-refund|seller|seller-order-confirm-refund|write',
      'core.seller.order.confirm-renewal-payment|seller|seller-order-confirm-renewal-payment|write',
      'core.seller.order.get|seller|seller-order-get|read',
      'core.seller.order.link-customer|seller|seller-order-link-customer|write',
      'core.seller.order.link-work-entity|seller|seller-order-link-work-entity|write',
      'core.seller.order.list|seller|seller-order-list|read',
      'core.seller.order.open|seller|seller-order-open|write',
      'core.seller.order.quote|seller|seller-order-quote|write',
      'core.seller.order.transition|seller|seller-order-transition|write',
      'core.seller.tier.get|seller|seller-tier-get|read',
      'core.seller.tier.list|seller|seller-tier-list|read',
      // D-244 — CSV filtering as a KERNEL op rather than a CLI pack: csvkit is a
      // Python install an owner may not have, and a spreadsheet used as a customer
      // list is too common to have its search silently absent on a fresh box.
      // D-343 (§355) — the chat's change of an occasion made in Yours, owner-on / door-off.
      'core.situation.occasion-create|situation|(native)|write',
      'core.situation.occasion-update|situation|(native)|write',
      'core.situation.prefetch|situation|(native)|read',
      'core.situation.read|situation|situation-query|read',
      // D-343 slice 2 — the owner's closing records (`episode.record`), owner-on / door-off.
      'core.situation.record|situation|(native)|write',
      'core.storage.csv.columns|storage|csv-columns|read',
      // ⛔ csv.filter SAVES a new file record per run, so it is a write; csv.rows
      // returns the same matches as a value and saves nothing.
      'core.storage.csv.filter|storage|csv-filter|write',
      'core.storage.csv.inspect|storage|csv-inspect|read',
      'core.storage.csv.rows|storage|csv-rows|read',
      'core.storage.csv.stats|storage|csv-stats|read',
      'core.storage.csv.transform|storage|csv-transform|write',
      'core.storage.data-file-read|storage|data-file-read|read',
      'core.storage.exchange.status|storage|exchange-status|read',
      'core.storage.file.delete|storage|file-delete|destructive',
      // D-417 slice 2 — one stored file's details by its id.
      'core.storage.file.describe|storage|file-describe|read',
      // ⛔ NATIVE (no backing ingredient) — the one grant that says "may bytes be
      // fetched from a connected vendor". It gates `resolveRemoteFileBytes`, the single
      // function both remote-reach routes funnel through (`handleFileRead`'s
      // `file:remote:*` branch + the CLI executor's `input_materialize` reader). It is
      // deliberately NOT a second `core.storage.file.read`: that op's local/remote
      // branch is chosen by the ARG, and an op gate fires before the arg is known.
      'core.storage.file.fetch-remote|storage|(native)|read',
      // D-318 follow-up 11 — the owner's folders, and a save into one.
      'core.storage.file.folders|storage|file-folders|read',
      'core.storage.file.get|storage|file-get|read',
      'core.storage.file.list|storage|file-list|read',
      'core.storage.file.move|storage|file-move|destructive',
      'core.storage.file.persist|storage|file-persist|write',
      // D-245 — the ref → named-record writer.
      'core.storage.file.put-ref|storage|file-put-ref|write',
      'core.storage.file.read-temp|storage|file-read-temp|read',
      'core.storage.file.read|storage|file-read|read',
      'core.storage.file.render-markdown-template|storage|file-render-markdown-template|write',
      'core.storage.file.save-to-folder|storage|file-save-to-folder|write',
      // D-417 — the virus check a recipe asks for before it uses a file.
      'core.storage.file.scan|storage|file-scan|read',
      'core.storage.file.set-scan-status|storage|file-set-scan-status|write',
      'core.storage.file.stat|storage|file-stat|read',
      'core.storage.file.write|storage|file-write|write',
      // D-315 slice 7 — a stored calendar file read as an invite; reads file content,
      // so it is fenced as `data.file` with the CSV ops.
      'core.storage.ics.read|storage|ics-read|read',
      'core.storage.shared.compare-and-set|storage|shared-compare-and-set|write',
      'core.storage.shared.delete-prefix|storage|shared-delete-prefix|destructive',
      'core.storage.shared.delete|storage|shared-delete|write',
      'core.storage.shared.list|storage|shared-list|read',
      'core.storage.shared.patch|storage|shared-patch|write',
      'core.storage.shared.read|storage|shared-read|read',
      'core.storage.shared.search|storage|shared-search|read',
      'core.storage.shared.write|storage|shared-write|write',
      'core.watch.http|watch|http-watcher|read',
      'core.watch.time-relative|watch|time-relative-watcher|read',
      'core.watch.time|watch|time-watcher|read',
      'core.webhook.conversation.track|webhook|webhook-conversation-track|write',
      'core.webhook.event.get|webhook|webhook-event-get|read',
      'core.work-entity.approval-workflow.continue|work-entity|approval-workflow-continue|write',
      'core.work-entity.asset.create|work-entity|asset-create|write',
      'core.work-entity.asset.delete|work-entity|asset-delete|destructive',
      'core.work-entity.asset.observe|work-entity|asset-observe|read',
      'core.work-entity.asset.update|work-entity|asset-update|write',
      'core.work-entity.booking.create|work-entity|booking-create|write',
      'core.work-entity.booking.delete|work-entity|booking-delete|destructive',
      'core.work-entity.booking.update|work-entity|booking-update|write',
      'core.work-entity.campaign.decide|work-entity|campaign-decide|write',
      'core.work-entity.campaign.review|work-entity|campaign-review|read',
      'core.work-entity.commitment.cancel|work-entity|commitment-cancel|write',
      'core.work-entity.commitment.create|work-entity|commitment-create|write',
      'core.work-entity.commitment.fulfill|work-entity|commitment-fulfill|write',
      // D-192 F1 — the always-held proposal surface (all-actor approval lift).
      'core.work-entity.commitment.propose|work-entity|commitment-propose|write',
      'core.work-entity.commitment.update|work-entity|commitment-update|write',
      'core.work-entity.customer-account-payment.apply|work-entity|customer-account-payment-apply|destructive',
      'core.work-entity.customer-account-payment.correct|work-entity|customer-account-payment-correct|destructive',
      'core.work-entity.customer-invoice.credit.correct|work-entity|customer-invoice-credit-correct|destructive',
      'core.work-entity.customer-invoice.credit|work-entity|customer-invoice-credit|destructive',
      'core.work-entity.customer-payment.correct|work-entity|customer-payment-correct|destructive',
      'core.work-entity.customer-refund.apply|work-entity|customer-refund-apply|destructive',
      'core.work-entity.customer-refund.correct|work-entity|customer-refund-correct|destructive',
      'core.work-entity.get|work-entity|work-entity-get|read',
      'core.work-entity.list|work-entity|work-entity-list|read',
      'core.work-entity.note.create|work-entity|note-create|write',
      'core.work-entity.note.delete|work-entity|note-delete|destructive',
      'core.work-entity.note.update|work-entity|note-update|write',
      'core.work-entity.project.archive|work-entity|project-archive|write',
      'core.work-entity.project.create|work-entity|project-create|write',
      'core.work-entity.project.update|work-entity|project-update|write',
      'core.work-entity.quote-completion.review|work-entity|quote-completion-review|write',
      'core.work-entity.quote-signoff.release|work-entity|quote-signoff-release|write',
      // 2026-07-16 — NATIVE verb-op for the Tier-1 `work.search` / `work.read`
      // tools. The domain's 15 writes each had a grant handle; its READS had
      // none, so they were default-ON for every door.
      'core.work-entity.read|work-entity|(native)|read',
      'core.work-entity.task.create|work-entity|task-create|write',
      'core.work-entity.task.delete|work-entity|task-delete|destructive',
      'core.work-entity.task.mark-done|work-entity|task-mark-done|write',
      'core.work-entity.task.mark-reminder-fired|work-entity|task-mark-reminder-fired|read',
      'core.work-entity.task.update|work-entity|task-update|write',
    ];
    const actual = KERNEL_OP_REGISTRY.map(
      (e) => `${e.op}|${e.domain}|${e.backing_slug ?? '(native)'}|${e.risk}`,
    ).sort();
    expect(actual).toEqual(FROZEN);
  });

  it('every closed-kind kernel domain has at least one op (no orphan domain)', () => {
    for (const d of KERNEL_DOMAINS) {
      if (d.class !== 'closed_kind') continue;
      expect(kernelOpsInDomain(d.domain).length, d.domain).toBeGreaterThan(0);
    }
  });

  it('ai dedup rule: core.ai.* backs core-ai-* (a CORE_CAPABILITY_SLUGS member); embed included (D-174 R28)', () => {
    const aiOps = kernelOpsInDomain('ai');
    expect(aiOps.length).toBe(11);
    for (const e of aiOps) {
      // ai ops are all ordinary (ingredient-backed) — never native.
      expect(e.native ?? false, e.op).toBe(false);
      expect(e.backing_slug, e.op).toBeDefined();
      expect(e.backing_slug!.startsWith('core-ai-'), e.op).toBe(true);
      expect(CORE_CAPABILITY_SLUGS.has(stripCorePrefix(e.backing_slug!)), e.op).toBe(true);
      expect(e.risk).toBe('read');
    }
    // D-174 R28 — ai-embed IS now a kernel op (Slice C built the embeddings slot;
    // `core.ai.embed` routes to the embeddings executor).
    expect(isRegisteredKernelOp('core.ai.embed')).toBe(true);
  });

  it('the shipped registry uses only read/write/destructive risk (no admin)', () => {
    for (const e of KERNEL_OP_REGISTRY) {
      expect(['read', 'write', 'destructive'], e.op).toContain(e.risk);
    }
  });

  // D-209 §5b follow-on — the retirement's regression pin. `KernelOpEntry.approval`
  // + `kernelApprovalForRisk` were a SECOND approval derivation, parked beside the
  // registry it described and DISAGREEING with the enforced `RISK_APPROVAL_FLOOR`
  // on admin + destructive. Nothing read the field, so the divergence was dormant —
  // the hazard was a correct-looking `if (op.approval)` plumb, which would have made
  // a destructive kernel op admit SILENTLY under an `admin` ceiling. Approval now
  // derives at the enforcement point only.
  // ⚠ `toMatchObject` / `objectContaining` CANNOT prove a key is absent — `hasOwn` can.
  it('no entry carries an approval field (the retired second derivation)', () => {
    for (const e of KERNEL_OP_REGISTRY) {
      expect(Object.hasOwn(e, 'approval'), e.op).toBe(false);
    }
  });

  // Risk-vs-backing-manifest drift guard moved to
  // backend/server/src/__tests__/kernel-manifests.test.ts — the backing manifests are now inlined
  // in KERNEL_MANIFESTS (outside the contracts boundary; community/ no longer holds them).

  describe('D-187 slice 3 — native verb-ops', () => {
    const NATIVE_OPS = [
      'core.data.enrichment.read',
      'core.data.enrichment.vector-search',
      'core.data.enrichment.describe',
    ] as const;
    // timeline reuses the EXISTING ordinary op (not a new native id).
    const TIMELINE_VERB_OP = 'core.memory.timeline.read';

    it('registers the 3 new native verb-ops as native, with no backing slug', () => {
      for (const op of NATIVE_OPS) {
        expect(isRegisteredKernelOp(op), op).toBe(true);
        expect(isNativeKernelOp(op), op).toBe(true);
        expect(getKernelOp(op)?.native, op).toBe(true);
        expect(getKernelOp(op)?.backing_slug, op).toBeUndefined();
        // a native op has no backing slug → never recovered via the reverse map,
        // and resolves to no slug via the forward getter.
        expect(kernelOpBackingSlug(op), op).toBeUndefined();
        // read risk, like the other enrichment reads — which the enforced floor
        // maps to `never`. The tier IS the claim; nothing stores the approval.
        expect(getKernelOp(op)?.risk, op).toBe('read');
      }
    });

    it('timeline reuses the existing ordinary op (NOT a native op)', () => {
      expect(isRegisteredKernelOp(TIMELINE_VERB_OP)).toBe(true);
      expect(isNativeKernelOp(TIMELINE_VERB_OP)).toBe(false);
      expect(kernelOpBackingSlug(TIMELINE_VERB_OP)).toBe('timeline-read');
    });

    it('every ordinary (ingredient-backed) op is NOT native', () => {
      for (const e of KERNEL_OP_REGISTRY) {
        if (e.native === true) continue;
        expect(isNativeKernelOp(e.op), e.op).toBe(false);
      }
    });

    it('isNativeKernelOp is false for an unregistered / convention op', () => {
      expect(isNativeKernelOp('core.crm.deal.search')).toBe(false);
      expect(isNativeKernelOp('garbage')).toBe(false);
    });
  });

  describe('assertKernelOpRegistry', () => {
    const ok: KernelOpEntry = {
      op: 'core.mail.get',
      domain: 'mail',
      backing_slug: 'mail-get',
      risk: 'read',
      entity: 'mail',
    };
    const okNative: KernelOpEntry = {
      op: 'core.data.enrichment.read',
      domain: 'data',
      risk: 'read',
      entity: 'enrichment',
      native: true,
    };

    it('passes for the shipped registry', () => {
      expect(() => assertKernelOpRegistry()).not.toThrow();
    });

    it('rejects a malformed op id', () => {
      expect(() => assertKernelOpRegistry([{ ...ok, op: 'core.mail' }])).toThrow(/malformed/);
    });

    it('rejects a domain-segment / declared-domain mismatch', () => {
      expect(() => assertKernelOpRegistry([{ ...ok, domain: 'storage' }])).toThrow(/!= declared/);
    });

    it('rejects a non-closed-kind (canonical-convention) domain', () => {
      expect(() =>
        assertKernelOpRegistry([
          { op: 'core.crm.deal.search', domain: 'crm', backing_slug: 'x', risk: 'read', entity: 'crm' },
        ]),
      ).toThrow(/closed-kind/);
    });

    it('rejects an empty backing_slug (ordinary op)', () => {
      expect(() => assertKernelOpRegistry([{ ...ok, backing_slug: '' }])).toThrow(/backing_slug/);
    });

    it('accepts a native op with no backing_slug', () => {
      expect(() => assertKernelOpRegistry([okNative])).not.toThrow();
    });

    it('rejects a native op that declares a backing_slug', () => {
      // a native op must NOT carry a slug (it has no backing ingredient + must stay
      // out of the reverse map).
      expect(() =>
        assertKernelOpRegistry([{ ...okNative, backing_slug: 'enrichment-list' }]),
      ).toThrow(/native op .* must not declare a backing_slug/);
    });

    it('accepts MULTIPLE native ops (slug-uniqueness exempt — they share the absent slug)', () => {
      const a: KernelOpEntry = { ...okNative, op: 'core.data.enrichment.read' };
      const b: KernelOpEntry = { ...okNative, op: 'core.data.enrichment.describe' };
      expect(() => assertKernelOpRegistry([a, b])).not.toThrow();
    });

    it('still rejects a native op in a NON-closed-kind domain (item 2 holds for native)', () => {
      expect(() =>
        assertKernelOpRegistry([
          { op: 'core.crm.deal.search', domain: 'crm', risk: 'read', native: true, entity: 'crm' },
        ]),
      ).toThrow(/closed-kind/);
    });

    it('rejects a duplicate op id', () => {
      expect(() => assertKernelOpRegistry([ok, ok])).toThrow(/duplicate/);
    });

    it('rejects distinct ops sharing one backing_slug (slice 2b reverse-map collision guard)', () => {
      // two DIFFERENT ops with the SAME backing slug — the slice-2b reverse map
      // (backing_slug → op) would silently drop one. Distinct op ids so the
      // duplicate-op-id check passes first (the slug guard is ordered AFTER it).
      const a: KernelOpEntry = { ...ok, op: 'core.mail.get', backing_slug: 'shared-slug' };
      const b: KernelOpEntry = { ...ok, op: 'core.mail.body-read', backing_slug: 'shared-slug' };
      expect(() => assertKernelOpRegistry([a, b])).toThrow(/backing_slug/);
      expect(() => assertKernelOpRegistry([a, b])).toThrow(/unique/);
    });

    it('a fully-duplicate entry reports as a duplicate op id, not a slug collision (guard ordering)', () => {
      // [ok, ok] shares BOTH op id and backing slug; the op-id check must win so
      // the existing /duplicate op id/ contract holds (the slug guard runs after).
      expect(() => assertKernelOpRegistry([ok, ok])).toThrow(/duplicate op id/);
    });
  });

  describe('D-234 § 234.4 — the mcp_tool join', () => {
    it('⛔⛔ THE NAME THE MINT ACCEPTS IS THE NAME THE GATE READS', () => {
      // THE WHOLE POINT OF THE FIELD, and the shape of the bug it closed: the
      // token mint (`preflightExternalToolGrant`) accepts a registered kernel OP
      // ID and refuses the static tool name; the per-token checklist looked up
      // the TOOL NAME. So the only name an owner could grant was one nothing
      // read — a grant that granted nothing, denying with a message that reads
      // as "your token is wrong" rather than "this cannot be granted at all".
      // Both halves asserted together, because either alone is satisfiable while
      // the door stays shut.
      expect(isGrantableKernelOp('core.peer.receive-ask')).toBe(true);
      expect(kernelOpForMcpTool('recued_peerAsk')).toBe('core.peer.receive-ask');
    });

    it('is populated for exactly the two peer DOORS — adding another must be deliberate', () => {
      // ⚠ A RATCHET, not trivia. Every other native verb-op is a per-contract
      // READ grant consulted through `ReadGrantChecker` and is NOT reachable as
      // a static MCP tool; giving one an `mcp_tool` would invent a door rather
      // than describe one, and would silently widen what satisfies a per-token
      // checklist. The frozen-identity ratchet above does not cover this field.
      expect(
        KERNEL_OP_REGISTRY.filter((e) => e.mcp_tool !== undefined).map((e) => e.op).sort(),
      ).toEqual(['core.peer.receive-answer', 'core.peer.receive-ask']);
    });

    it('every mcp_tool belongs to a NATIVE op, and unknown tools resolve to nothing', () => {
      for (const e of KERNEL_OP_REGISTRY) {
        if (e.mcp_tool === undefined) continue;
        // A tool name fronting an ingredient-backed op would be reachable by two
        // routes with two different gates — the ambiguity this field must not add.
        expect(e.native).toBe(true);
        expect(e.backing_slug).toBeUndefined();
      }
      expect(kernelOpForMcpTool('recued_getAudit')).toBeUndefined();
      expect(kernelOpForMcpTool('core.peer.receive-ask')).toBeUndefined();
    });
  });
});
