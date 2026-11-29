#!/usr/bin/env node
/**
 * DevSpec remote-control mirror hook (Stop / a prompt) — CONNECTION-NATIVE.
 * Resolves ONLY the connection bound to THIS local conversation — never a
 * machine-global "latest" pointer. Posts mechanically — no LLM tokens.
 *
 * user_prompt → busy/heartbeat + turn marker; and, for a prompt a person submitted,
 *               the owner's own turn plus a local_prompt bubble when attached
 *               (literal owner text). Run by the hooks module (hooks/local-prompt.ts)
 *               with Claude Code's origin for the prompt. A check job or a notice
 *               about the agent's own work that Claude Code delivers into a running
 *               turn is nobody's request and changes none of this (item 108de10f).
 * stop        → busy/heartbeat + turn marker only (NO assistant text)
 * stop_failure → the StopFailure hook: an error from Anthropic's service ended the
 *               turn before the model could answer. Tells the room in Claude Code's
 *               own words, then ends the turn as stop does (item b6a38d81,
 *               turn-failure.mjs).
 *
 * Answers are agent-canonical: skills call post_session_message({ connection_id }).
 * ADR b98a39a9 — no dual writers. stop_failure is not a second writer: it answers
 * only a turn the model never ran.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { mcpToolsCall } from './mcp-call.mjs'
import { fitRoomMessage } from './room-message.mjs'
import { parseTurnFailure, turnFailureMessage } from './turn-failure.mjs'
import { connectionCredential } from './resolve-mcp-auth.mjs'
import { AGENT_NAME } from './agent-identity.mjs'
import { detectLocalId } from './remote-control-state.mjs'
import {
  STATE_OK,
  STATE_UNREADABLE,
  patchPrivateJson,
  readPrivateJson,
  readPrivateJsonResult,
  writePrivateJson,
} from './private-state.mjs'
import {
  activeContinuation,
  continuationIdentity,
  DELIVERED,
  stopInteractionDecision,
} from './interaction-events.mjs'
// The bridge owns clearing a resolved continuation; Stop is its other resolver.
import { clearStoredContinuation } from './devspec-question.mjs'
import {
  absentLaunches,
  appendRequestEvent,
  closeRequest,
  commandsAnsweredNow,
  launchForRequest,
  openRequest,
  ownerMessageIds,
  promptArrival,
  readRequestState,
  requestFinished,
  requestForLaunch,
  requestsWithWorkPending,
  rotateRequestLog,
  UNSTATED,
} from './requests.mjs'
import { ownedByAnotherProcess, resolveClaudePid } from './startup-listener.mjs'
import {
  launchedBackgroundWork,
  outstandingBackgroundWorkFromFile,
  ownedOutstandingWork,
  parseBackgroundTasks,
} from './background-work.mjs'
import {
  DELEGATED_KINDS,
  delegatedChildren,
  delegationEvent,
  deliveredPicture,
  ensureTrailState,
  extractDelegationTrailRefusal,
  latestDeliveredCommand,
  parseDelegationTrailOutcome,
  pictureKey,
  postLatest,
  recordDeliveredPicture,
  turnIdentity,
} from './delegation-trail.mjs'
import { localTurnScope, localTurnToComplete, startLocalTurn } from './local-turn.mjs'
import {
  readTurnActivity,
  readTurnProgressMarker,
  recordTurnActivity,
  turnActivityPath,
  turnIsLive,
} from './turn-liveness.mjs'
import {
  clearTurnCommands,
  commandsInInbox,
  completionArguments,
  pickupArguments,
  readTurnCommands,
  recordTurnCommands,
} from './turn-commands.mjs'
import { isUsageRefusal, standingRefusal, usageRefusedUntil } from './usage-refusal.mjs'
import {
  extractWakeWorkSubject,
  formatKeepaliveRefusal,
  normalizeWorkSubject,
  TURN_ACTIVITY_REQUEST_TIMEOUT_MS,
} from './work-subject.mjs'
import { isEntryPoint } from './entry-point.mjs'

// `background_launch` records a background job a turn started (item beb0e005);
// everything else is a turn boundary.
const MODES = new Set(['user_prompt', 'stop', 'stop_failure', 'background_launch', 'subagent_stop'])
const mode = MODES.has(process.argv[2]) ? process.argv[2] : 'stop'
// Both end the turn; a failed one has no model left to re-arm or wait on its work.
const endsTurn = mode === 'stop' || mode === 'stop_failure'
const LEGACY_STATE_PATH = path.join(os.homedir(), '.devspec', 'remote-control.json')
const CONNECTIONS_DIR = path.join(os.homedir(), '.devspec', 'remote-control', 'connections')

// Whether a turn is still live is decided in one place for the hooks and the poller
// alike (turn-liveness.mjs, item 9e8dda57): by what Claude Code shows, not by how long
// ago the turn started.

// Turn marker — the connected agent is the SOLE authority for the "working" state.
// UserPromptSubmit (turn start) writes it; Stop (turn end) clears it. The long-lived
// poller reads it (by connection_id) to re-assert busy on heartbeats while a turn
// runs, so long turns stay "working" and the server's busy freshness doesn't decay.
/**
 * Merge a patch into this connection's own state file. Only an existing file: a
 * conversation bound through the legacy singleton has no per-connection file to
 * extend, and a file holding nothing but the patch would be a bond with no identity.
 * Losing a patch to a concurrent poller write is harmless here — Stop falls back to
 * the connection-scoped completion and the next start relearns its predecessor.
 */
function patchOwnState(connectionId, patch) {
  const file = path.join(CONNECTIONS_DIR, `${connectionId}.json`)
  if (!connectionId || !fs.existsSync(file)) return false
  return patchPrivateJson(file, { ...patch, updated_at: new Date().toISOString() })
}

export function turnMarkerPath(connectionId, dir = CONNECTIONS_DIR) {
  return path.join(dir, `${connectionId}.turn`)
}
function readTurnMarker(connectionId, dir = CONNECTIONS_DIR) {
  if (!connectionId) return null
  try {
    const marker = readPrivateJson(turnMarkerPath(connectionId, dir))
    return typeof marker?.startedAt === 'number' ? marker : null
  } catch {
    return null
  }
}
/** Is this connection's marker a live turn (turn-liveness.mjs)? */
function markerIsLive(connectionId, marker, { dir = CONNECTIONS_DIR, now = Date.now() } = {}) {
  return turnIsLive(marker, { activity: readTurnActivity(connectionId, dir), now })
}

/**
 * Open or keep the turn. `held` records a Stop that kept the turn open for its own
 * background work: the poller treats a held turn as live until the next Stop rewrites
 * or clears the marker (item 9e8dda57), because nothing fires while Claude waits.
 *
 * Preserves `startedAt`, `workSubject`, and `pickedUp` when the turn is already live
 * (including across `held: true` Stops) unless a new explicit value is supplied.
 */
