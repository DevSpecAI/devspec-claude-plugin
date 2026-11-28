/**
 * Granular live work-trail extraction and streaming for Claude Code (item 2145bd84).
 *
 * Streams structured `TrailEvent[]` (`thinking`, `tool`, `domain`, `subagent`) plus
 * a non-empty plain-text companion via `post_session_message({ phase: 'trail' })`
 * across ALL attached turns: room commands, terminal prompts, server/system notices,
 * check jobs, and automation runs.
 *
 * Builds on `delegation-trail.mjs`'s single-flight lock, dedupe picture key, and
 * per-turn trail state file (`<cid>.turn-trail.json`) so subagent delegation groups
 * and granular tool/domain/thinking rows share one coherent `seq` namespace.
 *
 * Imports only Node built-ins and the plugin's own pure helpers (DEVELOPMENT.md).
 */

import fs from 'node:fs'
import path from 'node:path'

import { AGENT_NAME } from './agent-identity.mjs'
import {
  delegatedChildren,
  delegationEvent,
  delegationText,
  deliveredPicture,
  ensureTrailState,
  latestDeliveredCommand,
  pictureKey,
  postLatest,
  recordDeliveredPicture,
  trailStatePath,
  turnIdentity,
} from './delegation-trail.mjs'
import { devspecToolVerb } from './devspec-tool-name.mjs'
import { isDevSpecListener } from './requests.mjs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SNAKE_TOOL_RE = /^[a-z0-9]+(?:_[a-z0-9]+)+$/i
const GIT_BRANCH_RE = /^[a-z0-9._-]+\/[a-z0-9._/-]*…?$/i

/**
 * Throttle routine tool updates to avoid flooding DevSpec while keeping domain events instant.
 * 2 seconds balances live UI responsiveness against MCP write rate during rapid tool bursts.
 */
export const TRAIL_THROTTLE_MS = 2_000
/**
 * Wire payload headroom under DevSpecV2's documented 100 KB `MAX_WORK_TRAIL_CHARS`
 * limit (packages/mcp-server/src/session-message-trail.ts). If a single turn
 * ever exceeds this wire budget, earlier steps are explicitly noted as omitted
 * rather than dropped silently (requirements 3c5147a7 & 91d7b47c).
 */
const DEVSPEC_WIRE_TRAIL_MAX_BYTES = 96_000
/** Single-line tool-argument preview bound for Activity rows (visibly marked with `…` when shortened). */
const MAX_ARGS_CHARS = 300
/** Short tool-result preview bound for Activity rows (visibly marked with `…` when shortened). */
const MAX_RESULT_CHARS = 400
/** Thinking-snippet bound per event for Technical details rows (visibly marked with `…` when shortened). */
const MAX_THINKING_CHARS = 1_200
/** Single-line domain title / correlation-id display bound matching DevSpec Activity card width (`…` when shortened). */
const MAX_TITLE_OR_ID_CHARS = 200
/** Single-line thinking summary preview bound in plain-text companion trails (`…` when shortened). */
const MAX_PLAIN_THINKING_PREVIEW_CHARS = 140
/** Inline argument preview bound in plain-text companion trail bullets (`…` when shortened). */
const MAX_PLAIN_ARG_PREVIEW_CHARS = 100
/** Per-request HTTP timeout for best-effort trail posts so PostToolUse hooks never stall Claude Code's hook budget. */
const TRAIL_POST_TIMEOUT_MS = 8_000

/**
 * Redact common tokens, API keys, auth headers, and private keys before any tool
 * argument, result, or reasoning snippet leaves the machine.
 */
export function redactTrailText(value) {
  let text = String(value ?? '')
  if (!text) return ''
  // Private key blocks
  text = text.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[redacted]')
  // Bearer / Basic headers
  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, '$1 [redacted]')
  // Known token prefixes (DevSpec, OpenAI, Anthropic, GitHub, Slack, Google, AWS, Stripe, Supabase)
  text = text.replace(/\b(?:dvs|dvsc|oat|sk|pk|ghp|gho|ghu|ghs|ghr|xox[baprs]|sbp|eyJ)[A-Za-z0-9._-]{12,}\b/g, '[redacted]')
  text = text.replace(/\b(?:AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16})\b/g, '[redacted]')
  // Key=value / JSON secret fields
  text = text.replace(
    /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd|secret|token|authorization)\s*["']?\s*[:=]\s*["']?)([^"'\s,;}\n]{6,})/gi,
    '$1[redacted]',
  )
  return text
}

/** Clamp a single-line label or arg preview with secret redaction. */
function clampLine(value, max) {
  if (typeof value !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  const cleaned = redactTrailText(value).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!cleaned) return ''
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned
}

/** Clamp multi-line thinking text while preserving paragraph breaks. */
function clampThinking(value, max = MAX_THINKING_CHARS) {
  if (typeof value !== 'string') return ''
  const cleaned = redactTrailText(value)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    // eslint-disable-next-line no-control-regex
    .map((line) => line.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!cleaned) return ''
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned
}

