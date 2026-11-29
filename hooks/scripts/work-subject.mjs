/**
 * Mechanical `work_subject` wire shape and wake-payload extraction (item 2145bd84).
 *
 * Strictly matches DevSpecV2 `parseWorkSubjectArg`:
 *   - `{ kind: 'server_notice', id: notice_id }`
 *   - `{ kind: 'system_notice', id: notice_id }`
 *   - `{ kind: 'check_job', id: check_job_id }`
 *   - `{ kind: 'automation_run', id: run_id }`
 *   - `{ kind: 'command', id: command_message_id }`
 *   - `{ kind: 'terminal' }` (NO `id` field; extra fields are refused by server)
 *
 * Imports only Node built-ins (DEVELOPMENT.md).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Shared HTTP request timeout for mechanical turn-activity lifecycle calls
 * (`report_pickup`, `report_keepalive`, `report_complete`) across both
 * `devspec-remote-poll.mjs` and `mirror-turn.mjs` (decision 91d7b47c /
 * requirement 3c5147a7).
 * Logical justification: 10 seconds matches the existing `report_complete` and
 * `report_keepalive` MCP request budget in `devspec-remote-poll.mjs`, giving
 * brief network jitter time to settle while staying well inside the 25-second
 * poll cadence and hook timeouts.
 */
export const TURN_ACTIVITY_REQUEST_TIMEOUT_MS = 10_000

/**
 * Inspect a resolved `report_keepalive` MCP response for a structured non-renewal
 * refusal (e.g. `{ outcome: 'committed', connection_id, attempt_id, phase: 'working',
 * renewed: false, message: 'Lease NOT renewed: ...' }`) (requirement 4e32d1a5).
 * Preserves every structured field unmodified rather than flattening to prose.
 */
export function parseKeepaliveRefusal(response) {
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    return { refused: false, refusal: null }
  }
  if (
    response.renewed === false ||
    response.ok === false ||
    typeof response.error === 'string' ||
    (typeof response.outcome === 'string' && response.outcome !== 'committed')
  ) {
    return { refused: true, refusal: response }
  }
  return { refused: false, refusal: null }
}

/** Extract a structured refusal object from a thrown error (`McpToolRefusalError`), or null. */
export function extractKeepaliveErrorRefusal(err) {
  if (!err || typeof err !== 'object') return null
  if (err.details && typeof err.details === 'object' && !Array.isArray(err.details)) {
    return err.details
  }
  if (err.refusal && typeof err.refusal === 'object' && !Array.isArray(err.refusal)) {
    return err.refusal
  }
  if (err.raw && typeof err.raw === 'object' && !Array.isArray(err.raw)) {
    return err.raw
  }
  return null
}

/** Serialize a structured keepalive refusal as credential-redacted JSON (zero field loss). */
export function formatKeepaliveRefusal(refusal) {
  if (!refusal || typeof refusal !== 'object') return ''
  const redact = (value) =>
    String(value)
      .replace(/\b(dvs_[A-Za-z0-9_-]{4})[A-Za-z0-9_-]+/g, '$1…')
      .replace(/\b(dvsc_[A-Za-z0-9_-]{4})[A-Za-z0-9_-]+/g, '$1…')
      .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[redacted]')
  try {
    return redact(JSON.stringify(refusal))
  } catch {
    return redact(String(refusal))
  }
}

export const ID_WORK_SUBJECT_KINDS = new Set([
  'server_notice',
  'system_notice',
  'check_job',
  'automation_run',
  'command',
])

export const NON_COMMAND_WAKE_KINDS = new Set([
  'server_notice',
  'system_notice',
  'check_job',
  'automation_run',
])

/**
 * Normalize any candidate into the exact wire shape accepted by DevSpecV2
 * `parseWorkSubjectArg`, or null when absent/invalid.
 */
export function normalizeWorkSubject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const kind = value.kind
  if (kind === 'terminal') {
    return { kind: 'terminal' }
  }
  if (typeof kind === 'string' && ID_WORK_SUBJECT_KINDS.has(kind)) {
    const id = typeof value.id === 'string' ? value.id.trim() : ''
    if (!UUID_RE.test(id)) return null
    return { kind, id }
  }
  return null
}