function extractPickupAttemptId(res) {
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

function writeTurnMarker(connectionId, { held = false, workSubject = undefined, pickedUp = undefined, workSubjectAttemptId = undefined, ownWork = undefined } = {}) {
  if (!connectionId) return null
  // A turn that is already live keeps its start. A held turn's start bounds which
  // background jobs belong to it (backgroundHoldDecision), so a wake-up prompt must
  // not move it past jobs that are still running.
  const existing = readTurnMarker(connectionId)
  const existingLive = markerIsLive(connectionId, existing)
  const startedAt = existingLive ? existing.startedAt : Date.now()
  const resolvedSubject = workSubject !== undefined
    ? (normalizeWorkSubject(workSubject) ?? (existingLive ? normalizeWorkSubject(existing?.workSubject) : null))
    : existingLive
      ? normalizeWorkSubject(existing?.workSubject)
      : null
  const resolvedPickedUp = pickedUp !== undefined
    ? Boolean(pickedUp || (existingLive && existing?.pickedUp))
    : existingLive
      ? Boolean(existing?.pickedUp)
      : false
  const resolvedAttemptId =
    workSubjectAttemptId !== undefined
      ? typeof workSubjectAttemptId === 'string' && workSubjectAttemptId.trim()
        ? workSubjectAttemptId.trim()
        : null
      : existingLive && typeof existing?.workSubjectAttemptId === 'string' && existing.workSubjectAttemptId.trim()
        ? existing.workSubjectAttemptId.trim()
        : null
  // The turn is the agent's own work rather than an answer to a terminal prompt
  // (ownWorkSubject): kept while the turn and its subject last.
  const resolvedOwnWork = ownWork !== undefined
    ? ownWork === true
    : existingLive && existing?.ownWork === true && normalizeWorkSubject(existing?.workSubject)?.kind === resolvedSubject?.kind
  const next = {
    startedAt,
    ...(held ? { held: true } : {}),
    ...(resolvedSubject ? { workSubject: resolvedSubject } : {}),
    ...(resolvedPickedUp ? { pickedUp: true } : {}),
    ...(resolvedAttemptId ? { workSubjectAttemptId: resolvedAttemptId } : {}),
    ...(resolvedOwnWork ? { ownWork: true } : {}),
  }
  try {
    fs.mkdirSync(CONNECTIONS_DIR, { recursive: true })
    fs.writeFileSync(turnMarkerPath(connectionId), JSON.stringify(next), {
      mode: 0o600,
    })
  } catch {
    /* non-fatal — the immediate busy heartbeat below still fires */
  }
  return next
}

/**
 * The work subject for a turn that neither a person nor a DevSpec wake started
 * (item 1feff4c8): Claude Code resuming after a usage limit, one of the agent's own
 * helpers or background jobs finishing, a scheduled firing.
 *
 * A turn still open (held for its background work, or not yet ended) is what this
 * one carries on, so it keeps that turn's subject. With nothing open it is the
 * agent's own work: `terminal`, the subject for work no DevSpec command started,
 * flagged `ownWork` so the status line does not call it a typed prompt. Reporting
 * no subject would leave DevSpec showing the agent idle while it works, because a
 * busy report with no subject opens nothing.
 *
 * @returns {{ subject: object, ownWork: boolean }}
 */
export function ownWorkSubject({ existingLive, existingSubject, existingOwnWork = false }) {
  if (existingLive && existingSubject) return { subject: existingSubject, ownWork: existingOwnWork === true }
  return { subject: { kind: 'terminal' }, ownWork: true }
}

/**
 * The background jobs each turn launched (item beb0e005): one JSON line per launch,
 * `{ id, kind, turn, at }`, where `turn` is the marker's `startedAt` at the time.
 *
 * Appended, never rewritten: parallel tool calls finish together, and a
 * read-modify-write of one file would drop one of their ids. A line belongs to the
 * turn its `turn` names. When the poller picks up a new command it writes a new
 * `startedAt`, so an earlier command's jobs stop counting without anyone having to
 * clean them up. clearTurnMarker removes the file with the marker.
 */
export function ownedWorkPath(connectionId, dir = CONNECTIONS_DIR) {
  return path.join(dir, `${connectionId}.turn-owned.jsonl`)
}

/**
 * Record that the open turn launched `launch` ({ id, kind }). Only an open, fresh
 * turn owns work: with no marker there is no command for the job to belong to.
 */
export function recordOwnedLaunch(connectionId, launch, { dir = CONNECTIONS_DIR, now = Date.now() } = {}) {
  if (!connectionId || !launch?.id) return false
  const marker = readTurnMarker(connectionId, dir)
  if (!markerIsLive(connectionId, marker, { dir, now })) return false
  try {
    fs.mkdirSync(dir, { recursive: true })
    const line = { id: launch.id, kind: launch.kind, turn: marker.startedAt, at: new Date(now).toISOString() }
    if (launch.label) line.label = launch.label
    if (launch.model) line.model = launch.model
    if (launch.parent) line.parent = launch.parent
    fs.appendFileSync(ownedWorkPath(connectionId, dir), `${JSON.stringify(line)}\n`, { mode: 0o600 })
    return true
  } catch {
    return false
  }
}

/**
 * Record that owned work ended, on the same append-only file (item d2cbd4c6).
 * Only work the open turn launched can end in it; anything else is ignored.
 */
export function recordOwnedEnd(connectionId, id, { status = 'completed', dir = CONNECTIONS_DIR, now = Date.now() } = {}) {
  const marker = readTurnMarker(connectionId, dir)
  if (!markerIsLive(connectionId, marker, { dir, now }) || typeof id !== 'string') return false
  // Ends only what is running: the id's latest line is a launch. A helper restarted
  // after it ended in this same turn (SendMessage, item 1feff4c8) can end again.
  const latest = readOwnedLines(connectionId, marker, dir).filter((entry) => entry.id === id).at(-1)
  if (!latest || typeof latest.ended === 'string') return false
  try {
    fs.appendFileSync(
      ownedWorkPath(connectionId, dir),
      `${JSON.stringify({ id, turn: marker.startedAt, ended: new Date(now).toISOString(), status })}\n`,
      { mode: 0o600 },
    )
    return true
  } catch {
    return false
  }
}

/** Every owned-work line the turn `marker` names, launches and ends alike. */
export function readOwnedLines(connectionId, marker, dir = CONNECTIONS_DIR) {
  if (!connectionId || typeof marker?.startedAt !== 'number') return []
  let text = ''
  try {
    text = fs.readFileSync(ownedWorkPath(connectionId, dir), 'utf8')
  } catch {
    return []
  }
  const lines = []
  for (const line of text.split('\n')) {
    try {
      const entry = JSON.parse(line)
      if (entry?.turn === marker.startedAt && typeof entry.id === 'string') lines.push(entry)
    } catch {
      /* a torn or foreign line is not a record */
    }
  }
  return lines
}

/** The ids the turn `marker` names launched, oldest first. */
export function readOwnedIds(connectionId, marker, dir = CONNECTIONS_DIR) {
  if (!connectionId || typeof marker?.startedAt !== 'number') return []
  let text = ''
  try {
    text = fs.readFileSync(ownedWorkPath(connectionId, dir), 'utf8')
  } catch {
    return []
  }
  const ids = []
  for (const line of text.split('\n')) {
    try {
      const entry = JSON.parse(line)
      if (entry?.turn === marker.startedAt && typeof entry.id === 'string' && typeof entry.ended !== 'string' && !ids.includes(entry.id)) ids.push(entry.id)
    } catch {
      /* a torn or foreign line is not a launch */
    }
  }
  return ids
}

/**
 * Does this Stop end the DevSpec command, or only pause it (item f4a79327)?
 *
 * Claude ends its turn to wait for work it started in the background (a subagent, a
 * background command, a workflow), and is woken again when that work finishes. The
 * command is not over: what Claude does after the wake is still the requester's work.
 * Reporting the turn complete here closed the command server-side, so every later
 * write lost its requester and was judged by the agent owner's role. While such work
 * is still running, keep the turn open; it ends when the agent posts its answer with
 * complete_turn (which clears the marker) or at a later Stop with nothing left running.
 *
 * What is still running comes from the host itself when it says (item beb0e005):
 * `backgroundTasks` is the Stop input's in-flight list, and `ownedIds` the jobs this
 * turn's own tool calls launched. A host that sends no list falls back to reading the
 * transcript, which sees only `run_in_background` launches since the turn began.
 *
 * Only while the turn is live: an absent marker means the agent already closed the
 * turn itself, and one with no sign of life is a turn the poller has already let go
 * (turn-liveness.mjs).
 *
 * @returns {Array<object>|null} the outstanding jobs when the turn should stay open
 */
export function backgroundHoldDecision({
  marker,
  transcriptPath,
  backgroundTasks = null,
  ownedIds = [],
  activity = null,
  now = Date.now(),
  readOutstanding = outstandingBackgroundWorkFromFile,
}) {
  if (!turnIsLive(marker, { activity, now })) return null
  const outstanding = Array.isArray(backgroundTasks)
    ? ownedOutstandingWork(backgroundTasks, ownedIds)
    : readOutstanding(transcriptPath, marker.startedAt)
  return outstanding.length > 0 ? outstanding : null
}

/**
 * PostToolUse for Bash / Agent / Workflow: if the call left work running in the
 * background, record it against this conversation's open turn. Silent either way;
 * the hook never blocks or changes a tool call.
 */
export function recordBackgroundLaunch(raw, { load = loadState, record = recordOwnedLaunch } = {}) {
  let input
  try {
    input = JSON.parse(raw || '{}')
  } catch {
    return false
  }
  const found = launchedBackgroundWork(input?.tool_name, input?.tool_response)
  if (!found) return false
  // Work a subagent started belongs to that subagent too: it is what the subagent is
  // still waiting on after it stops to report (item d2cbd4c6).
  const launch = typeof input?.agent_id === 'string' && input.agent_id ? { ...found, parent: input.agent_id } : found
  const state = load(resolveHookConversationId(raw))
  if (!state?.connection_id) return false
  const recorded = record(state.connection_id, launch)
  return recorded ? { state, launch } : false
}

/**
 * PostToolUse for a call that left work running or set up a wake: record which
 * request it belongs to (item 7a4d04fd, requests.mjs), so the wake it causes later
 * continues that request. Independent of the turn marker, which a new command
 * rewrites: the request a job serves does not change when someone else asks for
 * something in between.
 */
export function recordRequestLaunch(raw, { load = loadState, dir = CONNECTIONS_DIR } = {}) {
  let input
  try {
    input = JSON.parse(raw || '{}')
  } catch {
    return false
  }
  const launch = launchForRequest(input?.tool_name, input?.tool_input, input?.tool_response, input?.tool_use_id)
  if (!launch) return false
  const state = load(resolveHookConversationId(raw))
  if (!state?.connection_id) return false
  const agentId = typeof input?.agent_id === 'string' && input.agent_id ? input.agent_id : null
  const { request, also } = requestForLaunch(readRequestState(state.connection_id, { dir }), agentId)
  return launch.schedule
    ? appendRequestEvent(state.connection_id, { op: 'schedule', prompt: launch.prompt, id: launch.id, request, also }, { dir })
    : appendRequestEvent(state.connection_id, { op: 'launch', key: launch.key, alias: launch.alias, kind: launch.kind, notifies: launch.notifies, request, also }, { dir })
}

/** The Stop input's scheduled prompts (`session_crons`), or null when not sent. */
export function parseSessionCrons(hookInput) {
  try {
    const data = JSON.parse(hookInput || '{}')
    return Array.isArray(data.session_crons) ? data.session_crons : null
  } catch {
    return null
  }
}

/** The auth a hook posts with: the connection's own token and server, as main() uses. */
async function hookAuth(state) {
  // The connection's own credential as it is now: a browser sign-in renews, and
  // is never swapped for another identity (item 47f0dbdf).
  const credential = await connectionCredential(state ?? {})
  let token = credential.ok ? credential.token : null
  let mcpUrl = credential.mcp_url || state?.mcp_url
  return token ? { token, mcpUrl: mcpUrl || 'https://api.devspec.ai/api/mcp' } : null
}

/**
 * Bring this turn's delegation group in the room's Activity up to date (item
 * d2cbd4c6). Posts nothing when the turn delegated nothing, when the connection is
 * not in a room, or when the turn's command identity cannot be established.
 * Failure is silent: Activity is a view, and the command does not depend on it.
 */
export async function updateDelegationTrail(state, {
  dir = CONNECTIONS_DIR,
  marker = readTurnMarker(state?.connection_id, dir),
  call = mcpToolsCall,
  auth: authOption,
} = {}) {
  const connectionId = state?.connection_id
  if (!connectionId || !state.session_id || !marker) return { posted: 0 }
  const children = () => delegatedChildren(readOwnedLines(connectionId, marker, dir), marker.startedAt)
  if (children().length === 0) return { posted: 0 }
  const auth = authOption === undefined ? await hookAuth(state || {}) : authOption
  if (!auth) return { posted: 0 }
  const trail = ensureTrailState(connectionId, {
    dir,
    turn: marker.startedAt,
    resolveIdentity: () => {
      let inbox = ''
      try {
        inbox = fs.readFileSync(inboxPathFor(connectionId, dir), 'utf8')
      } catch {
        /* no delivered commands: only a local turn can be identified */
      }
      return turnIdentity({ state, marker, latestCommand: latestDeliveredCommand(inbox) })
    },
  })
  if (!trail) return { posted: 0 }
  return postLatest(connectionId, {
    dir,
    build: () => {
      const lines = readOwnedLines(connectionId, marker, dir)
      const event = delegationEvent(delegatedChildren(lines, marker.startedAt), { seq: trail.delegationSeq })
      return event ? { event } : null
    },
    // Unchanged pictures are not re-sent (item 8ea07be1): after an answer, a repeat
    // can only open an empty bubble.
    isDelivered: (payload) => deliveredPicture(connectionId, { dir, turn: marker.startedAt }) === pictureKey(payload),
    onDelivered: (payload) => recordDeliveredPicture(connectionId, { dir, turn: marker.startedAt, key: pictureKey(payload) }),
    post: async ({ event }) => {
      const secrets = [auth.token, state.connection_capability]
      try {
        const res = await call({
          mcpUrl: auth.mcpUrl,
          token: auth.token,
          name: 'post_session_message',
          arguments: {
            connection_id: connectionId,
            agent_name: AGENT_NAME,
            phase: 'trail',
            trail_events: [event],
            ...trail.identity,
          },
          timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS,
        })
        const outcome = parseDelegationTrailOutcome(res, secrets)
        if (!outcome.ok) {
          process.stderr.write(
            `[devspec-delegation-trail] ${JSON.stringify({ reason: outcome.reason, refusal: outcome.refusal })}\n`,
          )
          return { ok: false, refusal: outcome.refusal }
        }
        return true
      } catch (err) {
        const refusal = extractDelegationTrailRefusal(err, secrets)
        process.stderr.write(
          `[devspec-delegation-trail] ${JSON.stringify({ reason: 'server_refused', refusal })}\n`,
        )
        return { ok: false, refusal }
      }
    },
  })
}

/**
 * SubagentStop: a subagent this turn launched has finished. Record its end, advance
 * turn activity/progress_marker, and bring the turn's subagent Activity group up to date.
 */
export async function recordSubagentStop(raw, { load = loadState } = {}) {
  let input
  try {
    input = JSON.parse(raw || '{}')
  } catch {
    return false
  }
  const agentId = typeof input?.agent_id === 'string' ? input.agent_id : null
  if (!agentId) return false
  const state = load(resolveHookConversationId(raw))
  if (!state?.connection_id) return false
  if (subagentStillWaiting(state.connection_id, agentId, parseBackgroundTasks(raw))) return false
  if (!recordOwnedEnd(state.connection_id, agentId)) return false
  recordTurnActivity(state.connection_id, { dir: CONNECTIONS_DIR })
  const marker = readTurnMarker(state.connection_id)
  if (marker && state.session_id) {
    const auth = await hookAuth(state)
    if (auth) {
      await updateDelegationTrail(state, {
        dir: CONNECTIONS_DIR,
        marker,
        ownedLines: readOwnedLines(state.connection_id, marker),
        call: mcpToolsCall,
        auth,
      })
    }
  }
  return true
}

/**
 * Is owned work `id` still alive: in the host's in-flight list itself, or through
 * anything it started (recursively) that is?
 *
 * Measured 2026-10-05 on Claude Code 2.1.289: a subagent stops every time it reports,
 * including to say "my command is still running, I'll wait". While it waits, the
 * host lists the subagent's background command but NOT the subagent. So a subagent
 * has finished only when neither it nor anything it started is still listed.
 */
export function stillAlive(id, lines, listed) {
  const childrenOf = new Map()
  for (const entry of lines) {
    if (typeof entry.parent === 'string' && typeof entry.ended !== 'string') {
      if (!childrenOf.has(entry.parent)) childrenOf.set(entry.parent, [])
      childrenOf.get(entry.parent).push(entry.id)
    }
  }
  const seen = new Set()
  const visit = (current) => {
    if (seen.has(current)) return false
    seen.add(current)
    if (listed.has(current)) return true
    return (childrenOf.get(current) || []).some(visit)
  }
  return visit(id)
}

/**
 * A subagent's stop is final unless something it started is still running. It is
 * always listed itself at its own stop, so only its own work decides. A host that
 * sends no list cannot tell an interim stop from the last one, so it is taken as final.
 */
export function subagentStillWaiting(connectionId, agentId, backgroundTasks, { dir = CONNECTIONS_DIR } = {}) {
  if (!Array.isArray(backgroundTasks)) return false
  const marker = readTurnMarker(connectionId, dir)
  if (!marker) return false
  const listed = new Set(backgroundTasks.map((task) => task?.id).filter((taskId) => taskId !== agentId))
  return stillAlive(agentId, readOwnedLines(connectionId, marker, dir), listed)
}

/** The transcript path Claude Code passes every hook on stdin. */
export function parseTranscriptPath(raw) {
  try {
    const data = JSON.parse(raw || '{}')
    return typeof data.transcript_path === 'string' && data.transcript_path ? data.transcript_path : null
  } catch {
    return null
  }
}
export function clearTurnMarker(connectionId) {
  if (!connectionId) return
  try {
    fs.rmSync(turnMarkerPath(connectionId), { force: true })
    fs.rmSync(ownedWorkPath(connectionId), { force: true })
    fs.rmSync(path.join(CONNECTIONS_DIR, `${connectionId}.turn-trail.json`), { force: true })
    fs.rmSync(turnActivityPath(connectionId, CONNECTIONS_DIR), { force: true })
  } catch {
    /* ignore */
  }
  clearTurnCommands(connectionId, { dir: CONNECTIONS_DIR })
}

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8')
  } catch {
    return ''
  }
}