function isHumanTitle(value) {
  if (typeof value !== 'string') return false
  const trimmed = value.replace(/\s+/g, ' ').trim()
  if (!trimmed) return false
  if (UUID_RE.test(trimmed)) return false
  if (SNAKE_TOOL_RE.test(trimmed)) return false
  if (GIT_BRANCH_RE.test(trimmed)) return false
  return true
}

/** DevSpec MCP write verbs mapped to canonical `TrailEvent` domain + action. */
const DEVSPEC_DOMAIN_VERBS = new Map([
  // task
  ['create_task', { domain: 'task', action: 'created' }],
  ['update_task', { domain: 'task', action: 'updated' }],
  ['claim_work_item', { domain: 'task', action: 'claimed' }],
  ['reserve_work_items', { domain: 'task', action: 'reserved' }],
  ['release_work_item', { domain: 'task', action: 'released' }],
  ['fail_work_item', { domain: 'task', action: 'failed' }],
  ['verify_task', { domain: 'task', action: 'verified' }],
  ['reopen_task', { domain: 'task', action: 'reopened' }],
  ['spin_off_task', { domain: 'task', action: 'spun_off' }],
  ['supersede_task', { domain: 'task', action: 'superseded' }],
  ['link_tasks', { domain: 'task', action: 'linked' }],
  ['unlink_tasks', { domain: 'task', action: 'unlinked' }],
  ['add_implementation_note', { domain: 'task', action: 'noted' }],
  ['surface_session_tasks', { domain: 'task', action: 'surfaced' }],
  // implementation
  ['record_implementation', { domain: 'implementation', action: 'recorded' }],
  ['record_completed_work', { domain: 'implementation', action: 'recorded' }],
  ['record_dependency_review', { domain: 'implementation', action: 'reviewed' }],
  // criterion
  ['record_criterion_verdicts', { domain: 'criterion', action: 'recorded' }],
  ['classify_criterion', { domain: 'criterion', action: 'classified' }],
  // memory
  ['record_memory', { domain: 'memory', action: 'recorded' }],
  ['update_memory', { domain: 'memory', action: 'updated' }],
  ['supersede_memory', { domain: 'memory', action: 'superseded' }],
  ['retract_memory', { domain: 'memory', action: 'retracted' }],
  ['record_requirement', { domain: 'memory', action: 'recorded' }],
  ['update_requirement', { domain: 'memory', action: 'updated' }],
  ['supersede_requirement', { domain: 'memory', action: 'superseded' }],
  ['retract_requirement', { domain: 'memory', action: 'retracted' }],
  ['manage_knowledge_links', { domain: 'memory', action: 'linked' }],
  // resource
  ['create_resource', { domain: 'resource', action: 'created' }],
  ['update_resource', { domain: 'resource', action: 'updated' }],
  ['supersede_resource', { domain: 'resource', action: 'superseded' }],
  ['archive_resource', { domain: 'resource', action: 'archived' }],
  ['record_inventory_entry', { domain: 'resource', action: 'recorded' }],
  ['revise_inventory_entry', { domain: 'resource', action: 'updated' }],
  ['retract_inventory_entry', { domain: 'resource', action: 'retracted' }],
  ['manage_inventory_connections', { domain: 'resource', action: 'updated' }],
  // conflict / review / check
  ['manage_protected_intent', { domain: 'conflict', action: 'reviewed' }],
  ['decide_proposal', { domain: 'conflict', action: 'decided' }],
  ['resolve_duplicate', { domain: 'conflict', action: 'resolved' }],
  ['record_duplicate_nonmatch', { domain: 'conflict', action: 'checked' }],
  ['resolve_task_flag', { domain: 'conflict', action: 'resolved' }],
  ['resolve_memory_flag', { domain: 'conflict', action: 'resolved' }],
  ['resolve_resource_flag', { domain: 'conflict', action: 'resolved' }],
])

/**
 * Host-internal, transport, and check-job plumbing tools that must never clutter
 * the room's Activity feed or leak check work onto a person's command trail
 * (decisions a2d9f38f & c1791ffa).
 */
const IGNORED_TOOLS = new Set([
  'post_session_message',
  'poll_connection',
  'heartbeat_connection',
  'register_connection',
  'attach_connection',
  'detach_connection',
  'report_pickup',
  'report_keepalive',
  'report_complete',
  'report_request',
  'get_connection_dispatch',
  'claim_check_job',
  'record_check_rulings',
])

/** Map Claude Code built-in tool names to DevSpec's canonical lowercase tool names. */
export function normalizeTrailToolName(toolName) {
  const raw = String(toolName || '').trim()
  if (!raw) return ''
  const verb = devspecToolVerb(raw)
  if (verb) return verb.toLowerCase()
  switch (raw) {
    case 'Read':
    case 'NotebookRead':
      return 'read'
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return 'edit'
    case 'Write':
      return 'write'
    case 'Bash':
      return 'bash'
    case 'Grep':
      return 'grep'
    case 'Glob':
      return 'glob'
    case 'WebSearch':
      return 'search'
    case 'WebFetch':
      return 'fetch'
    default:
      return raw.replace(/^mcp__[a-z0-9_-]+__/i, '').toLowerCase()
  }
}

