#!/usr/bin/env node
/**
 * Long-lived, model-free `poll_connection` client for one DevSpec connection.
 *
 * Architecture is intentionally unchanged: held poll → durable per-connection JSONL
 * inbox → wait stream → Claude Code Monitor. Polling negotiates ingress_version:1,
 * delegated_scope_version:1 and active_plan_projection_version:1, then validates the canonical envelope before it can
 * create a wake record. Legacy
 * conversational/context arrays are inert; top-level automation_run and check_job
 * dispatches (check jobs once check_job_version is sent) retain their explicit
 * independent channel and cursor.
 *
 * Typed advisory context is carried forward with the existing bounded newest-first
 * behavior, while every raw canonical envelope and its window metadata remains in
 * the inbox. The versioned authority/wake/context/delivery policy is authoritative
 * at devspec://product/remote-ingress-contract, not in this operational comment.
 *
 * Directed-question answers (item 54b63e47) ride an INDEPENDENT lane, negotiated only
 * when this connection holds the capability both the poll claim and the exact
 * continuation require. An answer is never a command: it starts an exact
 * event-bound continuation, lands as its own durable inbox record, and is
 * acknowledged only after that record is on disk. Policy is authoritative at
 * devspec://product/interaction-event-contract; the host half lives in
 * interaction-events.mjs.
 *
 * Usage:
 *   node devspec-remote-poll.mjs --connection-id <uuid> [--session <uuid>] [--owner-pid <pid>]
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { mcpToolsCall, PLUGIN_HEADER, pluginHeaderValue } from './mcp-call.mjs'
import { openRequest } from './requests.mjs'
import { connectionCredential } from './resolve-mcp-auth.mjs'
import { refusedCredentialMessage } from './sign-in-notices.mjs'
import { AGENT_NAME } from './agent-identity.mjs'
import { captureInstructionContext } from './instruction-tiers.mjs'
import { carriedControls, carriedControlsPath, pendingControlPath } from './control-relay.mjs'
import { readSessionTitle, sessionTitleReadDue } from './session-title.mjs'
import {
  STATE_ABSENT,
  STATE_OK,
  STATE_UNREADABLE,
  readPrivateJson,
  readPrivateJsonResult,
  writePrivateJson,
} from './private-state.mjs'
import { attachmentDirFor, defaultWriteFile, materialiseBatchAttachments } from './attachment-store.mjs'
import {
  isActiveSessionPlansProjectionV1,
  isSessionActivityV1,
  isSessionEventsV1,
  isSessionPollsProjection,
  isStillToDiscussProjectionV1,
  isProjectIncidentsProjectionV1,
  isRemoteCommandProjectScope,
  normalizeRemoteIngressV1,
  REMOTE_INGRESS_RESOURCE_URI,
  ROOM_CONTEXT_VERSION,
  SESSION_POLL_PROJECTION_VERSION_2,
} from './remote-ingress-v1.mjs'
import {
  applyIngressToStore,
  beginDrain,
  completeEmptyDrain,
  loadTranscriptStore,
  observeSessionActivity,
  observeSessionEvents,
  persistTranscriptStore,
  roomStatePath,
  sessionActivityView,
  takePendingRedrain,
  transcriptHasHistory,
  transcriptPaths,
  transcriptPollArguments,
  transcriptSummary,
} from './room-transcript.mjs'
import {
  activeContinuation,
  classifyContinuationStart,
  continuationIdentity,
  DELIVERED,
  interactionActivityPlan,
  interactionAnswerRecord,
  interactionNegotiationArguments,
  QUEUED,
  queuedAnswerNotice,
  scanQueuedInteractionEventIds,
  INTERACTION_EVENT_CONTRACT_URI,
  INTERACTION_EVENT_VERSION,
  scanPersistedInteractionEventIds,
  validateInteractionEvent,
} from './interaction-events.mjs'

import { DISMISSAL_KIND, questionEventStartVersion, questionEventAck, questionEventAckArguments, questionEventOffers, persistedDismissalDisposition } from './question-dismissal-events.mjs'
import { attachmentFromPoll } from './local-turn.mjs'
import { readTurnActivity, readTurnProgressMarker, turnIsLive } from './turn-liveness.mjs'
import { clearTurnCommands, completionArguments, deliveredCommands, pickupArguments, readTurnCommands, recordTurnCommands } from './turn-commands.mjs'
import { usageRefusalArguments } from './usage-refusal.mjs'
import { createRefusalLogger, trimLogFile } from './poll-log.mjs'
import {
  automationDispatchTurnUpdate,
  extractKeepaliveErrorRefusal,
  extractPickupAttemptId,
  formatKeepaliveRefusal,
  isNonCommandWorkSubject,
  markerAfterPickup,
  normalizeWorkSubject,
  parseKeepaliveRefusal,
  TURN_ACTIVITY_REQUEST_TIMEOUT_MS,
  workSubjectKey,
} from './work-subject.mjs'
import {
  commandHandoffDecision,
  commandHandoffKey,
  commandOfferArguments,
  commandOfferNegotiable,
  parseCommandOfferResponse,
} from './command-offer.mjs'
import { isEntryPoint } from './entry-point.mjs'

export const DELEGATED_SCOPE_VERSION = 1
export const ACTIVE_PLAN_PROJECTION_VERSION = 1
/**
 * The notice CHANNEL version this poller negotiates — which notice kinds DevSpec
 * may send it — not the shape version each notice carries inside it.
 *
 * 1 carries `unlinked_commit_item_review`; 2 also carries `server_notice`
 * (confirmed findings and pending-edit outcomes about this agent's own work).
 * DevSpec sends a `server_notice` only to a channel that asked for 2, and records
 * the version on the connection, so a poller still asking for 1 never receives a
 * finding and the Agents page shows it "Not receiving findings" (1fd34942, item
 * 0b26f6ea). Version 2 adds kinds and changes none: every notice still arrives with
 * its own `version: 1` body, validated by `isSystemNoticeV1` in remote-ingress-v1.mjs.
 *
 * 3 adds DevSpec's label to every notice, `audience: 'needs_person' | 'for_the_record'`
 * (item a868f41f), and changes nothing else. The wait stream shows a for-the-record
 * notice without the call that replies to it in the room; what the label means is
 * the served contract's `semantics.notice_audience`.
 */
export const SYSTEM_NOTICE_CHANNEL_VERSION = 3
export const SENDER_STYLE_VERSION = 1
/**
 * Check jobs on the wake channel (item f7b8c8d3, DevSpec item 55d71b0c, decision
 * c7cf2398): with this sent, `dispatches[]` also carries `kind: 'check_job'`, a check
 * DevSpec sends this agent to rule. A connection that never sends it is never sent
 * one, because a plugin that validates dispatches by exact shape would drop the whole
 * batch on it. A host that asks must report busy truthfully, because DevSpec drops an
 * untaken or unfinished job when the agent's turn ends; this host's busy is its turn,
 * from Claude Code's own prompt and Stop hooks (mirror-turn.mjs), which the poller
 * re-asserts while that turn is live.
 *
 * Version 2 (DevSpec item 1d89fe56): the envelope drops `high_risk`, and a job may
 * also name a settled discussion point, a Goal, or the manual whole-backlog
 * out-of-date scan. The version sets the exact envelope and which records a job may
 * name (the served contract's `semantics.check_job.envelope` and `.records`), so this
 * poller reads version 2 only: a job its version does not carry is never sent.
 */
export const CHECK_JOB_VERSION = 2

/**
 * The ingress ladder we ask for, and it is nested: each tier requires the one
 * below it.
 *
 * `sender_style_version` is what makes the person who SENT a command decide how
 * they get answered, rather than whoever happens to own this connection
 * (item af5e3d6c). The server refuses it without `system_notice_version`.
 * Notices are advisory: they never carry commands or authority.
 */
/**
 * Echo the instruction tiers this connection already holds, so the server can
 * answer `instructions_unchanged` instead of re-sending the full text.
 *
 * Without this the server re-sends all four tiers on every command-bearing poll
 * and the poller throws them away — measured at ~4,000 tokens of the rules tiers
 * per delivery. The hash is written by connect; a state file that predates it
 * simply omits the echo and gets today's behaviour (item af5e3d6c).
 */
export function knownInstructionTierArguments(state) {
  const version = state?.instruction_tiers_version
  const hash = state?.instruction_tiers_hash
  if (version !== 1 || typeof hash !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(hash)) return {}
  return { known_instruction_tiers_version: version, known_instruction_tiers_hash: hash }
}

export function remoteIngressNegotiationArguments() {
  return {
    ingress_version: 1,
    delegated_scope_version: DELEGATED_SCOPE_VERSION,
    active_plan_projection_version: ACTIVE_PLAN_PROJECTION_VERSION,
    system_notice_version: SYSTEM_NOTICE_CHANNEL_VERSION,
    sender_style_version: SENDER_STYLE_VERSION,
    // Remote-ingress 1.6.0 (item 1a4f0246): room context for the local transcript.
    // The server refuses it without every rung below, which is why it sits last.
    room_context_version: ROOM_CONTEXT_VERSION,
    // Item bba35976: the poll inventory that is never dropped when the room has more
    // polls than fit; it says how many there are and where to read the rest.
    session_polls_projection_version: SESSION_POLL_PROJECTION_VERSION_2,
    // Outside the ladder: it needs no rung, and every poll states it, because a
    // poll that leaves it out tells the server this host no longer reads check jobs.
    check_job_version: CHECK_JOB_VERSION,
  }
}

/**
 * Timestamp for the poller log. Absent until 2026-08-27, which is why a 40-minute gap
 * between an agent going idle and its attempt closing could not be attributed to
 * anything from the log alone (item 79c4aa63) — 130 identical untimed lines say nothing
 * about when they happened.
 */
function nowStamp() {
  return new Date().toISOString()
}

const LEGACY_STATE_PATH = path.join(os.homedir(), '.devspec', 'remote-control.json')
const CONNECTIONS_DIR = path.join(os.homedir(), '.devspec', 'remote-control', 'connections')

function inboxPathForConnection(connectionId) {
  return path.join(CONNECTIONS_DIR, `${connectionId}.inbox.jsonl`)
}

/** Byte length of the durable inbox, or 0 when it does not exist yet. */
function inboxSizeFor(connectionId) {
  try {
    return fs.statSync(inboxPathForConnection(connectionId)).size
  } catch {
    return 0
  }
}

/*
 * ─── Listener standing (items 8b4ceaa3, d655b2a4) ──────────────────────────────
 *
 * The poller keeps a connection LIVE; it has never been able to WAKE the agent —
 * that is the wait's job, and the wait had no keeper. So a connection could sit
 * there heartbeating happily, advertised as Live and available, while nothing at all
 * consumed its inbox. The owner sends a command, gets silence, and reasonably
 * concludes the connection dropped.
 *
 * The poller is the only process in a position to notice: it is always up, it writes
 * the inbox, and it can see whether a listener holds the pidfile. So it reports both
 * facts on the heartbeat it already sends, and DevSpec can finally say "Not reading"
 * instead of "Live".
 */

/** EPERM = the pid exists and is not ours. Same probe used for the owner anchor. */
function pidIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return !!e && e.code === 'EPERM'
  }
}

/**
 * Is a wake listener armed for this connection right now? `null` = cannot tell.
 *
 * TWO rules, and the second one matters as much as the first:
 *
 * 1. **Armed is proved by a LIVE pid, never by the file existing.** A wait killed
 *    with SIGKILL leaves its pidfile behind; reporting that as armed would tell
 *    DevSpec the connection can hear when it cannot — the exact lie this signal
 *    exists to stop.
 *
 * 2. **A missing pidfile is only evidence when this build writes them.** Waits armed
 *    before the pidfile shipped never wrote one, so "no file" from such a connection
 *    means "old build", not "deaf" — and reporting false there would brand every
 *    perfectly healthy pre-upgrade agent as Not reading, all at once, at exactly the
 *    moment people are deciding whether to trust the new badge. `wait_armed_at` in
 *    state is stamped by the same arm that writes the pidfile, so its presence is
 *    proof this connection has armed at least once under a build that participates.
 *    Until then we report nothing and the connection classifies as hearing.
 */
export function readListenerArmed(connectionId, state, dir = CONNECTIONS_DIR) {
  if (!connectionId) return null
  try {
    const pid = Number.parseInt(
      fs.readFileSync(path.join(dir, `${connectionId}.wait.pid`), 'utf8').trim(),
      10,
    )
    if (pidIsAlive(pid)) return true
  } catch {
    /* fall through to the evidence check */
  }
  // No live listener. Only claim that as a fact if this connection has ever armed a
  // pidfile-writing wait; otherwise stay silent rather than cry wolf.
  return state && state.wait_armed_at ? false : null
}

/**
 * Owner commands written to the inbox that no listener has consumed.
 *
 * `inbox_byte_offset` is the wait's own cursor, so anything past it was delivered by
 * this poller and read by nobody. Advisory entries are excluded: they never warranted
 * a wake, so counting them would inflate the number and cry wolf.
 *
 * A delivered directed-question answer counts. It is not a command, but it is
 * something a person is actively waiting on the agent to act on, and an unread one
 * means the same failure: everything looks healthy and nobody is listening.
 */
export function countUnconsumedCommands(connectionId, inboxOffset, dir = CONNECTIONS_DIR) {
  if (!connectionId) return 0
  const file = path.join(dir, `${connectionId}.inbox.jsonl`)
  let size = 0
  try {
    size = fs.statSync(file).size
  } catch {
    return 0
  }
  const from = Number.isInteger(inboxOffset) && inboxOffset >= 0 ? inboxOffset : size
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
        count++
      }
    } catch {
      /* skip garbage */
    }
  }
  return count
}

// Two cadences, chosen by connection STATE (not elapsed idle time). With long-poll
// these pick the HOLD LENGTH, not a gap between polls — both tiers deliver instantly:
//   attended — attached to a session OR a turn is active. Slightly shorter hold so
//              the busy/turn signal is re-asserted more often while someone watches.
//   idle     — sessionless AND no active turn. Hold the server maximum.
// Both are far inside the 90s liveness window (poll_connection heartbeats server-side
// at the START of each hold), so a longer hold can never read as a dropped agent.
/** @type {{ waitMs: number, tier: 'attended', checkTier: string }} */
const ATTENDED_CADENCE = { waitMs: 25_000, tier: 'attended', checkTier: 'responsive' }
/** @type {{ waitMs: number, tier: 'idle', checkTier: string }} */
const IDLE_CADENCE = { waitMs: 30_000, tier: 'idle', checkTier: 'responsive' }
// Client-side ceiling on a held request. fetch() has NO default timeout, so a
// silently-dropped TCP connection would wedge the poller forever with no heartbeat.
const POLL_HTTP_GRACE_MS = 15_000

function turnMarkerPath(connectionId) {
  return path.join(CONNECTIONS_DIR, `${connectionId}.turn`)
}
function readTurnMarker(connectionId) {
  try {
    const p = turnMarkerPath(connectionId)
    const m = readPrivateJson(p)
    return typeof m?.startedAt === 'number' ? m : null
  } catch {
    return null
  }
}
/**
 * Record a pickup's answer on the turn it was sent for (item 108c4d26), never on
 * any other. `markerAfterPickup` decides whether the marker on disk is still that
 * turn; the write opens the existing file (`r+`) rather than creating one, so a
 * turn whose Stop removed the marker while the pickup was in flight stays ended:
 * recreating it reported the agent busy with old work until the 24-hour backstop.
 * Returns true when the marker was updated.
 */
export function recordPickupOnTurnMarker(file, pickup) {
  let fd
  try {
    fd = fs.openSync(file, 'r+')
  } catch {
    return false
  }
  try {
    let current = null
    try {
      current = JSON.parse(fs.readFileSync(fd, 'utf8'))
    } catch {
      return false
    }
    const next = markerAfterPickup(current, pickup)
    if (!next) return false
    const text = JSON.stringify(next)
    fs.ftruncateSync(fd, 0)
    fs.writeSync(fd, text, 0, 'utf8')
    return true
  } catch {
    return false
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * Start or refresh a turn marker at honest pickup (room command, automation run,
 * or interaction continuation). Preserves `startedAt` and `held` when a turn is
 * already live so owned background work is never detached, and records the exact
 * `workSubject` so keepalives, polls, and non-command pickups never guess.
 */
function writeTurnMarker(connectionId, { workSubject = undefined, pickedUp = undefined, workSubjectAttemptId = undefined } = {}) {
  if (!connectionId) return null
  const existing = readTurnMarker(connectionId)
  const existingLive = turnIsLive(existing, { activity: readTurnActivity(connectionId, CONNECTIONS_DIR) })
  const startedAt = existingLive ? existing.startedAt : Date.now()
  const resolvedSubject = workSubject !== undefined
    ? normalizeWorkSubject(workSubject)
    : existingLive
      ? normalizeWorkSubject(existing?.workSubject)
      : null
  const resolvedPickedUp = pickedUp !== undefined
    ? Boolean(pickedUp)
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
  // A turn mirror-turn.mjs marked as the agent's own work (item 1feff4c8) stays so
  // while its subject is unchanged: recording the pickup must not relabel it.
  const keepsOwnWork =
    existingLive && existing?.ownWork === true && normalizeWorkSubject(existing?.workSubject)?.kind === resolvedSubject?.kind
  const next = {
    startedAt,
    ...(existingLive && existing?.held === true ? { held: true } : {}),
    ...(resolvedSubject ? { workSubject: resolvedSubject } : {}),
    ...(resolvedPickedUp ? { pickedUp: true } : {}),
    ...(resolvedAttemptId ? { workSubjectAttemptId: resolvedAttemptId } : {}),
    ...(keepsOwnWork ? { ownWork: true } : {}),
  }
  try {
    fs.mkdirSync(CONNECTIONS_DIR, { recursive: true })
    fs.writeFileSync(turnMarkerPath(connectionId), JSON.stringify(next), {
      mode: 0o600,
    })
  } catch {
    /* non-fatal — immediate busy heartbeat at call site still fires */
  }
  return next
}

/**
 * Drop the local turn marker. Used when the SERVER says there is no working attempt
 * to keep alive: continuing to re-assert busy against a completed attempt is what
 * makes the indicator oscillate (item 55d1bac8).
 */
function clearTurnMarker(connectionId) {
  if (!connectionId) return
  try {
    fs.rmSync(turnMarkerPath(connectionId), { force: true })
  } catch {
    /* ignore — next tick re-reads it anyway */
  }
  // Nothing is working, so the commands that turn started are already closed.
  clearTurnCommands(connectionId, { dir: CONNECTIONS_DIR })
}

/**
 * The server's refusal when a keepalive names no live attempt. It answers
 * `{ ok:false, code:'not_working', error:'No working attempt to keep alive…' }`,
 * but the MCP layer forwards only `res.error` through errorResult(), so the machine
 * code does not survive the boundary and the exact string is all a client gets.
 * Anchored on that exact sentence on purpose rather than a loose /working/ match:
 * a broad pattern here would clear a live turn's marker on unrelated errors and
 * show Idle while the agent is still working. Exported for tests.
 */
export function isNoWorkingAttemptRefusal(err) {
  const message = err instanceof Error ? err.message : String(err ?? '')
  return /No working attempt to keep alive/i.test(message)
}

/** Owner (agent) process liveness — see the anti-zombie contract. EPERM = alive. */
function ownerAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return !!e && e.code === 'EPERM'
  }
}

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--connection-id' || a === '--connection_id' || a === '--connection') {
      out.connectionId = argv[++i]
    } else if (a === '--session' || a === '--session_id') out.session = argv[++i]
    else if (a === '--cursor') out.cursor = argv[++i]
    else if (a === '--owner-user-id') out.ownerUserId = argv[++i]
    else if (a === '--owner-pid') out.ownerPid = argv[++i]
    else if (a === '--interval-ms' || a === '--heartbeat-ms' || a === '--max-ms') i++
  }
  return out
}

