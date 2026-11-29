/** A server that stopped for a known reason the web app cannot see.
 *
 *  ⚠ Temporary (the owner, 2026-11-23). A Mac server with a watched folder, on
 *  26.10.20 up to 26.11.9, exited at boot with code 0 and nothing logged, and
 *  launchd never restarts a clean exit, so it stayed down (fixed in 26.11.22,
 *  `2c03462c25`). One already stopped cannot update itself from here, but
 *  `recued update apply` works on a stopped server. The web app cannot tell
 *  that failure from any other outage: the server just never answers, and a
 *  saved profile keeps no platform, version or folders. So both "can't reach
 *  your server" screens name the case, the startup screen and the account
 *  menu's. Remove once no server runs those versions. */
export const STOPPED_MAC_SERVER_STEP =
  'A Mac server with a watched folder, on a version before 26.11.22, can stop at a restart. '
  + 'On that Mac, run recued update apply, then recued start.';