/**
 * The DevSpec connection to mirror for belongs to THIS local conversation. The firing
 * hook's own stdin `session_id` is that conversation, so it wins; the env var
 * `write` stamped from (via the shared detectLocalId, this host's names only) is the
 * fallback for an invocation with no hook input. This is the order
 * remote-control-state.mjs `context` already uses.
 *
 * Env used to win (item 554b9b42), on the reasoning that it is the value `write`
 * stamped. The two agree whenever this Claude Code set the env. They differ when one
 * Claude Code is started from another's Bash tool: the child's process env keeps the
 * parent's CLAUDE_CODE_SESSION_ID, the hooks module runs this script with that env
 * and the child's own id on stdin, and env-first posted the child's prompt into the
 * parent's room as the owner (item ffd6e767). An env value shadowing the real id is
 * the shape of SHELL_SESSION_ID (87117120) and of a foreign host's id (75f65461) too.
 */
export function resolveHookConversationId(hookInput, env = process.env) {
  let fromHook = null
  try {
    const parsed = JSON.parse(hookInput || '{}')
    if (typeof parsed.session_id === 'string' && parsed.session_id.trim()) fromHook = parsed.session_id
  } catch {
    /* no usable hook input; env below, else fail closed */
  }
  return detectLocalId(fromHook ? { 'local-id': fromHook } : {}, env).local_id
}

/**
 * Choose the connection state bound to THIS conversation.
 *
 * Primary — a precise conversation bond: tools that expose a stable conversation id
 * (Claude/Grok/Codex, via detectLocalId) select the state whose local_id matches.
 * A machine-newer connection for a DIFFERENT conversation is never picked.
 *
 * Fallback — for tools that expose NO per-conversation id to their hooks (Cursor,
 * Antigravity): the single enabled connection for THIS agent. Safe ONLY because
 * "exactly one" means nothing to disambiguate; two+ concurrent connections of the
 * same agent fall closed (no mirror) rather than guess.
 */
