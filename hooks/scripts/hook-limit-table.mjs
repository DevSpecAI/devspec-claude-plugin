/**
 * The one definition of how long Claude Code lets each hook command run (items
 * 10a04957, and the single-definition rule for limits: requirement f3717b11,
 * decision 91d7b47c).
 *
 * Two kinds of caller read it:
 *   - hook-limits.mjs, to give every DevSpec request a hook makes a deadline inside
 *     the hook's limit;
 *   - the hooks module (hooks/*.ts), which runs some of these commands itself and
 *     passes `hookLimitMs(...)` as the run's timeout instead of a number of its own.
 * hooks/hooks.json is JSON and cannot import it, so hook-limits.test.mjs pins every
 * hooks.json command against this table instead, entry for entry.
 *
 * PURE ON PURPOSE: no imports at all, because the hooks module imports it inside
 * Claude Code's plugin environment.
 *
 * Each value is Claude Code's limit for that command, in seconds. Where hooks.json
 * runs one command under several events with different limits, the shortest is
 * used, so its requests always fit the tightest of them.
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
  'mark-explicit-reply.mjs': 15,
  'repo-link-nudge.mjs': 10,
  'pin-check.mjs': 10,
  'terminal-wait.mjs clear': 15,
  'terminal-wait.mjs request': 10,
  'terminal-wait.mjs notify': 15,
  // Run only by the hooks module, with these limits (hookLimitMs). The prompt hook
  // gets 30 seconds because it opens the owner's turn before the model starts, and
  // the two background commands 15 because nothing waits on them. turn-recall.mjs
  // prompt-submit keeps its own bound (turn-recall.ts RECALL_PROCESS_TIMEOUT_MS):
  // its request already ends inside it.
  'mirror-turn.mjs user_prompt': 30,
  'devspec-telemetry.mjs send': 15,
  'devspec-control.mjs ack': 15,
})

/**
 * The HOOK_LIMITS key for a command run as `argv` ([node, script path, first
 * argument, …]), or null. The first argument names the mode where the table has a
 * key for it; otherwise the script alone.
 */
export function hookCommandKey(argv) {
  const scriptPath = Array.isArray(argv) && typeof argv[1] === 'string' ? argv[1] : ''
  const script = scriptPath.split(/[\\/]/).pop()
  if (!script) return null
  const mode = typeof argv[2] === 'string' && argv[2] ? argv[2] : null
  if (mode && Object.hasOwn(HOOK_LIMITS, `${script} ${mode}`)) return `${script} ${mode}`
  if (Object.hasOwn(HOOK_LIMITS, script)) return script
  return null
}

/**
 * The limit for one command in milliseconds, for a caller that runs it itself.
 * An unknown command throws, so a run can never quietly go without a limit.
 */
export function hookLimitMs(key) {
  if (!Object.hasOwn(HOOK_LIMITS, key)) throw new Error(`No hook limit for "${key}": add it to HOOK_LIMITS (hook-limit-table.mjs).`)
  return HOOK_LIMITS[key] * 1000
}
