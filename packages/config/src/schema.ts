/** The authoritative runtime-schema registry. Adding a field means
 *  appending one entry here; the TOML loader, env parser, validator,
 *  and `setConfigField` bridge all pick it up automatically. */

import type { ScalarSchemaEntry } from './types.js';

/** Every runtime-editable config key. Keys are literal dotted strings
 *  (TOML-quoted in the file); values are scalars only (string, number,
 *  boolean, or a fixed enum). */
export const RUNTIME_SCHEMA = [
  // ─── Privacy ─────────────────────────────────────────────────
  {
    key: 'privacy.auto_pii_protection',
    section: 'Privacy',
    label: 'Hide people from the AI in workflows',
    type: 'boolean',
    default: true,
    description:
      'On by default. The AI in a workflow gets a stand-in for everybody in your contacts, and for every email address and link. You see the real ones in the result. Somebody Recued does not know can still be named to it. Turn this off only to compare answers: names, addresses and phone numbers then go to the AI as they are, and the server says so each time it starts.',
  },
  {
    // D-173 D10, built 2026-11-28 (the owner: "Build all four, with cleanup off by default"). A turned-away
    // request can be evidence (a company may have to show it received and handled one), so nothing is
    // cleared until the owner chooses a number of days. 0 is OFF, as `preflight.stale_after_days` uses it.
    key: 'reception.inbox.auto_cleanup_days',
    section: 'Privacy',
    label: 'Clear turned-away Reception requests after (days)',
    type: 'number',
    default: 0,
    min: 0,
    max: 3650,
    description: 'Off (0) by default: Recued keeps every request you turned away in the Reception inbox, with what the visitor sent, because a request can be evidence. Set a number of days to clear each turned-away request that much later, together with what the visitor sent when nothing else uses it. A request you keep (Keep this request) is never cleared. Export them first if you need a copy.',
  },
  // ─── LLM ─────────────────────────────────────────────────────
  {
    key: 'llm.allow_upgrade_default',
    section: 'LLM',
    label: 'Allow LLM upgrade by default',
    type: 'boolean',
    default: false,
    description:
      'When true, recipes without an explicit allow_llm_upgrade variable still accept an upgrade to a higher-tier LLM when no exact-tier match is available.',
  },
  {
    key: 'llm.free_pool_strategy',
    section: 'LLM',
    label: 'Free-pool coordination strategy',
    type: 'enum',
    default: 'round_robin',
    enum: ['round_robin', 'weighted'] as const,
    description:
      'How the resolver picks among tied free-pool entries. round_robin rotates a cursor across calls; weighted samples by entry weight.',
  },
  {
    key: 'llm.budget',
    section: 'LLM',
    label: 'Daily token budget',
    type: 'number',
    default: 0,
    min: 0,
    description:
      'Maximum tokens the server will spend across BYOK slots per day. 0 = unlimited. Free-pool entries have their own per-entry daily_cap_tokens caps and are not counted here.',
  },

  // ─── Storage + quotas ────────────────────────────────────────
  {
    key: 'vault.quota.per_publisher_bytes',
    section: 'Vault',
    label: 'Per-publisher vault quota (bytes)',
    type: 'number',
    default: 1 * 1024 * 1024, // 1 MB
    min: 0,
    description:
      'Per-publisher cap on vault storage, summed across that publisher\'s keys. Takes effect on server restart.',
  },
  {
    key: 'vault.quota.total_bytes',
    section: 'Vault',
    label: 'Total vault quota (bytes)',
    type: 'number',
    default: 50 * 1024 * 1024, // 50 MB
    min: 0,
    description:
      'Absolute cap on all vault storage across every publisher. Takes effect on server restart.',
  },
  {
    key: 'data.shared.quota.bytes',
    section: 'Shared data',
    label: 'Durable shared-data quota (bytes)',
    type: 'number',
    // ⛔ SERVER SCALE. Was 100 MB — an extension-era budget. `data.shared` is
    // the owner's own durable, recipe-authored data; the mirror collections
    // were already re-scaled for the server (files 5 GB, mail 2 GB) while this
    // was not, which is backwards: a collection re-syncs from its source and
    // these rows have no source to re-sync from.
    default: 5 * 1024 * 1024 * 1024, // 5 GB
    min: 0,
    description:
      'Quota for the durable data.shared.* SQLite table (+ CAS blobs). This is '
      + 'owner-authored data with no upstream to re-sync from, so it is sized '
      + 'for a server disk rather than a browser profile.',
  },
  {
    key: 'cache.max_bytes',
    section: 'Cache',
    label: 'Total cache size (bytes)',
    type: 'number',
    default: 200 * 1024 * 1024, // 200 MB
    min: 0,
    description: 'Total cache size (engine L2 + shared memory tier) before LRU eviction.',
  },
  {
    key: 'storage.reserve_pct',
    section: 'Storage',
    label: 'Storage reserve (%)',
    type: 'number',
    default: 2,
    min: 0,
    max: 100,
    description:
      'Reserve percentage held back from each gated surface. A 10 MB absolute floor applies on top. Reserve is never counted as available for user content.',
  },
  {
    // D-403 — the owner's mail and calendar copies have no quota of their own: they take what
    // the disk allows above this floor. Read on every disk check, so a change applies within a
    // minute, without a restart.
    key: 'storage.disk_floor_bytes',
    section: 'Storage',
    label: 'Free disk space to keep (bytes)',
    type: 'number',
    default: 2 * 1024 * 1024 * 1024, // 2 GB
    min: 0,
    description:
      'Recued stops storing new mail and calendar copies when the disk\'s free space falls to this, '
      + 'refuses an upload that would take it below, and tells you which kind of data grew most. '
      + 'Nothing is deleted. The floor is never less than '
      + 'the database\'s own size plus 512 MB, so an update and a compaction always have room.',
  },

  // ─── Phase B — audit retention ────────────────────────────────
  //
  // ⛔ AUDIT IS AUDIT, MEMORY IS MEMORY — internal and external names match,
  // and this block deliberately says "Audit" everywhere.
  //
  // These keys govern `audit_entries` / `audit_activities`: the run-provenance
  // trail that ONLY the runtime appends to. They do NOT govern `user_memory`,
  // the owner's curated knowledge store behind the Data → Memory lens and
  // `memory.import` / `memory.create`, which takes no gate and is never pruned.
  //
  // ⚠ HISTORY, because the labels have moved twice and both moves were
  // defensible at the time. D-120 Phase 7 renamed every "audit log" label to
  // "Memory" — correct then, because audit WAS the memory substrate. D-198
  // (2026-07-11) split them, creating `user_memory` as a purpose-built store
  // and stating plainly that it is "NOT an `AuditEntry` extension — injecting
  // hand-authored rows would corrupt the audit authority". That split made the
  // Phase 7 rename stale in place: calling these knobs "Memory" now points the
  // owner at the wrong store. Reverted to Audit.
  {
    key: 'audit.retention_days',
    section: 'Audit',
    label: 'Audit retention (days)',
    type: 'number',
    // D-120 post-amendment — default flipped to `0` (no expiry). TOML
    // has no null type, so the wire format uses `0` as the no-expiry
    // sentinel; `bin.ts::auditRetentionConfig` collapses `0 → null`
    // before handing the value to the pruner. Semantic source of
    // truth lives at `MEMORY_RETENTION_DEFAULT_DAYS` (= `null`) in
    // `packages/contracts/src/memory.ts`.
    default: 0,
    min: 0,
    description:
      'Age cutoff for the memory retention pruner. Entries older than this are removed on the next prune tick unless classified as reserve (pressure transitions, kill-switch toggles, quota rejections). Set to 0 to disable age-based prune entirely (the default — "no expiry"); size-based reclaim still runs.',
  },
  {
    key: 'audit.quota.bytes',
    section: 'Audit',
    label: 'Audit log quota (bytes)',
    type: 'number',
    // ⛔ SERVER SCALE. Was 50 MB. D-120 graduated the audit log to
    // `data.memory.*` — a first-class read-only warehouse surface with
    // provenance links — but its budget stayed at the extension-era figure.
    //
    // ⚠ SCOPE: this governs `audit_entries` / `audit_activities`, the
    // machine-generated PROVENANCE TRAIL that only the runtime appends to. It
    // does NOT govern `user_memory` — the owner's own knowledge store behind
    // the Data → Memory lens and `memory.import` / `memory.create` — which
    // takes no gate and is never pruned.
    //
    // ⚠ THIS IS THE ONE SURFACE HERE THAT EVICTS RATHER THAN REJECTS.
    // Age-based prune is OFF by default (`audit.retention_days: 0`), so the
    // SIZE pass is the only live policy and it deletes OLDEST-FIRST. At 50 MB a
    // working server reached that routinely, discarding the oldest provenance
    // as ordinary housekeeping. Raising the ceiling does not change the
    // semantics — it makes eviction a genuine last resort rather than a weekly
    // event.
    default: 5 * 1024 * 1024 * 1024, // 5 GB
    min: 1 * 1024 * 1024,
    description:
      'Ceiling for the audit surface, counted in CHARACTERS of stored JSON rather '
      + 'than bytes on disk \u2014 the accounting is SQLite length(data), which the quota '
      + 'has always been calibrated against (see audit-usage-counter.ts). For ASCII '
      + 'content the two are identical; for CJK the log can reach roughly twice this '
      + 'figure on disk, and ~1.24x for accented Latin or emoji. Size it for the '
      + 'content you actually store. Reserve rows (pressure-transition, kill-switch, '
      + 'quota-exceeded, audit-retention-prune, account-mismatch-rejected) are admitted '
      + 'up to the full quota; user-class entries stop at quota - reserve.',
  },
  {
    key: 'audit.prune_at_pct',
    section: 'Audit',
    label: 'Audit size-prune threshold (%)',
    type: 'number',
    default: 70,
    min: 10,
    max: 99,
    description:
      'Size-based prune fires once post-age usage crosses this percentage of audit.quota.bytes. Size prune walks oldest-first up to audit.prune_max_rows_per_run but never evicts reserve rows below the reserve floor.',
  },
  {
    key: 'audit.prune_interval_s',
    section: 'Audit',
    label: 'Audit pruner interval (seconds)',
    type: 'number',
    default: 3600,
    min: 60,
    description:
      'Cron cadence for the audit retention pruner. The cascade also triggers it inline when audit pressure fires, so this interval is a floor, not a deadline.',
  },
  {
    key: 'audit.prune_max_rows_per_run',
    section: 'Audit',
    label: 'Audit prune row cap per run',
    type: 'number',
    default: 1000,
    min: 1,
    description:
      'Maximum rows the size-based pass removes per invocation. Keeps each tick short so the cron + cascade-triggered passes never hold the event loop.',
  },
  {
    key: 'audit.reserve_pct',
    section: 'Audit',
    label: 'Audit reserve (%)',
    type: 'number',
    default: 4,
    min: 0,
    max: 100,
    description:
      'Reserve percentage for the audit surface — typically double storage.reserve_pct so pressure-transition + kill-switch rows always land even when user-class audit writes are blocked.',
  },

  // ─── Phase B — account / schedules quotas ─────────────────────
  {
    key: 'account.quota.bytes',
    section: 'Account',
    label: 'Account-store quota (bytes)',
    type: 'number',
    default: 10 * 1024 * 1024,
    min: 1 * 1024 * 1024,
    description:
      'Byte ceiling for the server-side account_store (OAuth refresh tokens, service-identity rows). Small by design; the extension is the cloud-sync authority, the server is a pair mirror.',
  },
  {
    key: 'scheduler.quota.bytes',
    section: 'Scheduler',
    label: 'Schedules quota (bytes)',
    type: 'number',
    default: 5 * 1024 * 1024,
    min: 256 * 1024,
    description:
      'Byte ceiling for the schedules table. Low because schedules are tiny JSON rows; a blown-out quota here implies a compromised ext mass-creating schedules.',
  },

  // ─── Phase B — cascade tuning ────────────────────────────────
  {
    key: 'cascade.debounce_window_s',
    section: 'Cascade',
    label: 'Cascade debounce window (seconds)',
    type: 'number',
    default: 60,
    min: 5,
    description:
      'Minimum cooldown between eviction-cascade passes on the same surface, bypassed when the caller passes force: true or when usage has grown > 10% since the last attempt.',
  },
  {
    key: 'cascade.orphan_scan_max_blobs',
    section: 'Cascade',
    label: 'Cascade orphan-scan row cap',
    type: 'number',
    default: 1000,
    min: 100,
    description:
      'Maximum CAS blobs examined by a single orphan-sweep pass. Keeps the sweep short so the cascade never blocks the event loop > ~200ms.',
  },

  // ─── Network ─────────────────────────────────────────────────
  {
    // ⛔ NAMED AS THE BOOLEAN IT IS. D-272 spent a whole section on
    // `webhook_port` (a feature flag; renamed `webhooks_enabled` 2026-10-10) and
    // `mcp_port` (read by nothing; removed 2026-10-09), both wearing port names,
    // which sent operators off to forward a number nothing binds. This one decides WHETHER the server asks the
    // router to forward `public_port`; it is not a port and must never read
    // like one.
    key: 'network.auto_port_mapping',
    section: 'Network',
    label: 'Ask the router to forward the public port',
    type: 'boolean',
    default: false,
    // ⚠ NO LONGER THE ONLY WAY IN. Settings → Server → Connect a device offers
    // this switch on the router step itself, which is where a beginner meets
    // the problem it solves. This entry is still the file-level truth and the
    // only route for a headless install.
    // ⛔ AND IT NO LONGER NAMES ONE PROTOCOL. It said "via NAT-PMP"; P2 added
    // IGD and made it the RUNTIME-PREFERRED one (only IGD can enumerate), so
    // the sentence named the protocol most owners' routers do not use.
    description:
      'Off by default. When on, the server asks your router to forward the '
      + 'public port to this machine, so Recued works away from home without '
      + 'you changing a router setting by hand. This opens a port on your '
      + 'internet connection — the same one you would open yourself, and Recued '
      + 'takes it down again when you switch this off. The mapping is renewed '
      + 'while the server runs and expires on its own if it stops. Many routers '
      + 'ship with this turned off; Recued will say so rather than pretend it '
      + 'worked. You can also switch this on from Settings, Server, Connect a '
      + 'device.',
  },
  {
    key: 'public_port',
    section: 'Network',
    label: 'Public TLS port',
    type: 'number',
    default: 443,
    min: 1,
    max: 65535,
    integer: true,
    // ⚠ LIVE AGAIN, AND THIS COPY HAS BEEN WRONG BOTH WAYS IN ONE DAY. It said
    // nothing (while the mapping moved and the listener did not), then said
    // "takes effect on restart" (while the seam, not the system, was what could
    // not move). The listener now rebinds in place; a port that will not bind is
    // reported and the old one keeps serving.
    description:
      'Port used by the public TLS listener. Defaults to 443. Set this when '
      + 'something else on the machine already uses 443 — a website, another '
      + 'server. The change applies straight away; if the new port cannot be '
      + 'opened, Recued keeps serving the old one and says so.',
  },
  {
    // The LAN listener's bind address. Auto-detection refuses to guess on a
    // multi-homed host (a Docker bridge or VM bridge alongside the real LAN
    // is `ambiguous_lan_candidates`) and binds loopback, which is safe but
    // makes the server unreachable from other devices — this is the way out.
    // Verified against the host's own interfaces at boot: an address this
    // machine cannot bind is ignored with a warning rather than obeyed,
    // because a failed LAN bind exits the process and this setting is only
    // reachable through the server it would stop.
    key: 'network.lan_bind_address',
    section: 'Network',
    label: 'LAN bind address',
    type: 'string',
    default: '',
    description:
      'IP address the LAN listener binds to. Leave empty to auto-detect (the default): the server follows your default route to pick an interface and binds 0.0.0.0, so it answers on both 127.0.0.1 and your network address, and falls back to 127.0.0.1 alone when it cannot tell which interface is the real one. Set an address to bind exactly that — e.g. 192.168.1.121 for one network, or 127.0.0.1 to serve only this machine. Takes effect on restart. An address this machine does not have is ignored, with the reason logged at boot.',
  },
  {
    key: 'network.trusted_proxies',
    section: 'Network',
    label: 'Proxies believed about who visits',
    type: 'string',
    default: 'own network',
    description:
      'Behind a proxy, every visitor reaches Recued from the proxy\'s address. Recued counts each visitor by the address that a proxy named here passes on, so that one busy visitor does not use up what the others may do, and tells it to a program that it opens to the internet. It gives nobody a right in Recued. Write "own network" (this computer and private addresses, the default), "this computer", "cloudflare", addresses or ranges such as 203.0.113.0/24, with commas between, or "none". Changes apply without a restart.',
  },
  {
    // R26.2 Delta 2 — what the public listener serves at the bare root
    // `GET /`. Resolved per-request by the root handler (hot, no restart).
    // The setter is cross-validated against the live exposure resolution
    // via `exposure.set_apex`; this schema entry is the persistence +
    // default. Edit it through the Exposure panel, not the generic schema
    // page, so the consistency gate applies.
    key: 'network.apex_mode',
    section: 'Network',
    label: 'Root (/) serving mode',
    type: 'enum',
    default: 'redirect',
    enum: ['redirect', 'serve_webclient', 'serve_reception', 'not_found'] as const,
    // Owned by `exposure.set_apex` (which cross-validates against the live
    // exposure resolution) — NOT writable through the generic
    // `server.setConfigField`, so the consistency gate can't be bypassed.
    internal: true,
    description:
      'What the public listener serves at the bare root URL. "redirect" sends <handle>.recued.net visitors to app.recued.com (default); "serve_reception" serves the visitor-intake page; "serve_webclient" serves the embedded webclient; "not_found" closes the root with a 404.',
  },
  {
    // The owner, 2026-12-25: loose by default, wherever a program runs, and tightened here. At the 60 of before, an app that a
    // whole shop works in took ten seconds to show a change on the other screens (D-426 § 10). It is a number at all so that a
    // program gone wild leaves Recued free for its owner: a call that reads one board takes it about 10 ms. ⛔ No "0 = no limit":
    // the door says its limit with every answer, and a program that hears none keeps to the old pace.
    key: 'mcp.calls_per_minute',
    section: 'Network',
    label: 'Calls a minute for each key over MCP',
    type: 'number',
    default: 600,
    min: 1,
    max: 1_000_000,
    integer: true,
    description:
      'How many calls a minute a program may make over MCP with one key. One that asks more often is told to wait. A program that starts "recued --mcp" has no such limit. Changes apply without a restart.',
  },
  {
    key: 'mcp.remote_calls_per_minute',
    section: 'Network',
    label: 'Calls a minute for each key over MCP, from other computers',
    type: 'number',
    default: 0,
    min: 0,
    max: 1_000_000,
    integer: true,
    description:
      'A limit of their own for programs on other computers, and for those that reach Recued through a proxy or from outside its container. 0 (the default): "mcp.calls_per_minute" counts for them too. Changes apply without a restart.',
  },

  // ─── Scheduler ───────────────────────────────────────────────
  {
    key: 'scheduler.min_interval_minutes',
    section: 'Scheduler',
    label: 'Minimum cron interval (minutes)',
    type: 'number',
    default: 5,
    min: 1,
    description: 'Minimum cron interval (in minutes) accepted by the scheduler. Self-hosters can lower it.',
  },

  // ─── Recipes ─────────────────────────────────────────────────
  {
    // D-157 N.8 / D-158 O-5 — the optional staleness guard for paused
    // preflight approvals. Deliberately generous + days-scale: this is
    // product policy against an approval clicked months later firing
    // into a changed world, NOT a technical timeout (an answered ask is
    // never expired regardless of age). `0` disables the guard; the
    // composer collapses `0 → null` (mirrors `audit.retention_days`).
    key: 'preflight.stale_after_days',
    section: 'Recipes',
    label: 'Pending-approval staleness window (days)',
    type: 'number',
    default: 30,
    min: 0,
    description: 'Days a paused run may wait for preflight approval before the staleness guard expires it (the prompt is withdrawn and the run fails with "approval was not granted in time"). An approval the user already gave is never expired. Set to 0 to keep paused runs waiting forever. This governs the DECISION only — the public /ask link is separately capped at 48h by a fixed constant (ASK_LANDING_LINK_TTL_MS), so 0 does not leave a forwardable bearer URL alive forever.',
  },
  {
    // D-410 ruling 23, step 23c (the owner, §20.8: "a day's quiet", which they can change). `WORKFLOW_QUIET_SETTING`.
    key: 'workflows.quiet_after_hours',
    section: 'Recipes',
    label: 'A workflow with nothing happening is stalled after (hours)',
    type: 'number',
    default: 24,
    min: 0,
    max: 8760,
    description: 'A record\'s workflow (a bill, a deal, an order) whose steps all went through while its record is still open goes to Needs you after this many hours with nothing moving or waiting. One a refusal, a failure or an approval nobody answered left goes there at once. 0 shows each at once.',
  },

  // ─── Lifecycle + supervisor (D-105 Phase C) ──────────────────
  {
    key: 'supervisor.mode',
    section: 'Lifecycle',
    label: 'Supervisor mode',
    type: 'enum',
    default: 'auto',
    enum: ['auto', 'native', 'systemd', 'launchd', 'docker', 'dev'] as const,
    description:
      'Process supervisor type. "auto" detects from env signatures (INVOCATION_ID, XPC_SERVICE_NAME, /.dockerenv, RECUED_LAUNCHER) and, on macOS, from running under the install\'s recued-supervise. Change takes effect on restart.',
  },
  {
    key: 'lifecycle.drain_timeout_s',
    section: 'Lifecycle',
    label: 'Drain timeout (seconds)',
    type: 'number',
    default: 30,
    min: 5,
    max: 600,
    description:
      'Wall-clock budget for a graceful drain (SIGTERM / requestShutdown / requestRestart). Each drain step has its own sub-timeout bounded by this.',
  },
  {
    key: 'lifecycle.crash_loop_window_s',
    section: 'Lifecycle',
    label: 'Crash-loop window (seconds)',
    type: 'number',
    default: 60,
    min: 10,
    description:
      'Rolling window within which repeated unclean exits count toward crash-loop detection.',
  },
  {
    key: 'lifecycle.crash_loop_threshold',
    section: 'Lifecycle',
    label: 'Crash-loop threshold',
    type: 'number',
    default: 5,
    min: 2,
    description:
      'Unclean exits within the crash-loop window that trip detection. On trip, the kill switch engages with reason=crash_loop.',
  },
  {
    key: 'lifecycle.crash_loop_auto_reset_after_s',
    section: 'Lifecycle',
    label: 'Crash-loop auto-reset (seconds)',
    type: 'number',
    default: 3600,
    min: 60,
    description:
      'Sustained uptime that automatically clears crash-loop counters. Prevents stale crashes from contributing to today\'s window.',
  },
  {
    key: 'lifecycle.watch_config',
    section: 'Lifecycle',
    label: 'Watch config.toml for changes',
    type: 'boolean',
    default: false,
    description:
      'When true, fs.watch triggers a reload on file edits (500ms debounce). SIGHUP remains the durable path — fs.watch double-fires on macOS and is unreliable on network filesystems.',
  },
  {
    key: 'lifecycle.lock_file',
    section: 'Lifecycle',
    label: 'Instance lock file path',
    type: 'string',
    default: '',
    description:
      'Override the in-process lock file location. Empty string uses recued-server.lock in the data folder (the folder that holds the database).',
  },

  // ─── Phase D — collection defaults (D-106) ────────────────────
  // The mail, file, sync and webhook collection defaults that sat here were
  // removed 2026-10-10: nothing read them (`RETIRED_RUNTIME_SETTINGS` below).
  {
    key: 'collection.webhook.public_reachable',
    section: 'Collections',
    label: 'Webhook public_reachable gate',
    type: 'boolean',
    default: false,
    // Read by `createWebhookPublicReachable` (backend/server/src/composition/bin/
    // webhook-public-reachable.ts) on every request. It was read by NOTHING until
    // 2026-10-10 while this description called it the gate.
    description:
      'Gate for inbound webhooks. Only accept them when the operator has confirmed this server is reachable from the open internet (public host or user-hosted tunnel). Also on when the server is started with RECUED_PUBLIC_REACHABLE=true. Changes apply without a restart. D-096: Pro cloud never relays webhooks — flipping this is self-host acknowledgement.',
  },

  // ─── D-148 — Recued cloud endpoint (Pro-only API host) ────────
  {
    key: 'cloud.base_url',
    section: 'Cloud',
    label: 'Recued cloud API base URL',
    type: 'string',
    // Per the two-TLD domain policy: Pro-only cloud-Worker endpoints
    // (DDNS / ACME / sync) live on `api.recued.com`; the public TLD
    // `recued.com` serves marketing + marketplace + the webclient PWA +
    // free-tier endpoints (reachability probe, pair-blob relay,
    // marketplace API). Production override is unnecessary; staging /
    // dev override points at `api.recued2.com` (the second environment) or
    // a mirror deployment's own API host.
    //
    // ⛔ There is NO env override. `RECUED_RUNTIME_*` was removed 2026-07-28
    // (see `env.ts`), so `RECUED_RUNTIME_CLOUD_BASE_URL` — which this comment
    // used to name — is DEAD and silently does nothing. Set this TOML key (or
    // point `RECUED_CONFIG` at a file that does). Getting this wrong is
    // invisible: the server falls back to the production default, its
    // entitlement mint then fails against the wrong Worker, and the
    // Pro-provisioning tick skips SILENTLY (`entitlement_unavailable` is not
    // logged) — no reserve, no DDNS, no error. Cost a live-drive session
    // 2026-08-05.
    //
    // ⛔⛔ AND THE DEFAULT ITSELF WAS THE WRONG WORKER UNTIL 2026-08-26. It read
    // `https://api.recued.cloud`, which has NEVER existed — NXDOMAIN, no record
    // ever published. wrangler.sync.toml deploys the `recued-cloud` worker to
    // `api.recued.com` (and `api.recued2.com` for the second environment), and
    // the live-drive scripts plus compose-listeners.ts already hardcoded the
    // right host, so the config default was the only copy still wrong.
    //
    // 🔑 The warning above described this exact failure — silent skip, no
    // reserve, no DDNS, no error — and sat directly on top of the value that
    // caused it. A comment explaining how a setting fails is not a substitute
    // for the setting being right, and its presence made the line look reviewed.
    default: 'https://api.recued.com',
    description:
      'Base URL for the Recued cloud API. Production is https://api.recued.com — the Pro-only endpoint family (DDNS update, ACME issue-cert, account sync). Override for staging / dev / test environments. Trailing slashes are stripped by each adapter.',
  },
] as const satisfies readonly ScalarSchemaEntry[];