/** Extract a safe, readable one-line argument summary for a tool call. */
export function summarizeToolArgs(normalizedName, toolInput) {
  const input = toolInput && typeof toolInput === 'object' ? toolInput : {}
  if (normalizedName === 'read' || normalizedName === 'edit' || normalizedName === 'write') {
    return clampLine(input.file_path || input.notebook_path || input.path || '', MAX_ARGS_CHARS)
  }
  if (normalizedName === 'bash') {
    return clampLine(input.command || input.cmd || '', MAX_ARGS_CHARS)
  }
  if (normalizedName === 'grep' || normalizedName === 'glob') {
    const pattern = typeof input.pattern === 'string' ? input.pattern : ''
    const where = typeof input.path === 'string' ? input.path : ''
    return clampLine(where ? `${pattern} in ${where}` : pattern, MAX_ARGS_CHARS)
  }
  if (normalizedName === 'search') {
    return clampLine(input.query || '', MAX_ARGS_CHARS)
  }
  if (normalizedName === 'fetch') {
    return clampLine(input.url || '', MAX_ARGS_CHARS)
  }
  const preferred = input.title || input.name || input.query || input.description || input.file_path || input.path || input.url
  if (typeof preferred === 'string' && preferred.trim()) return clampLine(preferred, MAX_ARGS_CHARS)
  if (typeof input.action === 'string' && input.action.trim()) return clampLine(input.action, MAX_ARGS_CHARS)
  return ''
}