/** True for any non-command work subject (`terminal`, notices, check jobs, automations). */
export function isNonCommandWorkSubject(value) {
  const normalized = normalizeWorkSubject(value)
  return Boolean(normalized && normalized.kind !== 'command')
}

/** True for server-initiated non-command wakes (`server_notice`, `system_notice`, `check_job`, `automation_run`). */
export function isNonCommandWakeSubject(value) {
  const normalized = normalizeWorkSubject(value)
  return Boolean(normalized && NON_COMMAND_WAKE_KINDS.has(normalized.kind))
}

/** Deterministic comparison key for change detection (`null` -> `'null'`). */
export function workSubjectKey(value) {
  const normalized = normalizeWorkSubject(value)
  return normalized ? JSON.stringify(normalized) : 'null'
}

/**
 * What an automation run's dispatch does to the turn marker (item 26eaa2c9): the
 * arguments for `writeTurnMarker`, or null to leave the marker exactly as it is.
 *
 * A dispatch is not the agent starting the run. While a turn is live (a room
 * command, a typed prompt), the dispatch only queues the run: the turn keeps its
 * own subject, so DevSpec, the status line and the turn's Activity keep naming the
 * work actually under way. The run's subject takes over when its own turn starts
 * (the prompt hook reads it off the wake). With nothing live the dispatch starts the
 * turn, as before. A dispatch that names no run never writes a subject, so it can
 * never clear one.
 *
 * @param {{ turnLive: boolean, runSubject: object|null }} input
 * @returns {{ workSubject?: object }|null}
 */
export function automationDispatchTurnUpdate({ turnLive, runSubject }) {
  if (turnLive) return null
  const subject = normalizeWorkSubject(runSubject)
  return subject ? { workSubject: subject } : {}
}

/** The `attempt_id` a `report_pickup` answer names, raw or wrapped as MCP content, or null. */
export function extractPickupAttemptId(res) {
  if (!res || typeof res !== 'object') return null
  if (typeof res.attempt_id === 'string' && res.attempt_id.trim()) return res.attempt_id.trim()
  const text = res?.content?.[0]?.text ?? res?.result?.content?.[0]?.text
  if (typeof text === 'string') {
    try {
      const parsed = JSON.parse(text)
      if (typeof parsed?.attempt_id === 'string' && parsed.attempt_id.trim()) return parsed.attempt_id.trim()
    } catch {
      /* ignore */
    }
  }
  return null
}

/**
 * The turn marker once a pickup's answer has arrived, or null to leave it as it is
 * (item 108c4d26).
 *
 * The answer can arrive after the turn it was sent for has ended, and after a newer
 * turn has started. Only the same turn (same start time) still doing the same work
 * (same subject) takes the pickup: an ended turn is not brought back, and a newer
 * turn never gets an older turn's work identity. Everything else on the marker
 * (held, ownWork, …) is kept as it is.
 *
 * @param {object|null} current  the marker on disk now, or null when there is none
 * @param {{ startedAt: number, subject: object, attemptId: string|null }} pickup
 */
export function markerAfterPickup(current, { startedAt, subject, attemptId }) {
  if (!current || typeof current !== 'object' || typeof current.startedAt !== 'number') return null
  if (current.startedAt !== startedAt) return null
  if (workSubjectKey(current.workSubject) !== workSubjectKey(subject)) return null
  return { ...current, pickedUp: true, ...(attemptId ? { workSubjectAttemptId: attemptId } : {}) }
}

/** Build the exact `work_subject` for a DevSpec notice object. */
export function noticeWorkSubject(notice) {
  if (!notice || typeof notice !== 'object') return null
  const id = typeof notice.notice_id === 'string' ? notice.notice_id.trim() : ''
  if (!UUID_RE.test(id)) return null
  const kind = notice.kind === 'server_notice' ? 'server_notice' : 'system_notice'
  return { kind, id }
}

/**
 * Try to parse a JSON object embedded in a notification/event line (e.g.
 * `<event>{...}</event>` or `<task-notification>{...}</task-notification>`).
 */