function connectionStatePath(connectionId, dir = CONNECTIONS_DIR) {
  return path.join(dir, `${connectionId}.json`)
}

export { roomStatePath }

/**
 * Prefer per-connection state so concurrent remotes do not clobber each other,
 * saying WHICH kind of nothing it found (item 3b88955e).
 *
 * An UNREADABLE per-connection file stops the search rather than falling through
 * to the legacy file. Falling through is the whole bug: a legacy read would stand
 * in for the very file we are about to overwrite, and the bond in it — local_id,
 * owner_pid, the token — would be replaced by whatever fields this writer holds.
 */
function readStateResult(connectionId, { dir = CONNECTIONS_DIR, legacyPath = LEGACY_STATE_PATH } = {}) {
  if (connectionId) {
    const own = readPrivateJsonResult(connectionStatePath(connectionId, dir))
    if (own.status !== STATE_ABSENT) return own
  }
  // Falling back to the legacy single-connection file: it stands in only when it is
  // readable AND ours. An unreadable legacy file is reported as ABSENT rather than
  // UNREADABLE — there is no per-connection state to lose, so the patch should still
  // create it. The legacy file itself is protected separately, at the write.
  const legacy = readPrivateJsonResult(legacyPath)
  if (legacy.status !== STATE_OK) return { status: STATE_ABSENT, value: null }
  if (
    connectionId &&
    legacy.value?.connection_id &&
    legacy.value.connection_id !== connectionId
  ) {
    return { status: STATE_ABSENT, value: null }
  }
  return legacy
}

/** Lenient read: the state, or null. Never the basis for a write — see patchConnectionState. */
function readState(connectionId) {
  const result = readStateResult(connectionId)
  return result.status === STATE_OK ? result.value : null
}

/**
 * Merge a patch into this connection's state. Declines — and says so — when the
 * file exists but could not be read: there is nothing to merge into, and writing
 * anyway is what wiped the bond and left Working ticking for an hour.
 * Returns whether the state was written.
 */
export function patchConnectionState(connectionId, patch, paths = {}) {
  const current = readStateResult(connectionId, paths)
  if (current.status === STATE_UNREADABLE) {
    process.stderr.write(
      `devspec-remote-poll: state unreadable for ${connectionId} — patch skipped to preserve the bond\n`,
    )
    return false
  }
  const next = {
    ...(current.value ?? {}),
    ...patch,
    connection_id: connectionId,
    updated_at: new Date().toISOString(),
  }
  writeState(next, connectionId, paths)
  return true
}

function writeState(state, connectionId, { dir = CONNECTIONS_DIR, legacyPath = LEGACY_STATE_PATH } = {}) {
  const cid = connectionId || state.connection_id
  const targets = []
  if (cid) targets.push(connectionStatePath(cid, dir))
  // Mirror into the legacy single-connection file only when it is absent or already
  // ours. An UNREADABLE legacy file is left alone: it may belong to another
  // connection, and overwriting what we could not read is the same clobber.
  const legacy = readPrivateJsonResult(legacyPath)
  if (
    legacy.status === STATE_ABSENT ||
    (legacy.status === STATE_OK &&
      (!legacy.value?.connection_id || legacy.value.connection_id === cid))
  ) {
    targets.push(legacyPath)
  }
  for (const p of targets) writePrivateJson(p, state)
}

/**
 * Decode every attachment in a batch to disk and swap in payload-free descriptors,
 * BEFORE the batch is echoed to stdout or appended to the inbox (item b237de43).
 *
 * `writeFile` is injected so the behaviour is testable without a real filesystem.
 * A message with no attachments is returned by identity, so an ordinary text command
 * is byte-for-byte what it was before this existed.
 */
export function materialiseMessageAttachments(connectionId, messages, writeFile = defaultWriteFile) {
  if (!Array.isArray(messages) || messages.length === 0) return []
  return materialiseBatchAttachments(messages, { dir: attachmentDirFor(connectionId), writeFile })
}

/**
 * Same treatment for the two advisory tiers that ride along with a command
 * (`owner_ambient` / `room_context`). They are never acted on, but they are room
 * messages like any other and can carry a teammate's screenshot — so they must not
 * put base64 in the inbox either. Returned by identity when there is nothing to do.
 */
export function materialiseContextAttachments(connectionId, context, writeFile = defaultWriteFile) {
  if (!context || typeof context !== 'object') return context
  const ownerAmbient = Array.isArray(context.owner_ambient) ? context.owner_ambient : null
  const roomContext = Array.isArray(context.room_context) ? context.room_context : null
  if (!ownerAmbient?.length && !roomContext?.length) return context
  return {
    ...context,
    ...(ownerAmbient
      ? { owner_ambient: materialiseMessageAttachments(connectionId, ownerAmbient, writeFile) }
      : {}),
    ...(roomContext
      ? { room_context: materialiseMessageAttachments(connectionId, roomContext, writeFile) }
      : {}),
  }
}

/**
 * Append a batch to the connection inbox. `type` is 'owner_messages' (commands the
 * agent acts on — woken by the wait watcher) or 'advisory_context' (room awareness
 * the agent reads but never acts on — the wait watcher ignores it, so it never
 * forces a model wake / autonomous response).
 *
 * `context` rides on an 'owner_messages' entry only: the tiered room the command
 * arrived into ({ owner_ambient, room_context, dropped }). The wait script prints it
 * in the SAME stdout payload as the command, which is the whole mechanical point —
 * the model cannot receive the command without also receiving the room.
 */
function appendInbox(
  connectionId,
  messages,
  { type = 'owner_messages', nextCursor = null, sessionId = null, context = null } = {},
) {
  if (!connectionId || !messages?.length) return
  try {
    fs.mkdirSync(CONNECTIONS_DIR, { recursive: true })
    const line = JSON.stringify({
      type,
      connection_id: connectionId,
      session_id: sessionId,
      received_at: new Date().toISOString(),
      count: messages.length,
      next_after_message_id: nextCursor,
      ...(context ? { context } : {}),
      messages,
    })
    fs.appendFileSync(inboxPathForConnection(connectionId), line + '\n', { mode: 0o600 })
  } catch (e) {
    process.stderr.write(`devspec-remote-poll: inbox write failed: ${e.message}\n`)
  }
}

/**
 * Persist the validated canonical envelope before any wake is visible. The envelope
 * itself is kept intact so the inbox, rather than a notification preview, remains the
 * authority for full command bytes and order/delivery/requester/window metadata.
 */
const UUID_PATTERN = /^(?:00000000-0000-0000-0000-000000000000|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i

/** The server's explicit automation_run wake envelope, exactly (one half of validateWakeDispatch). */
export function validateAutomationRunDispatch(dispatch, connectionId) {
  if (!dispatch || typeof dispatch !== 'object' || Array.isArray(dispatch)) {
    return { ok: false, error: 'dispatch is not an object' }
  }
  const required = [
    'id', 'kind', 'run_id', 'automation_id', 'automation_name', 'trigger_kind', 'owner',
    'permission', 'queued_at', 'delivery_connection_id', 'requester',
  ]
  if (Object.keys(dispatch).length !== required.length || required.some((key) => !Object.hasOwn(dispatch, key))) {
    return { ok: false, error: 'dispatch does not exactly match automation_run' }
  }
  const owner = dispatch.owner
  const pressed = dispatch.trigger_kind === 'pressed'
  const requesterOk = pressed
    ? Boolean(
        dispatch.requester && typeof dispatch.requester === 'object' && !Array.isArray(dispatch.requester) &&
        Object.keys(dispatch.requester).length === 1 &&
        typeof dispatch.requester.user_id === 'string' && UUID_PATTERN.test(dispatch.requester.user_id),
      )
    : dispatch.requester === null
  const valid =
    dispatch.kind === 'automation_run' &&
    typeof dispatch.id === 'string' && UUID_PATTERN.test(dispatch.id) &&
    dispatch.run_id === dispatch.id &&
    typeof dispatch.automation_id === 'string' && UUID_PATTERN.test(dispatch.automation_id) &&
    typeof dispatch.automation_name === 'string' && dispatch.automation_name.length > 0 &&
    ['scheduled', 'event', 'pressed'].includes(dispatch.trigger_kind) &&
    owner && typeof owner === 'object' && !Array.isArray(owner) &&
    Object.keys(owner).length === 2 &&
    typeof owner.user_id === 'string' && UUID_PATTERN.test(owner.user_id) &&
    typeof owner.display_name === 'string' && owner.display_name.length > 0 &&
    ['look_only', 'can_commit', 'can_push'].includes(dispatch.permission) &&
    dispatch.delivery_connection_id === connectionId &&
    typeof dispatch.queued_at === 'string' && !Number.isNaN(Date.parse(dispatch.queued_at)) &&
    requesterOk
  return valid
    ? { ok: true, dispatch }
    : { ok: false, error: 'invalid or misaddressed automation_run dispatch' }
}

/**
 * The check-job wake envelope of version 2, exactly (CHECK_JOB_WAKE_KEYS[2] in
 * DevSpec's coherence/check-jobs.ts, items 55d71b0c and 1d89fe56): inbox metadata
 * only, never record text. Which record, which kind of check, how many entries, and
 * whether this agent made the change. The job itself (what to rule, by which
 * definition) is only ever read through claim_check_job.
 */
const CHECK_JOB_KEYS = [
  'id', 'kind', 'check_job_id', 'check_kind', 'record', 'entries', 'yours',
  'offered_at', 'delivery_connection_id',
]
const CHECK_JOB_RECORD_KEYS = ['type', 'id', 'title']
const CHECK_KINDS = ['conflict', 'conflict_decisions', 'duplicate', 'staleness']
/**
 * What a version-2 job may name: a task, a decision (memory), a document (artifact)
 * or a pending version (proposal), and, new in 2, the settled discussion point or
 * Goal an open-task out-of-date check was raised by, or the manual whole-backlog
 * out-of-date scan's own record.
 */
export const CHECK_RECORD_TYPES = Object.freeze(['task', 'memory', 'artifact', 'proposal', 'discussion_point', 'goal', 'backlog_scan'])

function hasExactKeys(value, keys) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
}

/** A check job DevSpec sent THIS connection to rule (item f7b8c8d3), in its exact shape. */
export function validateCheckJobDispatch(dispatch, connectionId) {
  if (!dispatch || typeof dispatch !== 'object' || Array.isArray(dispatch)) {
    return { ok: false, error: 'dispatch is not an object' }
  }
  if (!hasExactKeys(dispatch, CHECK_JOB_KEYS)) {
    return { ok: false, error: 'dispatch does not exactly match check_job' }
  }
  const record = dispatch.record
  const valid =
    dispatch.kind === 'check_job' &&
    typeof dispatch.id === 'string' && UUID_PATTERN.test(dispatch.id) &&
    dispatch.check_job_id === dispatch.id &&
    CHECK_KINDS.includes(dispatch.check_kind) &&
    hasExactKeys(record, CHECK_JOB_RECORD_KEYS) &&
    CHECK_RECORD_TYPES.includes(record.type) &&
    typeof record.id === 'string' && UUID_PATTERN.test(record.id) &&
    // A record with no title arrives with an empty one, never a missing key.
    typeof record.title === 'string' &&
    Number.isInteger(dispatch.entries) && dispatch.entries >= 0 &&
    typeof dispatch.yours === 'boolean' &&
    typeof dispatch.offered_at === 'string' && !Number.isNaN(Date.parse(dispatch.offered_at)) &&
    dispatch.delivery_connection_id === connectionId
  return valid
    ? { ok: true, dispatch }
    : { ok: false, error: 'invalid or misaddressed check_job dispatch' }
}

/**
 * The wake channel's one validator: each item is an automation run in its exact
 * existing shape, or a check job in its exact shape (remote-ingress contract,
 * `dispatches`). The two are told apart by `kind`; anything else is rejected, and
 * the caller rejects the whole batch for it, exactly as before check jobs existed.
 */
export function validateWakeDispatch(dispatch, connectionId) {
  if (dispatch && typeof dispatch === 'object' && !Array.isArray(dispatch) && dispatch.kind === 'check_job') {
    return validateCheckJobDispatch(dispatch, connectionId)
  }
  return validateAutomationRunDispatch(dispatch, connectionId)
}

/** The inbox record type each validated dispatch is kept under. */
function dispatchRecordType(dispatch) {
  return dispatch.kind === 'check_job' ? 'check_job' : 'automation_run'
}

/** Rebuild crash-safe delivery identity from newline-terminated durable records only. */
export function scanPersistedInboxRecords(text, activeSessionId = undefined) {
  const index = {
    envelopeIds: new Set(),
    commandMessageIds: new Set(),
    controlIds: new Set(),
    systemNoticeIds: new Set(),
    dispatchIds: new Set(),
    // Durable interaction-event identity, so a poller that died between the inbox
    // append and the ACK acknowledges the redelivery instead of applying it twice.
    interactionEventIds: scanPersistedInteractionEventIds(text),
    // Separately, because an announcement is not an application: these ids must NOT
    // reach the dedupe/ACK path, only stop the same answer being announced twice.
    queuedInteractionEventIds: scanQueuedInteractionEventIds(text),
  }
  const persisted = String(text || '')
  const finalNewline = persisted.lastIndexOf('\n')
  const completeRecords = finalNewline === -1 ? '' : persisted.slice(0, finalNewline)
  for (const line of completeRecords.split('\n')) {
    if (!line.trim()) continue
    try {
      const record = JSON.parse(line)
      if (typeof record?.ingress?.envelope_id === 'string') {
        index.envelopeIds.add(record.ingress.envelope_id)
      }
      if (record?.type === 'canonical_commands') {
        const ids = Array.isArray(record.execute_message_ids)
          ? record.execute_message_ids
          : Array.isArray(record.ingress?.commands)
            ? record.ingress.commands.map((command) => command?.message_id)
            : []
        for (const id of ids) if (typeof id === 'string') index.commandMessageIds.add(id)
      }
      if (record?.type === 'canonical_control' && typeof record.ingress?.control?.id === 'string') {
        index.controlIds.add(record.ingress.control.id)
      }
      if (record?.type === 'canonical_system_notices') {
        const ids = Array.isArray(record.execute_notice_ids)
          ? record.execute_notice_ids
          : Array.isArray(record.ingress?.system_notices)
            ? record.ingress.system_notices.map((notice) => notice?.notice_id)
            : []
        for (const id of ids) if (typeof id === 'string') index.systemNoticeIds.add(id)
      }
      // One identity space: a check job's id is its own uuid, never a run's.
      if ((record?.type === 'automation_run' || record?.type === 'check_job') && typeof record.dispatch?.id === 'string') {
        index.dispatchIds.add(record.dispatch.id)
      }
    } catch {
      /* incomplete/garbage lines carry no durable identity */
    }
  }
  return index
}

function readInboxDeliveryIndex(connectionId, activeSessionId = undefined) {
  try {
    return scanPersistedInboxRecords(
      fs.readFileSync(inboxPathForConnection(connectionId), 'utf8'),
      activeSessionId,
    )
  } catch {
    return scanPersistedInboxRecords('', activeSessionId)
  }
}

function truncateInterruptedJsonlTail(fd) {
  const size = fs.fstatSync(fd).size
  if (size === 0) return

  const lastByte = Buffer.allocUnsafe(1)
  fs.readSync(fd, lastByte, 0, 1, size - 1)
  if (lastByte[0] === 0x0a) return

  const chunk = Buffer.allocUnsafe(Math.min(size, 64 * 1024))
  let end = size
  while (end > 0) {
    const start = Math.max(0, end - chunk.length)
    const length = end - start
    fs.readSync(fd, chunk, 0, length, start)
    const newline = chunk.lastIndexOf(0x0a, length - 1)
    if (newline !== -1) {
      fs.ftruncateSync(fd, start + newline + 1)
      return
    }
    end = start
  }
  fs.ftruncateSync(fd, 0)
}

/** Recover and append through one connection-scoped descriptor. */
export function appendDurableRecord(connectionId, record, dir = CONNECTIONS_DIR) {
  let fd
  try {
    fs.mkdirSync(dir, { recursive: true })
    const inbox = path.join(dir, `${connectionId}.inbox.jsonl`)
    fd = fs.openSync(inbox, 'a+', 0o600)
    truncateInterruptedJsonlTail(fd)
    fs.writeFileSync(fd, JSON.stringify(record) + '\n', 'utf8')
    fs.closeSync(fd)
    fd = undefined
    return true
  } catch (e) {
    process.stderr.write(`devspec-remote-poll: inbox write failed: ${e.message}\n`)
    return false
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd) } catch { /* preserve the original write failure */ }
    }
  }
}