function parseMaybeJson(value) {
  if (value && typeof value === 'object') return value
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null
  try {
    const parsed = JSON.parse(trimmed)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function extractMcpTextPayload(response) {
  if (typeof response === 'string') return response
  if (!response || typeof response !== 'object') return ''
  if (Array.isArray(response.content)) {
    const texts = response.content
      .filter((b) => b && typeof b.text === 'string')
      .map((b) => b.text)
    if (texts.length > 0) return texts.join('\n')
  }
  if (typeof response.stderr === 'string' && response.stderr.trim() && (response.interrupted || response.exitCode)) {
    return response.stderr
  }
  if (typeof response.stdout === 'string' && response.stdout.trim()) return response.stdout
  if (typeof response.error === 'string' && response.error.trim()) return response.error
  if (typeof response.message === 'string' && response.message.trim()) return response.message
  if (typeof response.summary === 'string' && response.summary.trim()) return response.summary
  return ''
}

function toolResponseIsError(toolResponse, explicitIsError = false) {
  if (explicitIsError === true) return true
  if (!toolResponse || typeof toolResponse !== 'object') return false
  if (toolResponse.is_error === true || toolResponse.isError === true) return true
  if (toolResponse.ok === false) return true
  if (typeof toolResponse.exitCode === 'number' && toolResponse.exitCode !== 0) return true
  if (typeof toolResponse.exit_code === 'number' && toolResponse.exit_code !== 0) return true
  const parsed = parseMaybeJson(extractMcpTextPayload(toolResponse))
  if (parsed && parsed.ok === false) return true
  return false
}

function formatStructuredRefusalSummary(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return ''
  const delivery = parsed.delivery && typeof parsed.delivery === 'object' ? parsed.delivery : null
  const fields = []
  const outcome = parsed.outcome ?? delivery?.outcome
  if (typeof outcome === 'string' && outcome.trim()) fields.push(`outcome=${outcome.trim()}`)
  const reason = parsed.reason ?? delivery?.reason
  if (typeof reason === 'string' && reason.trim() && reason.trim() !== outcome) fields.push(`reason=${reason.trim()}`)
  const code = parsed.code ?? parsed.error_code
  if (typeof code === 'string' && code.trim()) fields.push(`code=${code.trim()}`)
  if (typeof delivery?.status === 'string' && delivery.status.trim()) fields.push(`delivery=${delivery.status.trim()}`)
  const terminal = typeof parsed.terminal === 'boolean' ? parsed.terminal : typeof delivery?.terminal === 'boolean' ? delivery.terminal : undefined
  if (terminal !== undefined) fields.push(`terminal=${terminal}`)
  const retryable = typeof parsed.retryable === 'boolean' ? parsed.retryable : typeof delivery?.retryable === 'boolean' ? delivery.retryable : undefined
  if (retryable !== undefined) fields.push(`retryable=${retryable}`)
  const awaitingInput = typeof parsed.awaiting_input === 'boolean' ? parsed.awaiting_input : typeof delivery?.awaiting_input === 'boolean' ? delivery.awaiting_input : undefined
  if (awaitingInput !== undefined) fields.push(`awaiting_input=${awaitingInput}`)
  if (typeof parsed.field === 'string' && parsed.field.trim()) fields.push(`field=${parsed.field.trim()}`)
  if (typeof parsed.limit === 'number') fields.push(`limit=${parsed.limit}`)
  if (typeof parsed.actual === 'number') fields.push(`actual=${parsed.actual}`)
  const errMsg =
    (typeof parsed.error === 'string' && parsed.error.trim()) ||
    (typeof parsed.message === 'string' && parsed.message.trim()) ||
    ''
  if (errMsg) fields.push(errMsg.split('\n').map((l) => l.trim()).filter(Boolean).join(' '))
  if (typeof parsed.next === 'string' && parsed.next.trim()) fields.push(`next=${parsed.next.trim()}`)
  return fields.join(' · ')
}

function summarizeToolResult(toolResponse, isError) {
  const raw = extractMcpTextPayload(toolResponse)
  const parsed = parseMaybeJson(raw)
  if (isError) {
    // Preserve structured refusal fields (outcome, reason, code, delivery, terminal,
    // retryable, awaiting_input, limit/actual, next) instead of flattening JSON errors
    // to a plain sentence (requirement 4e32d1a5).
    const structured = formatStructuredRefusalSummary(parsed)
    if (structured) return clampLine(structured, MAX_RESULT_CHARS)
    const errText = raw || ''
    return clampLine(errText.split('\n').map((l) => l.trim()).filter(Boolean).join(' '), MAX_RESULT_CHARS)
  }
  if (parsed) {
    const summary = parsed.summary || parsed.status || parsed.outcome || parsed.note || parsed.message
    if (typeof summary === 'string' && summary.trim()) return clampLine(summary, MAX_RESULT_CHARS)
  }
  if (raw) {
    const firstLine = raw.split('\n').map((l) => l.trim()).find(Boolean) || ''
    if (firstLine && !firstLine.startsWith('{') && !firstLine.startsWith('[')) {
      return clampLine(firstLine, MAX_RESULT_CHARS)
    }
  }
  return ''
}

function extractDomainMetadata(toolInput, toolResponse) {
  const input = toolInput && typeof toolInput === 'object' ? toolInput : {}
  const rawText = extractMcpTextPayload(toolResponse)
  const resObj = parseMaybeJson(rawText) || (toolResponse && typeof toolResponse === 'object' ? toolResponse : {})
  const idCandidates = [
    input.task_id,
    input.work_item_id,
    input.item_id,
    input.memory_id,
    input.requirement_id,
    input.resource_id,
    input.entry_id,
    input.check_job_id,
    resObj?.task_id,
    resObj?.id,
    resObj?.memory_id,
    resObj?.resource_id,
  ]
  const id = idCandidates.find((v) => typeof v === 'string' && UUID_RE.test(v.trim()))?.trim() || undefined
  const titleCandidates = [
    input.title,
    resObj?.title,
    resObj?.task_title,
    resObj?.name,
    input.name,
  ]
  const rawTitle = titleCandidates.find((v) => typeof v === 'string' && isHumanTitle(v))
  const title = rawTitle ? clampLine(rawTitle, MAX_TITLE_OR_ID_CHARS) : undefined
  return { id, title }
}

/**
 * Convert a single completed tool call into a canonical `TrailEvent` (without `seq`),
 * or `null` if it should not be emitted (transport/noise/background delegation).
 */
export function buildToolTrailEntry({
  toolName,
  toolInput = {},
  toolResponse = null,
  toolUseId = null,
  isError = false,
  occurredAt = new Date().toISOString(),
  completedAt = null,
  durationMs = null,
}) {
  const rawName = String(toolName || '').trim()
  if (!rawName) return null
  const normalized = normalizeTrailToolName(rawName)
  if (!normalized || IGNORED_TOOLS.has(normalized)) return null
  // DevSpec listener monitor arming is host plumbing, never project activity.
  if (rawName === 'Monitor' && isDevSpecListener(toolInput)) return null
  // Background subagent launches are rendered cleanly as the `subagent` delegation group.
  if (rawName === 'Agent' && (toolInput?.run_in_background === true || toolResponse?.status === 'async_launched' || toolResponse?.status === 'remote_launched')) {
    return null
  }

  const failed = toolResponseIsError(toolResponse, isError)
  const status = failed ? 'error' : 'ok'
  const result = summarizeToolResult(toolResponse, failed)
  const correlationId = typeof toolUseId === 'string' && toolUseId.trim() ? clampLine(toolUseId.trim(), MAX_TITLE_OR_ID_CHARS) : undefined
  const key = correlationId ? `tool:${correlationId}` : `tool:${normalized}:${occurredAt}`

  const domainSpec = DEVSPEC_DOMAIN_VERBS.get(normalized)
  if (domainSpec) {
    const { id, title } = extractDomainMetadata(toolInput, toolResponse)
    const event = {
      kind: 'domain',
      domain: domainSpec.domain,
      action: domainSpec.action,
      name: normalized,
      status,
      occurredAt,
      ...(completedAt ? { completedAt } : {}),
      ...(correlationId ? { correlationId } : {}),
      ...(title ? { title } : {}),
      ...(id ? { id } : {}),
      ...(result ? { result } : {}),
    }
    return { key, highSignal: true, event }
  }

  const args = summarizeToolArgs(normalized, toolInput)
  const highSignal = devspecToolVerb(rawName) !== null
  const event = {
    kind: 'tool',
    name: normalized,
    status,
    occurredAt,
    ...(completedAt ? { completedAt } : {}),
    ...(typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0 ? { durationMs: Math.round(durationMs) } : {}),
    ...(correlationId ? { correlationId } : {}),
    ...(args ? { args } : {}),
    ...(result ? { result } : {}),
  }
  return { key, highSignal, event }
}

/* ------------------------------------------------------------------ *
 * Append-only per-turn tool/domain event log (<cid>.turn-events.jsonl)
 * ------------------------------------------------------------------ */

export function turnEventsPath(connectionId, dir) {
  return path.join(dir, `${connectionId}.turn-events.jsonl`)
}

/**
 * Append one tool/domain trail entry for `marker`'s turn. Never throws.
 * Returns `{ key, highSignal, event }` when recorded, or `null` when skipped.
 */
export function recordTurnToolEvent(connectionId, marker, hookInput, { dir, now = Date.now() } = {}) {
  if (!connectionId || typeof marker?.startedAt !== 'number') return null
  const entry = buildToolTrailEntry({
    toolName: hookInput?.tool_name || hookInput?.toolName,
    toolInput: hookInput?.tool_input || hookInput?.toolInput || {},
    toolResponse: hookInput?.tool_response ?? hookInput?.toolResponse ?? null,
    toolUseId: hookInput?.tool_use_id || hookInput?.toolUseId || null,
    isError: hookInput?.is_error === true || hookInput?.isError === true,
    occurredAt: new Date(now).toISOString(),
  })
  if (!entry) return null
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.appendFileSync(
      turnEventsPath(connectionId, dir),
      `${JSON.stringify({ turn: marker.startedAt, key: entry.key, highSignal: entry.highSignal, event: entry.event })}\n`,
      { mode: 0o600 },
    )
    return entry
  } catch {
    return null
  }
}

/** Read recorded tool/domain entries for `turn`, preserving order and deduping by key. */
export function readTurnToolEvents(connectionId, turn, dir) {
  if (!connectionId || typeof turn !== 'number') return []
  let text = ''
  try {
    text = fs.readFileSync(turnEventsPath(connectionId, dir), 'utf8')
  } catch {
    return []
  }
  const byKey = new Map()
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const rec = JSON.parse(line)
      if (rec?.turn === turn && typeof rec.key === 'string' && rec.event) {
        byKey.set(rec.key, { key: rec.key, highSignal: Boolean(rec.highSignal), event: rec.event })
      }
    } catch {
      /* skip torn line */
    }
  }
  return [...byKey.values()]
}