function parseEmbeddedJson(line) {
  const start = line.indexOf('{')
  if (start < 0) return null
  const end = line.lastIndexOf('}')
  if (end <= start) return null
  try {
    const parsed = JSON.parse(line.slice(start, end + 1))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * Extract the exact `work_subject` mechanically from a prompt/wake payload
 * delivered to Claude Code via Monitor / `<task-notification>`.
 *
 * Precedence:
 *   1. Room command (`owner_message` with `message_id`) -> `{ kind: 'command', id }`
 *      (newest when multiple commands arrive in one batch).
 *   2. Non-command wake (`automation_run`, `check_job`, `server_notice`, `system_notice`)
 *      (first/primary when multiple non-command wakes arrive together).
 *
 * Handles both complete JSON lines and 500-char truncated Monitor lines.
 */
export function extractWakeWorkSubject(text) {
  const raw = String(text || '')
  if (!raw.trim()) return null

  let commandId = null
  let nonCommand = null

  for (const line of raw.split('\n')) {
    if (!line.includes('{')) continue
    const obj = parseEmbeddedJson(line)
    if (obj) {
      if (obj.type === 'owner_message' && UUID_RE.test(obj.message_id ?? '')) {
        commandId = obj.message_id
        continue
      }
      if (!nonCommand) {
        if (obj.type === 'check_job' && UUID_RE.test(obj.check_job_id ?? '')) {
          nonCommand = { kind: 'check_job', id: obj.check_job_id }
        } else if (obj.type === 'wake' && obj.reason === 'check_job' && UUID_RE.test(obj.check_job_id ?? '')) {
          nonCommand = { kind: 'check_job', id: obj.check_job_id }
        } else if (obj.type === 'system_notice' && UUID_RE.test(obj.notice_id ?? '')) {
          nonCommand = noticeWorkSubject(obj)
        } else if (obj.type === 'automation_run') {
          const runId = obj.dispatch?.run_id ?? obj.run_id ?? null
          if (UUID_RE.test(runId ?? '')) nonCommand = { kind: 'automation_run', id: runId }
        } else if (obj.type === 'wake' && obj.reason === 'automation_run' && UUID_RE.test(obj.run_id ?? '')) {
          nonCommand = { kind: 'automation_run', id: obj.run_id }
        }
      }
      continue
    }

    // Truncated Monitor line fallback (Claude Code caps Monitor lines at 500 chars;
    // devspec-remote-wait.mjs places type, kind, and IDs at the very front of each line).
    if (/"type"\s*:\s*"owner_message"/.test(line)) {
      const m = line.match(/"message_id"\s*:\s*"([0-9a-f-]{36})"/i)
      if (m && UUID_RE.test(m[1])) commandId = m[1]
      continue
    }
    if (!nonCommand) {
      if (/"type"\s*:\s*"check_job"/.test(line) || /"reason"\s*:\s*"check_job"/.test(line)) {
        const m = line.match(/"check_job_id"\s*:\s*"([0-9a-f-]{36})"/i)
        if (m && UUID_RE.test(m[1])) nonCommand = { kind: 'check_job', id: m[1] }
      } else if (/"type"\s*:\s*"system_notice"/.test(line)) {
        const m = line.match(/"notice_id"\s*:\s*"([0-9a-f-]{36})"/i)
        if (m && UUID_RE.test(m[1])) {
          const isServerNotice = /"kind"\s*:\s*"server_notice"/.test(line)
          nonCommand = { kind: isServerNotice ? 'server_notice' : 'system_notice', id: m[1] }
        }
      } else if (/"type"\s*:\s*"automation_run"/.test(line) || /"reason"\s*:\s*"automation_run"/.test(line)) {
        const m = line.match(/"run_id"\s*:\s*"([0-9a-f-]{36})"/i)
        if (m && UUID_RE.test(m[1])) nonCommand = { kind: 'automation_run', id: m[1] }
      }
    }
  }

  if (commandId) return { kind: 'command', id: commandId }
  return nonCommand
}