export function selectBoundState(candidates, conversationId, agentName = null) {
  const enabled = candidates
    .filter(Boolean)
    .filter(({ raw }) => raw?.enabled === true && raw?.connection_id)

  const isMine = ({ raw }) =>
    !agentName ||
    String(raw.agent_name || '').toLowerCase() === String(agentName).toLowerCase()

  if (conversationId) {
    // The agent check matters as much as the id. A conversation id is unique to
    // its host, not across hosts, so matching on the id ALONE means a plugin
    // that somehow resolved a foreign id would be handed that host's live
    // connection — and then post, claim and disable as them (item 75f65461).
    // detectLocalId no longer returns foreign ids, so this is belt and braces;
    // it is also the half that keeps holding if an id arrives by another route.
    const bound = enabled
      .filter(isMine)
      .filter(({ raw }) => raw.local_id === conversationId)
      .sort((a, b) => b.mtime - a.mtime)[0]?.raw
    if (bound) return bound
  }

  if (agentName) {
    const mine = enabled.filter(
      ({ raw }) => String(raw.agent_name || '').toLowerCase() === String(agentName).toLowerCase(),
    )
    if (mine.length === 1) return mine[0].raw
  }

  return null
}

/**
 * Marker set by mark-explicit-reply.mjs (PostToolUse on the devspec
 * post_session_message tool) when the agent itself already posted a reply this
 * turn. Checked here so Stop never ALSO mirrors the turn's end-of-turn
 * narration as a second, redundant session message (item b9fb49a9 — the
 * "double post, real reply missing" symptom was this narration landing
 * alongside an explicit reply, not instead of one). Cleared unconditionally
 * once read so it can never leak into a later turn.
 */
export function explicitReplyMarkerPath(connectionId) {
  return path.join(CONNECTIONS_DIR, `${connectionId}.explicit-reply`)
}
export function consumeExplicitReplyMarker(connectionId) {
  if (!connectionId) return false
  const p = explicitReplyMarkerPath(connectionId)
  try {
    const existed = fs.existsSync(p)
    if (existed) fs.rmSync(p, { force: true })
    return existed
  } catch {
    return false
  }
}

/** Is a pid still running? EPERM means alive and not ours. */
function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return !!e && e.code === 'EPERM'
  }
}

/**
 * Why did this Stop fail to find its connection, when the failure is one we can
 * NAME? (item 3b88955e.) An unbound Stop is ordinary — most conversations on a
 * machine are not connected to DevSpec, and they must stay silent. But two shapes
 * are real faults, and both present to the driver as a turn that never ends:
 *
 *  - a state file that exists and cannot be read (a torn read against a writer);
 *  - a state file whose bond is GONE (no local_id, so it can never match any
 *    conversation) while its poller is still alive and still holding a turn open.
 *
 * Only the second needs the liveness and marker checks: a wiped file for a dead
 * connection harms nobody and would otherwise warn in every terminal on the box.
 *
 * Returns a one-line reason, or null when there is nothing honest to say.
 */
export function stopBondDiagnostic(dir = CONNECTIONS_DIR) {
  let names = []
  try {
    names = fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
  } catch {
    return null
  }
  const unreadable = []
  const wiped = []
  for (const name of names) {
    const connectionId = name.slice(0, -'.json'.length)
    const result = readPrivateJsonResult(path.join(dir, name))
    if (result.status === STATE_UNREADABLE) {
      unreadable.push(connectionId)
      continue
    }
    if (result.status !== STATE_OK || !result.value) continue
    if (result.value.local_id) continue
    if (!fs.existsSync(path.join(dir, `${connectionId}.turn`))) continue
    const pollPid = Number.parseInt(
      (() => {
        try {
          return fs.readFileSync(path.join(dir, `${connectionId}.poll.pid`), 'utf8').trim()
        } catch {
          return ''
        }
      })(),
      10,
    )
    if (processAlive(pollPid)) wiped.push(connectionId)
  }
  if (unreadable.length > 0) {
    return (
      `state file unreadable for ${unreadable.join(', ')} — this turn cannot be ended ` +
      'from here; the connection must reconnect'
    )
  }
  if (wiped.length > 0) {
    return (
      `state file has lost its bond for ${wiped.join(', ')} (no local_id) while a live ` +
      'poller holds its turn open — that connection will show Working until it reconnects'
    )
  }
  return null
}

export function loadState(conversationId) {
  // Gather every candidate (legacy singleton + per-connection files) but NEVER
  // trust "most recent" — selectBoundState keeps only THIS conversation's state.
  const candidates = []
  try {
    if (fs.existsSync(LEGACY_STATE_PATH)) {
      const raw = readPrivateJson(LEGACY_STATE_PATH)
      if (raw) candidates.push({ raw, mtime: fs.statSync(LEGACY_STATE_PATH).mtimeMs })
    }
  } catch {
    /* continue with per-connection state */
  }
  try {
    if (fs.existsSync(CONNECTIONS_DIR)) {
      for (const file of fs.readdirSync(CONNECTIONS_DIR).filter((f) => f.endsWith('.json'))) {
        try {
          const p = path.join(CONNECTIONS_DIR, file)
          const raw = readPrivateJson(p)
          if (raw) candidates.push({ raw, mtime: fs.statSync(p).mtimeMs })
        } catch {
          /* ignore an incomplete or concurrently-replaced state file */
        }
      }
    }
  } catch {
    /* selection below fails closed when no readable matching state exists */
  }
  return selectBoundState(withoutConnectionsOwnedElsewhere(candidates), conversationId, AGENT_NAME)
}

/**
 * Drop live connections another Claude Code process owns (item 7e35d818). When this
 * conversation was resumed in another window, the conversation id is shared, so the
 * window it moved away from would otherwise keep mirroring its prompts into the room,
 * ending the new window's turns, and blocking on a listener it no longer needs.
 * Injectable for tests; a process that cannot place itself keeps every candidate.
 */
export function withoutConnectionsOwnedElsewhere(candidates, { myPid = resolveClaudePid(process.env), ownedElsewhere = ownedByAnotherProcess } = {}) {
  if (!myPid) return candidates
  return candidates.filter(({ raw } = {}) => raw?.enabled !== true || !ownedElsewhere(raw, myPid))
}

function extractLastText(hookInput, which) {
  let data
  try {
    data = JSON.parse(hookInput || '{}')
  } catch {
    return null
  }

  if (which === 'user_prompt') {
    return (
      data.prompt ||
      data.user_prompt ||
      data.message ||
      data.text ||
      data.content ||
      (typeof data.input === 'string' ? data.input : null) ||
      null
    )
  }

  if (typeof data.last_assistant_message === 'string') return data.last_assistant_message
  if (typeof data.assistant_message === 'string') return data.assistant_message
  if (typeof data.response === 'string') return data.response
  if (typeof data.output === 'string') return data.output
  const msgs = data.transcript || data.messages
  if (Array.isArray(msgs)) {
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]
      if (m && (m.role === 'assistant' || m.type === 'assistant')) {
        const c = m.content
        if (typeof c === 'string' && c.trim()) return c
        if (Array.isArray(c)) {
          const text = c
            .filter((b) => b && (b.type === 'text' || typeof b.text === 'string'))
            .map((b) => b.text || '')
            .join('\n')
            .trim()
          if (text) return text
        }
      }
    }
  }
  return null
}

/**
 * The origins, in Claude Code's own closed set (`prompt.submit`'s `e.origin.kind`),
 * of a prompt the person running this Claude Code submitted: typed at the terminal
 * (`composer`), sent through Claude Code's Remote Control from a phone or the web
 * (`bridge`), or the turn of an SDK host such as `claude -p` (`sdk`).
 *
 * Nothing else is the owner's words, and the room must never show it as if it were
 * (item dd1a8325): a scheduled or /loop firing (`scheduled-trigger`), a background
 * task's notification, which is how DevSpec's own wake stream arrives
 * (`task-notification`), another session, a channel, an unclassified turn, and any
 * kind added after this list was written. The stamp is the engine's, never read from
 * the text: a /loop firing carries exactly the text that was typed to start it.
 */
const PROMPT_ORIGINS_OF_A_PERSON = new Set(['composer', 'bridge', 'sdk'])

/** Claude Code's own stamp of where a prompt came from (`e.origin.kind`), or null. */
/** The running turn a prompt was submitted into (`prompt.submit`'s turnId), or null. */
export function promptTurnId(hookInput) {
  try {
    const turnId = JSON.parse(hookInput || '{}')?.turn_id
    return typeof turnId === 'string' && turnId ? turnId : null
  } catch {
    return null
  }
}

export function promptOrigin(hookInput) {
  try {
    const kind = JSON.parse(hookInput || '{}')?.origin?.kind
    return typeof kind === 'string' ? kind : null
  } catch {
    return null
  }
}

/** True only when the hooks module passed an origin that names a person (above). */
export function promptCameFromAPerson(hookInput) {
  try {
    const kind = JSON.parse(hookInput || '{}')?.origin?.kind
    return typeof kind === 'string' && PROMPT_ORIGINS_OF_A_PERSON.has(kind)
  } catch {
    return false
  }
}

const REMOTE_STATUS_BANNER = '━━━ DevSpec Remote Control ━━━'

/**
 * Strip the terminal status block agents often paste into Stop output.
 * Removes from the banner header through the trailing rule line.
 */