/* ------------------------------------------------------------------ *
 * Session JSONL transcript reader (thinking + tool_use/tool_result)  *
 * ------------------------------------------------------------------ */

function readTranscriptText(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8')
  } catch {
    return ''
  }
}

/**
 * Extract structured thinking + tool/domain entries from Claude Code's session JSONL
 * transcript for the turn starting at `sinceMs`.
 */
export function extractTranscriptTrailEntries(transcriptPath, sinceMs) {
  if (!transcriptPath || typeof transcriptPath !== 'string' || !Number.isFinite(sinceMs)) return []
  const text = readTranscriptText(transcriptPath)
  if (!text) return []

  const cutoff = sinceMs - 2_000
  const rawRecords = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const rec = JSON.parse(line)
      const ts = typeof rec?.timestamp === 'string' ? Date.parse(rec.timestamp) : NaN
      if (Number.isFinite(ts) && ts < cutoff) continue
      rawRecords.push({ rec, ts: Number.isFinite(ts) ? ts : sinceMs })
    } catch {
      /* skip incomplete line */
    }
  }

  // Index tool_results by tool_use_id
  const resultsById = new Map()
  for (const { rec, ts } of rawRecords) {
    const content = rec?.message?.content
    if (!Array.isArray(content)) continue
    for (const block of content) {
      if (block?.type === 'tool_result' && typeof block.tool_use_id === 'string') {
        resultsById.set(block.tool_use_id, {
          content: block.content,
          isError: block.is_error === true,
          ts,
        })
      }
    }
  }

  const entries = []
  let thinkingIndex = 0
  for (const { rec, ts } of rawRecords) {
    const msg = rec?.message
    if (!msg || msg.role !== 'assistant' || !Array.isArray(msg.content)) continue
    const iso = new Date(ts).toISOString()
    for (const block of msg.content) {
      if (!block || typeof block !== 'object') continue
      if (block.type === 'thinking' && typeof block.thinking === 'string') {
        const cleaned = clampThinking(block.thinking)
        if (!cleaned) continue
        thinkingIndex += 1
        const blockKey = `thinking:${rec.uuid || ts}:${thinkingIndex}`
        entries.push({
          key: blockKey,
          highSignal: false,
          event: {
            kind: 'thinking',
            text: cleaned,
            occurredAt: iso,
          },
        })
      } else if (block.type === 'tool_use' && typeof block.name === 'string') {
        const id = typeof block.id === 'string' ? block.id : null
        const res = id ? resultsById.get(id) : null
        const toolResponse = res
          ? (typeof res.content === 'string' ? res.content : Array.isArray(res.content) ? { content: res.content, is_error: res.isError } : res.content)
          : null
        const built = buildToolTrailEntry({
          toolName: block.name,
          toolInput: block.input || {},
          toolResponse,
          toolUseId: id,
          isError: res?.isError === true,
          occurredAt: iso,
          completedAt: res ? new Date(res.ts).toISOString() : null,
          durationMs: res && res.ts >= ts ? res.ts - ts : null,
        })
        if (built) {
          if (!res) built.event.status = 'running'
          entries.push(built)
        }
      }
    }
  }
  return entries
}

