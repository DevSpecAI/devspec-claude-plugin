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
 * HOOK_LIMITS (defined once, in hook-limit-table.mjs) holds the limit for each hook
 * command: the script and the first argument hooks/hooks.json runs it with, plus the
 * commands the hooks module (hooks/*.ts) runs itself, which take their run timeout
 * from the same table. hook-limits.test.mjs reads hooks.json and the hooks module and
 * fails when a hook is missing from the table, is allowed longer there than hooks.json
 * gives it, or a module run states a number of its own. A script run any other way
 * (the poller, a slash command) has no entry and no hook deadline.
 *
 * Imports only Node built-ins and the table.
 */

import { performance } from 'node:perf_hooks'
import { HOOK_LIMITS, hookCommandKey } from './hook-limit-table.mjs'

/** Time a hook keeps after its DevSpec requests give up, to record the outcome and exit. */
export const HOOK_EXIT_MARGIN_MS = 2_500

export { HOOK_LIMITS }

/** The HOOK_LIMITS key for a script run with `argv` (process.argv), or null. */
export function hookKey(argv = process.argv) {
  return hookCommandKey(argv)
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