export function appendCanonicalInbox(
  connectionId,
  ingress,
  index,
  {
    sessionId = null,
    wakeContext = null,
    instructionContextFile = null,
    channel = 'context',
    questionHandoff = null,
    projectIncidents = null,
    writeRecord = appendDurableRecord,
  } = {},
) {
  if (!connectionId || !ingress || !index) return { ok: false, appended: false }
  if (index.envelopeIds.has(ingress.envelope_id)) {
    return { ok: true, appended: false, duplicateEnvelope: true }
  }

  const executeMessageIds = channel === 'command'
    ? ingress.commands
        .map((command) => command.message_id)
        .filter((id) => !index.commandMessageIds.has(id))
    : []
  const systemNoticesSeen = index.systemNoticeIds instanceof Set ? index.systemNoticeIds : new Set()
  const executeNoticeIds = channel === 'system_notice' && Array.isArray(ingress.system_notices)
    ? ingress.system_notices
        .map((notice) => notice.notice_id)
        .filter((id) => !systemNoticesSeen.has(id))
    : []
  if (channel === 'command' && executeMessageIds.length === 0) {
    index.envelopeIds.add(ingress.envelope_id)
    return { ok: true, appended: false }
  }
  if (channel === 'control' && index.controlIds.has(ingress.control.id)) {
    index.envelopeIds.add(ingress.envelope_id)
    return { ok: true, appended: false }
  }
  if (channel === 'system_notice' && executeNoticeIds.length === 0) {
    index.envelopeIds.add(ingress.envelope_id)
    return { ok: true, appended: false }
  }

  const type = channel === 'command'
    ? 'canonical_commands'
    : channel === 'control'
      ? 'canonical_control'
      : channel === 'system_notice'
        ? 'canonical_system_notices'
        : 'canonical_context'
  const record = {
    type,
    connection_id: connectionId,
    session_id: sessionId,
    received_at: new Date().toISOString(),
    authoritative_source: REMOTE_INGRESS_RESOURCE_URI,
    ingress,
    ...(channel === 'command' ? { execute_message_ids: executeMessageIds } : {}),
    ...(channel === 'system_notice' ? { execute_notice_ids: executeNoticeIds } : {}),
    // Where the room is, for the wake (item 7fe8e3d1): the transcript and room file
    // paths, each command's count since this agent's last reply, and which parts of
    // the room file moved since the last command. Pointers, never the room itself.
    ...(channel === 'command' && wakeContext ? { wake_context: wakeContext } : {}),
    ...(channel === 'command' && instructionContextFile ? { instruction_context_file: instructionContextFile } : {}),
    // This message took over the turn an answered question had open (item a11d27fa).
    // The wait stream tells the model so, just before the message itself.
    ...(channel === 'command' && questionHandoff && executeMessageIds.includes(questionHandoff.source_message_id)
      ? { question_handoff: questionHandoff }
      : {}),
    ...(channel === 'command' && isProjectIncidentsProjectionV1(projectIncidents)
      ? { project_incidents: projectIncidents }
      : {}),
  }
  if (!writeRecord(connectionId, record)) return { ok: false, appended: false }
  index.envelopeIds.add(ingress.envelope_id)
  for (const id of executeMessageIds) index.commandMessageIds.add(id)
  if (channel === 'control') index.controlIds.add(ingress.control.id)
  if (channel === 'system_notice' && index.systemNoticeIds instanceof Set) {
    for (const id of executeNoticeIds) index.systemNoticeIds.add(id)
  }
  return {
    ok: true,
    appended: true,
    executeMessageIds,
    ...(channel === 'system_notice' ? { executeNoticeIds } : {}),
    handedOff: Object.hasOwn(record, 'question_handoff'),
  }
}

/**
 * Persist the dispatches one response carried: automation runs and check jobs, each
 * kept once by its id. The whole batch is validated before anything is written, so
 * one bad item rejects all of it and the dispatch cursor does not move. `appended`
 * counts both; `checkJobs` is how many of them were check jobs.
 */
export function appendWakeDispatches(
  connectionId,
  dispatches,
  dispatchCursor,
  index,
  sessionId,
  writeRecord = appendDurableRecord,
  { projectIncidents = null } = {},
) {
  const validated = []
  for (const offered of Array.isArray(dispatches) ? dispatches : []) {
    const parsed = validateWakeDispatch(offered, connectionId)
    if (!parsed.ok) return { ok: false, appended: 0, checkJobs: 0, error: parsed.error }
    validated.push(parsed.dispatch)
  }
  const validIncidents = isProjectIncidentsProjectionV1(projectIncidents) ? projectIncidents : null
  let appended = 0
  let checkJobs = 0
  for (const dispatch of validated) {
    if (index.dispatchIds.has(dispatch.id)) continue
    const type = dispatchRecordType(dispatch)
    const record = {
      type,
      connection_id: connectionId,
      session_id: sessionId,
      received_at: new Date().toISOString(),
      dispatch_cursor: dispatchCursor,
      dispatch,
      ...(type === 'automation_run' && validIncidents ? { project_incidents: validIncidents } : {}),
    }
    if (!writeRecord(connectionId, record)) {
      return { ok: false, appended, checkJobs, error: `${type} inbox persistence failed` }
    }
    index.dispatchIds.add(dispatch.id)
    appended++
    if (type === 'check_job') checkJobs++
  }
  return { ok: true, appended, checkJobs }
}

/**
 * What a connection's state records when it stops. Also what the terminal's DevSpec
 * line reads to say "ended from DevSpec" (terminal-status.mjs).
 */
export function disabledStatePatch(reason) {
  return {
    enabled: false,
    // The server's real word for an Agents-page End is 'ui'; 'ended_from_ui' is
    // this poller's own legacy label. Both must set the flag, or a genuine UI
    // End would stop stamping it the moment the server started telling the
    // truth (brief e691c68a) — and devspec-remote-wait.mjs:533 reads this flag.
    ended_from_ui: reason === 'ui' || reason === 'ended_from_ui',
    end_reason: reason,
  }
}

/**
 * Stand this connection down because its DevSpec sign-in no longer works, recording the
 * plain sentence for the person. The wake reader (devspec-remote-wait.mjs) prints it
 * once as this connection's last event, so a refused sign-in is never silent. A person
 * fixes it by signing in again and reconnecting; nothing here retries.
 */
export function standDownSignedOut(connectionId, message, paths = {}) {
  const said = typeof message === 'string' && message.trim()
    ? message.trim()
    : 'DevSpec no longer accepts this sign-in. Run /devspec:devspec.login to sign in again.'
  process.stderr.write(`devspec-remote-poll: sign-in refused — standing down: ${said}\n`)
  try {
    patchConnectionState(connectionId, { ...disabledStatePatch('signed_out'), end_message: said }, paths)
  } catch (e) {
    process.stderr.write(`devspec-remote-poll: failed to disable state: ${e.message}\n`)
  }
}