/* ------------------------------------------------------------------ *
 * Stable seq assignment, plain-text rendering, and throttled poster  *
 * ------------------------------------------------------------------ */

function assignStableSeqs(connectionId, turn, entries, delegation, dir) {
  const file = trailStatePath(connectionId, dir)
  let state = null
  try {
    state = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    state = null
  }
  if (!state || state.turn !== turn) return null

  const seqByKey = state.seqByKey && typeof state.seqByKey === 'object' ? { ...state.seqByKey } : {}
  let nextSeq = Number.isInteger(state.nextSeq) && state.nextSeq >= 2 ? state.nextSeq : 2
  const delegationSeq = Number.isInteger(state.delegationSeq) && state.delegationSeq >= 1 ? state.delegationSeq : 1
  let mutated = false

  const events = []
  for (const entry of entries) {
    let seq = seqByKey[entry.key]
    if (!Number.isInteger(seq)) {
      seq = nextSeq++
      seqByKey[entry.key] = seq
      mutated = true
    }
    events.push({ seq, ...entry.event })
  }

  if (delegation) {
    events.push({ ...delegation, seq: delegationSeq })
  }

  if (mutated) {
    try {
      fs.writeFileSync(file, JSON.stringify({ ...state, seqByKey, nextSeq }), { mode: 0o600 })
    } catch {
      /* non-fatal */
    }
  }

  events.sort((a, b) => a.seq - b.seq)
  // Keep every turn event unless the serialized array would exceed DevSpecV2's
  // documented 100 KB wire cap (`DEVSPEC_WIRE_TRAIL_MAX_BYTES`); if so, drop
  // oldest entries AND prepend an explicit visible omission notice (3c5147a7).
  let omitted = 0
  while (events.length > 1 && Buffer.byteLength(JSON.stringify(events), 'utf8') > DEVSPEC_WIRE_TRAIL_MAX_BYTES) {
    events.shift()
    omitted += 1
  }
  if (omitted > 0) {
    events.unshift({
      seq: 0,
      kind: 'thinking',
      text: `… (${omitted} earlier step${omitted === 1 ? '' : 's'} omitted to fit DevSpec 100 KB trail limit)`,
    })
  }
  return events
}

/** Build a non-empty plain-text companion for `post_session_message({ phase: 'trail' })`. */
export function renderTrailText(events, ownedLines = [], turn = null) {
  if (!Array.isArray(events) || events.length === 0) return ''
  // Preserve exact delegationText output when only a delegation event is present.
  if (events.length === 1 && events[0].kind === 'subagent' && turn !== null) {
    const dt = delegationText(ownedLines, turn)
    if (dt) return dt
  }
  const lines = []
  for (const event of events) {
    if (event.kind === 'thinking') {
      const textLines = String(event.text || '').split('\n').map((l) => l.trim()).filter(Boolean)
      const firstLine = textLines[0] || ''
      if (firstLine) {
        const preview = clampLine(firstLine, MAX_PLAIN_THINKING_PREVIEW_CHARS)
        const withEllipsis = textLines.length > 1 && !preview.endsWith('…') ? `${preview}…` : preview
        lines.push(`- Thought: ${withEllipsis}`)
      }
    } else if (event.kind === 'domain') {
      const label = event.title ? `${event.action} ${event.domain}: ${event.title}` : `${event.action} ${event.domain} (${event.name})`
      lines.push(`- ${label}${event.status === 'error' ? ' (failed)' : ''}`)
    } else if (event.kind === 'tool') {
      const argPart = event.args ? ` ${clampLine(event.args, MAX_PLAIN_ARG_PREVIEW_CHARS)}` : ''
      const suffix = event.status === 'error' ? ' (failed)' : event.status === 'running' ? ' (running)' : ''
      lines.push(`- ${event.name}${argPart}${suffix}`)
    } else if (event.kind === 'subagent') {
      const dt = turn !== null ? delegationText(ownedLines, turn) : ''
      if (dt) lines.push(dt)
      else if (event.summary) lines.push(`- Delegated work: ${event.summary}`)
    }
  }
  return lines.length > 0 ? lines.join('\n') : 'Working…'
}

function lastPostedAt(connectionId, { dir, turn }) {
  try {
    const current = JSON.parse(fs.readFileSync(trailStatePath(connectionId, dir), 'utf8'))
    return current?.turn === turn && Number.isFinite(current.lastPostedAt) ? current.lastPostedAt : 0
  } catch {
    return 0
  }
}

function recordPostedAt(connectionId, { dir, turn, at }) {
  const file = trailStatePath(connectionId, dir)
  try {
    const current = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (current?.turn !== turn) return false
    fs.writeFileSync(file, JSON.stringify({ ...current, lastPostedAt: at }), { mode: 0o600 })
    return true
  } catch {
    return false
  }
}

/**
 * Merge transcript entries and PostToolUse entries (deduping by key; PostToolUse wins
 * for completed status/result over an uncompleted transcript tool_use).
 */
