/**
 * How long Claude Code lets each hook run, and the deadline that sets for every
 * DevSpec request the hook makes (item 10a04957).
 *
 * Claude Code kills a hook at its `timeout`. A DevSpec request that waits as long
 * as that (or longer, or for ever: fetch has no timeout of its own) dies with the
 * hook, so the hook never records the failure, cleans up or falls back, and the
 * event it was reporting is lost. That is how a slow DevSpec answer could cost the
 * report of a helper agent finishing or a background job starting: both hooks had
 * 10 seconds, and their requests waited 10 seconds.
 *
 * So a hook's requests all give up `HOOK_EXIT_MARGIN_MS` before its limit, counted
 * from when the hook process started, however many it makes. `mcp-call.mjs` applies
 * that to every request on its own, so no hook can forget it.
 *
 * HOOK_LIMITS holds the limit for each hook command: the script and the first
 * argument hooks/hooks.json runs it with, plus the hooks module's own runs of
 * mirror-turn.mjs (hooks/*.ts). hook-limits.test.mjs reads hooks.json and fails when
 * a hook is missing here or is allowed longer here than hooks.json gives it, so the
 * two cannot drift apart. A script run any other way (the poller, a slash command)
 * has no entry and no hook deadline.
 *
 * Imports only Node built-ins.
 */

import path from 'node:path'
import { performance } from 'node:perf_hooks'

/** Time a hook keeps after its DevSpec requests give up, to record the outcome and exit. */
export const HOOK_EXIT_MARGIN_MS = 2_500

/**
 * Seconds Claude Code allows each hook command. Where hooks.json runs one command
 * under several events with different limits, the shortest is used.
 */
export const HOOK_LIMITS = Object.freeze({
  'remote-control-state.mjs context': 10,
  'remote-control-state.mjs disable-local': 15,
  'commit-provenance.mjs session-start': 10,
  'commit-provenance.mjs pre': 10,
  'commit-provenance.mjs post': 10,
  'session-env-credentials.mjs': 10,
  'session-env-credentials.mjs session-end': 10,
  'devspec-login.mjs session-start': 10,
  'remote-session-lifecycle.mjs session-start': 10,
  'git-observer.mjs session-start': 10,
  'git-observer.mjs session-end': 30,
  'git-observer.mjs drain': 30,
  'turn-recall.mjs compacted': 10,
  'turn-recall.mjs user-prompt-submit': 10,
  'room-unread.mjs pre-post': 5,
  'room-unread.mjs post-tool': 5,
  'devspec-tool-input.mjs': 5,
  'launch-guard.mjs': 5,
  'commit-observation.mjs pre': 10,
  'commit-observation.mjs post': 10,
  'turn-liveness.mjs touch': 5,
  'mirror-turn.mjs background_launch': 10,
  'mirror-turn.mjs subagent_stop': 10,
  'mirror-turn.mjs stop': 30,
  'mirror-turn.mjs stop_failure': 30,
  // Run by the hooks module (hooks/*.ts) with these limits, not by hooks.json.
  // turn-recall.mjs prompt-submit is not listed: its request already gives up
  // inside its 5.5-second run (RECALL_HTTP_TIMEOUT_MS), and the module treats a
  // missing recall as none.
  'mirror-turn.mjs user_prompt': 30,
  'devspec-telemetry.mjs send': 15,
  'devspec-control.mjs ack': 15,
  'mark-explicit-reply.mjs': 15,
  'repo-link-nudge.mjs': 10,
  'pin-check.mjs': 10,
  'terminal-wait.mjs clear': 15,
  'terminal-wait.mjs request': 10,
  'terminal-wait.mjs notify': 15,
})

/** The HOOK_LIMITS key for a script run with `argv` (process.argv), or null. */
export function hookKey(argv = process.argv) {
  const script = typeof argv?.[1] === 'string' && argv[1] ? path.basename(argv[1]) : null
  if (!script) return null
  const mode = typeof argv[2] === 'string' && argv[2] ? argv[2] : null
  if (mode && Object.hasOwn(HOOK_LIMITS, `${script} ${mode}`)) return `${script} ${mode}`
  if (Object.hasOwn(HOOK_LIMITS, script)) return script
  return null
}

/**
 * The epoch time by which this process's DevSpec requests must have given up, or
 * null when it is not running as a hook.
 */
export function hookRequestDeadline({ argv = process.argv, startedAt = performance.timeOrigin } = {}) {
  const key = hookKey(argv)
  if (!key) return null
  return startedAt + HOOK_LIMITS[key] * 1000 - HOOK_EXIT_MARGIN_MS
}

/**
 * The timeout to use for one request: the caller's own, held inside the hook's
 * deadline. With no deadline it is the caller's unchanged (0 meaning none). A
 * deadline already past still gives the request a moment rather than none at all,
 * so it fails as a timeout the caller handles instead of never being sent.
 */
export function boundedRequestTimeout(timeoutMs, deadline, now = Date.now()) {
  if (deadline === null || deadline === undefined) return timeoutMs
  const left = Math.max(1, Math.floor(deadline - now))
  return timeoutMs > 0 ? Math.min(timeoutMs, left) : left
}
