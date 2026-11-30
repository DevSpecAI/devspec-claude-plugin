/**
 * What DevSpec work the terminal's status line names right now (item abbf38d1).
 *
 * The line under Claude Code's prompt (terminal-status.mjs) said who the agent is,
 * the project and the room, and for claimed work a short item code. A code does not
 * say whether the agent is ruling a conflict check, fixing a broken pull request,
 * running an automation or answering a room message. This adds that label, in the
 * words DevSpec's own interface uses for the same work (packages/core/src/connections/
 * now-line.ts on the server: "Ruling on conflict check", "Implementing · <title>",
 * "Fixing broken PR #12"). It is a deliberate copy, not a shared module: each plugin
 * owns its own display.
 *
 * PURE ON PURPOSE, like terminal-status.mjs: no Node built-ins, because the hooks
 * module imports it inside Claude Code's plugin environment and `node --test`
 * imports the same file.
 *
 * Where the label comes from: only facts the plugin already has, never text the
 * model writes, and no new requests to DevSpec.
 *   - The turn marker `<connection>.turn` (written by mirror-turn.mjs and the poller):
 *     whether a turn is under way, when it started, whether it is held open for its
 *     own background work, and what woke it (`workSubject`, item 2145bd84).
 *   - The wake text Claude Code hands the model (`prompt.submit`, origin
 *     `task-notification`): a check job's kind, an automation's name, a notice's
 *     topic, as far as the 500-character Monitor line carries them.
 *   - DevSpec's answers to the agent's own tool calls (`tool.call`): a claimed task's
 *     title, a claimed check job's kind, a claimed automation run's name, and the calls
 *     that end each (rulings settled or handed back, the run recorded, the notice
 *     answered, the task recorded or released).
 *
 * Ordering. Every label is worked out afresh from the current turn marker and what
 * this conversation saw during THAT turn, so a late completion for older work cannot
 * clear a newer label, and when no turn is under way nothing is left behind except a
 * claim this conversation still holds.
 */

import { turnIsLive } from './turn-liveness-rule.mjs'
import { normalizeWorkSubject } from './work-subject.mjs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const REMOTE_DIR = '.devspec/remote-control'

/** mirror-turn.mjs / devspec-remote-poll.mjs `turnMarkerPath`. */
export function turnMarkerPath(home, connectionId) {
  return `${home}/${REMOTE_DIR}/connections/${connectionId}.turn`
}

/** turn-liveness.mjs `turnActivityPath`. */
export function turnActivityFilePath(home, connectionId) {
  return `${home}/${REMOTE_DIR}/connections/${connectionId}.turn-activity.json`
}