export function mergeTrailEntries(transcriptEntries, toolEntries) {
  const merged = new Map()
  for (const entry of transcriptEntries) {
    merged.set(entry.key, entry)
  }
  for (const entry of toolEntries) {
    const existing = merged.get(entry.key)
    if (existing) {
      // Preserve transcript's earlier occurredAt / durationMs if available, but take PostToolUse's final result/status.
      merged.set(entry.key, {
        key: entry.key,
        highSignal: existing.highSignal || entry.highSignal,
        event: {
          ...existing.event,
          ...entry.event,
          occurredAt: existing.event.occurredAt || entry.event.occurredAt,
        },
      })
    } else {
      merged.set(entry.key, entry)
    }
  }
  return [...merged.values()]
}

/**
 * Stream the current turn's live work trail (`thinking`, `tool`, `domain`, `subagent`)
 * to DevSpec via `post_session_message({ phase: 'trail' })`.
 *
 * Works for ALL attached turns: room commands, terminal prompts, server/system notices,
 * check jobs, and automation runs.
 * - For non-command wakes, `trail.identity` is `{}` (NO `command_turn_id`, NO
 *   `command_turn_unbound`), binding directly to DevSpecV2's active source-less working attempt.
 * - Always keeps `message` non-empty and passes `work_trail: message` alongside `trail_events`.
 * - Throttled on routine tool calls (`TRAIL_THROTTLE_MS`), instant on high-signal events or `force: true`.
 */