export function stripRemoteControlBanner(text) {
  const t = String(text ?? '')
  const start = t.indexOf(REMOTE_STATUS_BANNER)
  if (start < 0) return t
  const afterHeader = t.slice(start + REMOTE_STATUS_BANNER.length)
  // Prefer the unicode rule line used in skills; fall back to ASCII dashes.
  const ruleMatch = afterHeader.match(/\n[─-]{3,}\s*\n?/)
  let end = start + REMOTE_STATUS_BANNER.length
  if (ruleMatch && typeof ruleMatch.index === 'number') {
    end += ruleMatch.index + ruleMatch[0].length
  } else {
    // No rule line — drop from banner to end of that paragraph block.
    const nextBlank = afterHeader.search(/\n\s*\n/)
    end = nextBlank >= 0 ? start + REMOTE_STATUS_BANNER.length + nextBlank : t.length
  }
  return `${t.slice(0, start)}${t.slice(end)}`.replace(/^\s+|\s+$/g, '')
}

/**
 * True when Stop (or agent) text is operational chrome that must not become a
 * session chat bubble. Fail open for ambiguous / real replies.
 */
export function isOperationalChrome(text) {
  let t = String(text ?? '').trim()
  if (!t) return true

  if (/^🔌?\s*\*{0,2}Local agent disconnected\*{0,2}\.?\s*$/i.test(t)) return true
  if (/^You're connected to .+ agent on their local machine\.?\s*$/i.test(t)) return true
  if (/^Connected and waiting for your next command\b/i.test(t) && t.length < 280) return true

  if (t.includes(REMOTE_STATUS_BANNER)) {
    t = stripRemoteControlBanner(t).trim()
    if (!t) return true
    if (/^Connected and waiting for your next command\b/i.test(t) && t.length < 280) return true
    if (/^🔌?\s*\*{0,2}Local agent disconnected\*{0,2}\.?\s*$/i.test(t)) return true
    if (/^You're connected to .+ agent on their local machine\.?\s*$/i.test(t)) return true
    // Banner plus a tiny leftover (e.g. "Open: Agents page") — still chrome.
    if (t.length < 80 && /^(Agent|Connection|Session|Status|Open|Stop with):/m.test(t)) return true
  }

  return false
}

/*
 * ─── Listener enforcement (items 8b4ceaa3 + d655b2a4) ──────────────────────────
 *
 * Delivery used to be contingent on the model remembering to re-arm a one-shot
 * listener at the end of every turn. Miss it once — trivially easy in a turn that
 * also did six writes and a long reply — and the agent went permanently deaf while
 * every external signal still said it was fine: the poller heartbeating, the Agents
 * page showing Live and available, the inbox quietly filling up.
 *
 * The original v0.4.0 design never had this failure because ONE process both
 * heartbeated and woke the agent, so losing the waker also lost the heartbeat and the
 * chip went Disconnected — loud, and impossible to misread. Splitting liveness onto a
 * keeper-managed poller (item e254c6fb) fixed "Live drops while the agent works" and
 * left the wake channel with no keeper at all. So the thing still reporting Live is no
 * longer the thing that wakes you.
 *
 * This is the missing keeper. Stop already fires at the end of every turn and already
 * owns connection state, and a Stop hook can REFUSE the stop and hand the model a
 * reason — so it can enforce mechanically what the skill could previously only ask
 * for. Note what this deliberately does NOT do: it does not spawn the listener
 * itself. A hook-spawned wait is not harness-managed, so its exit could never wake
 * the model — proven by accident on item d655b2a4 (a detached wait survived, consumed
 * the inbox, and woke nobody, which is strictly worse than no listener at all).
 * Blocking makes the AGENT arm it, in the one way that actually wakes this host.
 *
 * Item be0a929a then found the other half of that lesson. Harness-managed was the right
 * requirement; TURN-scoped was the accident. A tracked background task is reaped at turn
 * end, so the agent could comply perfectly and still be blocked on the next turn, for
 * ever. The fix keeps this hook exactly as it is and changes what it points at: a
 * `--stream` arm under Monitor is still harness-managed (its stdout reaches the model)
 * but is not tied to the turn, so one arm satisfies every subsequent Stop. Harness-managed
 * is not detached — that distinction is what makes it safe here.
 *
 * The host serves one of two Monitor schemas. With `persistent`, one arm lasts the whole
 * session. Without it (`timeout_ms` capped, "re-arm at expiry"), `persistent: true` is
 * accepted and silently discarded, so the arm dies at its deadline and this block is how
 * the agent learns to re-arm — which is correct, and is why the way out must NEVER name a
 * background task. That fallback used to be written here and is verbatim the be0a929a
 * configuration; on this host it is a loop, not a fallback.
 */

function inboxPathFor(connectionId, dir = CONNECTIONS_DIR) {
  return path.join(dir, `${connectionId}.inbox.jsonl`)
}

function waitPidPathFor(connectionId, dir = CONNECTIONS_DIR) {
  return path.join(dir, `${connectionId}.wait.pid`)
}

/** EPERM = the pid exists and is not ours. Same probe the poller uses for its owner. */
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return !!e && e.code === 'EPERM'
  }
}

/**
 * Is a listener armed for this connection right now?
 *
 * Proved with a live pid, never with the file's mere existence: a wait killed by
 * SIGKILL leaves its pidfile behind, and believing a stale file would reproduce the
 * exact bug this exists to catch.
 */
export function isListenerArmed(connectionId, dir = CONNECTIONS_DIR) {
  if (!connectionId) return false
  try {
    const pid = Number.parseInt(fs.readFileSync(waitPidPathFor(connectionId, dir), 'utf8').trim(), 10)
    return pidAlive(pid)
  } catch {
    return false
  }
}

/**
 * How many owner commands are sitting in the inbox that no listener has consumed?
 *
 * `inbox_byte_offset` is the wait's cursor, so anything past it has been delivered by
 * the poller and read by nobody. Advisory entries are ignored on purpose — they never
 * warranted a wake, so they must not hold a turn open either.
 */