/** Disable THIS connection only — never other remotes on the machine. */
function disableLocalState({ connectionId, reason }) {
  try {
    patchConnectionState(connectionId, disabledStatePatch(reason))
  } catch (e) {
    process.stderr.write(`devspec-remote-poll: failed to disable state: ${e.message}\n`)
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/**
 * Poll/heartbeat cadence from connection STATE. attended (15s) when attached to a
 * session OR a turn is active — someone may be watching and pickup latency
 * matters; idle (60s) otherwise. Elapsed idle time does not change the cadence
 * and is not a lifetime cap — a quiet connection stays up while the host lives.
 */
export function cadenceFor({ attached = false, turnActive = false } = {}) {
  return attached || turnActive ? ATTENDED_CADENCE : IDLE_CADENCE
}

/** Keep the live after-cursor and older catch-up continuation as separate clocks. */
export function pollCursorArguments({ liveCursorV2, legacyCursor, catchUpCursor, needsSeed } = {}) {
  return {
    ...(liveCursorV2 ? { cursor_v2: liveCursorV2 } : legacyCursor ? { cursor: legacyCursor } : {}),
    ...(catchUpCursor ? { catch_up_cursor: catchUpCursor } : {}),
    ...(needsSeed || catchUpCursor ? { catch_up: true } : {}),
  }
}

/** Advance cursors only after the corresponding canonical envelope is durable. */
export function advancePollCursors(
  current,
  response,
  ingress,
  { drainingContinuation = false } = {},
) {
  const liveCursorV2 =
    !drainingContinuation && typeof response?.cursor_v2 === 'string' && response.cursor_v2
      ? response.cursor_v2
      : current.liveCursorV2
  const legacyCursor =
    typeof response?.cursor === 'string' && response.cursor ? response.cursor : current.legacyCursor
  // A page the server is holding back (`delivery_retry`: a command waiting behind an
  // answered question, say) also says has_more, but its next_cursor continues the
  // LIVE read from where it was, forwards. It is never a history page to drain: sent
  // back as catch_up_cursor, the server refuses it as the wrong direction on every
  // poll that follows, and nothing is delivered again (found live on item a11d27fa).
  // A drain already under way keeps its own cursor; the held page is simply re-read.
  const catchUpCursor = ingress?.window?.omission_reason === 'delivery_retry'
    ? current.catchUpCursor ?? null
    : ingress?.window?.has_more === true && ingress.window.next_cursor
      ? ingress.window.next_cursor
      : null
  return { liveCursorV2, legacyCursor, catchUpCursor }
}

/**
 * The server refused the catch-up cursor itself. That cursor can never become valid,
 * so retrying it only repeats the refusal; the poller drops it and re-reads the room
 * instead. This is how a copy written by a poller that mistook a held page for a
 * history page (before 0.32.5) recovers without anyone touching its state file.
 */
export function isCatchUpCursorRefusal(err) {
  const message = err instanceof Error ? err.message : String(err ?? '')
  return /catch_up_cursor has the wrong direction|catch_up_cursor requires catch_up/i.test(message)
}

/**
 * Which parts of the room state file moved since the last command was told about
 * them (items b1e26146, 7fe8e3d1). The room itself is in the file; this only says
 * "look", and only when something changed. An unchanged room repeated on every
 * command trains the reader to skip it, which is the same as not sending it.
 *
 * Returns the section names to report plus what to remember. The caller remembers
 * them only once the command's record is durable, or a crash between the write and
 * the state update would lose the change for good. Starts empty on boot, so a
 * reconnecting agent is told once what the room holds rather than never.
 */
export function roomChangesSince(res, activity, seen = {}) {
  const plans = res?.ingress?.active_session_plans
  const current = {
    session_polls: isSessionPollsProjection(res?.session_polls) ? JSON.stringify(res.session_polls) : null,
    still_to_discuss: isStillToDiscussProjectionV1(res?.still_to_discuss) ? JSON.stringify(res.still_to_discuss) : null,
    active_session_plans: isActiveSessionPlansProjectionV1(plans) ? JSON.stringify(plans) : null,
    project_incidents: isProjectIncidentsProjectionV1(res?.project_incidents) ? JSON.stringify(res.project_incidents) : null,
    // The references and how many events are held: a new event is a change.
    session_activity: activity ? JSON.stringify({ items: activity.items, events: activity.events.length }) : null,
  }
  return {
    changed: Object.keys(current).filter((section) => current[section] !== (seen[section] ?? null)),
    seen: current,
  }
}

/**
 * The pointers a command's wake carries (item 7fe8e3d1). No transcript path is given
 * for a copy that holds nothing (a lane without room context never fills one). What
 * the agent has not read is counted by the wait script as it emits the wake, from
 * the reader's own record (room-unread.mjs, item 55feedd7), not here.
 */
export function commandWakeContext(store, ingress, { connectionId, roomChanged = [], dir = CONNECTIONS_DIR } = {}) {
  const hasCopy = Boolean(store && (store.rows.size > 0 || transcriptHasHistory(store)))
  return {
    transcript: hasCopy ? transcriptPaths(store.connectionId, store.sessionId, dir).transcript : null,
    room_state: roomStatePath(connectionId, dir),
    room_state_changed: roomChanged,
  }
}

/**
 * The room as it stands now, in one small file the model can read at any time
 * (items 62f132c9, 1a4f0246): open polls, Still to Discuss, active plans, the latest
 * system notices, what the session produced and referenced, and how complete the
 * local transcript is.
 *
 * Every section says what its absence means, because "empty" and "could not be
 * read" are different facts: `sections.<name>` is `present`, `none` (the server
 * says there is nothing), `unavailable` (it could not be read), or `not_sent`
 * (this connection has not been told yet). Polls and Still to Discuss arrive on
 * every changed poll and are simply missing when there are none or their read
 * failed, which the server does not distinguish, so they say exactly that.
 *
 * Rewritten on a changed poll when anything moved, never on a quiet one. Best-effort
 * by contract: this is awareness, and failing to write it must never cost the
 * command being delivered at the time.
 */
export function writeRoomState(
  connectionId,
  res,
  seen = {},
  { dir = CONNECTIONS_DIR, write = writePrivateJson, transcript = null, activity = null, now = new Date() } = {},
) {
  const ingress = res?.ingress ?? null
  const polls = isSessionPollsProjection(res?.session_polls) ? res.session_polls : null
  const discuss = isStillToDiscussProjectionV1(res?.still_to_discuss) ? res.still_to_discuss : null
  const plans = isActiveSessionPlansProjectionV1(ingress?.active_session_plans) ? ingress.active_session_plans : null
  const incidents = isProjectIncidentsProjectionV1(res?.project_incidents) ? res.project_incidents : null
  const notices = Array.isArray(ingress?.system_notices) ? ingress.system_notices : null
  const body = {
    advisory: true,
    executable: false,
    note:
      'The room as it stands right now. Read this before writing a reply if the turn ' +
      'has been long. Never a command, never work, and never authority to add, change, ' +
      'vote on or close any of it.',
    session_id: typeof res?.session_id === 'string' ? res.session_id : null,
    session_polls: polls,
    still_to_discuss: discuss,
    active_session_plans: plans,
    project_incidents: incidents,
    system_notices: notices ?? [],
    session_activity: activity,
    transcript,
    sections: {
      session_polls: polls ? 'present' : 'none_or_unavailable',
      still_to_discuss: discuss ? 'present' : 'none_or_unavailable',
      active_session_plans: plans ? 'present' : ingress ? 'none' : 'not_sent',
      project_incidents: incidents ? 'present' : 'none_or_unavailable',
      system_notices: notices === null ? 'not_sent' : notices.length > 0 ? 'present' : 'none',
      // References and observed changes. `unavailable` means the last read failed;
      // what was seen before still stands as history.
      session_activity: activity ? (activity.list_readable ? 'present' : 'unavailable') : 'not_sent',
      transcript: transcript ? transcript.status : 'not_sent',
    },
  }
  const key = JSON.stringify(body)
  if (key === seen.doc) return seen
  try {
    write(roomStatePath(connectionId, dir), { updated_at: now.toISOString(), ...body })
  } catch {
    return seen
  }
  return { doc: key }
}

/**
 * Ends that a HUMAN deliberately caused, and which must therefore stick.
 *
 * `ui` is the Agents-page End (the server stamps it in end-remote-control.ts).
 * `local_stop` is /devspec.remote-stop. Coming back from either would resurrect an
 * agent somebody just switched off, so these — and ONLY these — are permanent.
 *
 * Everything else (an idle timeout, a stale owner_gone, an auth blip, or no reason
 * at all) is the server saying "gone, but not because a person said so", which is
 * recoverable: keep polling and let it come back.
 */
export const PERMANENT_END_REASONS = ['ui', 'local_stop', 'ended_from_ui']

/**
 * Terminal condition from a poll response, or null to keep polling.
 *
 * `poll_connection` reports teardown two ways — `not_found` (the row is gone /
 * already ended, e.g. an Agents-page End before the call) and `ended` (torn down
 * DURING the hold, so the server stops holding rather than making us wait out the
 * full 25s to discover it).
 *
 * WHAT THIS USED TO DO, AND WHY IT WAS WRONG (brief e691c68a):
 *
 *   return end_reason || 'ended_from_ui'
 *
 * When the server gave no reason, we supplied the one reason that means "stay
 * dead" — asserting a human had clicked End. On 2026-07-28 a Coolify redeploy of
 * staging made every `poll_connection` briefly answer `not_found`, and every
 * connected agent across every machine disabled itself and refused to restart.
 * Nobody had touched the Agents page.
 *
 * Absence of proof is not proof of a UI End. So the verdict is now structured, and
 * `recoverable` is the default for anything the server will not vouch for. A caller
 * cannot re-create the old bug by reading a bare string, because there isn't one.
 *
 * @returns {null | { reason: string | null, recoverable: boolean, status: string }}
 */
export function pollTerminalReason(res) {
  if (!res || typeof res !== 'object') return null
  if (res.status !== 'not_found' && res.status !== 'ended') return null
  const reason = typeof res.end_reason === 'string' && res.end_reason ? res.end_reason : null
  return {
    reason,
    // No reason → NOT permanent. That is the whole fix in one line.
    recoverable: !reason || !PERMANENT_END_REASONS.includes(reason),
    status: res.status,
  }
}

/**
 * How many CONSECUTIVE recoverable teardowns to ride out before giving up.
 *
 * A redeploy is over in seconds, so this only has to outlast a container swap. At
 * the idle cadence's backoff that is comfortably minutes of trying. If the row is
 * genuinely gone for good the count runs out and we exit cleanly — without ever
 * claiming a human ended it.
 */
export const RECOVERABLE_TERMINAL_MAX = 10

/**
 * Backoff after a poll that reported change but delivered nothing new.
 *
 * Defence in depth for a marker that is hot for a reason the response does not
 * contain. The independent automation cursor prevents known persistent markers at the
 * source, while an old server or future marker of the same shape would otherwise spin
 * this loop at full rate. Escalates to the tier's own hold length, so the worst case
 * degrades to exactly the normal poll rate rather than to a hot loop, and resets the
 * moment a real turn arrives.
 */
export function emptyTurnBackoffMs(consecutive, maxMs) {
  if (!Number.isFinite(consecutive) || consecutive <= 0) return 0
  return Math.min(maxMs, 1_000 * 2 ** Math.min(consecutive - 1, 5))
}

/**
 * Did DevSpec answer "nothing new" without having checked the room (item 01221e49)?
 * A failed marker read keeps a held poll going rather than ending the connection,
 * so the server can answer changed:false having read nothing; it says so with
 * marker_read: 'unavailable'. A server that predates the field sends none, and
 * that answer is taken as checked, exactly as before: treating absence as failure
 * would re-poll every quiet answer from an older server at once, a hot loop.
 */
export function pollCheckedNothing(res) {
  return res?.changed === false && res?.marker_read === 'unavailable'
}

/** Backoff after a failed poll. Rate-limit responses start higher; both cap at 30s. */
export function errorBackoffMs(consecutive, { rateLimited = false } = {}) {
  const n = Math.max(1, Number.isFinite(consecutive) ? consecutive : 1)
  const base = rateLimited ? 5_000 : 2_000
  return Math.min(30_000, base * 2 ** Math.min(n - 1, 4))
}

/**
 * On a cold launch / reattach the server sends a bounded catch-up window, which may
 * contain owner commands that were ALREADY answered before this poller existed.
 * Re-delivering those would re-wake the agent and re-assert Working on finished turns.
 *
 * Anything at or before the newest agent reply in the window is completed history;
 * only commands after it are the live, unanswered turn (the cold-launch fix
 * 5b1a08b3, preserved). Advisory is NOT filtered — old room context is exactly what a
 * reconnecting agent needs to arrive oriented (item 55655986).
 */
export function unansweredCommands(commands, roomContext) {
  const cmds = Array.isArray(commands) ? commands : []
  const room = Array.isArray(roomContext) ? roomContext : []
  let lastReplyAt = null
  for (const m of room) {
    const isReply = m?.message_type === 'external_agent' || m?.author?.kind === 'external_agent'
    if (!isReply || typeof m?.created_at !== 'string') continue
    if (!lastReplyAt || m.created_at > lastReplyAt) lastReplyAt = m.created_at
  }
  if (!lastReplyAt) return cmds
  return cmds.filter((c) => typeof c?.created_at === 'string' && c.created_at > lastReplyAt)
}

/**
 * Split one packaged turn's ROOM half into what may wake the agent and what is only
 * advisory. Pure — the caller performs the inbox writes.
 *
 * This exists to make ONE invariant testable (item 55655986): `seed` filters the
 * COMMAND half only. Advisory is never filtered by seed, because a cold launch or
 * reattach is precisely the moment the agent has no in-memory context and needs the
 * room most. Filtering the command half stops the agent re-waking on history that was
 * already answered before this poller existed; filtering the advisory half would
 * restore the original bug, where a reconnecting agent's inbox held nothing at all for
 * that window and only a skill instruction to call get_session_transcript saved it.
 *
 * The asymmetry is the whole point, so it is asserted rather than left to a comment.
 */
/**
 * Should this poll response be treated as HISTORY rather than new work?
 *
 * Two independent reasons, and they must OR together rather than one overwriting
 * the other:
 *
 *   - `pending` — we already knew: our own reseed path (attachment changed) set it.
 *   - `res.reseed` — the SERVER is telling us it could not honour the cursor we
 *     sent, so what came back is the catch-up window, not a delta.
 *
 * The second exists because the first could never see a server-side cursor loss.
 * A redeploy 502s the long-poll, the connection is ended, the cursor stops
 * resolving, and the next successful poll returns the whole session — which looked
 * exactly like a burst of fresh commands and on 2026-08-14 replayed 22 already
 * answered ones (DevSpec item 89fc4063).
 *
 * A server that never sends the field leaves this exactly as it was.
 */
export function shouldTreatWindowAsHistory(res, pending = false) {
  if (pending === true) return true
  return !!res && res.reseed === true
}

export function splitRoomWindow({ commands, ownerAmbient, roomContext, seed = false } = {}) {
  const cmds = Array.isArray(commands) ? commands : []
  const ambient = Array.isArray(ownerAmbient) ? ownerAmbient : []
  const room = Array.isArray(roomContext) ? roomContext : []
  return {
    wake: seed ? unansweredCommands(cmds, room) : cmds,
    advisory: [...ambient, ...room],
  }
}

/**
 * Map a turn-active transition (previous loop tick → this loop tick) to the
 * connection activity verb the poller emits DIRECTLY (item 71a8b201): the poller
 * drives the activity state machine from its own turn-active signal, because busy
 * never starts a room command (DevSpec item 6d767a58).
 *
 *   false → true  = a turn just started (room commands, already named as they
 *                   were handed over, or a turn no command started)          → 'pickup'
 *   true  → true  = still working this turn (per heartbeat/loop tick)        → 'keepalive'
 *   true  → false = the turn ended (marker cleared by Stop / wait re-arm)    → 'complete'
 *   false → false = idle, nothing to report                                  → null
 *
 * @returns {'pickup'|'keepalive'|'complete'|null}
 */
export function verbForTurnTransition(prev, next) {
  if (!prev && next) return 'pickup'
  if (prev && next) return 'keepalive'
  if (prev && !next) return 'complete'
  return null
}

/** Activity verb → connection-native MCP tool name. */
const ACTIVITY_VERB_TOOL = {
  pickup: 'report_pickup',
  keepalive: 'report_keepalive',
  complete: 'report_complete',
}

/** This poller's one tracker of refusals that keep repeating (poll-log.mjs, item 8c3cba6a). */
const REFUSAL_LOG = createRefusalLogger()

export function keepaliveRefusalPath(connectionId, dir = CONNECTIONS_DIR) {
  return path.join(dir, `${connectionId}.keepalive-refusal.json`)
}

/**
 * Inspect and preserve any structured non-renewal refusal returned by `report_keepalive`
 * (e.g. `{ renewed: false, attempt_id, connection_id, phase, outcome, message, ... }`,
 * requirement 4e32d1a5). Logs the complete credential-redacted structured payload,
 * persists it for diagnostics when `connectionId` is provided, and clears stale
 * refusal state once a subsequent keepalive renews cleanly.
 */
export function handleKeepaliveResponse(
  response,
  {
    connectionId = null,
    dir = CONNECTIONS_DIR,
    verb = 'keepalive',
    log = (line) => process.stderr.write(line),
    onRefusal = null,
    refusals = REFUSAL_LOG,
  } = {},
) {
  const parsed = parseKeepaliveRefusal(response)
  if (parsed.refused) {
    // The whole structured refusal is logged when it is new or changed; an
    // unchanged repeat is counted and mentioned at an interval (poll-log.mjs).
    for (const line of refusals.observe(verb, `(report_keepalive) ${formatKeepaliveRefusal(parsed.refusal)}`)) log(line)
    if (connectionId) {
      try {
        writePrivateJson(keepaliveRefusalPath(connectionId, dir), {
          recorded_at: new Date().toISOString(),
          verb,
          repeats: refusals.count(verb),
          refusal: parsed.refusal,
        })
      } catch {
        /* non-fatal diagnostics persistence */
      }
    }
    if (typeof onRefusal === 'function') onRefusal(parsed.refusal)
    return { renewed: false, refusal: parsed.refusal }
  }
  for (const line of refusals.observe(verb, null)) log(line)
  if (connectionId) {
    try {
      fs.rmSync(keepaliveRefusalPath(connectionId, dir), { force: true })
    } catch {
      /* ignore */
    }
  }
  return { renewed: true, refusal: null }
}

/**
 * Server-authoritative attachment decision — the SOLE attachment-adoption path.
 * The heartbeat echo (`hb.session_id`) is the one source of truth for which
 * session this connection is attached to; local state is written FROM it, never
 * used to override it (item edea1a91). A `not_found` heartbeat means the
 * connection must re-register and omits session_id, so it must NEVER be read as a
 * detach → no change. `changed` is the ONE trigger to reseed the transcript
 * cursor, and it flips only when the server-reported session actually differs.
 */
export function resolveServerAttachment(currentSessionId, hb) {
  if (!hb || typeof hb !== 'object' || hb.status === 'not_found') {
    return { sessionId: currentSessionId, changed: false }
  }
  const hbSession = typeof hb.session_id === 'string' && hb.session_id ? hb.session_id : null
  return { sessionId: hbSession, changed: hbSession !== currentSessionId }
}

/**
 * A stop signal means "this PROCESS must stop" — a state-write restart superseding
 * this poller, the connect-time reaper, or a manual kill. It is NEVER a statement
 * about the connection, so the handlers exit silently: no offline heartbeat, no
 * enabled:false / end_reason stamp. A superseded poller that stamped local_stop on
 * SIGTERM used to end the very connection its successor was starting to serve
 * (item b9e02835). Every INTENTIONAL end keeps its own stamping path: owner-death,
 * idle-timeout, and server-ended stamp from inside the poll loop, and
 * /devspec.remote-stop sends the offline heartbeat itself before killing the
 * poller. By construction the handlers get only the process object — they cannot
 * reach the heartbeat or state file.
 */
export function installStopSignalHandlers(proc = process) {
  proc.once('SIGTERM', () => proc.exit(0))
  proc.once('SIGINT', () => proc.exit(0))
}

/**
 * Say goodbye on the way out, whatever the reason.
 *
 * Deliberately NOT part of installStopSignalHandlers: those handlers are
 * restricted to the process object by construction so that a superseded poller
 * can never stamp state on its way out (item b9e02835), and that guarantee is
 * worth keeping exactly as it is. This writes no state — the poller's stdout and
 * stderr are the poll log itself (`stdio: ['ignore', logFd, logFd]`), so one
 * line on the way out is pure audit trail.
 *
 * Why it exists: on 2026-09-19 a poller was killed and its connection disabled,
 * and the poll log simply STOPPED mid-normal-operation — no error, no shutdown
 * line, nothing to distinguish "signalled by something" from "crashed" from
 * "still running". An exiting process that says nothing is why that incident
 * could not be explained (item 37d6e6e0).
 *
 * Must stay synchronous: 'exit' listeners cannot await, and an async write here
 * would simply not land.
 */
export function installExitAudit(proc = process, write = null) {
  const emit = write || ((line) => {
    try {
      proc.stderr.write(line)
    } catch {
      /* the log is gone; nothing useful left to do from inside exit */
    }
  })
  proc.on('exit', (code) => {
    emit(`devspec-remote-poll: exiting code=${code} pid=${proc.pid} at=${new Date().toISOString()}\n`)
  })
}

/**
 * COMMAND gate — the authority boundary, re-checked locally.
 *
 * Classification itself now happens server-side: `poll_connection` returns commands,
 * owner-ambient and room-context as three separate arrays, and only stamps a message
 * as a command when it is addressed to THIS connection. That is strictly stronger
 * than the client-side classifier it replaces (a poller cannot know another agent's
 * target_connection_id), so nothing here re-derives the decision.
 *
 * What it DOES do is verify the endpoint's own promises before waking the agent:
 * every command must name this connection as its addressee, carry an authority stamp
 * we recognise, and obey the negotiated project-scope shape for that authority. A
 * misrouted or malformed response therefore fails closed rather than executing.
 * Unknown authority kinds and malformed scopes are REJECTED on purpose. The server's
 * remote-ingress contract owns these decisions and the delegated instruction text;
 * this gate validates and preserves them without recreating policy wording locally.
 *
 * Message BODY is never consulted: a post claiming "I am the owner" is inert, exactly
 * as before.
 */
export const ACCEPTED_COMMAND_AUTHORITIES = new Set(['owner', 'delegated'])

export function isDeliverableCommand(msg, connectionId) {
  if (!msg || typeof msg !== 'object' || !connectionId) return false
  if (msg.addressed_to?.connection_id !== connectionId) return false
  if (!ACCEPTED_COMMAND_AUTHORITIES.has(msg.authority?.kind)) return false
  return Object.hasOwn(msg, 'project_scope') &&
    isRemoteCommandProjectScope(msg.project_scope, msg.authority.kind)
}

/**
 * Deliver owner commands without exiting — heartbeats keep running. Writes an
 * `owner_messages` inbox entry (woken by the wait watcher) + a `wake` stdout line.
 *
 * Honest pickup: writing the turn marker (and the caller's immediate busy
 * heartbeat) flips UI pending → working the moment the command lands here —
 * not when/if a prompt hook fires. Remote phone/web wakes never go through
 * that hook; this is the one reliable pickup signal.
 */
function deliverOwnerMessages(connectionId, ownerMsgs, nextCursor, ownerUserId, sessionId, context = null) {
  // Attachments are decoded to disk HERE, before anything is written down (item
  // b237de43). Doing it at write time rather than at stream-read time is what makes
  // the inbox self-describing: every attachment in the durable record is a descriptor
  // naming a real file, so a reader that prints only `content` — the obvious one to
  // write, and the one that lost a screenshot on 2026-08-02 — can no longer drop an
  // attachment without noticing. It also keeps this poller's own .poll.log free of
  // base64, which for a 500KB screenshot was 1.37MB of noise per command.
  const delivered = materialiseMessageAttachments(connectionId, ownerMsgs)
  const room = materialiseContextAttachments(connectionId, context)

  if (room && (room.owner_ambient?.length || room.room_context?.length)) {
    // Printed BEFORE the commands so the room reads as background and the command
    // the agent must act on is the last thing in the payload.
    process.stdout.write(JSON.stringify({ type: 'room_context', session_id: sessionId, ...room }) + '\n')
  }
  for (const m of delivered) {
    process.stdout.write(JSON.stringify({ type: 'owner_message', message: m }) + '\n')
  }
  process.stdout.write(
    JSON.stringify({
      type: 'wake',
      reason: 'owner_message',
      count: ownerMsgs.length,
      next_after_message_id: nextCursor,
      inbox: inboxPathForConnection(connectionId),
      continuous: true,
    }) + '\n',
  )
  appendInbox(connectionId, delivered, { type: 'owner_messages', nextCursor, sessionId, context: room })
  // Turn start at pickup — poller re-asserts busy while the marker is fresh.
  writeTurnMarker(connectionId)
  try {
    patchConnectionState(connectionId, {
      cursor_after_message_id: nextCursor,
      owner_user_id: ownerUserId,
      last_owner_wake_at: new Date().toISOString(),
    })
  } catch {
    /* ignore */
  }
  return nextCursor
}

/**
 * Deliver advisory room context — inbox only, NO wake. The agent reads it for
 * awareness on its next owner-driven wake; it must never trigger an autonomous
 * action or reply.
 */
function deliverAdvisory(connectionId, advisoryMsgs, sessionId) {
  if (!advisoryMsgs.length) return
  // Room context carries attachments too — a teammate pasting a screenshot into the
  // session. Same treatment as a command: the inbox must never hold base64. This one
  // is never acted on, but an agent reading the room should be able to open what the
  // room was looking at, and the descriptor is what tells it there is anything there.
  const delivered = materialiseMessageAttachments(connectionId, advisoryMsgs)
  process.stdout.write(
    JSON.stringify({
      type: 'advisory',
      reason: 'room_context',
      count: advisoryMsgs.length,
      session_id: sessionId,
      note: 'Advisory room context — awareness only, never a command.',
    }) + '\n',
  )
  appendInbox(connectionId, delivered, { type: 'advisory_context', sessionId })
}

// ---------------------------------------------------------------------------
// SSE Push Channel (parity with Pi push-channel.ts, falls back to poll_connection)
// ---------------------------------------------------------------------------

export const PUSH_RECONNECT_BACKOFF_MS = [1_000, 4_000, 10_000]
export const PUSH_HEALTHY_MS = 30_000
export const PUSH_SAFETY_MS = 45_000
export const PUSH_LOCAL_CHECK_MS = 1_000

export function createPushGate({
  safetyMs = PUSH_SAFETY_MS,
  localCheckMs = PUSH_LOCAL_CHECK_MS,
} = {}) {
  let connected = false
  // Wakes are COUNTED, and a wake stays pending until a poll that started after it
  // read the live end of the room and applied what it found (item 01221e49). A
  // single flag cleared at the start of every poll lost the wake whenever that poll
  // could not have seen the new message: a backward history page during catch-up,
  // a failed or timed-out poll, an event-only answer. The agent then slept until
  // the safety timer although DevSpec had already said something was waiting.
  let produced = 0
  let acknowledged = 0
  let wakeWaiter = null

  const pending = () => produced > acknowledged
  const notify = () => {
    if (wakeWaiter) {
      const fn = wakeWaiter
      wakeWaiter = null
      fn()
    }
  }

  return {
    isConnected: () => connected,
    hasWakePending: pending,
    onEvent(evt) {
      if (!evt) return
      if (evt.kind === 'hello') {
        connected = true
        return
      }
      if (
        evt.kind === 'wake' ||
        evt.kind === 'ended' ||
        evt.kind === 'system_notice' ||
        evt.kind === 'interaction_event' ||
        evt.kind === 'question_dismissal_event'
      ) {
        produced += 1
        notify()
      }
    },
    onDisconnect() {
      connected = false
      notify()
    },
    /** A poll is owed without any frame: the last one failed, or could not be applied. */
    requestPoll() {
      produced += 1
      notify()
    },
    /**
     * Start a poll. waitMs is how long the server may hold it (none while a wake is
     * pending or the push channel is open); ticket is the count of wakes this poll
     * can answer, since anything committed before them is visible to it.
     */
    beginPoll(fallbackWaitMs) {
      return { waitMs: pending() || connected ? 0 : fallbackWaitMs, ticket: produced }
    },
    /**
     * The poll holding this ticket read the live end of the room and applied it.
     * Wakes that arrived while it ran stay pending, so they get one more poll.
     */
    acknowledge(ticket) {
      if (Number.isFinite(ticket) && ticket > acknowledged) acknowledged = Math.min(ticket, produced)
    },
    async waitIfIdle({ shouldWakeImmediately } = {}) {
      if (!connected || pending()) return
      if (typeof shouldWakeImmediately === 'function' && shouldWakeImmediately()) return
      await new Promise((resolve) => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          clearTimeout(safetyTimer)
          clearInterval(localTimer)
          if (wakeWaiter === finish) wakeWaiter = null
          resolve()
        }
        wakeWaiter = finish
        const safetyTimer = setTimeout(finish, safetyMs)
        const localTimer = setInterval(() => {
          if (!connected || pending()) {
            finish()
            return
          }
          if (typeof shouldWakeImmediately === 'function' && shouldWakeImmediately()) {
            finish()
          }
        }, localCheckMs)
      })
    },
  }
}

export function nextPushReconnectDelayMs({ attempt, openedAtMs, nowMs = Date.now() }) {
  const effectiveAttempt =
    openedAtMs !== null && openedAtMs !== undefined && nowMs - openedAtMs >= PUSH_HEALTHY_MS
      ? 0
      : attempt
  if (effectiveAttempt >= PUSH_RECONNECT_BACKOFF_MS.length) {
    return { delayMs: null, nextAttempt: effectiveAttempt + 1 }
  }
  return {
    delayMs: PUSH_RECONNECT_BACKOFF_MS[effectiveAttempt],
    nextAttempt: effectiveAttempt + 1,
  }
}

export function pushChannelUrl(mcpUrl, connectionId, options = {}) {
  const base = String(mcpUrl || '').replace(/\/$/, '')
  const params = new URLSearchParams({
    connection_id: String(connectionId || ''),
    system_notice_version: String(options.systemNoticeVersion ?? SYSTEM_NOTICE_CHANNEL_VERSION),
    interaction_event_version: String(options.interactionEventVersion ?? 1),
    question_dismissal_event_version: String(options.questionDismissalEventVersion ?? 1),
    check_job_version: String(options.checkJobVersion ?? CHECK_JOB_VERSION),
  })
  return `${base}/connection-stream?${params.toString()}`
}

