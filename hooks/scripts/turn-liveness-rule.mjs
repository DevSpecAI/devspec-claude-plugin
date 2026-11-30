/**
 * The one rule for whether a turn is still live, and its last-resort window
 * (item 9e8dda57, decision 6459a009). turn-liveness.mjs explains the rule and
 * reads the files it is applied to; this file holds only the rule, with no Node
 * built-ins, so the terminal's status line (terminal-activity.mjs, which runs in
 * Claude Code's plugin environment) applies the same definition rather than a copy.
 */

/**
 * Last-resort cutoff for a running turn with no sign of life before its end is
 * taken as unreported (decision 6459a009; matches DevSpecV2 server
 * `ACTIVITY_PROGRESS_STALENESS_HOURS = 24`). Not a bound on how long work may
 * take: every tool call, subagent tool call, background launch, subagent stop, or
 * held Stop advances the turn's activity and progress marker, and a held turn
 * stays live while owned background work runs.
 */
export const NO_SIGN_OF_LIFE_MS = 24 * 60 * 60 * 1000

/** The newest sign of life for `marker`'s turn: its start, or later activity of that same turn. */
export function lastSignOfLife(marker, activity) {
  const started = marker.startedAt
  const seen = activity?.turn === started && Number.isFinite(activity.at) ? activity.at : started
  return Math.max(started, seen)
}

/** Whether the turn `marker` describes is still live (see turn-liveness.mjs). */
export function turnIsLive(marker, { activity = null, now = Date.now() } = {}) {
  if (!marker || typeof marker.startedAt !== 'number') return false
  if (marker.held === true) return true
  return now - lastSignOfLife(marker, activity) < NO_SIGN_OF_LIFE_MS
}
