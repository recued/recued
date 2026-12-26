/** Top-level `--help` / unknown-subcommand help text.
 *
 *  ⛔ It never said which version this is, or how to ask: an owner comparing
 *  the installed CLI with the running server had nowhere to look (reported
 *  2026-09-28). The version rides the first line, and `version` is listed. */

export function cmdHelp(version: string): void {
  console.log(`
  recued ${version} — your personal warehouse + 24/7 recipe runner

  About:
    version, --version, -v              Print the version
    help, --help, -h                    Show this help

  Daemon (background):
    start                               Start the server in the background
    stop                                Stop the background server
    restart                             Restart the background server
    status                              Show the running state

  Server (foreground):
    (default), serve                    Start in the foreground
    --mcp [--app <name>]                Start an MCP stdio server for an AI app.
                                        It offers one contract's tools: the key
                                        from --token <key> or RECUED_MCP_TOKEN,
                                        else the key saved for this app or for
                                        every app (mcp-key). With none, no tools.

  AI apps:
    mcp-key list                        Show the contract key each AI app uses
    mcp-key set [--app <name> | --all]  Save a contract key for one app, or for
                [--key-file <path>]     every app. Asks for it without showing
                                        it, or reads it from the file or stdin.
    mcp-key clear (--app <name> | --all)
                                        Remove a saved key
    mcp-scan                            List the MCP servers your AI apps use, and
                                        how each could come into Recued. Reads the
                                        apps' settings and changes nothing.

  Pairing:
    pair                                Show a pairing code + the app.recued.com/pair link

  Updates + backup:
    update [check]                      Check for a newer release
    update apply | rollback             Install it, or go back (server stopped)
    archive export <file>               Write an encrypted backup of this server
    archive import <file> [--dry-run]   Restore one (server stopped), or only check it
    archive inspect <file>              Print a backup's manifest
    compact [--keep-old]                Give the space deleted items freed inside
                                        the database back to the disk. Server
                                        must be stopped; nothing is deleted.

  Diagnosis:
    doctor                              Explain why an install will not start or
                                        pair, or has stopped doing something

  Recovery:
    recover-keyfile                     Re-create an unopenable server keyfile
                                        from your 24-word recovery key. Rescues
                                        the realm; mints a NEW identity, so every
                                        device must pair again.
    rotate-passphrase                   Change RECUED_IDENTITY_PASSPHRASE on an
                                        openable keyfile. Keeps the identity —
                                        nothing re-pairs. Server must be stopped.

  Audit:
    audit                               List recent runs
    audit <run-id|recipe-id>            Show one run or filter by recipe
    audit activities                    List recent activity events
    audit export                        Export the full audit log as JSON
    audit clear                         Clear every audit entry

  Logs:
    logs                                Print recent server log lines
    logs -f                             Follow the server log

  Encryption:
    unlock                              Unlock a running server with its 24-word recovery key

  LLM config:
    llm                                 Show the llm subcommand help
    llm show [--reveal-keys]            Print the current LLM config (keys redacted)
    llm set-slot <slot> ...             Configure slot_1 or slot_2
    llm set-budget <tokens>             Set the daily token budget (0 = unlimited)
    llm set-strategy <name>             Pool coordination: round_robin | weighted
    llm set-allow-upgrade <bool>        Global allow_llm_upgrade fallback
    llm list-pool-entries               List every free-pool entry
    llm add-pool-entry --type api ...
    llm remove-pool-entry --id <id>
    llm import <path> / export <path>   Round-trip the full config as JSON

  Flags:
    --port <n>                          HTTP port (default: 7717)
    --db <path>                         SQLite path (default: recued-server.db
                                        in the platform's standard place)
    --reset-exposure                    One-shot recovery: discard persisted
                                        exposure state + restore the bootstrap-
                                        derived shape (/ws.lan true). Use after
                                        a lockout. Stamps a signed audit row
                                        with action exposure_reset_via_cli
                                        (Ed25519 over server_identity_key).
`);
}