export type RuntimeKey = typeof RUNTIME_SCHEMA[number]['key'];

export const RUNTIME_SCHEMA_MAP: Record<string, ScalarSchemaEntry> =
  Object.fromEntries(RUNTIME_SCHEMA.map((e) => [e.key, e as ScalarSchemaEntry]));

export const getRuntimeSchemaEntry = (key: string): ScalarSchemaEntry | undefined =>
  Object.prototype.hasOwnProperty.call(RUNTIME_SCHEMA_MAP, key)
    ? RUNTIME_SCHEMA_MAP[key]
    : undefined;

const EACH_OWN = (owner: string, field: string, unset: string): string =>
  `nothing read it; each ${owner}'s own ${field} decides, ${unset} when unset`;
const LOG_UNTUNED = "nothing read it; no setting sizes, rotates or coalesces the server's log";
const WEBHOOK_GONE = 'nothing read it; the webhook collection it configured was removed';
const SERVICE_GONE = 'the service installer it configured was retired';
/** D-403 — the owner's copies have no quota of their own (2026-11-27). */
const DISK_ALLOWS = (copies: string): string =>
  `nothing read it; ${copies} take what the disk allows, down to "storage.disk_floor_bytes"`;

/** Runtime settings that were removed, each with the clause the boot warning
 *  gives: what decides the value now, or that nothing does.
 *
 *  ⛔ NONE OF THEM WAS EVER READ. A reader check on 2026-10-10 found no server
 *  code reading any of the first 23 (eight had carried a "NOT WIRED" note since
 *  2026-09-18); the mail and calendar collections read each instance's own
 *  config with built-in defaults instead. The three `collection.webhook.*` went
 *  the same day with the webhook collection they configured, and the seven
 *  `collection.service.*` with the dormant service installer (D-321 § 5.4): those
 *  were read, but only by an installer nothing could reach.
 *
 *  🔑 IGNORED WITH A WARNING, NEVER REJECTED, like the removed `[bootstrap]`
 *  settings (`bootstrap-keys.ts`). A self-hosted server updates without its
 *  config being rewritten, and the sample config offered some of these, so a
 *  file may still set one. Refusing it would fail that server's first boot after
 *  the update, and calling it unrecognised would read as a typo. */