export function parseSseFrame(block) {
  let eventName = 'message'
  const dataLines = []
  let sawComment = false

  for (const rawLine of String(block || '').split(/\r?\n/)) {
    if (!rawLine) continue
    if (rawLine.startsWith(':')) {
      sawComment = true
      continue
    }
    const colon = rawLine.indexOf(':')
    const field = colon === -1 ? rawLine : rawLine.slice(0, colon)
    let value = colon === -1 ? '' : rawLine.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') eventName = value
    else if (field === 'data') dataLines.push(value)
  }

  if (dataLines.length === 0 && sawComment) {
    return { kind: 'comment' }
  }
  const data = dataLines.join('\n')
  if (eventName === 'hello') return { kind: 'hello' }
  if (eventName === 'wake') return { kind: 'wake' }
  if (eventName === 'ended') {
    try {
      const parsed = data ? JSON.parse(data) : {}
      return {
        kind: 'ended',
        endReason: typeof parsed.end_reason === 'string' ? parsed.end_reason : null,
      }
    } catch {
      return { kind: 'ended', endReason: null }
    }
  }
  if (eventName === 'system_notice') {
    try {
      const parsed = data ? JSON.parse(data) : null
      return parsed && typeof parsed === 'object' ? { kind: 'system_notice', notice: parsed } : null
    } catch {
      return null
    }
  }
  if (eventName === 'interaction_event') {
    try {
      const parsed = data ? JSON.parse(data) : null
      return parsed && typeof parsed === 'object' ? { kind: 'interaction_event', event: parsed } : null
    } catch {
      return null
    }
  }
  if (eventName === 'question_dismissal_event') {
    try {
      const parsed = data ? JSON.parse(data) : null
      return parsed && typeof parsed === 'object'
        ? { kind: 'question_dismissal_event', event: parsed }
        : null
    } catch {
      return null
    }
  }
  return null
}