export function countUnreadOwnerCommands(connectionId, offset, dir = CONNECTIONS_DIR) {
  if (!connectionId) return 0
  const file = inboxPathFor(connectionId, dir)
  let size = 0
  try {
    size = fs.statSync(file).size
  } catch {
    return 0
  }
  const from = Number.isInteger(offset) && offset >= 0 ? offset : size
  if (size <= from) return 0
  let text = ''
  try {
    const fd = fs.openSync(file, 'r')
    try {
      const buf = Buffer.alloc(size - from)
      fs.readSync(fd, buf, 0, size - from, from)
      text = buf.toString('utf8')
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return 0
  }
  const lastNl = text.lastIndexOf('\n')
  if (lastNl === -1) return 0
  let count = 0
  for (const line of text.slice(0, lastNl + 1).split('\n')) {
    if (!line.trim()) continue
    try {
      const obj = JSON.parse(line)
      if (obj?.type === 'canonical_commands') {
        const ids = Array.isArray(obj.execute_message_ids)
          ? obj.execute_message_ids
          : Array.isArray(obj.ingress?.command_message_ids)
            ? obj.ingress.command_message_ids
            : []
        count += ids.length
      } else if (obj?.type === 'canonical_control' || obj?.type === 'automation_run' || obj?.type === 'check_job') {
        count++
      } else if (obj?.type === 'interaction_answer' && obj.disposition === DELIVERED) {
        // Not a command, but a person is waiting on it just as directly.
        count++
      }
    } catch {
      /* skip garbage */
    }
  }
  return count
}

/**
 * `stop_hook_active` is true when this Stop is itself the result of a previous Stop
 * hook block. Blocking again from there is how you build an infinite loop, so we
 * refuse to — the harness would override us anyway and log a warning.
 */
export function parseStopHookActive(hookInput) {
  try {
    return JSON.parse(hookInput || '{}').stop_hook_active === true
  } catch {
    return false
  }
}

/** Bounded wait so a listener the agent armed moments ago is not called missing. */
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/**
 * Probe for an armed listener, tolerating the spawn race.
 *
 * The agent arms the wait as a background task and can finish its turn before that
 * process has written its pidfile. A single probe would read "no listener", block a
 * turn that did everything right, and cost a model turn to no purpose — so give the
 * spawn a moment before believing it. Cheap: only the already-failing path pays, and
 * the Stop hook's budget is 30s.
 */
export async function listenerArmedWithGrace(
  connectionId,
  { attempts = 4, delayMs = 250, dir = CONNECTIONS_DIR, probe = isListenerArmed } = {},
) {
  for (let i = 0; i < attempts; i++) {
    if (probe(connectionId, dir)) return true
    if (i < attempts - 1) await sleep(delayMs)
  }
  return false
}

/**
 * Should this Stop be refused? Returns a `reason` string, or null to let the turn end.
 *
 * The decision hinges on ONE thing: is a listener armed? If one is, the turn may end
 * freely — anything unread is that listener's job, and it will wake the agent again by
 * exiting. We block only when nothing is listening, and the reason we give depends on
 * whether mail is already stranded:
 *   - stranded mail — commands the poller delivered and nobody read. This is the
 *     2026-07-30 incident verbatim: the owner posted twice, concluded the tooling had
 *     died, and everything was healthy except that nobody was listening.
 *   - nothing yet — the turn is ending with nothing watching, so the NEXT command is
 *     the one that would vanish.
 */
export function decideStopBlock({ connectionId, inboxOffset, stopHookActive, armed, dir = CONNECTIONS_DIR } = {}) {
  if (!connectionId) return null
  // Already blocked once this turn — say nothing and let the agent stop. The harness
  // would force the stop through anyway and log a warning.
  if (stopHookActive) return null
  // A listener is on watch: not our problem to solve, and blocking would be noise.
  if (armed) return null

  const unread = countUnreadOwnerCommands(connectionId, inboxOffset, dir)

  // The remediation must name the SESSION-SCOPED arm, never the turn-scoped one.
  // Pointing the agent at a tracked background task is what made this block
  // unterminable on a host that reaps at turn end (item be0a929a): it complied, got
  // reaped, and was blocked again — one model turn per lap, forever. The `--stream`
  // arm is made once and outlives the turn, so the very next Stop passes cleanly.
  // Note this changes only the WAY OUT of the block. The decision above is untouched:
  // a turn ending with nothing listening is still refused, exactly as 8b4ceaa3 shipped.
  const rearm =
    'node "$CLAUDE_PLUGIN_ROOT/hooks/scripts/devspec-remote-wait.mjs" ' +
    `--connection-id ${connectionId} --owner-pid "$PPID" --stream --pending` +
    '\nArm it with the Monitor tool — NEVER as a background task, which this host reaps ' +
    'at turn end (item be0a929a). It prints one JSON line per owner command and keeps ' +
    'watching. If Monitor has a persistent property, pass persistent: true and one arm ' +
    'lasts the session. If it has not, pass the largest timeout_ms it allows and arm ' +
    'again with --stream --pending each time it expires.'

  if (unread > 0) {
    return (
      `DevSpec remote control: ${unread} owner command(s) are sitting unread in this ` +
      `connection's inbox with no listener armed to consume them. Nothing is broken — ` +
      `the poller delivered them correctly; you simply never saw them. Do not stop. ` +
      `Arm the wake stream, then read and act on what it hands you:\n${rearm}`
    )
  }

  return (
    'DevSpec remote control: this turn is ending with NO wake listener armed, so the ' +
    'next command your owner sends would land in the inbox and never reach you — ' +
    'while the Agents page keeps showing you as Live and available. Do not stop. ' +
    `Arm the wake stream first:\n${rearm}`
  )
}

/**
 * Prepare agent Stop text for mirroring: strip known chrome; return null to skip.
 */
export function prepareAgentMirrorText(text) {
  let t = String(text ?? '').trim()
  if (!t) return null
  if (t.includes(REMOTE_STATUS_BANNER)) t = stripRemoteControlBanner(t).trim()
  if (!t || isOperationalChrome(t)) return null
  return fitRoomMessage(t)
}

/**
 * Start, by name, each DevSpec room command a prompt hands the model
 * (turn-commands.mjs): the listener's wake carries each command's message id, and
 * the inbox its command turn. Into a new turn or one already running alike, since
 * Claude Code hands a command over at a running turn's next step, and only the host
 * naming it starts it (DevSpec item 6d767a58). Recorded for the turn's end, which
 * names what it finishes. `call(args)` performs report_pickup; a pickup that fails
 * leaves the command waiting until its answer closes it.
 */
export async function namePromptCommands({ connectionId, text, call, dir = CONNECTIONS_DIR }) {
  const messageIds = ownerMessageIds(text)
  if (!connectionId || messageIds.length === 0) return []
  let inbox = ''
  try {
    inbox = fs.readFileSync(inboxPathFor(connectionId, dir), 'utf8')
  } catch {
    return []
  }
  const commands = commandsInInbox(inbox, messageIds)
  recordTurnCommands(connectionId, commands, { dir })
  for (const command of commands) {
    try {
      await call(pickupArguments(connectionId, command))
    } catch {
      /* Working is a view: the command still runs, and its answer closes it */
    }
  }
  return commands
}

/**
 * What a turn's end tells DevSpec about a usage refusal (usage-refusal.mjs), and
 * what it keeps for the poller to repeat: a turn Anthropic refused for usage is
 * reported until the cool-off ends; a turn that ran clears an earlier report; any
 * other moment repeats one that still stands. `{}` says nothing.
 */
export function usageRefusalForTurn({ mode, failure, stored, nowMs }) {
  if (mode === 'stop_failure' && isUsageRefusal(failure)) {
    const until = usageRefusedUntil(nowMs)
    return { args: { usage_refused_until: until }, store: until }
  }
  if (mode === 'stop' && stored) return { args: { usage_refused_until: null }, store: null }
  const standing = standingRefusal(stored, nowMs)
  return { args: standing ? { usage_refused_until: standing } : {}, store: undefined }
}

/**
 * Answer the room commands a failed turn carries with Claude Code's own error
 * (item b6a38d81, turn-failure.mjs). Only a command this turn carries that nobody
 * has answered: a prompt typed at this terminal is already in front of its owner,
 * a wake carries no command, and a command the agent answered before the failure
 * has its answer. `call(args)` performs post_session_message; it throws when the
 * post is refused, and only a stored answer marks the commands answered, so the
 * Stop that follows closes them.
 *
 * @returns {Promise<string[]>} the commands answered
 */
export async function postTurnFailure({ raw, connectionId, call, dir = CONNECTIONS_DIR, agentName = AGENT_NAME }) {
  const failure = parseTurnFailure(raw)
  if (!failure || !connectionId) return []
  const requests = readRequestState(connectionId, { dir })
  const commands = commandsAnsweredNow(requests)
  if (commands.length === 0) return []
  await call({
    connection_id: connectionId,
    message: fitRoomMessage(turnFailureMessage(failure, agentName)),
    agent_name: agentName,
    complete_turn: true,
  })
  for (const id of commands) appendRequestEvent(connectionId, { op: 'answered', id }, { dir })
  return commands
}

async function main() {
  const raw = readStdin()
  if (mode === 'background_launch') {
    try {
      recordRequestLaunch(raw)
    } catch {
      /* an unrecorded launch only means its wake is credited as nobody's request */
    }
    try {
      const recorded = recordBackgroundLaunch(raw)
      if (recorded) {
        recordTurnActivity(recorded.state.connection_id, { dir: CONNECTIONS_DIR })
        if (DELEGATED_KINDS.has(recorded.launch.kind) && recorded.state.session_id) {
          const marker = readTurnMarker(recorded.state.connection_id)
          const auth = await hookAuth(recorded.state)
          if (marker && auth) {
            await updateDelegationTrail(recorded.state, {
              dir: CONNECTIONS_DIR,
              marker,
              ownedLines: readOwnedLines(recorded.state.connection_id, marker),
              call: mcpToolsCall,
              auth,
            })
          }
        }
      }
    } catch {
      /* a launch we could not record only means the turn may close early */
    }
    process.exit(0)
  }
  if (mode === 'subagent_stop') {
    try {
      await recordSubagentStop(raw)
    } catch {
      /* Activity is a view; the command never depends on it */
    }
    process.exit(0)
  }
  const conversationId = resolveHookConversationId(raw)
  const state = loadState(conversationId)
  if (!state) {
    // Unbound is normal and silent. A NAMED fault is not: say it once, so a turn
    // that will not end has a cause someone can read instead of a spinner.
    if (endsTurn) {
      const reason = stopBondDiagnostic()
      if (reason) process.stderr.write(`[devspec-remote] stop could not bind: ${reason}\n`)
    }
    process.exit(0)
  }

  // The module ends a turn for DevSpec itself when no Stop hook ran for it (an
  // interrupt, a denied prompt), and this record is how it knows one did (item
  // cbf3d758, control-relay.mjs). A failed turn writes it first, before any network
  // call, because the module waits for it rather than ending that turn twice.
  if (endsTurn && state.connection_id) {
    try {
      writePrivateJson(path.join(CONNECTIONS_DIR, `${state.connection_id}.stop-hook.json`), { at: new Date().toISOString() })
    } catch {
      /* a missing record only means the module ends this turn a second time, harmlessly */
    }
  }

  // The connection's own credential as it is now: a browser sign-in renews, and
  // is never swapped for another identity (item 47f0dbdf).
  const credential = await connectionCredential(state ?? {})
  let token = credential.ok ? credential.token : null
  let mcpUrl = credential.mcp_url || state?.mcp_url
  if (!token) process.exit(0) // silent — skill still posts instructionally

  mcpUrl = mcpUrl || 'https://api.devspec.ai/api/mcp'
  // Identity is a fixed property of THIS plugin — never trust state/args for it.
  const agentName = AGENT_NAME
  const connectionId = state.connection_id
  const sessionId = state.session_id || null // null = sessionless (no room to mirror into)
  const localId = state.local_id || null
  // Short, and in parallel at Stop: a slow DevSpec must not hold the person's
  // prompt or the turn's end, and a request it did not hear about is retried.
  const callRequest = (args, timeoutMs = 5_000) => mcpToolsCall({
    mcpUrl,
    token,
    connectionCapability: state.connection_capability,
    name: 'report_request',
    arguments: args,
    timeoutMs,
  })

  const text = extractLastText(raw, mode)
  const fromAPerson = mode === 'user_prompt' && promptCameFromAPerson(raw)

  // The request this prompt serves (item 7a4d04fd, requests.mjs), recorded before
  // any network call: a hook cut short leaves this turn's request unknown, never an
  // earlier one's. A prompt a person sent here is the owner's own new request; a
  // wake continues whatever started what woke it. Anything Claude Code delivers
  // into a running turn joins it instead of replacing what it serves.
  let typedRequest = null
  let leavesTurnAsItIs = false
  if (mode === 'user_prompt' && connectionId) {
    try {
      const midTurn = promptTurnId(raw) !== null
      const arrival = promptArrival({
        fromAPerson: fromAPerson && Boolean(text && String(text).trim()),
        origin: promptOrigin(raw),
        text,
        midTurn,
        state: readRequestState(connectionId, { dir: CONNECTIONS_DIR }),
      })
      for (const event of arrival.events) appendRequestEvent(connectionId, event, { dir: CONNECTIONS_DIR })
      if (arrival.typedId) typedRequest = { id: arrival.typedId, midTurn }
      leavesTurnAsItIs = arrival.leavesTurnAsItIs === true
    } catch {
      /* an unrecorded request only leaves DevSpec to resolve who asked itself */
    }
  }

  // A check job or a notice about the agent's own work, delivered into a running turn
  // (item 108de10f, decision b8abe2bb): nobody's request, so the turn it lands in is
  // left exactly as it was. Nothing below runs for it: no marker is written, so a
  // command the agent already answered is not shown as working again; busy stays what
  // the turn already made it; and nothing is posted, opened or completed.
  if (leavesTurnAsItIs) process.exit(0)

  // Consume any explicit-reply marker so it cannot bleed into a later turn.
  // Agent answers are skill-posted (ADR b98a39a9); Stop no longer mirrors full
  // assistant text as a primary path — dual writers caused wrong-voice dupes
  // and silent misses when bonding failed.
  if (endsTurn) consumeExplicitReplyMarker(connectionId)

  // A turn Claude Code could not run (StopFailure): the model will post nothing, so
  // the room hears it here, and the turn then ends below exactly as a Stop ends it.
  if (mode === 'stop_failure' && connectionId && sessionId) {
    try {
      await postTurnFailure({
        raw,
        connectionId,
        call: (args) => mcpToolsCall({ mcpUrl, token, name: 'post_session_message', arguments: args }),
      })
    } catch (e) {
      process.stderr.write(`[devspec-remote] could not tell the room this turn failed: ${e instanceof Error ? e.message : String(e)}\n`)
    }
  }

  // Refuse a stop that would leave this connection deaf (items 8b4ceaa3, d655b2a4).
  // Decided BEFORE the turn-lifecycle writes below, because a blocked stop is not a
  // turn end: clearing busy here would tell the driver the agent finished while it is
  // still going, which is the bug 68f7b30c already fixed once from the other side.
  // Short-circuit before the grace probe when we already know we will not block —
  // no reason to spend 750ms on a turn whose outcome is settled.
  const stopHookActive = mode === 'stop' ? parseStopHookActive(raw) : false
  const blockReason =
    mode === 'stop' && connectionId && !stopHookActive
      ? decideStopBlock({
          connectionId,
          inboxOffset: state.inbox_byte_offset,
          stopHookActive,
          armed: await listenerArmedWithGrace(connectionId),
        })
      : null

  // A Stop that only pauses the command for background work keeps the turn open
  // (item f4a79327). Decided here, with the block, for the same reason: it is not a
  // turn end, so busy stays on and nothing is reported complete.
  const turnMarker = mode === 'stop' && connectionId && !blockReason ? readTurnMarker(connectionId) : null
  const backgroundHold = turnMarker
    ? backgroundHoldDecision({
        marker: turnMarker,
        transcriptPath: parseTranscriptPath(raw),
        backgroundTasks: parseBackgroundTasks(raw),
        ownedIds: readOwnedIds(connectionId, turnMarker),
        activity: readTurnActivity(connectionId, CONNECTIONS_DIR),
      })
    : null
  if (backgroundHold) {
    process.stderr.write(
      `[devspec-remote] command kept open: ${backgroundHold.length} background job(s) still running\n`,
    )
  }
  // Delegated work the host no longer lists has ended; bring the subagent group
  // up to date before the turn's records are cleared (item d2cbd4c6). Never
  // re-sends an unchanged picture (item 8ea07be1).
  const hostList = turnMarker ? parseBackgroundTasks(raw) : null
  if (turnMarker && sessionId) {
    try {
      if (Array.isArray(hostList)) {
        const listed = new Set(hostList.map((task) => task?.id))
        const lines = readOwnedLines(connectionId, turnMarker)
        for (const child of delegatedChildren(lines, turnMarker.startedAt)) {
          if (child.status === 'running' && !stillAlive(child.id, lines, listed)) recordOwnedEnd(connectionId, child.id)
        }
      }
      await updateDelegationTrail(state, {
        dir: CONNECTIONS_DIR,
        marker: turnMarker,
        ownedLines: readOwnedLines(connectionId, turnMarker),
        call: mcpToolsCall,
        auth: { mcpUrl, token },
      })
    } catch {
      /* Activity is a view; the turn's end never depends on it */
    }
  }

  try {
    let promptWorkSubject = undefined
    let promptPickedUp = undefined
    let promptWorkSubjectAttemptId = undefined
    let promptOwnWork = false

    // A prompt typed at this terminal opens the owner's own turn, admitted with the
    // connection capability BEFORE the model starts, so every write it makes names
    // the owner as the person who asked (item 718825fc, local-turn.mjs). When
    // sessionless/unattached, open a source-less terminal attempt explicitly via
    // `work_subject: { kind: 'terminal' }` (item 2145bd84).
    if (fromAPerson && connectionId && text && String(text).trim()) {
      promptWorkSubject = { kind: 'terminal' }
      if (sessionId) {
        const scope = localTurnScope(state, sessionId)
        if (scope) {
          let localTurnRefusal = null
          const admitted = await startLocalTurn({
            scope,
            previousAttemptId: state.local_turn?.attempt_id ?? null,
            onRefusal: (refusal) => {
              localTurnRefusal = refusal
            },
            call: (args) => mcpToolsCall({
              mcpUrl,
              token,
              connectionCapability: state.connection_capability,
              name: 'report_pickup',
              arguments: args,
              timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS,
            }),
          })
          const localTurnRefusalFile = path.join(CONNECTIONS_DIR, `${connectionId}.local-turn-refusal.json`)
          if (admitted) {
            patchOwnState(connectionId, { local_turn: admitted })
            promptPickedUp = true
            try {
              fs.rmSync(localTurnRefusalFile, { force: true })
            } catch {
              /* ignore */
            }
          } else if (localTurnRefusal) {
            const serializedRefusal = formatKeepaliveRefusal(localTurnRefusal)
            let persistedRefusal = localTurnRefusal
            try {
              persistedRefusal = JSON.parse(serializedRefusal)
            } catch {
              /* fallback to raw object */
            }
            try {
              writePrivateJson(localTurnRefusalFile, {
                recorded_at: new Date().toISOString(),
                connection_id: connectionId,
                refusal: persistedRefusal,
              })
            } catch {
              /* non-fatal */
            }
            try {
              process.stderr.write(`[devspec-local-turn] local prompt pickup refused: ${serializedRefusal}\n`)
            } catch {
              /* ignore */
            }
          }
        }
      } else {
        try {
          const pickupRes = await mcpToolsCall({
            mcpUrl,
            token,
            name: 'report_pickup',
            arguments: { connection_id: connectionId, work_subject: { kind: 'terminal' } },
            timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS,
          })
          promptPickedUp = true
          promptWorkSubjectAttemptId = extractPickupAttemptId(pickupRes) || undefined
        } catch {
          /* non-fatal — heartbeat_connection below still reports busy + work_subject */
        }
      }
    }

    // A DevSpec room command or non-command wake Claude Code is handing the model now.
    if (mode === 'user_prompt' && !fromAPerson && connectionId) {
      let namedCommands = []
      if (promptOrigin(raw) === 'task-notification') {
        namedCommands = await namePromptCommands({
          connectionId,
          text,
          call: (args) => mcpToolsCall({ mcpUrl, token, name: 'report_pickup', arguments: args, timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS }),
        })
      }
      promptWorkSubject = extractWakeWorkSubject(text)
      if (namedCommands.length > 0) {
        promptPickedUp = true
        if (!promptWorkSubject) {
          promptWorkSubject = normalizeWorkSubject({ kind: 'command', id: namedCommands.at(-1).messageId })
        }
      } else if (promptWorkSubject && promptWorkSubject.kind !== 'command') {
        // CRITICAL (decisions 6459a009 & a2d9f38f): if a room command or local turn
        // is already parked waiting on background work (`existing.held === true` or
        // open `.turn-commands.jsonl`), a check job or notice delivered during that
        // pause must NOT overwrite the still-working parent command's `workSubject`
        // or trigger a non-command `report_pickup` onto that parent attempt.
        const existingMarker = readTurnMarker(connectionId)
        const existingLive = markerIsLive(connectionId, existingMarker)
        const openTurnCommands = readTurnCommands(connectionId, { dir: CONNECTIONS_DIR })
        const existingSubject = existingLive ? normalizeWorkSubject(existingMarker?.workSubject) : null
        const parentCommandOrLocalActive = Boolean(
          existingLive &&
            (openTurnCommands.length > 0 ||
              existingSubject?.kind === 'command' ||
              existingSubject?.kind === 'terminal'),
        )
        if (parentCommandOrLocalActive) {
          promptWorkSubject = existingSubject || undefined
          promptPickedUp = true
        }
      }
      // Neither a person nor a DevSpec wake started this turn: Claude Code resuming
      // after a usage limit (`auto-continuation`), a helper or background job
      // finishing, a scheduled firing. It is still the agent working (item 1feff4c8),
      // so it carries on the open turn's work, or failing that is reported as the
      // agent's own work, never as nothing.
      if (!promptWorkSubject && namedCommands.length === 0) {
        const existingMarker = readTurnMarker(connectionId)
        const continued = ownWorkSubject({
          existingLive: markerIsLive(connectionId, existingMarker),
          existingSubject: normalizeWorkSubject(existingMarker?.workSubject),
          existingOwnWork: existingMarker?.ownWork === true,
        })
        promptWorkSubject = continued.subject
        promptOwnWork = continued.ownWork
      }
    }

    // The typed request recorded above, opened on DevSpec before the turn runs, with
    // the connection capability, so DevSpec knows it is this host's observation,
    // not the model's. One that cannot be opened leaves its turn's writes unstated,
    // or, delivered mid-turn, joins the turn as something not known.
    if (typedRequest && state.connection_capability) {
      const opened = await openRequest({ connectionId, kind: 'typed_prompt', call: callRequest, dir: CONNECTIONS_DIR, id: typedRequest.id })
        .catch(() => null)
      if (!opened && typedRequest.midTurn) appendRequestEvent(connectionId, { op: 'joined', id: UNSTATED }, { dir: CONNECTIONS_DIR })
    }

    // LOCAL PROMPT only: mirror owner text typed in the terminal into the room
    // when attached (two-sided transcript). Agent Stop text is NOT posted here —
    // the skill must post_session_message the direct answer (prefer connection_id).
    if (fromAPerson && sessionId && text && String(text).trim()) {
      const cleaned = fitRoomMessage(String(text).trim())
      if (cleaned) {
        const postArgs = {
          message: cleaned,
          agent_name: agentName,
          turn_kind: 'local_prompt',
        }
        // Prefer connection_id so reattach is server-resolved (delivery contract).
        if (connectionId) postArgs.connection_id = connectionId
        else postArgs.session_id = sessionId
        await mcpToolsCall({
          mcpUrl,
          token,
          name: 'post_session_message',
          arguments: postArgs,
        })
      }
    }

    // Turn lifecycle → "working" authority. user_prompt starts a turn (busy:true +
    // marker so the poller re-asserts); stop ends it (busy:false + clear marker).
    // Marker is keyed by connection_id (the poller reads it by connection_id).
    // A blocked stop keeps the turn OPEN — the agent is about to re-arm and carry on.
    // So does a stop that is waiting on the agent's own background work.
    const turnActive = mode === 'user_prompt' || !!blockReason || !!backgroundHold
    let stopDecisionAction = null
    // What the turn started, read before the turn's end removes the record of it.
    const turnCommands = turnActive ? [] : readTurnCommands(connectionId, { dir: CONNECTIONS_DIR })
    const activeMarker = turnActive
      ? writeTurnMarker(connectionId, {
          held: !!backgroundHold,
          ...(mode === 'user_prompt'
            ? {
                workSubject: promptWorkSubject,
                pickedUp: promptPickedUp,
                ownWork: promptOwnWork,
                ...(promptWorkSubjectAttemptId ? { workSubjectAttemptId: promptWorkSubjectAttemptId } : {}),
              }
            : {}),
        })
      : null
    if (!turnActive) clearTurnMarker(connectionId)

    // Busy heartbeat — one connection-native path (attached or sessionless). The
    // server broadcasts agent_status for the attached session, so no session-keyed
    // heartbeat is needed.
    if (connectionId) {
      const usage = usageRefusalForTurn({
        mode,
        failure: mode === 'stop_failure' ? parseTurnFailure(raw) : null,
        stored: state.usage_refused_until ?? null,
        nowMs: Date.now(),
      })
      if (usage.store !== undefined) patchOwnState(connectionId, { usage_refused_until: usage.store })
      const effectiveSubject = turnActive ? normalizeWorkSubject(activeMarker?.workSubject) : null
      const progressMarker = turnActive ? readTurnProgressMarker(connectionId, activeMarker, CONNECTIONS_DIR) : null
      await mcpToolsCall({
        mcpUrl,
        token,
        name: 'heartbeat_connection',
        arguments: {
          connection_id: connectionId,
          agent_name: agentName,
          status: 'live',
          busy: turnActive,
          ...(turnActive
            ? {
                ...(effectiveSubject ? { work_subject: effectiveSubject } : {}),
                ...(progressMarker ? { progress_marker: progressMarker } : {}),
              }
            : { work_subject: null }),
          ...usage.args,
        },
      })
      // End the activity attempt immediately on Stop. The poller also emits
      // report_complete when the marker disappears, but that waits for the next
      // long-poll tick — so Working / dots linger for seconds after the answer has
      // already landed. Calling it here drops them as soon as the turn ends, and
      // means a healthy Stop no longer depends on the poller to finish the turn.
      //
      // An exact directed-question attempt is the ONE case the generic call must not
      // touch: closing an attempt from outside its claim generation is how other hosts
      // sealed empty "No response" bubbles. It gets its own exact completion below,
      // and only once its answer has actually reached the model.
      if (!turnActive) {
        const stopDecision = stopInteractionDecision({
          continuation: activeContinuation(state.interaction_continuation, {
            connectionId,
            sessionId,
          }),
          inboxByteOffset: state.inbox_byte_offset,
        })
        // 'hold' completes nothing at all: the answer is still in flight, and closing
        // the connection's current attempt now would close THAT one. The window is the
        // wait's poll interval (sub-second), and its cost is bounded — the delivery
        // wakes the model immediately and that turn's end completes exactly — whereas
        // sealing an attempt whose answer the model never saw is unrecoverable.
        stopDecisionAction = stopDecision.action
        if (stopDecision.action === 'complete') {
          try {
            await mcpToolsCall({
              mcpUrl,
              token,
              connectionCapability: state.connection_capability,
              name: 'report_complete',
              arguments: {
                connection_id: connectionId,
                attempt_id: stopDecision.continuation.attempt_id,
                reason: 'turn_end',
                ...continuationIdentity(stopDecision.continuation),
              },
              timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS,
            })
            clearStoredContinuation(connectionId)
          } catch {
            /* non-fatal — the poller's marker-driven backstop still runs */
          }
        } else if (stopDecision.action !== 'hold') {
          // Each thing the turn finishes, by name (turn-commands.mjs): the room
          // commands it started and the local attempt a prompt typed here opened, or,
          // when it started neither, only an activity no command started. So a command
          // that arrived as the turn ended is never finished by it.
          const calls = completionArguments({
            connectionId,
            commands: turnCommands,
            localAttemptId: localTurnToComplete(state.local_turn, sessionId),
            reason: 'turn_end',
          })
          for (const args of calls) {
            try {
              await mcpToolsCall({
                mcpUrl,
                token,
                name: 'report_complete',
                arguments: args,
                timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS,
              })
            } catch {
              /* non-fatal — the poller's marker-driven backstop still runs */
            }
          }
        }
        if (stopDecision.action !== 'hold') {
          // The turn is over whether or not the completion landed: never carry it
          // into the next one.
          if (state.local_turn) patchOwnState(connectionId, { local_turn: null })
        }
      }
    }

    // Close every request whose work is finished (item 7a4d04fd): nothing it
    // launched is still running or still to wake the agent, no question it asked
    // is still waiting for its answer, and a room command has its final answer
    // (item 984ca8b4). A request with work in flight stays open whatever else
    // this agent does in between, so another person's command ending never ends it.
    if (endsTurn && connectionId && !blockReason && state.connection_capability) {
      const requests = readRequestState(connectionId, { dir: CONNECTIONS_DIR })
      const backgroundTasks = parseBackgroundTasks(raw)
      if (requests.open.size > 0) {
        const pending = requestsWithWorkPending(requests, { backgroundTasks, sessionCrons: parseSessionCrons(raw) })
        const awaitingAnswer = stopDecisionAction === 'hold' ? requests.current : null
        // Only a request that has reached the agent: a command opened ahead of its
        // wake has not started, and closing it would lose its turn's attribution.
        const finished = [...requests.open.keys()]
          .filter((id) => requestFinished(requests, id, pending) && id !== awaitingAnswer)
        await Promise.all(finished.map((requestId) =>
          closeRequest({ connectionId, requestId, call: (args) => callRequest(args, 3_000), dir: CONNECTIONS_DIR })))
      }
      for (const key of absentLaunches(requests, backgroundTasks)) {
        appendRequestEvent(connectionId, { op: 'absent', key }, { dir: CONNECTIONS_DIR })
      }
      rotateRequestLog(connectionId, { dir: CONNECTIONS_DIR })
    }
  } catch (e) {
    process.stderr.write(`[devspec-remote] ${e instanceof Error ? e.message : String(e)}\n`)
  }

  // Decision control goes on stdout with exit 0 — deliberately NOT exit 2. The hook
  // is registered as `node mirror-turn.mjs stop || true`, and that `|| true` would
  // swallow an exit-2 block entirely, so the JSON form is the only one that actually
  // works here. It is also the better contract: `reason` reaches the model as a
  // system message it can act on.
  if (blockReason) {
    process.stdout.write(JSON.stringify({ decision: 'block', reason: blockReason }) + '\n')
  }
  process.exit(0)
}

const isMain = isEntryPoint(import.meta.url)
if (isMain) main()