export const RETIRED_RUNTIME_SETTINGS: ReadonlyMap<string, string> = new Map([
  ['shared.max_bytes', 'nothing read it; the shared tier lives in the cache, which "cache.max_bytes" caps'],
  ['log.level', "nothing read it; no setting filters the server's log by level"],
  ['log.max_bytes', LOG_UNTUNED],
  ['log.rotate_at_pct', LOG_UNTUNED],
  ['log.debounce_window_s', LOG_UNTUNED],
  ['log.max_fingerprints', LOG_UNTUNED],
  ['recipe.default_timeout_seconds', "nothing read it; a recipe's own metadata.budget_ms is the only run budget"],
  ['tier.grace_period_hours', 'nothing read it; there is no entitlement grace period'],
  ['collection.mail.default.quota_bytes', DISK_ALLOWS('mail copies')],
  ['collection.mail.default.retention_days', EACH_OWN('mail account', 'retention_days', '365')],
  ['collection.mail.gmail.poll_seconds', EACH_OWN('Gmail account', 'poll_seconds', '30')],
  ['collection.mail.graph.poll_seconds', EACH_OWN('Microsoft mail account', 'poll_seconds', '30')],
  ['collection.file.default.quota_bytes', DISK_ALLOWS('received files')],
  ['collection.file.default.retention_days', 'nothing read it; received files are never pruned by age'],
  ['collection.sync.max_inflight_per_adapter', 'nothing read it; no per-adapter sync cap exists'],
  ['collection.retention_prune_interval_s', 'nothing read it; no timer runs collection retention at this interval'],
  ['collection.calendar.default.quota_bytes', DISK_ALLOWS('calendar copies')],
  ['collection.calendar.default.retention_days', EACH_OWN('calendar', 'retention_days', '365')],
  ['collection.calendar.default.expansion_future_days', EACH_OWN('calendar', 'expansion_future_days', '90')],
  ['collection.calendar.default.expansion_past_days', EACH_OWN('calendar', 'expansion_past_days', '30')],
  ['collection.calendar.gcal.poll_seconds', EACH_OWN('Google calendar', 'poll_seconds', '300')],
  ['collection.calendar.graph.poll_seconds', EACH_OWN('Microsoft calendar', 'poll_seconds', '300')],
  ['collection.calendar.caldav.poll_seconds', EACH_OWN('CalDAV calendar', 'poll_seconds', '300')],
  ['collection.webhook.default.quota_bytes', WEBHOOK_GONE],
  ['collection.webhook.default.retention_days', WEBHOOK_GONE],
  ['collection.webhook.max_body_bytes', WEBHOOK_GONE],
  ['collection.service.default.quota_bytes', SERVICE_GONE],
  ['collection.service.min_disk_free_bytes', SERVICE_GONE],
  ['collection.service.invoke_slack_bytes', SERVICE_GONE],
  ['collection.service.du_sample_interval_s', SERVICE_GONE],
  ['collection.service.invoke_timeout_ceiling_ms', SERVICE_GONE],
  ['collection.service.max_concurrent_invokes', SERVICE_GONE],
  ['collection.service.max_concurrent_invokes_per_instance', SERVICE_GONE],
]);

/** Default values for every runtime key, derived from the schema. */
export const runtimeDefaults = (): Record<string, ScalarSchemaEntry['default']> => {
  const out: Record<string, ScalarSchemaEntry['default']> = {};
  for (const entry of RUNTIME_SCHEMA) out[entry.key] = entry.default;
  return out;
};