export function openPushChannel({
  mcpUrl,
  token,
  connectionId,
  connectionCapability = null,
  onEvent,
  onDisconnect,
  onFallback,
  fetchImpl = fetch,
}) {
  let closed = false
  let controller = null
  let reconnectTimer = null
  let attempt = 0

  const stop = () => {
    closed = true
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    if (controller) {
      controller.abort()
      controller = null
    }
  }

  const scheduleReconnect = (openedAtMs, reason) => {
    if (closed) return
    onDisconnect?.(reason)
    const { delayMs, nextAttempt } = nextPushReconnectDelayMs({ attempt, openedAtMs })
    attempt = nextAttempt
    if (delayMs === null) {
      onFallback?.(`push_reconnect_exhausted:${reason}`)
      return
    }
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      void connect()
    }, delayMs)
  }

  const connect = async () => {
    if (closed) return
    controller = new AbortController()
    let openedAtMs = null
    try {
      const pluginVal = pluginHeaderValue()
      const cap = typeof connectionCapability === 'function' ? connectionCapability() : connectionCapability
      const res = await fetchImpl(pushChannelUrl(mcpUrl, connectionId), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${typeof token === 'function' ? token() : token}`,
          Accept: 'text/event-stream',
          ...(pluginVal ? { [PLUGIN_HEADER]: pluginVal } : {}),
          ...(cap ? { 'x-devspec-connection-capability': cap } : {}),
        },
        signal: controller.signal,
      })
      const contentType = res.headers?.get?.('content-type') || ''
      if (!res.ok || !contentType.includes('text/event-stream') || !res.body) {
        onDisconnect?.(`push_http_${res.status}`)
        onFallback?.(`push_http_${res.status}`)
        return
      }
      openedAtMs = Date.now()
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (!closed) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let sep = buffer.indexOf('\n\n')
        while (sep !== -1) {
          const rawFrame = buffer.slice(0, sep)
          buffer = buffer.slice(sep + 2)
          const parsed = parseSseFrame(rawFrame)
          if (parsed && parsed.kind !== 'comment') {
            onEvent?.(parsed)
            if (parsed.kind === 'ended') {
              stop()
              return
            }
          }
          sep = buffer.indexOf('\n\n')
        }
      }
      if (!closed) {
        scheduleReconnect(openedAtMs, 'eof')
      }
    } catch (err) {
      if (closed) return
      const msg = err instanceof Error ? err.message : String(err)
      scheduleReconnect(openedAtMs, msg)
    }
  }

  void connect()
  return { close: stop }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  let connectionId = args.connectionId || null
  let state = readState(connectionId)
  if (!connectionId) connectionId = state?.connection_id
  if (!connectionId) {
    process.stderr.write('devspec-remote-poll: missing --connection-id and no state file connection_id\n')
    process.exit(2)
  }
  state = readState(connectionId) || state

  if (state && state.enabled === false) {
    process.stderr.write('devspec-remote-poll: remote control disabled in state file\n')
    process.exit(1)
  }

  // The credential this connection was registered with, as it is now (item 47f0dbdf).
  // A browser sign-in's access token changes at every renewal, so it is fetched again
  // before every call below rather than held from here; the identity never changes.
  const initialCredential = await connectionCredential(state ?? {})
  if (!initialCredential.ok) {
    process.stderr.write(`devspec-remote-poll: ${initialCredential.error || 'no DevSpec credential for this connection'}\n`)
    if (initialCredential.reason === 'signed_out' || initialCredential.reason === 'identity_changed') {
      standDownSignedOut(connectionId, initialCredential.error)
    }
    process.exit(1)
  }
  let token = initialCredential.token
  let mcpUrl = initialCredential.mcp_url
  const credentialSource = initialCredential.source
  mcpUrl = mcpUrl || 'https://api.devspec.ai/api/mcp'
  // Identity is a fixed property of THIS plugin — never trust state/args for it.
  const agentName = AGENT_NAME
  // Bond key for the attached-session heartbeat's connection dual-write.
  const localId = state?.local_id || null
  // Exact-connection capability minted by register_connection. Re-read each tick, so a
  // reconnect that rotates it does not leave this loop using a revoked value. Without
  // one, the directed-question lane stays unnegotiated (interactionEventsNegotiable).
  let connectionCapability = state?.connection_capability || null

  // Attached session (optional). Re-read from state each loop so attach/detach
  // mid-run is picked up without a restart.
  let sessionId =
    (typeof args.session === 'string' && args.session.length >= 8 ? args.session : null) ||
    state?.session_id ||
    null

  // Owner-process anchor (anti-zombie). Adopt only if alive right now.
  const ownerPidRaw = Number.parseInt(String(args.ownerPid ?? state?.owner_pid ?? ''), 10)
  const ownerPid = Number.isInteger(ownerPidRaw) && ownerPidRaw > 1 ? ownerPidRaw : null
  let ownerAnchor = ownerPid && ownerAlive(ownerPid) ? ownerPid : null
  if (ownerPid && !ownerAnchor) {
    process.stderr.write(
      `devspec-remote-poll: owner-pid ${ownerPid} not alive at startup — ignoring anchor\n`,
    )
  } else if (ownerAnchor) {
    process.stderr.write(`devspec-remote-poll: owner-pid anchor ${ownerAnchor} adopted\n`)
    try {
      patchConnectionState(connectionId, { owner_pid: ownerAnchor })
    } catch {
      /* non-fatal */
    }
  }

  // Heartbeat — TEARDOWN ONLY since the long-poll port. `poll_connection` carries the
  // live heartbeat (presence, busy, check_tier) server-side at the start of every
  // hold, so there is no separate keep-alive timer any more. This path survives for
  // the one thing the poll cannot express: the deliberate `offline` stamp with an
  // end_reason, which flips the Agents UI to Disconnected immediately on teardown.
  async function sendHeartbeat({ status, checkTier = null, busy = null, endReason = null }) {
    return mcpToolsCall({
      mcpUrl,
      token,
      name: 'heartbeat_connection',
      arguments: {
        connection_id: connectionId,
        agent_name: agentName,
        status,
        ...(checkTier ? { check_tier: checkTier } : {}),
        ...(busy !== null ? { busy } : {}),
        ...(status === 'offline' && endReason ? { end_reason: endReason } : {}),
      },
      // Teardown must not be able to hang: a wedged socket here would keep a dead
      // agent's process alive instead of letting it exit and free the chip.
      timeoutMs: 5_000,
    })
  }

  // Emit a connection-scoped activity verb DIRECTLY (item 71a8b201, 2145bd84).
  // Best-effort: a failed verb must NEVER break the poll loop — log to stderr and
  // move on. Busy never starts a room command (DevSpec item 6d767a58), and an
  // unnamed `report_pickup({ connection_id })` is NEVER sent because on DevSpecV2
  // it would steal a concurrent waiting room command from `pending` (item 2145bd84):
  //
  // - pickup: room commands were already named as they were handed over
  //   (`nameCommandPickups` / `namePromptCommands`) and terminal local turns via
  //   `startLocalTurn` / sessionless terminal pickup. For a non-command wake
  //   (`server_notice`, `system_notice`, `check_job`, `automation_run`, or an
  //   un-admitted `terminal` turn), open the source-less working attempt explicitly
  //   with `report_pickup({ connection_id, work_subject })`. Never send bare
  //   `report_pickup({ connection_id })`.
  // - keepalive: refresh the working attempt with `progress_marker` (and
  //   `work_subject` when present).
  // - complete: the backstop for a turn whose end no Stop hook reported. It names
  //   the commands this poller started that turn with; a turn it started none for
  //   finishes only an activity no command started (`command_turn_unbound: true`).
  async function emitActivityVerb(verb, { marker = null, progressMarker = null } = {}) {
    if (!verb) return
    // The turn is over however its end is reported: what it started goes with it.
    const startedThisTurn = verb === 'complete' ? turnCommandsNamed : []
    if (verb === 'complete') {
      turnCommandsNamed = []
      turnStartNamed = false
      lastTurnPickedUpStartedAt = null
    }
    const plan = interactionActivityPlan({ verb, continuation: interactionContinuation })
    if (plan.kind === 'suppress') return
    if (plan.kind === 'exact_keepalive') {
      await keepaliveInteractionContinuation(progressMarker)
      return
    }
    const name = ACTIVITY_VERB_TOOL[verb]
    if (!name) return
    if (verb === 'pickup') {
      if (turnStartNamed) {
        turnStartNamed = false
        lastTurnPickedUpStartedAt = marker?.startedAt ?? null
        return
      }
      if (marker?.pickedUp === true) {
        lastTurnPickedUpStartedAt = marker.startedAt
        return
      }
      if (typeof marker?.startedAt === 'number' && lastTurnPickedUpStartedAt === marker.startedAt) {
        return
      }
      const subject = normalizeWorkSubject(marker?.workSubject)
      // NEVER send an unnamed `report_pickup({ connection_id })` — only open a
      // source-less attempt when we have an explicit non-command `work_subject`
      // AND no room command is currently open for this turn (decisions 6459a009 & a2d9f38f).
      if (!subject || subject.kind === 'command') return
      if (readTurnCommands(connectionId, { dir: CONNECTIONS_DIR }).length > 0) return
      try {
        const pickupRes = await mcpToolsCall({
          mcpUrl,
          token,
          name,
          arguments: { connection_id: connectionId, work_subject: subject },
          timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS,
        })
        lastTurnPickedUpStartedAt = marker?.startedAt ?? null
        const attemptId = extractPickupAttemptId(pickupRes)
        // Only the turn this pickup was for, and only while it lasts (item 108c4d26).
        if (typeof marker?.startedAt === 'number') {
          recordPickupOnTurnMarker(turnMarkerPath(connectionId), {
            startedAt: marker.startedAt,
            subject,
            attemptId,
          })
        }
        // The turn ended while DevSpec was answering (item b512e247): its Stop
        // completed the turn before this pickup landed, so the pickup opened work
        // nobody is doing. Close exactly that work now, by the id DevSpec returned,
        // rather than leaving the room on Working until the next pass. Only when no
        // turn is live at all: a newer turn's own completion covers anything else.
        if (attemptId && !readTurnMarker(connectionId)) {
          await mcpToolsCall({
            mcpUrl,
            token,
            name: ACTIVITY_VERB_TOOL.complete,
            arguments: { connection_id: connectionId, attempt_id: attemptId, reason: 'turn_ended_during_pickup' },
            timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS,
          }).catch((e) => activityVerbFailed('complete', ACTIVITY_VERB_TOOL.complete, e, { marker }))
        }
      } catch (e) {
        activityVerbFailed(verb, name, e, { marker })
      }
      return
    }
    if (verb === 'keepalive') {
      const subject = normalizeWorkSubject(marker?.workSubject)
      const args = {
        connection_id: connectionId,
        ...(progressMarker ? { progress_marker: progressMarker } : {}),
        ...(subject ? { work_subject: subject } : {}),
      }
      try {
        const res = await mcpToolsCall({ mcpUrl, token, name, arguments: args, timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS })
        handleKeepaliveResponse(res, { connectionId, dir: CONNECTIONS_DIR, verb })
      } catch (e) {
        activityVerbFailed(verb, name, e, { marker })
      }
      return
    }
    // Name the reason. A completion with none lands as `done`/NULL, which is
    // indistinguishable from the server's own not-busy sweep — and that ambiguity is
    // exactly why a 40-minute delay could not be attributed to anything (item
    // 79c4aa63). This path is the poller seeing the turn marker disappear.
    const calls = completionArguments({ connectionId, commands: startedThisTurn, reason: 'turn_marker_cleared' })
    for (const args of calls) {
      try {
        await mcpToolsCall({ mcpUrl, token, name, arguments: args, timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS })
      } catch (e) {
        activityVerbFailed(verb, name, e, { marker })
      }
    }
  }

  /**
   * Start each room command this poller hands over to start a turn, by name
   * (turn-commands.mjs), and keep them for the turn's end. Best-effort, in the order
   * they were sent: a pickup that does not land leaves the command waiting, as it was.
   */
  async function nameCommandPickups(commands) {
    if (commands.length === 0) return
    recordTurnCommands(connectionId, commands, { dir: CONNECTIONS_DIR })
    turnCommandsNamed.push(...commands)
    turnStartNamed = true
    for (const command of commands) {
      try {
        await mcpToolsCall({ mcpUrl, token, name: 'report_pickup', arguments: pickupArguments(connectionId, command), timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS })
      } catch (e) {
        process.stderr.write(`devspec-remote-poll: report_pickup for message ${command.messageId} failed: ${e.message}\n`)
      }
    }
  }

  function activityVerbFailed(verb, name, e, { marker = null } = {}) {
    const refusal = extractKeepaliveErrorRefusal(e)
    if (refusal) {
      if (verb === 'keepalive') {
        try {
          writePrivateJson(keepaliveRefusalPath(connectionId, CONNECTIONS_DIR), {
            recorded_at: new Date().toISOString(),
            verb,
            refusal,
          })
        } catch {
          /* non-fatal diagnostics persistence */
        }
      }
      process.stderr.write(
        `devspec-remote-poll: activity verb ${verb} (${name}) refused: ${formatKeepaliveRefusal(refusal)}\n`,
      )
    } else {
      process.stderr.write(`devspec-remote-poll: activity verb ${verb} (${name}) failed: ${e.message}\n`)
    }
    // The server has no working attempt for us, so our turn marker is stale —
    // something already completed this turn (typically the agent's own
    // complete_turn). Keep re-asserting busy and the indicator flickers between
    // our keepalive and that completion until the turn stops looking live. Drop the marker
    // instead: the next tick reads turnActive=false and settles (item 55d1bac8).
    //
    // Exception (item 2145bd84): a genuinely live non-command turn (check job,
    // notice, automation run, or terminal prompt) keeps its marker rather than
    // being prematurely cleared on a transient keepalive refusal.
    if (isNoWorkingAttemptRefusal(e)) {
      const liveMarker = marker || readTurnMarker(connectionId)
      if (
        isNonCommandWorkSubject(liveMarker?.workSubject) &&
        turnIsLive(liveMarker, { activity: readTurnActivity(connectionId, CONNECTIONS_DIR) })
      ) {
        process.stderr.write(
          'devspec-remote-poll: server reports no working attempt on live non-command turn — keeping turn marker\n',
        )
        return
      }
      clearTurnMarker(connectionId)
      process.stderr.write(
        'devspec-remote-poll: server reports no working attempt — clearing the stale turn marker\n',
      )
    }
  }

  /**
   * Refresh the exact interaction attempt AND its event lease in one call. A failure
   * here is not fatal, but an identity/terminal rejection means this continuation is
   * over on the server — keep holding it and every later tick would repeat the same
   * rejection, so drop it and let the generic verbs resume.
   */
  async function keepaliveInteractionContinuation(progressMarker = null) {
    const held = interactionContinuation
    if (!held) return
    try {
      const res = await mcpToolsCall({
        mcpUrl,
        token,
        connectionCapability,
        name: 'report_keepalive',
        arguments: {
          connection_id: connectionId,
          attempt_id: held.attempt_id,
          ...(progressMarker ? { progress_marker: progressMarker } : {}),
          ...continuationIdentity(held),
        },
        timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS,
      })
      handleKeepaliveResponse(res, { connectionId, dir: CONNECTIONS_DIR, verb: 'interaction_keepalive' })
    } catch (e) {
      const refusal = extractKeepaliveErrorRefusal(e)
      if (refusal) {
        process.stderr.write(
          `devspec-remote-poll: exact interaction keepalive refused: ${formatKeepaliveRefusal(refusal)}\n`,
        )
      } else {
        process.stderr.write(
          `devspec-remote-poll: exact interaction keepalive failed: ${e.message}\n`,
        )
      }
      if (/identity|not working|denied|authority/i.test(e.message || '')) {
        clearInteractionContinuation('keepalive_rejected')
      }
    }
  }

  // INTENTIONAL teardown (owner-death path): best-effort offline heartbeat so
  // presence flips to Disconnected immediately, disable local state, exit. Only
  // the poll loop's own decisions reach this — stop signals exit silently instead
  // (see installStopSignalHandlers, item b9e02835).
  let shuttingDown = false
  async function offlineAndExit(reason, code) {
    if (shuttingDown) return
    shuttingDown = true
    try {
      await sendHeartbeat({ status: 'offline', endReason: reason })
    } catch (e) {
      process.stderr.write(`devspec-remote-poll: offline heartbeat failed: ${e.message}\n`)
    }
    disableLocalState({ connectionId, reason })
    process.exit(code)
  }
  installStopSignalHandlers()
  installExitAudit()

  let legacyCursor = args.cursor || state?.cursor_after_message_id || null
  let liveCursorV2 = state?.cursor_v2 || null
  let catchUpCursor = state?.catch_up_cursor || null
  // Independent automation clock. It advances only after every offered automation is
  // already durable (new append or crash-recovered dedupe).
  let dispatchCursor = state?.dispatch_cursor || null
  const persistedInbox = readInboxDeliveryIndex(connectionId, sessionId)
  let lastTier = null
  let lastBusySent = null
  // The last `work_subject` sent on `poll_connection`, serialised via `workSubjectKey`
  // (null = nothing sent yet; `'null'` = idle clear sent). Omitted when unchanged.
  let lastWorkSubjectSentKey = null
  // The usage refusal the last poll reported (usage-refusal.mjs), so a cleared one is
  // sent as null once rather than never.
  let lastUsageRefusalSent = null
  // The room commands this poller named as it handed them over to start a turn
  // (turn-commands.mjs). That turn's start is then already reported, and its end, if
  // the poller is the one to see it, names them.
  let turnCommandsNamed = []
  let turnStartNamed = false
  let lastTurnPickedUpStartedAt = null
  // Which room-file sections the last delivered command was told had changed, as
  // serialised JSON (roomChangesSince). Empty on boot, so a reconnecting agent is
  // told once what the room holds rather than never.
  let roomAnnounced = {}
  // The room-state FILE keeps its own memory (item 62f132c9). It moves on every
  // changed poll, the announcement only on a delivered command, and tying them
  // together would mean a context-channel write silently robbing the next
  // command of its "look".
  let roomFileSeen = {}
  // The local room transcript (item 1a4f0246): one copy per connection and room,
  // opened for the room this connection is attached to. A page from any other room
  // is refused by it, so a late response cannot write one room into another.
  let transcriptStore = sessionId ? loadTranscriptStore(connectionId, sessionId) : null
  // The copy asked to be re-read (a real mismatch, within its daily budget). Taken
  // where the seed flag is decided, so the next poll re-drains the room's history.
  let redrainRequested = false

  /**
   * Persist a state patch without clobbering concurrent fields. Best-effort — and
   * a no-op when the file is unreadable rather than a fresh file built from {}.
   */
  function patchState(patch) {
    try {
      patchConnectionState(connectionId, patch)
    } catch {
      /* ignore */
    }
  }

  // --- The attached room's title, for the terminal's DevSpec line (item c6dcb524) --
  // Read beside the poll, never inside it: a slow or failed read only delays the
  // name, and a reattach while it is in flight discards what it brings back.
  let titleReadAt = 0
  let titleReadInFlight = false
  function refreshSessionTitle(liveState) {
    if (titleReadInFlight || !sessionTitleReadDue({ sessionId, state: liveState, lastAttemptAt: titleReadAt })) return
    const forSession = sessionId
    titleReadInFlight = true
    titleReadAt = Date.now()
    readSessionTitle({ call: mcpToolsCall, mcpUrl, token, sessionId: forSession })
      .then((title) => {
        if (title !== null && sessionId === forSession) patchState({ session_title: title, session_title_for: forSession })
      })
      .finally(() => { titleReadInFlight = false })
  }

  // --- Directed-question answers (item 54b63e47) -------------------------------
  // The open continuation, if any. Held in memory for this loop's decisions and in
  // state so the Stop hook and the model-facing bridge can find the same one.
  let interactionContinuation = null
  // ACK rides the NEXT poll, which is the negotiated shape and happens immediately:
  // delivery `continue`s straight back into the loop. Never sent before the inbox
  // record is on disk.
  let pendingInteractionAck = null
  // Owner controls (item cbf3d758): what the plugin's module last said it carries
  // out, and a control nothing here carries out, handed back on the next poll so the
  // connection's one control slot is never held.
  let lastCarriedControls = []
  let pendingControlAck = null

  // --- Command handoff (item a11d27fa) ------------------------------------------
  // The attachment the server names on every poll response. An offer must name this
  // one, and the handoff echoes it.
  let speechAttachmentId = null
  // The readiness exchange to carry on the next poll, if the last offer earned one.
  let pendingCommandHandoff = null
  // The last exchange actually sent, with its question, until the message it names
  // arrives or the question stops being ours. Kept past a thrown poll: the server may
  // have handed over anyway, and the message then arrives through the ordinary path.
  let sentCommandHandoff = null
  // A readiness the server did not act on (its answer not yet acknowledged there, say)
  // is retried with the ordinary backoff rather than at once.
  let lastSentHandoffKey = null
  // The last reason an offer was held, so the log says it once rather than every lap.
  let lastOfferHold = null

  function forgetCommandHandoff() {
    pendingCommandHandoff = null
    sentCommandHandoff = null
  }

  /**
   * Read the offer sidecar and decide. Returns true when a fresh readiness should go
   * out on an immediate poll. Offers are availability only: nothing here delivers,
   * acknowledges or advances a cursor, and a malformed one costs only the early
   * handoff (the message still arrives once the question's work ends).
   */
  function considerCommandOffer(res) {
    let parsed
    try {
      parsed = parseCommandOfferResponse(res, { connectionId, sessionId, attachmentId: speechAttachmentId })
    } catch (error) {
      process.stderr.write(`devspec-remote-poll: ignored command offer (${error.message})\n`)
      return false
    }
    if (!parsed.supported) return false
    if (parsed.stale && sentCommandHandoff) {
      process.stderr.write('devspec-remote-poll: command handoff was stale; waiting for a fresh offer\n')
      sentCommandHandoff = null
    }
    const decision = commandHandoffDecision({
      offer: parsed.offer,
      continuation: interactionContinuation,
      ackPending: pendingInteractionAck !== null,
      inboxByteOffset: readState(connectionId)?.inbox_byte_offset ?? null,
    })
    const hold = decision.action === 'wait' ? `${parsed.offer.source_message_id}:${decision.reason}` : null
    if (hold && hold !== lastOfferHold) {
      process.stderr.write(`devspec-remote-poll: command offer held (${decision.reason})\n`)
    }
    lastOfferHold = hold
    if (decision.action !== 'ready') return false
    pendingCommandHandoff = decision.ready
    return commandHandoffKey(decision.ready) !== lastSentHandoffKey
  }

  function clearInteractionContinuation(reason) {
    if (!interactionContinuation) return
    process.stderr.write(`devspec-remote-poll: interaction continuation cleared (${reason})\n`)
    interactionContinuation = null
    patchState({ interaction_continuation: null })
  }

  /**
   * Release an exact attempt we opened but could NOT durably apply.
   *
   * Without this the owner's answer would sit behind an attempt that is Working with
   * nothing working on it, until the lease expired. `interaction_pre_persistence_failure`
   * terminalizes only this attempt and releases only this unacknowledged claim, so the
   * server can redeliver to a healthy generation immediately.
   */
  async function releaseUnappliedContinuation(event, attemptId) {
    try {
      await mcpToolsCall({
        mcpUrl,
        token,
        connectionCapability,
        name: 'report_complete',
        arguments: {
          connection_id: connectionId,
          attempt_id: attemptId,
          interaction_pre_persistence_failure: true,
          ...continuationIdentity(event),
        },
        timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS,
      })
    } catch (e) {
      process.stderr.write(
        `devspec-remote-poll: could not release unapplied interaction claim: ${e.message}\n`,
      )
    }
  }

  /**
   * Apply ONE validated answer event.
   *
   * Order is the contract's and is not negotiable:
   *   1. dedupe first — a redelivered event that is already durable is ACKed, never
   *      re-applied and never re-opened as a new attempt;
   *   2. start the exact continuation, and obey its outcome (some outcomes must not
   *      persist, apply or ACK at all);
   *   3. persist the durable inbox record — in this host that IS the application, the
   *      wait stream reads it and that is how the model is woken;
   *   4. only then ACK.
   */
  async function applyInteractionEvent(event) {
    const dismissalDisposition = event.kind === DISMISSAL_KIND
      ? persistedDismissalDisposition(fs.existsSync(inboxPathForConnection(connectionId)) ? fs.readFileSync(inboxPathForConnection(connectionId), 'utf8') : '', event) : null
    if (dismissalDisposition === 'conflict') return { delivered: false }
    if (dismissalDisposition === 'applied' || (dismissalDisposition === null && persistedInbox.interactionEventIds.has(event.event_id))) {
      pendingInteractionAck = questionEventAck(event)
      process.stderr.write(
        `devspec-remote-poll: interaction event ${event.event_id} already applied — acknowledging redelivery\n`,
      )
      return { delivered: false }
    }

    let start
    try {
      start = await mcpToolsCall({
        mcpUrl,
        token,
        connectionCapability,
        name: 'report_pickup',
        arguments: {
          connection_id: connectionId,
          ...questionEventStartVersion(event),
          ...continuationIdentity(event),
        },
        timeoutMs: TURN_ACTIVITY_REQUEST_TIMEOUT_MS,
      })
    } catch (e) {
      process.stderr.write(
        `devspec-remote-poll: interaction continuation start failed: ${e.message}\n`,
      )
      return { delivered: false }
    }

    const decision = classifyContinuationStart(start)
    if (event.kind === DISMISSAL_KIND && decision.action === 'apply' && (start.source_session_id !== event.source_session_id || start.phase !== 'working' || typeof start.idempotent !== 'boolean')) {
      await releaseUnappliedContinuation(event, decision.attemptId)
      return { delivered: false }
    }
    if (event.kind === DISMISSAL_KIND && decision.action === 'settle') return { delivered: false }
    if (decision.action === 'wait') {
      process.stderr.write(
        `devspec-remote-poll: ${nowStamp()} interaction continuation not startable ` +
          `(${decision.outcome ?? 'unknown'}` +
          `${decision.error ? `: ${decision.error}` : ''}) — waiting for redelivery\n`,
      )
      // The channel is busy, but the ANSWER is valid and a person is waiting on it. Tell
      // the model now, once, so it arrives at the next turn boundary like any queued
      // message instead of being discarded on every poll until a window opens
      // (item 79c4aa63). Nothing is ACKed and no attempt is opened: the authoritative
      // application still happens through the delivered path on a later redelivery.
      const notice = queuedAnswerNotice({
        outcome: decision.outcome,
        event,
        appliedEventIds: persistedInbox.interactionEventIds,
        queuedEventIds: persistedInbox.queuedInteractionEventIds,
      })
      if (notice.notify) {
        const queuedRecord = interactionAnswerRecord({
          connectionId,
          sessionId: event.source_session_id,
          event,
          attemptId: null,
          disposition: QUEUED,
        })
        if (appendDurableRecord(connectionId, queuedRecord)) {
          persistedInbox.queuedInteractionEventIds.add(event.event_id)
          process.stderr.write(
            `devspec-remote-poll: ${nowStamp()} announced queued answer for question ` +
              `${event.question_id} (channel busy: ${decision.outcome})\n`,
          )
        }
      }
      return { delivered: false }
    }

    const record = interactionAnswerRecord({
      connectionId,
      sessionId: event.source_session_id,
      event,
      attemptId: decision.attemptId,
      disposition: decision.action === 'apply' ? DELIVERED : decision.disposition,
    })
    if (event.kind === DISMISSAL_KIND && decision.action === 'apply') {
      // Persist cross-process lifecycle identity BEFORE publishing the inbox entry.
      // A failed state write must not leave a wake that no bridge can complete.
      try {
        const current = readState(connectionId)
        if (current?.session_id !== event.source_session_id || current?.connection_capability !== connectionCapability) throw Error('dismissal source authority changed')
        const inbox = inboxPathForConnection(connectionId)
        const text = fs.existsSync(inbox) ? fs.readFileSync(inbox, 'utf8') : ''
        const prefix = text.slice(0, text.lastIndexOf('\n') + 1)
        const held = { kind: DISMISSAL_KIND, event_id: event.event_id, question_id: event.question_id,
          claim_token: event.claim_token, attempt_id: decision.attemptId, connection_id: connectionId,
          session_id: event.source_session_id, started_at: new Date().toISOString(),
          inbox_offset_after: Buffer.byteLength(prefix + JSON.stringify(record) + '\n') }
        if (!patchConnectionState(connectionId, { interaction_continuation: held })) throw Error('dismissal state not persisted')
      } catch (error) {
        process.stderr.write(`devspec-remote-poll: dismissal persistence failed: ${error.message}\n`)
        await releaseUnappliedContinuation(event, decision.attemptId)
        return { delivered: false }
      }
    }
    if (!appendDurableRecord(connectionId, record)) {
      if (event.kind === DISMISSAL_KIND) patchState({ interaction_continuation: null })
      if (decision.action === 'apply' && decision.attemptId) {
        await releaseUnappliedContinuation(event, decision.attemptId)
      }
      return { delivered: false }
    }
    persistedInbox.interactionEventIds.add(event.event_id)

    if (decision.action !== 'apply') {
      // Recorded so redelivery is inert, but this generation must never execute.
      process.stderr.write(
        `devspec-remote-poll: interaction event ${event.event_id} settled (${decision.outcome})\n`,
      )
      return { delivered: false }
    }

    interactionContinuation = {
      event_id: event.event_id,
      ...(event.kind === DISMISSAL_KIND ? { kind: DISMISSAL_KIND } : { response_id: event.response_id }),
      claim_token: event.claim_token,
      question_id: event.question_id,
      attempt_id: decision.attemptId,
      connection_id: connectionId,
      session_id: event.source_session_id,
      started_at: new Date().toISOString(),
      // Delivery proof for the Stop hook: the wait's inbox cursor reaching this byte
      // means the answer events were flushed to the monitor (continuationDelivered).
      inbox_offset_after: inboxSizeFor(connectionId),
    }
    patchState({ interaction_continuation: interactionContinuation })
    pendingInteractionAck = questionEventAck(event)
    // The busy signal the poll already carries keepalives THIS attempt (never opens a
    // second one), so marking the turn active is what keeps Working truthful between
    // delivery and the model's own turn actually starting.
    writeTurnMarker(connectionId, { pickedUp: true })
    process.stdout.write(JSON.stringify({
      type: 'wake',
      reason: event.kind === DISMISSAL_KIND ? 'directed_question_dismissal' : 'directed_question_answer',
      question_id: event.question_id,
      inbox: inboxPathForConnection(connectionId),
      authoritative: false,
      executable: false,
    }) + '\n')
    return { delivered: true }
  }

  /**
   * The independent event lane. Returns `lane:true` for any response carrying events,
   * so the caller never re-reads it as a room/automation page: an event-only response
   * carries no canonical ingress by design and rejecting it as malformed would be a
   * lie about a perfectly valid delivery.
   */
  async function consumeInteractionEvents(res) {
    let offered
    try { offered = questionEventOffers(res, Boolean(connectionCapability)) } catch (error) {
      process.stderr.write(`devspec-remote-poll: ${error.message}\n`)
      return { lane: true, delivered: false }
    }
    if (offered.length === 0) return { lane: false, delivered: false }
    if (res.interaction_event_version !== INTERACTION_EVENT_VERSION) {
      process.stderr.write(
        `devspec-remote-poll: refused interaction events on an unsupported version; ` +
          `see ${INTERACTION_EVENT_CONTRACT_URI}\n`,
      )
      return { lane: true, delivered: false }
    }
    let delivered = false
    for (const candidate of offered) {
      const validated = validateInteractionEvent(candidate, { connectionId, sessionId })
      if (!validated.ok) {
        // Fails closed: no attempt, no inbox record, no ACK. A sibling connection's or
        // a stale session's event is left to expire rather than executed here.
        process.stderr.write(
          `devspec-remote-poll: rejected interaction event (${validated.error})\n`,
        )
        continue
      }
      const result = await applyInteractionEvent(validated.event)
      if (result.delivered) delivered = true
    }
    return { lane: true, delivered }
  }

  // --- THE tick: one held call for heartbeat + dispatches + room ---------------
  // Replaces heartbeat_connection + get_connection_dispatch + get_session_transcript.
  // `target_connection_id` command scoping is UNCHANGED and now enforced entirely
  // server-side: the endpoint stamps a message as a command only when it is addressed
  // to THIS connection, which is what stops one agent acting on another's dispatch
  // [devspec:3e76a6cc]. Nothing in the packaged response needs re-classifying here.
  async function pollOnce({
    waitMs,
    busy,
    workSubject = undefined,
    includeWorkSubject = false,
    progressMarker = null,
    checkTier,
    catchUp = false,
  }) {
    // Sampled per poll rather than cached: the whole point is to notice the moment a
    // listener stops existing, and a listener can die at any point during a hold.
    const listenerState = readState(connectionId)
    const listenerArmed = readListenerArmed(connectionId, listenerState)
    const unreadCommands = countUnconsumedCommands(
      connectionId,
      listenerState?.inbox_byte_offset,
    )
    // Negotiate the answer lane only while this connection can finish it, and carry
    // the capability the server requires for BOTH the claim and the ACK. An
    // unnegotiated poll neither wakes on nor consumes an event, by contract.
    const interactionArgs = interactionNegotiationArguments({
      enabled: true,
      connection_id: connectionId,
      connection_capability: connectionCapability,
    })
    const negotiatesInteraction = Object.keys(interactionArgs).length > 0
    const ack = negotiatesInteraction ? pendingInteractionAck : null
    const controlAck = pendingControlAck
    // Offers ride the same capability. A readiness never shares a poll with an answer's
    // ACK: the server hands over only an answer it has already recorded as applied.
    const offersNegotiable = commandOfferNegotiable({
      connectionCapability,
      sessionId,
      attachmentId: speechAttachmentId,
      catchUp,
    })
    const handoff = offersNegotiable && !ack ? pendingCommandHandoff : null
    // Anthropic refusing this agent for usage, recorded by the StopFailure hook
    // (usage-refusal.mjs): every poll says so while it stands, so DevSpec sends this
    // agent's check jobs to another agent.
    const usageRefusal = usageRefusalArguments(listenerState?.usage_refused_until, lastUsageRefusalSent, Date.now())
    if (handoff) {
      sentCommandHandoff = { ready: handoff, question_id: interactionContinuation?.question_id ?? null }
      lastSentHandoffKey = commandHandoffKey(handoff)
      process.stderr.write(
        `devspec-remote-poll: ${nowStamp()} handing the question's turn to message ${handoff.source_message_id}\n`,
      )
    }
    const response = await mcpToolsCall({
      mcpUrl,
      token,
      ...(negotiatesInteraction || offersNegotiable ? { connectionCapability } : {}),
      name: 'poll_connection',
      arguments: {
        connection_id: connectionId,
        agent_name: agentName,
        ...remoteIngressNegotiationArguments(),
        ...(transcriptStore ? transcriptPollArguments(transcriptStore) : {}),
        ...knownInstructionTierArguments(listenerState),
        ...interactionArgs,
        ...(ack ? questionEventAckArguments(ack) : {}),
        ...commandOfferArguments({ negotiable: offersNegotiable, ready: handoff }),
        control_verbs: carriedControlsNow(),
        ...(controlAck ? { control_ack: controlAck } : {}),
        wait_ms: waitMs,
        ...pollCursorArguments({ liveCursorV2, legacyCursor, catchUpCursor, needsSeed: catchUp }),
        ...(dispatchCursor ? { dispatch_cursor: dispatchCursor } : {}),
        ...(busy !== null && busy !== undefined ? { busy } : {}),
        ...(includeWorkSubject ? { work_subject: workSubject } : {}),
        ...(progressMarker ? { progress_marker: progressMarker } : {}),
        ...(checkTier ? { check_tier: checkTier } : {}),
        ...(catchUp ? { catch_up: true } : {}),
        ...(listenerArmed !== null ? { listener_armed: listenerArmed } : {}),
        unread_commands: unreadCommands,
        ...usageRefusal,
      },
      // A held request MUST have a client ceiling — fetch has no default timeout, so
      // a silently-dropped connection would wedge the loop with no heartbeat at all.
      timeoutMs: waitMs + POLL_HTTP_GRACE_MS,
      // Abort the hold the instant the owning agent process dies. Without this the
      // anti-zombie check could only run between polls, leaving the Agents page
      // showing Live for the length of a hold after the terminal is gone.
      isAlive: () => !ownerAnchor || ownerAlive(ownerAnchor),
    })
    if (Object.hasOwn(usageRefusal, 'usage_refused_until')) lastUsageRefusalSent = usageRefusal.usage_refused_until
    // Only a poll that actually returned carried the ACK. A thrown poll leaves it
    // queued, and a lost ACK is recovered by the dedupe path on redelivery anyway —
    // at-least-once means the answer is never the thing that gets lost.
    if (ack && pendingInteractionAck === ack) pendingInteractionAck = null
    if (controlAck && pendingControlAck === controlAck) pendingControlAck = null
    // A readiness is one exchange. What the server made of it is read from this
    // response (the message delivered, or stale); a fresh offer earns the next one.
    if (handoff && pendingCommandHandoff === handoff) pendingCommandHandoff = null
    return response
  }

  function persistCanonicalCursorState(res, ingress, drainingContinuation, instructionContextDelivered = false) {
    const next = advancePollCursors(
      { liveCursorV2, legacyCursor, catchUpCursor },
      res,
      ingress,
      { drainingContinuation },
    )
    liveCursorV2 = next.liveCursorV2
    legacyCursor = next.legacyCursor
    catchUpCursor = next.catchUpCursor
    patchState({
      cursor_v2: liveCursorV2,
      cursor_after_message_id: legacyCursor,
      catch_up_cursor: catchUpCursor,
      canonical_window: ingress.window,
      canonical_envelope_id: ingress.envelope_id,
      ...(instructionContextDelivered && res.instruction_tiers_version === 1 && typeof res.instruction_tiers_hash === 'string' ? {
        instruction_tiers_version: res.instruction_tiers_version, instruction_tiers_hash: res.instruction_tiers_hash,
      } : {}),
    })
  }

  /** What the module carries out now, keeping the last answer through a write in progress. */
  function carriedControlsNow() {
    let text = ''
    try {
      text = fs.readFileSync(carriedControlsPath(os.homedir(), connectionId), 'utf8')
    } catch {
      /* no report: the module is not loaded here */
    }
    const carried = carriedControls(text, Date.now())
    if (carried !== null) lastCarriedControls = carried
    return lastCarriedControls
  }

  /**
   * Give a control to the module when it carries that verb out, or hand it back on
   * the next poll when nothing here does: an older Claude Code, a `-p` run, a module
   * that stopped, or a verb this plugin does not carry out. Either way the slot is freed.
   */
  function handOverControl(control) {
    if (carriedControlsNow().includes(control.verb)) {
      writePrivateJson(pendingControlPath(os.homedir(), connectionId), {
        id: control.id,
        verb: control.verb,
        ...(control.args ? { args: control.args } : {}),
        received_at: new Date().toISOString(),
      })
      process.stderr.write(`devspec-remote-poll: ${nowStamp()} owner control ${control.verb} handed to Claude Code\n`)
      return
    }
    pendingControlAck = control.id
    process.stderr.write(`devspec-remote-poll: ${nowStamp()} owner control ${control.verb} is not carried out here; handing it back\n`)
  }

  async function openCommandRequests(commands) {
    const call = (args) => mcpToolsCall({
      mcpUrl,
      token,
      connectionCapability,
      name: 'report_request',
      arguments: args,
      timeoutMs: 5_000,
    })
    for (const command of Array.isArray(commands) ? commands : []) {
      try {
        await openRequest({
          connectionId,
          kind: 'command',
          provenanceRef: command?.delivery?.provenance_ref,
          messageId: command?.message_id,
          call,
          dir: CONNECTIONS_DIR,
        })
      } catch {
        /* see above: an unopened request changes nothing that worked before */
      }
    }
  }

  /** Canonical transcript/control channel. Legacy conversational arrays stay inert. */
  async function consumeCanonicalIngress(res) {
    const normalized = normalizeRemoteIngressV1(res?.ingress, connectionId)
    if (!normalized.ok) {
      process.stderr.write(
        `devspec-remote-poll: rejected canonical ingress (${normalized.error}); ` +
          `see ${REMOTE_INGRESS_RESOURCE_URI}\n`,
      )
      return { ok: false, delivered: false }
    }

    const ingress = normalized.envelope
    const drainingContinuation = Boolean(catchUpCursor || (needsSeed && liveCursorV2))
    // The request was part of the history drain: the seed poll or a catch-up page.
    const drainPoll = Boolean(needsSeed || catchUpCursor)

    // The local transcript FIRST, then the room file, then the inbox record, then
    // the cursor (items 1a4f0246, 7fe8e3d1). A wake points the agent at the
    // command's line in the transcript, so that line must be on disk before the
    // inbox record that wakes anybody. A crash anywhere re-polls the same page, and
    // applying a page twice is a no-op. A failed transcript write never holds the
    // cursor or a command back: the copy says it is incomplete, and a restart
    // re-drains it from the server.
    if (transcriptStore && typeof res?.session_id === 'string') {
      const applied = applyIngressToStore(transcriptStore, ingress, { sessionId: res.session_id, drainPoll })
      if (applied.applied) {
        observeSessionActivity(transcriptStore, isSessionActivityV1(ingress.session_activity) ? ingress.session_activity : null)
        observeSessionEvents(transcriptStore, isSessionEventsV1(ingress.session_events) ? ingress.session_events : null)
        if (!persistTranscriptStore(transcriptStore)) {
          process.stderr.write('devspec-remote-poll: transcript write failed; the copy is marked incomplete\n')
        }
        if (takePendingRedrain(transcriptStore)) {
          process.stderr.write('devspec-remote-poll: transcript disagrees with the room; re-reading its history\n')
          redrainRequested = true
        }
      }
    }
    // Refresh the room-state file on ANY changed poll, not only on one that
    // carries a command (item 62f132c9). This is the half that makes a long turn
    // safe: the command says how the room looked when it was sent, and this is
    // what lets the agent find out how the room looks when it actually replies.
    const activity = sessionActivityView(transcriptStore)
    roomFileSeen = writeRoomState(connectionId, res, roomFileSeen, {
      transcript: transcriptSummary(transcriptStore),
      activity,
    })

    let channel = 'context'
    if (normalized.wake) {
      channel = 'command'
    } else if (ingress.wake.kind === 'control' && ingress.wake.active && ingress.delivery_state === 'live') {
      channel = 'control'
    } else if (ingress.wake.kind === 'system_notice' && ingress.wake.active && ingress.delivery_state === 'live') {
      channel = 'system_notice'
    }
    const roomChanges = channel === 'command' ? roomChangesSince(res, activity, roomAnnounced) : null

    const instructionContextFile = channel === 'command' ? captureInstructionContext(connectionId, res) : null
    // Each command is a request this agent now carries (item 7a4d04fd), opened
    // BEFORE the inbox record that wakes anybody, so the wake finds it and every
    // write the work makes names whose request it serves, even after a background
    // task or a wait wakes the agent again. It joins a turn only once Claude Code
    // delivers it (mirror-turn.mjs). A request that cannot be opened (an older
    // server, a closed command) only leaves DevSpec to resolve who asked itself.
    if (channel === 'command' && connectionCapability) await openCommandRequests(ingress.commands)
    const persisted = appendCanonicalInbox(connectionId, ingress, persistedInbox, {
      sessionId,
      instructionContextFile,
      wakeContext: roomChanges
        ? commandWakeContext(transcriptStore, ingress, { connectionId, roomChanged: roomChanges.changed })
        : null,
      channel,
      questionHandoff: sentCommandHandoff?.question_id
        ? { question_id: sentCommandHandoff.question_id, source_message_id: sentCommandHandoff.ready.source_message_id }
        : null,
      projectIncidents: isProjectIncidentsProjectionV1(res?.project_incidents) ? res.project_incidents : null,
    })
    if (!persisted.ok) return { ok: false, delivered: false }

    // Only remember what we announced once the record is on disk. A crash between
    // the write and this line repeats the announcement; the other order loses it.
    if (persisted.appended && roomChanges) roomAnnounced = roomChanges.seen
    persistCanonicalCursorState(res, ingress, drainingContinuation, Boolean(persisted.appended && instructionContextFile))

    if (normalized.reason === 'unavailable_attachment') {
      process.stderr.write(
        'devspec-remote-poll: canonical command rejected before wake: unavailable attachment\n',
      )
    }
    if (!persisted.appended) return { ok: true, delivered: false }

    if (channel === 'command') {
      process.stdout.write(JSON.stringify({
        type: 'canonical_ingress_persisted',
        authoritative: false,
        executable: false,
        preview: null,
        envelope_id: ingress.envelope_id,
        command_message_ids: persisted.executeMessageIds,
        note: 'Poller stdout is notification only; execute only the canonical inbox record.',
      }) + '\n')
      process.stdout.write(JSON.stringify({
        type: 'wake',
        reason: 'canonical_conversational_command',
        count: persisted.executeMessageIds.length,
        inbox: inboxPathForConnection(connectionId),
        continuous: true,
        authoritative: false,
        executable: false,
      }) + '\n')
      // Commands that start a turn are started by name as they are handed over. One
      // handed over while a turn is running reaches the model at its next step, and the
      // prompt hook names it then (mirror-turn.mjs): naming it here would start it
      // before the model has it, and a turn ending meanwhile would finish it unseen.
      const startsTurn = !turnIsLive(readTurnMarker(connectionId), { activity: readTurnActivity(connectionId, CONNECTIONS_DIR) })
      const cmds = deliveredCommands(ingress, persisted.executeMessageIds)
      const cmdMessageId = cmds.at(-1)?.messageId ?? persisted.executeMessageIds.at(-1) ?? null
      const cmdSubject = cmdMessageId ? normalizeWorkSubject({ kind: 'command', id: cmdMessageId }) : null
      // Only update `.turn` and `workSubject` when this command actually starts a turn.
      // When a previous turn is still live, command pickup is deferred to `mirror-turn.mjs`
      // so the running turn's `workSubject` is never overwritten prematurely (decision 6459a009).
      if (startsTurn) {
        writeTurnMarker(connectionId, { workSubject: cmdSubject, pickedUp: cmds.length > 0 })
        await nameCommandPickups(cmds)
      }
      patchState({ last_owner_wake_at: new Date().toISOString() })
      if (persisted.handedOff) {
        // The server retired the question's attempt in the same transaction that opened
        // this message, so the continuation is no longer ours to keep alive or complete.
        // The turn marker just written carries Working on for the message instead.
        clearInteractionContinuation('command_handoff')
        forgetCommandHandoff()
      }
    } else if (channel === 'control') {
      // An owner control is carried out by the plugin's module, never by the model,
      // so it wakes nobody (item cbf3d758, control-relay.mjs).
      handOverControl(ingress.control)
    } else if (channel === 'system_notice') {
      process.stdout.write(JSON.stringify({
        type: 'canonical_system_notices_persisted',
        authoritative: false,
        executable: false,
        envelope_id: ingress.envelope_id,
        notice_ids: persisted.executeNoticeIds,
        note: 'Poller stdout is notification only; read the canonical inbox record.',
      }) + '\n')
      process.stdout.write(JSON.stringify({
        type: 'wake',
        reason: 'exact_connection_system_notice',
        count: persisted.executeNoticeIds.length,
        inbox: inboxPathForConnection(connectionId),
        continuous: true,
        authoritative: false,
        executable: false,
      }) + '\n')
    }
    return { ok: true, delivered: true }
  }

  /**
   * Independent explicit dispatch channel: automation runs and check jobs; task
   * assignments and every other shape are rejected.
   */
  function consumeWakeDispatches(res) {
    if (!Array.isArray(res?.dispatches)) {
      process.stderr.write('devspec-remote-poll: rejected malformed dispatches channel\n')
      return { ok: false, delivered: false }
    }
    const nextDispatchCursor =
      typeof res.dispatch_cursor === 'string' ? res.dispatch_cursor : dispatchCursor
    const persisted = appendWakeDispatches(
      connectionId,
      res.dispatches,
      nextDispatchCursor,
      persistedInbox,
      sessionId,
      appendDurableRecord,
      {
        projectIncidents: isProjectIncidentsProjectionV1(res?.project_incidents)
          ? res.project_incidents
          : null,
      },
    )
    if (!persisted.ok) {
      process.stderr.write(`devspec-remote-poll: rejected dispatch (${persisted.error})\n`)
      return { ok: false, delivered: false }
    }
    // Only now is the complete response dispatch set durable/deduped.
    dispatchCursor = nextDispatchCursor
    patchState({
      dispatch_cursor: dispatchCursor,
      // Diagnostic only: nothing reads this back, and dedupe uses the inbox index
      // itself. The newest 200 keep a state file that is rewritten on every poll small.
      delivered_dispatch_ids: [...persistedInbox.dispatchIds].slice(-200),
    })
    const runs = persisted.appended - persisted.checkJobs
    if (runs > 0) {
      const automationDispatches = res.dispatches.filter((d) => d?.kind === 'automation_run' && typeof d.run_id === 'string')
      const runId = automationDispatches.at(-1)?.run_id ?? null
      const runSubject = runId ? normalizeWorkSubject({ kind: 'automation_run', id: runId }) : null
      process.stdout.write(JSON.stringify({
        type: 'wake',
        reason: 'automation_run',
        count: runs,
        inbox: inboxPathForConnection(connectionId),
        authoritative: false,
        executable: false,
      }) + '\n')
      // A dispatch never takes over a live turn's subject (item 26eaa2c9).
      const turnUpdate = automationDispatchTurnUpdate({
        turnLive: turnIsLive(readTurnMarker(connectionId), { activity: readTurnActivity(connectionId, CONNECTIONS_DIR) }),
        runSubject,
      })
      if (turnUpdate) writeTurnMarker(connectionId, turnUpdate)
    }
    // A check job opens no turn here. Busy follows the turn the wake starts (or
    // the one it is delivered into, which it leaves as it is: item 108de10f), from
    // Claude Code's own prompt and Stop hooks, so it never says Working before the
    // agent is, and never restarts a running turn's clock, which would detach that
    // turn's own background work (mirror-turn.mjs). DevSpec reads busy to decide
    // when a job has been left (`semantics.check_job.busy` in the remote ingress
    // contract), so busy has to be the turn and nothing else.
    if (persisted.checkJobs > 0) {
      process.stdout.write(JSON.stringify({
        type: 'wake',
        reason: 'check_job',
        count: persisted.checkJobs,
        inbox: inboxPathForConnection(connectionId),
        authoritative: false,
        executable: false,
      }) + '\n')
    }
    return { ok: true, delivered: persisted.appended > 0 }
  }

  process.stderr.write(
    `devspec-remote-poll: long-poll mode connection=${connectionId} session=${sessionId || '(none)'} inbox=${inboxPathForConnection(connectionId)}\n`,
  )

  function handlePermanentEnd(reason = 'ended_from_ui') {
    if (shuttingDown) return
    shuttingDown = true
    disableLocalState({ connectionId, reason })
    process.stdout.write(
      JSON.stringify({
        type: 'session_ended',
        reason,
        recoverable: false,
        connection_id: connectionId,
        message: 'Remote control was ended. Local poller stopping; do not restart.',
      }) + '\n',
    )
    process.stderr.write(`devspec-remote-poll: ended (${reason}) — disabling and exiting\n`)
    process.exit(1)
  }

  // Turn-active state carried across loop ticks so we emit activity verbs on the
  // TRANSITION (see verbForTurnTransition): pickup on start, keepalive each tick
  // while active, complete on end. Starts false (no turn at boot).
  let prevTurnActive = false
  // First tick is a SEED: ask for the catch-up window and filter already-answered
  // history out of the commands. Re-armed on a server-side reattach, which lands us
  // in a room we have never read.
  let needsSeed = true
  let consecutiveEmpty = 0
  let consecutiveErrors = 0
  // Consecutive teardowns the server would not attribute to a person. Reset by any
  // clean poll, so only a SUSTAINED absence stands the poller down (brief e691c68a).
  let consecutiveRecoverableEnds = 0

  const pushGate = createPushGate()
  if (process.env.DEVSPEC_DISABLE_SSE !== '1') {
    openPushChannel({
      mcpUrl,
      token: () => token,
      connectionId,
      connectionCapability: () => connectionCapability,
      onEvent: (evt) => {
        pushGate.onEvent(evt)
        if (evt.kind === 'ended') {
          if (evt.endReason && PERMANENT_END_REASONS.includes(evt.endReason)) {
            handlePermanentEnd(evt.endReason)
          }
        }
      },
      onDisconnect: () => {
        pushGate.onDisconnect()
      },
      onFallback: (reason) => {
        pushGate.onDisconnect()
        process.stderr.write(
          `devspec-remote-poll: SSE push unavailable (${reason}) — using poll_connection\n`,
        )
      },
    })
  }

  // eslint-disable-next-line no-constant-condition
  while (true) {
    // This poller's own log, held to its size limit as it runs (poll-log.mjs).
    trimLogFile(path.join(CONNECTIONS_DIR, `${connectionId}.poll.log`))
    if (
      !needsSeed &&
      !catchUpCursor &&
      !redrainRequested &&
      !pendingInteractionAck &&
      !pendingControlAck &&
      !pendingCommandHandoff
    ) {
      await pushGate.waitIfIdle({
        shouldWakeImmediately: () => {
          const s = readState(connectionId)
          if (s && s.enabled === false) return true
          if (ownerAnchor && !ownerAlive(ownerAnchor)) return true
          const m = readTurnMarker(connectionId)
          const liveNow = turnIsLive(m, { activity: readTurnActivity(connectionId, CONNECTIONS_DIR) })
          if (liveNow !== prevTurnActive) return true
          if (liveNow) {
            const subNow = normalizeWorkSubject(m?.workSubject)
            if (subNow && workSubjectKey(subNow) !== lastWorkSubjectSentKey) return true
          }
          const nextCont = activeContinuation(s?.interaction_continuation, {
            connectionId,
            sessionId,
          })
          if (Boolean(nextCont) !== Boolean(interactionContinuation)) return true
          return false
        },
      })
    }

    const liveState = readState(connectionId)
    if (liveState && liveState.enabled === false) {
      process.stderr.write('devspec-remote-poll: disabled — exiting\n')
      process.exit(1)
    }
    // The current token for this connection's own sign-in, renewed past half its life.
    const credentialNow = await connectionCredential(liveState ?? state ?? {})
    if (credentialNow.ok) {
      token = credentialNow.token
    } else if (credentialNow.reason === 'signed_out' || credentialNow.reason === 'identity_changed') {
      standDownSignedOut(connectionId, credentialNow.error)
      process.exit(1)
    }
    refreshSessionTitle(liveState)
    // A reconnect may rotate the capability, and the Stop hook or the model-facing
    // bridge may have resolved the continuation since the last tick. Both facts live
    // in state and are owned by whoever wrote them, so re-read rather than cache.
    if (typeof liveState?.connection_capability === 'string' && liveState.connection_capability) {
      connectionCapability = liveState.connection_capability
    }
    interactionContinuation = activeContinuation(liveState?.interaction_continuation, {
      connectionId,
      sessionId,
    })
    // A reattach to a DIFFERENT session ends this continuation's authority for good —
    // the server validates the attempt against the connection's current session. A
    // plain detach does NOT: V1 supports detach/reattach and same-row revival, so a
    // sessionless moment leaves the continuation held and resumable.
    if (!interactionContinuation && liveState?.interaction_continuation &&
        sessionId && liveState.interaction_continuation.session_id !== sessionId) {
      patchState({ interaction_continuation: null })
      pendingInteractionAck = null
    }
    // A handoff belongs to the exact question attempt it names. If that attempt ended
    // some other way (the reply was posted, or the turn ended), the held message now
    // arrives through the ordinary path and nothing was handed over.
    const handoffAttempt = (pendingCommandHandoff ?? sentCommandHandoff?.ready)?.attempt_id
    if (handoffAttempt && interactionContinuation?.attempt_id !== handoffAttempt) forgetCommandHandoff()
    // NOTE: local state is read ONLY to observe a local stop (enabled === false).
    // Attachment is NOT adopted from it — the server (now the poll response's
    // session_id, read from the live markers) is the sole authority for which session
    // this connection is attached to (see the resolveServerAttachment call below).
    // Overriding the server from the local file made the two fight and ping-pong the
    // transcript cursor on a web-driven detach the local file never learned about
    // (item edea1a91).

    if (ownerAnchor && !ownerAlive(ownerAnchor)) {
      process.stderr.write(`devspec-remote-poll: owner process ${ownerAnchor} gone — stopping\n`)
      process.stdout.write(
        JSON.stringify({ type: 'session_ended', reason: 'owner_gone', connection_id: connectionId }) + '\n',
      )
      await offlineAndExit('owner_gone', 1)
      return
    }

    // Agent-authoritative "working": re-assert busy while the turn is live. Live is what
    // Claude Code shows (held for this command's own background work, or a tool call
    // recently), never a clock from pickup (turn-liveness.mjs, item 9e8dda57).
    const readTurn = () => {
      const m = readTurnMarker(connectionId)
      const active = turnIsLive(m, { activity: readTurnActivity(connectionId, CONNECTIONS_DIR) })
      return { marker: m, turnActive: active, progressMarker: active ? readTurnProgressMarker(connectionId, m, CONNECTIONS_DIR) : null }
    }
    const before = readTurn()

    // Emit the connection activity verb off the turn-active transition (pickup /
    // keepalive / complete, item 71a8b201, 2145bd84). Best-effort inside
    // emitActivityVerb — a failed verb never breaks the loop.
    const verb = verbForTurnTransition(prevTurnActive, before.turnActive)
    await emitActivityVerb(verb, { marker: before.marker, progressMarker: before.progressMarker })
    prevTurnActive = before.turnActive

    // What the held poll asserts is read AFTER the verb (item b512e247). A pickup can
    // wait seconds on DevSpec, and the turn may end meanwhile: a typed prompt's Stop
    // no longer waits for its pickup, so asserting busy from the read taken before
    // it reported a turn that had already stopped as Working again. A turn that
    // ended meanwhile still gets its completion on the next lap (prevTurnActive).
    const { marker, turnActive, progressMarker } = verb ? readTurn() : before
    const currentWorkSubject = turnActive ? normalizeWorkSubject(marker?.workSubject) : null
    let busyArg = null
    if (turnActive) busyArg = true
    else if (lastBusySent === true) busyArg = false

    let includeWorkSubject = false
    let workSubjectArg = undefined
    if (turnActive && currentWorkSubject) {
      includeWorkSubject = true
      workSubjectArg = currentWorkSubject
    } else if (!turnActive && (lastBusySent === true || (lastWorkSubjectSentKey !== null && lastWorkSubjectSentKey !== 'null'))) {
      includeWorkSubject = true
      workSubjectArg = null
    }

    // Cadence from connection STATE — with long-poll this picks the HOLD LENGTH,
    // not a gap. Both tiers deliver instantly; check_tier is 'responsive' either way
    // because the UI's latency copy would now be lying if it said otherwise.
    const tier = cadenceFor({ attached: !!sessionId, turnActive })
    if (tier.tier !== lastTier) {
      lastTier = tier.tier
      process.stderr.write(`devspec-remote-poll: cadence → ${tier.tier} (hold ${tier.waitMs}ms)\n`)
      patchState({ check_tier: tier.tier })
    }

    // --- ONE held call: heartbeat + dispatches + room, in one response ---------
    // A seed poll starts a history drain of the transcript copy; everything the
    // drain re-emits is kept, and anything it no longer finds is not the room's.
    if (needsSeed && transcriptStore && !transcriptStore.backfill.draining) beginDrain(transcriptStore)

    let res = null
    // A backward history page cannot see a message that arrived after the drain
    // began, so it never answers a wake; the seed and live polls do.
    const historyPage = Boolean(catchUpCursor)
    const poll = pushGate.beginPoll(tier.waitMs)
    try {
      res = await pollOnce({
        waitMs: poll.waitMs,
        busy: busyArg,
        workSubject: workSubjectArg,
        includeWorkSubject,
        progressMarker,
        checkTier: tier.checkTier,
        catchUp: needsSeed,
      })
      // The poll carried the busy / work_subject assertions server-side, so they are now sent.
      if (busyArg !== null) lastBusySent = busyArg
      if (includeWorkSubject) lastWorkSubjectSentKey = workSubjectKey(workSubjectArg)
      // "Nothing new" from a poll that could not check the room is a failed poll:
      // it takes the failure path below, so its wake stays owed and the retry
      // waits out the growing back-off rather than hammering a struggling server.
      if (pollCheckedNothing(res)) {
        throw new Error('DevSpec answered without checking the room (marker_read: unavailable)')
      }
      consecutiveErrors = 0
    } catch (e) {
      // Nothing was read, so the next lap polls again after the back-off below
      // instead of sleeping until the next wake or the safety timer.
      pushGate.requestPoll()
      if (e?.code === 'owner_gone') {
        // The hold was aborted because the agent process died mid-poll — same
        // teardown as the top-of-loop check, just without waiting out the hold.
        process.stderr.write(`devspec-remote-poll: owner process gone during poll — stopping\n`)
        process.stdout.write(
          JSON.stringify({ type: 'session_ended', reason: 'owner_gone', connection_id: connectionId }) + '\n',
        )
        await offlineAndExit('owner_gone', 1)
        return
      }
      if (catchUpCursor && isCatchUpCursorRefusal(e)) {
        process.stderr.write('devspec-remote-poll: server refused the catch-up cursor; re-reading the room\n')
        catchUpCursor = null
        needsSeed = true
        patchState({ catch_up_cursor: null })
        continue
      }
      // DevSpec refused the credential itself (the person disconnected Claude Code on the
      // Agent setup page, or the sign-in is no longer valid): retrying cannot fix that,
      // so stand down and say what to do, once, where the model will see it.
      const refused = refusedCredentialMessage(e, { endpoint: mcpUrl, source: credentialSource })
      if (refused) {
        // Another process may have renewed the sign-in while this call was in flight:
        // a newer token for the same sign-in is worth one more try before giving up.
        const renewed = await connectionCredential(readState(connectionId) ?? state ?? {})
        if (e?.serverCode !== 'signed_out' && renewed.ok && renewed.token !== token) {
          token = renewed.token
          continue
        }
        standDownSignedOut(connectionId, refused)
        process.exit(1)
      }
      consecutiveErrors++
      const rateLimited = /rate limit/i.test(e?.message || '')
      const backoff = errorBackoffMs(consecutiveErrors, { rateLimited })
      process.stderr.write(
        `devspec-remote-poll: poll failed (${consecutiveErrors}): ${e.message} — retrying in ${backoff}ms\n`,
      )
      await sleep(backoff)
      continue
    }

    // Terminal end (UI End / already ended / torn down mid-hold). One check now
    // covers what isTerminalEnded(heartbeat) used to: the poll IS the heartbeat.
    const terminal = pollTerminalReason(res)
    if (terminal && terminal.recoverable) {
      // The server says gone, but will not attribute it to a person — so we do not
      // treat it as one. This is the redeploy case: during a container swap
      // poll_connection briefly cannot see a row that is perfectly alive, and the
      // old code disabled the agent permanently on the strength of it. Ride it out.
      consecutiveRecoverableEnds++
      pushGate.requestPoll()
      const label = terminal.reason ? `${terminal.status} (${terminal.reason})` : terminal.status
      if (consecutiveRecoverableEnds < RECOVERABLE_TERMINAL_MAX) {
        const backoff = errorBackoffMs(consecutiveRecoverableEnds)
        process.stderr.write(
          `devspec-remote-poll: ${label} — recoverable, not a UI end; ` +
            `retrying in ${backoff}ms (${consecutiveRecoverableEnds}/${RECOVERABLE_TERMINAL_MAX})\n`,
        )
        await sleep(backoff)
        continue
      }
      // Out of patience. Stand down, but stamp the REAL reason: the wait reads
      // `enabled:false` and wakes the agent, and because ended_from_ui stays false
      // the agent is free to re-register this bond rather than staying dead.
      process.stderr.write(
        `devspec-remote-poll: ${label} — still gone after ${RECOVERABLE_TERMINAL_MAX} tries; ` +
          `standing down (recoverable — re-register to resume)\n`,
      )
      disableLocalState({ connectionId, reason: terminal.reason || 'server_ended' })
      process.stdout.write(
        JSON.stringify({
          type: 'session_ended',
          reason: terminal.reason || 'server_ended',
          recoverable: true,
          connection_id: connectionId,
          message:
            'Connection is no longer on the server. This was NOT a UI end — ' +
            're-register the same bond to resume.',
        }) + '\n',
      )
      process.exit(1)
    }
    if (terminal) {
      // A deliberate human end ('ui' / 'local_stop'). This is the one case that
      // must stick — item 32e423fb exists so a UI End stops a zombie poller.
      const reason = terminal.reason || 'ended_from_ui'
      disableLocalState({ connectionId, reason })
      process.stdout.write(
        JSON.stringify({
          type: 'session_ended',
          reason,
          recoverable: false,
          connection_id: connectionId,
          message: 'Remote control was ended. Local poller stopping; do not restart.',
        }) + '\n',
      )
      process.stderr.write(`devspec-remote-poll: ended (${reason}) — disabling and exiting\n`)
      process.exit(1)
    }
    // A clean poll clears the recoverable streak — a blip that resolves is over.
    consecutiveRecoverableEnds = 0

    // Server-authoritative attachment — still the SOLE adoption path, now sourced
    // from the poll response's `session_id` (read from the markers, so it is the
    // CURRENT attachment and never a value memorised at connect time). A web
    // attach/detach changes it server-side without touching local state; local state
    // is written FROM this, never used to override it (item edea1a91).
    const adopt = resolveServerAttachment(sessionId, res)
    if (adopt.changed) {
      process.stderr.write(
        `devspec-remote-poll: server attachment ${sessionId || '(none)'} → ${adopt.sessionId || '(none)'}\n`,
      )
      sessionId = adopt.sessionId
      legacyCursor = null
      liveCursorV2 = null
      catchUpCursor = null
      needsSeed = true
      // A different room gets its own copy; the old one is left as it was.
      transcriptStore = sessionId ? loadTranscriptStore(connectionId, sessionId) : null
      redrainRequested = false
      roomAnnounced = {}
      speechAttachmentId = null
      forgetCommandHandoff()
      // The new room's title is read on the next tick; the old one's name goes now.
      titleReadAt = 0
      patchState({
        session_id: sessionId,
        cursor_after_message_id: null,
        cursor_v2: null,
        catch_up_cursor: null,
        // The old room's attachment admits no terminal turn in the new one.
        speech_attachment_id: null,
        attached_at: null,
        session_title: null,
        session_title_for: null,
      })
      continue
    }

    // The attachment this connection holds now. A different one is a different
    // attachment generation, and no offer or readiness from the old one carries over.
    const attachmentNow = typeof res.speech_attachment_id === 'string' && res.speech_attachment_id
      ? res.speech_attachment_id
      : null
    if (attachmentNow !== speechAttachmentId) {
      speechAttachmentId = attachmentNow
      forgetCommandHandoff()
    }
    // The prompt hook admits the owner's terminal turns against this exact
    // attachment (item 718825fc, local-turn.mjs). Compared with the FILE rather than
    // memory, so a record lost to a concurrent hook write is put back on the next poll.
    const attachmentRecord = attachmentFromPoll(res)
    const recorded = readState(connectionId)
    if (recorded && ((recorded.speech_attachment_id ?? null) !== attachmentRecord.speech_attachment_id ||
        (recorded.attached_at ?? null) !== attachmentRecord.attached_at)) {
      patchState(attachmentRecord)
    }

    if (res.changed === true) {
      // Directed-question answers are their own response lane and must be read before
      // the room channels: an event-only response deliberately carries no canonical
      // ingress, so reading it as a room page would reject a valid delivery.
      const interaction = await consumeInteractionEvents(res)
      if (interaction.lane) {
        if (interaction.delivered) {
          consecutiveEmpty = 0
          continue
        }
        // Nothing applied (deduped, settled, or waiting for a startable generation).
        // Same backoff as any other changed-but-empty turn, so a marker that stays hot
        // cannot spin the loop.
        consecutiveEmpty++
        await sleep(emptyTurnBackoffMs(consecutiveEmpty, tier.waitMs))
        continue
      }
      // Conversational commands/context come only from canonical ingress. Explicit
      // automation runs and check jobs remain an independent top-level channel with
      // their own clock.
      const automations = consumeWakeDispatches(res)
      const canonical = await consumeCanonicalIngress(res)
      if (canonical.ok) {
        needsSeed = redrainRequested
        redrainRequested = false
        // The room page was read and applied, and so was the run/check-job batch
        // beside it. An event-only answer (the lane above), a rejected page or an
        // unsaved batch answers no wake (requirement 3ea2b201).
        if (!historyPage && automations.ok) pushGate.acknowledge(poll.ticket)
      }
      // A message held behind our answered question: when the answer is settled, the
      // next poll carries the readiness, and that is worth making at once.
      const handOverNow = considerCommandOffer(res)
      if (automations.delivered || canonical.delivered) {
        consecutiveEmpty = 0
        continue // something real landed — go straight back to holding
      }
      if (handOverNow) continue
      // Changed but nothing to deliver. An independent cursor keeps a persistent
      // automation marker from staying hot, and this backoff keeps ANY future marker
      // of that shape from hot-looping.
      consecutiveEmpty++
      const floor = emptyTurnBackoffMs(consecutiveEmpty, tier.waitMs)
      if (consecutiveEmpty === 1 || consecutiveEmpty % 10 === 0) {
        process.stderr.write(
          `devspec-remote-poll: empty change (${consecutiveEmpty}) — backing off ${floor}ms\n`,
        )
      }
      await sleep(floor)
      continue
    }

    // changed:false — upgrade a legacy cursor from the server echo, but never let an
    // older-page drain replace the live after-cursor. No inbox persistence is needed
    // because no records were delivered.
    if (!catchUpCursor && typeof res.cursor_v2 === 'string' && res.cursor_v2) {
      liveCursorV2 = res.cursor_v2
    }
    if (typeof res.cursor === 'string' && res.cursor) legacyCursor = res.cursor
    patchState({ cursor_v2: liveCursorV2, cursor_after_message_id: legacyCursor })
    // A seed with nothing to catch up is an empty room: its drain is complete.
    if (needsSeed && transcriptStore?.backfill.draining) {
      completeEmptyDrain(transcriptStore)
      persistTranscriptStore(transcriptStore)
    }
    needsSeed = false
    consecutiveEmpty = 0
    // A live read that found nothing waiting answers every wake it could see.
    if (!historyPage) pushGate.acknowledge(poll.ticket)
  }
}

// Run the loop only when executed directly (skipped when imported for tests).
const isMain = isEntryPoint(import.meta.url)

if (isMain) {
  main().catch((e) => {
    process.stderr.write(`devspec-remote-poll: ${e.message}\n`)
    process.exit(1)
  })
}
