/**
 * Keeping each connection's poll log readable and bounded (item 8c3cba6a).
 *
 * The background poller's stdout and stderr are `<connection>.poll.log`
 * (remote-control-state.mjs spawns it with `stdio: ['ignore', logFd, logFd]`). A
 * report DevSpec kept refusing, such as a lease renewal on every 25-second tick, was
 * written out in full each time, forever, and the log was never trimmed: a
 * connection left running on a customer's machine filled the disk quietly with one
 * line repeated thousands of times.
 *
 * Two rules, each with its reason:
 *   - A refusal is written in full the first time and whenever it changes. While it
 *     repeats unchanged, one line every REFUSAL_REPEAT_LOG_INTERVAL_MS says it is
 *     still happening and how many times, and the first success after it says how
 *     many there were. The whole structured refusal is therefore always in the log
 *     at least once (requirement 4e32d1a5), and an hour of repeats is a handful of
 *     lines instead of about 144.
 *   - The log is trimmed once it passes POLL_LOG_MAX_BYTES, keeping its newest
 *     POLL_LOG_KEEP_BYTES.
 *
 * Imports only Node built-ins.
 */

import fs from 'node:fs'

/**
 * How often an unchanged, still-repeating refusal is mentioned again. A quarter of
 * an hour keeps an hour of refusals to a handful of lines, while someone reading
 * the end of the log still sees within 15 minutes that it has not stopped.
 */
export const REFUSAL_REPEAT_LOG_INTERVAL_MS = 15 * 60 * 1000

/**
 * The size at which the poll log is trimmed. A healthy poller writes a few
 * kilobytes an hour, so 5 MiB holds weeks of normal output for diagnosis while
 * putting a hard ceiling on what one connection can take from the disk.
 */
export const POLL_LOG_MAX_BYTES = 5 * 1024 * 1024

/** What a trim keeps: the newest 1 MiB, days of recent output, cut at a line start. */
export const POLL_LOG_KEEP_BYTES = 1024 * 1024

/**
 * One tracker per repeating report (per verb). `observe` returns the lines to
 * write for this attempt, or none: the full refusal when it is new or changed, a
 * count line at the interval while it repeats, and a closing count on success.
 */
export function createRefusalLogger({ now = () => Date.now(), intervalMs = REFUSAL_REPEAT_LOG_INTERVAL_MS } = {}) {
  /** @type {Map<string, { key: string, firstAt: number, lastLoggedAt: number, count: number }>} */
  const standing = new Map()
  return {
    /**
     * @param {string} verb   which report this is
     * @param {string|null} refusalText  the full formatted refusal, or null for a success
     * @returns {string[]} lines to write (already newline-terminated)
     */
    observe(verb, refusalText) {
      const at = now()
      const current = standing.get(verb)
      if (refusalText === null) {
        if (!current) return []
        standing.delete(verb)
        return current.count > 1
          ? [`devspec-remote-poll: activity verb ${verb} renewed again after ${current.count} refusals since ${new Date(current.firstAt).toISOString()}\n`]
          : []
      }
      if (!current || current.key !== refusalText) {
        const lines = []
        if (current && current.count > 1) {
          lines.push(`devspec-remote-poll: activity verb ${verb} previous refusal repeated ${current.count} times since ${new Date(current.firstAt).toISOString()}\n`)
        }
        standing.set(verb, { key: refusalText, firstAt: at, lastLoggedAt: at, count: 1 })
        lines.push(`devspec-remote-poll: activity verb ${verb} lease not renewed: ${refusalText}\n`)
        return lines
      }
      current.count += 1
      if (at - current.lastLoggedAt < intervalMs) return []
      current.lastLoggedAt = at
      return [`devspec-remote-poll: activity verb ${verb} still not renewed, same refusal ${current.count} times since ${new Date(current.firstAt).toISOString()}\n`]
    },
    /** How many times the standing refusal for `verb` has been seen, or 0. */
    count(verb) {
      return standing.get(verb)?.count ?? 0
    },
  }
}

/**
 * Trim `file` to its newest `keepBytes` once it is larger than `maxBytes`, starting
 * the kept part at a line boundary so no line is left cut in half. Writes go on
 * landing at the end afterwards: the poller's descriptors are opened for appending.
 * Returns true when it trimmed. Never throws: a log that cannot be trimmed is left
 * as it is.
 */
export function trimLogFile(file, { maxBytes = POLL_LOG_MAX_BYTES, keepBytes = POLL_LOG_KEEP_BYTES } = {}) {
  let fd
  try {
    const { size } = fs.statSync(file)
    if (size <= maxBytes) return false
    fd = fs.openSync(file, 'r+')
    const start = Math.max(0, size - keepBytes)
    const tail = Buffer.alloc(size - start)
    fs.readSync(fd, tail, 0, tail.length, start)
    const firstBreak = tail.indexOf(0x0a)
    const kept = start > 0 && firstBreak >= 0 ? tail.subarray(firstBreak + 1) : tail
    const note = Buffer.from(`devspec-remote-poll: log trimmed at ${new Date().toISOString()}, keeping the newest ${kept.length} bytes of ${size}\n`)
    fs.ftruncateSync(fd, 0)
    fs.writeSync(fd, note, 0, note.length, 0)
    fs.writeSync(fd, kept, 0, kept.length, note.length)
    return true
  } catch {
    return false
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd) } catch { /* ignore */ }
    }
  }
}