function parseJson(text) {
  if (typeof text !== 'string') return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function cleanText(text) {
  if (typeof text !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim()
}

function lowerId(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim()) ? value.trim().toLowerCase() : null
}

/**
 * The turn under way for this connection, or null when none is, by the plugin's one
 * liveness rule (turn-liveness-rule.mjs `turnIsLive`, the same function the poller
 * and the prompt hook apply).
 */
export async function readTurnView({ home, connectionId, readText, now = Date.now() }) {
  if (typeof home !== 'string' || !home || !lowerId(connectionId)) return null
  const marker = parseJson(await readText(turnMarkerPath(home, connectionId)))
  if (!marker || typeof marker.startedAt !== 'number' || !Number.isFinite(marker.startedAt)) return null
  const activity = marker.held === true ? null : parseJson(await readText(turnActivityFilePath(home, connectionId)))
  if (!turnIsLive(marker, { activity, now })) return null
  return {
    startedAt: marker.startedAt,
    held: marker.held === true,
    subject: normalizeWorkSubject(marker.workSubject),
    // The agent carrying on its own work, not answering a typed prompt (item 1feff4c8).
    ownWork: marker.ownWork === true,
  }
}

function matchString(line, key) {
  const m = line.match(new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`))
  if (!m) return null
  try {
    return JSON.parse(`"${m[1]}"`)
  } catch {
    return m[1]
  }
}

function prNumberFrom(...texts) {
  for (const text of texts) {
    if (typeof text !== 'string') continue
    const m = text.match(/\b(?:PR|pull request)\s*#(\d+)\b/i)
    if (m) return Number.parseInt(m[1], 10)
  }
  return null
}

/**
 * The details a wake carries about each piece of non-command work it delivers:
 * `[{ kind, id, ...detail }]`. Reads whole JSON lines, and the front of a line the
 * Monitor cut at 500 characters, where devspec-remote-wait.mjs puts the type and ids.
 */
export function wakeDetails(text) {
  const out = []
  const seen = new Set()
  const add = (detail) => {
    if (!detail?.id) return
    const key = `${detail.kind}:${detail.id}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(detail)
  }
  for (const line of String(text || '').split('\n')) {
    if (!line.includes('{')) continue
    let obj = null
    const start = line.indexOf('{')
    const end = line.lastIndexOf('}')
    if (end > start) obj = parseJson(line.slice(start, end + 1))
    const field = (key) => (obj ? (typeof obj[key] === 'string' ? obj[key] : null) : matchString(line, key))
    const type = field('type')
    if (type === 'check_job') {
      add({ kind: 'check_job', id: lowerId(field('check_job_id')), checkKind: field('check_kind') })
    } else if (type === 'system_notice') {
      const kind = field('kind') === 'server_notice' ? 'server_notice' : 'system_notice'
      const summary = field('summary')
      add({
        kind,
        id: lowerId(field('notice_id')),
        topic: field('topic'),
        noticeType: field('notice_type'),
        systemKind: kind === 'system_notice' ? field('kind') : null,
        prNumber: prNumberFrom(summary),
        audience: field('audience'),
      })
    } else if (type === 'automation_run') {
      const dispatch = obj && obj.dispatch && typeof obj.dispatch === 'object' ? obj.dispatch : null
      add({
        kind: 'automation_run',
        id: lowerId(dispatch ? dispatch.run_id : matchString(line, 'run_id')),
        name: cleanText(dispatch ? dispatch.automation_name : matchString(line, 'automation_name')) || null,
      })
    }
  }
  return out
}

/** A fresh tracker: what this conversation has seen of DevSpec work, in-process only. */
export function emptyTracker() {
  return { details: [], checks: [], runs: [], notices: [], ended: [], titles: [], lastWriteAt: 0 }
}

function remember(list, entry, keyOf) {
  const key = keyOf(entry)
  const next = list.filter((item) => keyOf(item) !== key)
  next.push(entry)
  return next
}

/**
 * Forget what can no longer change a label. A label only ever reads what was seen
 * during the turn under way, the details of the subject that woke it, and the
 * titles of tasks still claimed; anything else belongs to a finished turn. So the
 * tracker holds the work of one turn at most, with no count to choose: called on
 * each repaint while a turn is under way. Nothing is dropped between turns, because
 * the wake that starts the next turn is seen a moment before its marker is written.
 */
export function pruneTracker(tracker, { turn, work = [] }) {
  if (!turn) return tracker
  const since = turn.startedAt
  const subjectId = turn.subject && turn.subject.id ? turn.subject.id.toLowerCase() : null
  const claimed = new Set((Array.isArray(work) ? work : []).map((id) => String(id).toLowerCase()))
  const current = (entry) => entry.at >= since
  return {
    details: tracker.details.filter((d) => current(d) || d.id === subjectId),
    checks: tracker.checks.filter(current),
    runs: tracker.runs.filter(current),
    notices: tracker.notices.filter(current),
    ended: tracker.ended.filter(current),
    titles: tracker.titles.filter((t) => claimed.has(t.id)),
    lastWriteAt: tracker.lastWriteAt || 0,
  }
}

const byKindId = (entry) => `${entry.kind}:${entry.id}`
const byId = (entry) => entry.id

/** Record a wake's details (prompt.submit). `at` is when it was seen. */
export function observeWake(tracker, text, at) {
  let next = tracker
  for (const detail of wakeDetails(text)) {
    const merged = { ...(next.details.find((d) => byKindId(d) === byKindId(detail)) || {}), ...stripEmpty(detail), at }
    next = { ...next, details: remember(next.details, merged, byKindId) }
    if (detail.kind === 'server_notice' || detail.kind === 'system_notice') {
      const notice = { id: detail.id, at }
      if (detail.audience === 'for_the_record') notice.forTheRecord = true
      next = { ...next, notices: remember(next.notices, notice, byId) }
    }
  }
  return next
}

function stripEmpty(detail) {
  const out = {}
  for (const [key, value] of Object.entries(detail)) if (value !== null && value !== undefined && value !== '') out[key] = value
  return out
}

/** The DevSpec verb a tool name calls, or null (terminal-status.mjs `devspecVerb`). */
function verbOf(toolName) {
  const match = /^mcp__(?:plugin_devspec_)?devspec__([a-z_]+)$/.exec(String(toolName || ''))
  return match ? match[1] : null
}

/**
 * DevSpec verbs that only read. Every other DevSpec call the agent makes changes
 * something: settling a flag, ruling a check, updating a task, posting. That is how
 * a notice taken mid-turn is seen to be dealt with (item b517f4ce), since DevSpec
 * asks agents to settle most notices quietly, with no room reply.
 */
const READ_VERB = /^(get|search|list|read|verify|query)_|^devspec_help_search$/

const TASK_WRITE_VERBS = new Set([
  'record_implementation',
  'report_progress',
  'add_implementation_note',
  'record_criterion_verdicts',
  'release_work_item',
  'fail_work_item',
])

/**
 * Record what a finished DevSpec tool call says about the work under way. Only a
 * call DevSpec answered without an error counts.
 */
export function observeToolCall(tracker, { tool, input, resultText, isError }, at) {
  const verb = verbOf(tool)
  if (!verb || isError === true) return tracker
  const answer = parseJson(resultText)
  if (!answer || answer.error || answer.success === false || answer.ok === false) return tracker
  const args = input && typeof input === 'object' ? input : {}
  let next = tracker

  if (verb === 'claim_check_job') {
    const id = lowerId(answer.check_job_id) || lowerId(args.check_job_id)
    if (id && answer.claimed !== false) {
      next = { ...next, checks: remember(next.checks, { id, at, checkKind: answer.check_kind || null }, byId) }
      if (answer.check_kind) {
        const detail = { ...(next.details.find((d) => d.kind === 'check_job' && d.id === id) || {}), kind: 'check_job', id, checkKind: answer.check_kind, at }
        next = { ...next, details: remember(next.details, detail, byKindId) }
      }
    }
  } else if (verb === 'record_check_rulings') {
    const id = lowerId(answer.check_job_id) || lowerId(args.check_job_id)
    if (id && (answer.settled === true || answer.handed_back === true)) {
      next = { ...next, checks: next.checks.filter((c) => c.id !== id), ended: remember(next.ended, { id: `check_job:${id}`, at }, byId) }
    }
  } else if (verb === 'claim_automation_run') {
    const id = lowerId(answer.run_id) || lowerId(args.run_id)
    if (id && answer.claimed !== false) {
      const name = cleanText(answer.automation_name || answer.automation?.name || '') || null
      next = { ...next, runs: remember(next.runs, { id, at, name }, byId) }
      if (name) {
        const detail = { ...(next.details.find((d) => d.kind === 'automation_run' && d.id === id) || {}), kind: 'automation_run', id, name, at }
        next = { ...next, details: remember(next.details, detail, byKindId) }
      }
    }
  } else if (verb === 'record_automation_run') {
    const id = lowerId(args.run_id) || lowerId(answer.run_id)
    if (id) next = { ...next, runs: next.runs.filter((r) => r.id !== id), ended: remember(next.ended, { id: `automation_run:${id}`, at }, byId) }
  } else if (verb === 'post_session_message') {
    const ids = Array.isArray(args.system_notice_ids) ? args.system_notice_ids.map(lowerId).filter(Boolean) : []
    if (ids.length > 0) next = endNotices(next, ids, at)
  } else if (verb === 'claim_work_item') {
    const id = lowerId(answer.id) || lowerId(args.task_id)
    const title = cleanText(answer.title || '')
    if (id && answer.claim_success !== false) {
      if (title) next = { ...next, titles: remember(next.titles, { id, title }, byId) }
      // Taking on a task is the agent moving on to task work: a notice it was
      // handling gives way to that task.
      next = endNotices(next, next.notices.map((n) => n.id), at)
    }
  } else if (TASK_WRITE_VERBS.has(verb)) {
    // A write about task work means the agent is back on its task.
    next = endNotices(next, next.notices.map((n) => n.id), at)
  }
  // A write DevSpec took. A claim it refused changed nothing, like an error.
  const took = answer.claim_success !== false && answer.claimed !== false
  if (took && !READ_VERB.test(verb)) next = { ...next, lastWriteAt: Math.max(next.lastWriteAt || 0, at) }
  return next
}

function endNotices(tracker, ids, at) {
  if (ids.length === 0) return tracker
  const gone = new Set(ids)
  let ended = tracker.ended
  for (const id of ids) ended = remember(ended, { id: `notice:${id}`, at }, byId)
  return { ...tracker, notices: tracker.notices.filter((n) => !gone.has(n.id)), ended }
}

function ended(tracker, key, since) {
  return tracker.ended.some((e) => e.id === key && e.at >= since)
}

function detailFor(tracker, kind, id) {
  return tracker.details.find((d) => d.kind === kind && d.id === id) || null
}

/** The interface's words for a check job (now-line.ts `formatCheckJobHeadline`). */
export function checkJobLabel(checkKind) {
  const kind = typeof checkKind === 'string' ? checkKind.trim().toLowerCase() : ''
  if (kind === 'conflict' || kind === 'conflict_decisions' || kind === 'final') return 'Ruling on conflict check'
  if (kind === 'duplicate') return 'Ruling on duplicate check'
  if (kind === 'descriptive_staleness' || kind === 'task_staleness' || kind === 'staleness' || kind === 'out_of_date') {
    return 'Ruling on out-of-date check'
  }
  return 'Ruling on check'
}

/** The interface's words for a notice (now-line.ts `formatServerNoticeHeadline`), with
 * a general label when the notice says too little to be specific. */
export function noticeLabel(detail) {
  const topic = typeof detail?.topic === 'string' ? detail.topic.trim().toLowerCase() : null
  const noticeType = typeof detail?.noticeType === 'string' ? detail.noticeType.trim().toLowerCase() : null
  const systemKind = typeof detail?.systemKind === 'string' ? detail.systemKind.trim().toLowerCase() : null
  if (
    topic === 'pr_check_failed' ||
    topic === 'github_pr_check_failure' ||
    noticeType === 'in_flight_pr_check_failed' ||
    noticeType === 'pr_check_failure' ||
    noticeType === 'ci_check_failed' ||
    noticeType === 'merge_queue_removed' ||
    noticeType === 'tracking_branch_check_failed'
  ) {
    if (noticeType === 'tracking_branch_check_failed') return 'Fixing broken tracking branch'
    return Number.isInteger(detail?.prNumber) && detail.prNumber > 0 ? `Fixing broken PR #${detail.prNumber}` : 'Fixing broken PR'
  }
  if (topic === 'pr_merge_when_cleared') {
    return Number.isInteger(detail?.prNumber) && detail.prNumber > 0 ? `Merging cleared PR #${detail.prNumber}` : 'Merging cleared PR'
  }
  if (topic === 'deploy_failed' || noticeType === 'in_flight_deploy_failed') return 'Fixing failed deployment'
  if (
    topic === 'unlinked_commit_review' ||
    noticeType === 'unlinked_commit_item_review' ||
    systemKind === 'untagged_commit' ||
    systemKind === 'unlinked_commit'
  ) {
    return 'Reviewing untagged commit'
  }
  if (topic === 'write_quality') return 'Fixing record formatting'
  if (topic === 'task_reconciliation') return 'Reconciling duplicate task'
  if (
    topic === 'coherence_finding' ||
    topic === 'intent_ruling_outcome' ||
    topic === 'pending_edit_outcome' ||
    topic === 'requirement_outcome' ||
    topic === 'confirmation_outcome' ||
    systemKind === 'finding' ||
    systemKind === 'coherence_finding'
  ) {
    return 'Handling check finding'
  }
  return 'Handling a DevSpec notice'
}

function automationLabel(name) {
  return name ? `Running “${name}”` : 'Running an automation'
}

function taskLabel(work, tracker) {
  if (!Array.isArray(work) || work.length === 0) return null
  const latest = work[work.length - 1]
  const title = tracker.titles.find((t) => t.id === latest)?.title || ''
  const more = work.length > 1 ? ` +${work.length - 1}` : ''
  // Without the title DevSpec gave, the line says what kind of work it is rather
  // than showing the task's id.
  return title ? `Implementing “${title}”${more}` : `Implementing a task${more}`
}

/**
 * The label for the DevSpec work under way, or null for none.
 *
 *   turn     readTurnView's answer (null when no turn is under way)
 *   tracker  what this conversation saw (observeWake / observeToolCall)
 *   work     the task ids this conversation holds claimed, oldest first
 *
 * Order, like the interface's: an automation run, then a check job, then a notice
 * being handled, then claimed task work, then what woke the turn.
 */
export function activityLabel({ turn, tracker = emptyTracker(), work = [] }) {
  if (!turn) {
    // Nothing under way. A claim this conversation still holds is still its work.
    const claimed = taskLabel(work, tracker)
    return claimed ? claimed.replace(/^Implementing /, 'working on ') : null
  }
  const since = turn.startedAt
  const subject = turn.subject
  const subjectId = subject && subject.id ? subject.id.toLowerCase() : null

  const run =
    [...tracker.runs].reverse().find((r) => r.at >= since) ||
    (subject?.kind === 'automation_run' && !ended(tracker, `automation_run:${subjectId}`, since)
      ? { id: subjectId, name: null }
      : null)
  if (run) return automationLabel(run.name || detailFor(tracker, 'automation_run', run.id)?.name || null)

  const check =
    [...tracker.checks].reverse().find((c) => c.at >= since) ||
    (subject?.kind === 'check_job' && !ended(tracker, `check_job:${subjectId}`, since) ? { id: subjectId } : null)
  if (check) return checkJobLabel(check.checkKind || detailFor(tracker, 'check_job', check.id)?.checkKind || null)

  // A notice taken in the middle of other work shows only until it is dealt with
  // (item b517f4ce): a for-the-record notice needs nothing, and any DevSpec write
  // after it means the agent acted on it and is back on the turn's work. The notice
  // that started the turn is the turn's work, so it keeps its label until answered
  // or the turn ends.
  const settledMidTurn = (n) => n.id !== subjectId && (n.forTheRecord === true || (tracker.lastWriteAt || 0) > n.at)
  const notice =
    [...tracker.notices].reverse().find((n) => n.at >= since && !settledMidTurn(n)) ||
    ((subject?.kind === 'server_notice' || subject?.kind === 'system_notice') && !ended(tracker, `notice:${subjectId}`, since)
      ? { id: subjectId }
      : null)
  if (notice) {
    const detail = detailFor(tracker, 'server_notice', notice.id) || detailFor(tracker, 'system_notice', notice.id)
    return noticeLabel(detail)
  }

  const claimed = taskLabel(work, tracker)
  if (claimed) return claimed
  if (subject?.kind === 'command') return 'Answering a room message'
  if (subject?.kind === 'terminal') return turn.ownWork ? 'Working' : 'Answering a terminal prompt'
  return 'Working'
}