export async function updateTurnTrail(state, {
  dir,
  marker,
  ownedLines = [],
  transcriptPath = null,
  force = false,
  throttleMs = TRAIL_THROTTLE_MS,
  call,
  auth,
  now = () => Date.now(),
} = {}) {
  const connectionId = state?.connection_id
  if (!connectionId || !state?.session_id || !marker || typeof marker.startedAt !== 'number') {
    return { posted: 0 }
  }
  if (!auth) return { posted: 0 }

  const trail = ensureTrailState(connectionId, {
    dir,
    turn: marker.startedAt,
    resolveIdentity: () => {
      let inbox = ''
      try {
        inbox = fs.readFileSync(path.join(dir, `${connectionId}.inbox.jsonl`), 'utf8')
      } catch {
        /* no delivered commands */
      }
      return turnIdentity({ state, marker, latestCommand: latestDeliveredCommand(inbox) })
    },
  })
  if (!trail) return { posted: 0 }

  // Fence non-command diagnostic trail posts (empty `trail.identity`) on a confirmed
  // source-less `workSubjectAttemptId` from `report_pickup({ connection_id, work_subject })`.
  // Without an active source-less working attempt, DevSpecV2's `post_session_message`
  // can fall back to an unrelated delivered room command's chat projection.
  const isNonCommandDiagnosticsTrail = !trail.identity || Object.keys(trail.identity).length === 0
  if (
    isNonCommandDiagnosticsTrail &&
    (typeof marker.workSubjectAttemptId !== 'string' || !marker.workSubjectAttemptId.trim())
  ) {
    return { posted: 0, reason: 'awaiting_work_subject_pickup' }
  }

  const toolEntries = readTurnToolEvents(connectionId, marker.startedAt, dir)
  const transcriptEntries = transcriptPath ? extractTranscriptTrailEntries(transcriptPath, marker.startedAt) : []
  const mergedEntries = mergeTrailEntries(transcriptEntries, toolEntries)
  const children = delegatedChildren(ownedLines, marker.startedAt)
  if (mergedEntries.length === 0 && children.length === 0) return { posted: 0 }

  if (!force && throttleMs > 0) {
    const prevAt = lastPostedAt(connectionId, { dir, turn: marker.startedAt })
    if (prevAt > 0 && now() - prevAt < throttleMs) {
      return { posted: 0, throttled: true }
    }
  }

  const existingState = (() => {
    try {
      const parsed = JSON.parse(fs.readFileSync(trailStatePath(connectionId, dir), 'utf8'))
      return parsed?.turn === marker.startedAt ? parsed : null
    } catch {
      return null
    }
  })()
  if (existingState?.terminalRefusal) {
    const r = existingState.terminalRefusal
    return {
      posted: 0,
      reason: 'server_refused',
      refusal: r,
      ...(r.delivery ? { delivery: r.delivery } : {}),
      ...(typeof r.outcome === 'string' ? { outcome: r.outcome } : {}),
      ...(typeof r.terminal === 'boolean' ? { terminal: r.terminal } : {}),
      ...(typeof r.retryable === 'boolean' ? { retryable: r.retryable } : {}),
      ...(typeof r.awaiting_input === 'boolean' ? { awaiting_input: r.awaiting_input } : {}),
    }
  }

  let capturedRefusal = null
  const parseRefusal = (raw) => {
    if (!raw) return null
    const fromStr = (str) => {
      if (typeof str !== 'string') return null
      const trimmed = str.trim()
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          const parsed = JSON.parse(trimmed)
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
        } catch {
          /* fall through */
        }
      }
      return trimmed ? { message: trimmed } : null
    }
    if (raw instanceof Error) {
      return (
        (raw.details && typeof raw.details === 'object' ? raw.details : null) ||
        (raw.payload && typeof raw.payload === 'object' ? raw.payload : null) ||
        (raw.result && typeof raw.result === 'object' ? raw.result : null) ||
        fromStr(raw.message) || { message: String(raw.message || raw) }
      )
    }
    if (typeof raw === 'object') {
      const container = raw.result && typeof raw.result === 'object' ? raw.result : raw
      if (Array.isArray(container.content)) {
        for (const block of container.content) {
          if (block && typeof block.text === 'string') {
            const parsed = fromStr(block.text)
            if (parsed) return parsed
          }
        }
      }
      const { isError: _isErr, content: _content, ...rest } = container
      if (Object.keys(rest).length > 0) return rest
    }
    return fromStr(String(raw))
  }
  const normalizeRefusal = (raw) => {
    const payload = parseRefusal(raw)
    if (!payload) return null
    const delivery = payload.delivery && typeof payload.delivery === 'object' ? payload.delivery : null
    const outcome =
      typeof payload.outcome === 'string'
        ? payload.outcome
        : typeof delivery?.outcome === 'string'
          ? delivery.outcome
          : typeof delivery?.status === 'string'
            ? delivery.status
            : undefined
    const terminal =
      typeof payload.terminal === 'boolean'
        ? payload.terminal
        : typeof delivery?.terminal === 'boolean'
          ? delivery.terminal
          : undefined
    const retryable =
      typeof payload.retryable === 'boolean'
        ? payload.retryable
        : typeof delivery?.retryable === 'boolean'
          ? delivery.retryable
          : undefined
    const awaiting_input =
      typeof payload.awaiting_input === 'boolean'
        ? payload.awaiting_input
        : typeof delivery?.awaiting_input === 'boolean'
          ? delivery.awaiting_input
          : undefined
    return {
      ...payload,
      ...(delivery ? { delivery } : {}),
      ...(outcome !== undefined ? { outcome } : {}),
      ...(terminal !== undefined ? { terminal } : {}),
      ...(retryable !== undefined ? { retryable } : {}),
      ...(awaiting_input !== undefined ? { awaiting_input } : {}),
    }
  }
  const persistTerminalRefusal = (refusal) => {
    if (!refusal || (refusal.terminal !== true && refusal.retryable !== false)) return
    const file = trailStatePath(connectionId, dir)
    try {
      const current = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (current?.turn === marker.startedAt) {
        fs.writeFileSync(file, JSON.stringify({ ...current, terminalRefusal: refusal }), { mode: 0o600 })
      }
    } catch {
      /* non-fatal */
    }
  }

  const outcome = await postLatest(connectionId, {
    dir,
    now,
    build: () => {
      const currentTools = readTurnToolEvents(connectionId, marker.startedAt, dir)
      const currentTranscript = transcriptPath ? extractTranscriptTrailEntries(transcriptPath, marker.startedAt) : []
      const entries = mergeTrailEntries(currentTranscript, currentTools)
      const delEvent = delegationEvent(delegatedChildren(ownedLines, marker.startedAt), { seq: trail.delegationSeq })
      const events = assignStableSeqs(connectionId, marker.startedAt, entries, delEvent, dir)
      if (!events || events.length === 0) return null
      const text = renderTrailText(events, ownedLines, marker.startedAt)
      if (!text) return null
      return { events, text }
    },
    isDelivered: (payload) => deliveredPicture(connectionId, { dir, turn: marker.startedAt }) === pictureKey(payload),
    onDelivered: (payload) => {
      recordDeliveredPicture(connectionId, { dir, turn: marker.startedAt, key: pictureKey(payload) })
      recordPostedAt(connectionId, { dir, turn: marker.startedAt, at: now() })
    },
    post: async ({ events, text }) => {
      try {
        const res = await call({
          mcpUrl: auth.mcpUrl,
          token: auth.token,
          name: 'post_session_message',
          arguments: {
            connection_id: connectionId,
            agent_name: AGENT_NAME,
            phase: 'trail',
            message: text,
            work_trail: text,
            trail_events: events,
            ...trail.identity,
          },
          timeoutMs: TRAIL_POST_TIMEOUT_MS,
        })
        if (res?.isError === true || res?.result?.isError === true) {
          capturedRefusal = normalizeRefusal(res)
          persistTerminalRefusal(capturedRefusal)
          return false
        }
        return true
      } catch (err) {
        capturedRefusal = normalizeRefusal(err)
        persistTerminalRefusal(capturedRefusal)
        return false
      }
    },
  })
  if (capturedRefusal) {
    return {
      ...outcome,
      reason: 'server_refused',
      refusal: capturedRefusal,
      ...(capturedRefusal.delivery ? { delivery: capturedRefusal.delivery } : {}),
      ...(typeof capturedRefusal.outcome === 'string' ? { outcome: capturedRefusal.outcome } : {}),
      ...(typeof capturedRefusal.terminal === 'boolean' ? { terminal: capturedRefusal.terminal } : {}),
      ...(typeof capturedRefusal.retryable === 'boolean' ? { retryable: capturedRefusal.retryable } : {}),
      ...(typeof capturedRefusal.awaiting_input === 'boolean' ? { awaiting_input: capturedRefusal.awaiting_input } : {}),
    }
  }
  return outcome
}
