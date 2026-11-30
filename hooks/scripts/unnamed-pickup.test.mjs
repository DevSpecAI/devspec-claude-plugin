#!/usr/bin/env node
/**
 * Real-poller + mirror-turn integration tests for item 2145bd84 (absorbing 0f55a3ce):
 *
 * Proves that:
 * - `automation_run`, `check_job`, `server_notice`, `system_notice`, and `terminal`
 *   turns NEVER send an unnamed `report_pickup({ connection_id })`, leave a concurrent
 *   waiting room command `pending`, mechanically report `busy: true` + exact
 *   `work_subject` + `progress_marker`, and cleanly close via
 *   `report_complete({ command_turn_unbound: true })` + `busy: false, work_subject: null`.
 * - Room commands still send exact named `report_pickup({ connection_id, command_turn_id, command_message_id })`.
 * - Typed terminal prompts send exact `startLocalTurn` (`local_activity_version: 1`)
 *   when attached (never triggering a duplicate unnamed pickup from the poller), and
 *   `report_pickup({ connection_id, work_subject: { kind: 'terminal' } })` when sessionless.
 * - Held Stops for owned background work preserve `work_subject` on `.turn` until all
 *   owned work finishes.
 * - Keepalive `No working attempt to keep alive` on a live non-command turn never clears `.turn`.
 *
 * Run: node --test hooks/scripts/unnamed-pickup.test.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isPushStreamRequest, refusePushStream } from './fixtures/push-stream.mjs'

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const POLL_SCRIPT = path.join(SCRIPTS_DIR, 'devspec-remote-poll.mjs')
const MIRROR_SCRIPT = path.join(SCRIPTS_DIR, 'mirror-turn.mjs')

const CONNECTION = '10000000-0000-4000-8000-000000000001'
const SESSION = '20000000-0000-4000-8000-000000000002'
const ATTACHMENT = '21000000-0000-4000-8000-000000000021'
const LOCAL_ID = '80000000-0000-4000-8000-000000000008'
const USER_ID = '90000000-0000-4000-8000-000000000009'
const WAITING_TURN_ID = '50000000-0000-4000-8000-000000000050'
const WAITING_MSG_ID = '50000000-0000-4000-8000-000000000051'
const CHECK_JOB_ID = '60000000-0000-4000-8000-000000000006'
const AUTOMATION_RUN_ID = '70000000-0000-4000-8000-000000000007'
const NOTICE_ID = 'f7d6a637-bb5a-4bcc-98ee-354e5f309a6b'
const SYSTEM_NOTICE_ID = 'e7d6a637-bb5a-4bcc-98ee-354e5f309a6c'
const DELIVERED_TURN_ID = '52000000-0000-4000-8000-000000000052'
const DELIVERED_MSG_ID = '53000000-0000-4000-8000-000000000053'

const text = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] })

const until = async (condition, ms = 12_000) => {
  const deadline = Date.now() + ms
  while (!condition() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25))
  return condition()
}

function createActivityStandIn({ failKeepalive = false } = {}) {
  let order = 0
  const attempts = [
    {
      id: `command-${WAITING_MSG_ID}`,
      order: ++order,
      phase: 'pending',
      sourceMessageId: WAITING_MSG_ID,
      commandTurnId: WAITING_TURN_ID,
      workSubject: { kind: 'command', id: WAITING_MSG_ID },
    },
    {
      id: `command-${DELIVERED_MSG_ID}`,
      order: ++order,
      phase: 'pending',
      sourceMessageId: DELIVERED_MSG_ID,
      commandTurnId: DELIVERED_TURN_ID,
      workSubject: { kind: 'command', id: DELIVERED_MSG_ID },
    },
  ]
  const calls = []
  const isOpen = (a) => a.phase === 'pending' || a.phase === 'working'
  const newest = (list) => list.reduce((best, a) => (!best || a.order > best.order ? a : best), null)
  const supersede = (except, { spareWaitingCommands }) => {
    for (const a of attempts) {
      if (a === except || !isOpen(a)) continue
      if (spareWaitingCommands && a.phase === 'pending' && a.sourceMessageId) continue
      a.phase = 'done'
    }
  }

  function handleReportPickup(args) {
    // Reject illegal mixing of work_subject with command/local/interaction identity.
    if (args.work_subject && (args.command_turn_id || args.attempt_id || args.local_activity_version !== undefined || args.speech_scope)) {
      return { isError: true, content: [{ type: 'text', text: 'Cannot mix work_subject with command/local/interaction identity.' }] }
    }
    if (args.work_subject?.kind === 'terminal' && Object.keys(args.work_subject).length !== 1) {
      return { isError: true, content: [{ type: 'text', text: 'terminal work_subject must not include extra fields.' }] }
    }
    if (args.command_turn_id) {
      const target = attempts.find(
        (a) =>
          isOpen(a) &&
          a.commandTurnId === args.command_turn_id &&
          (!args.command_message_id || a.sourceMessageId === args.command_message_id),
      )
      if (!target) return { attempt_id: null, outcome: 'nothing_open' }
      supersede(target, { spareWaitingCommands: true })
      target.phase = 'working'
      return { attempt_id: target.id, phase: 'working', outcome: 'picked_up' }
    }
    if (args.work_subject && typeof args.work_subject === 'object' && args.work_subject.kind !== 'command') {
      const opened = {
        id: `sourceless-${++order}`,
        order,
        phase: 'working',
        sourceMessageId: null,
        commandTurnId: null,
        workSubject: args.work_subject,
      }
      supersede(opened, { spareWaitingCommands: true })
      attempts.push(opened)
      return { attempt_id: opened.id, phase: 'working', outcome: 'opened_non_command', work_subject: args.work_subject }
    }
    if (args.local_activity_version === 1) {
      const opened = {
        id: args.attempt_id,
        order: ++order,
        phase: 'working',
        sourceMessageId: null,
        commandTurnId: null,
        workSubject: { kind: 'terminal' },
      }
      supersede(opened, { spareWaitingCommands: true })
      attempts.push(opened)
      return {
        connection_id: args.connection_id,
        attempt_id: opened.id,
        expected_session_id: args.expected_session_id,
        status: 'working',
      }
    }
    // Unnamed report_pickup({ connection_id }) — DevSpecV2 pickupCurrentForConnection:
    // steals the newest pending room command!
    const pending = newest(attempts.filter((a) => a.phase === 'pending'))
    if (pending) {
      supersede(pending, { spareWaitingCommands: false })
      pending.phase = 'working'
      return { attempt_id: pending.id, phase: 'working', outcome: 'picked_up_unnamed' }
    }
    const working = newest(attempts.filter((a) => a.phase === 'working'))
    if (working) return { attempt_id: working.id, phase: 'working', outcome: 'already_working' }
    const opened = { id: `sourceless-${++order}`, order: ++order, phase: 'working', sourceMessageId: null, commandTurnId: null, workSubject: null }
    attempts.push(opened)
    return { attempt_id: opened.id, phase: 'working', outcome: 'opened_unnamed' }
  }

  return {
    calls,
    attempts,
    waitingCommandPhase: () => attempts.find((a) => a.sourceMessageId === WAITING_MSG_ID)?.phase ?? null,
    deliveredCommandPhase: () => attempts.find((a) => a.sourceMessageId === DELIVERED_MSG_ID)?.phase ?? null,
    unnamedPickups: () =>
      calls.filter(
        (c) =>
          c.name === 'report_pickup' &&
          !c.args.command_turn_id &&
          !c.args.work_subject &&
          !c.args.attempt_id &&
          c.args.local_activity_version === undefined &&
          !c.args.speech_scope,
      ),
    pickups: () => calls.filter((c) => c.name === 'report_pickup'),
    keepalives: () => calls.filter((c) => c.name === 'report_keepalive'),
    completes: () => calls.filter((c) => c.name === 'report_complete'),
    polls: () => calls.filter((c) => c.name === 'poll_connection'),
    heartbeats: () => calls.filter((c) => c.name === 'heartbeat_connection'),
    handleCall(name, args) {
      calls.push({ name, args })
      if (name === 'report_pickup') return handleReportPickup(args)
      if (name === 'report_keepalive') {
        if (failKeepalive) {
          return { isError: true, content: [{ type: 'text', text: 'No working attempt to keep alive for this connection.' }] }
        }
        const w = newest(attempts.filter((a) => a.phase === 'working'))
        if (!w) return { isError: true, content: [{ type: 'text', text: 'No working attempt to keep alive for this connection.' }] }
        if (args.work_subject) w.workSubject = args.work_subject
        return { renewed: true }
      }
      if (name === 'report_complete') {
        if (args.command_turn_unbound) {
          for (const a of attempts) if (isOpen(a) && !a.sourceMessageId) a.phase = 'done'
        } else if (args.command_turn_id) {
          for (const a of attempts) if (isOpen(a) && a.commandTurnId === args.command_turn_id) a.phase = 'done'
        } else if (args.attempt_id) {
          for (const a of attempts) if (isOpen(a) && a.id === args.attempt_id) a.phase = 'done'
        }
        return { ok: true }
      }
      if (name === 'heartbeat_connection') {
        if (args.status === 'offline' && Object.hasOwn(args, 'work_subject')) {
          return { isError: true, content: [{ type: 'text', text: 'work_subject is forbidden on offline heartbeat.' }] }
        }
        if (args.busy === true && args.work_subject && args.work_subject.kind !== 'command') {
          const existing = newest(attempts.filter((a) => a.phase === 'working' && !a.sourceMessageId))
          if (existing) {
            existing.workSubject = args.work_subject
          } else {
            const opened = { id: `hb-${++order}`, order, phase: 'working', sourceMessageId: null, commandTurnId: null, workSubject: args.work_subject }
            attempts.push(opened)
          }
        }
        return { status: 'live' }
      }
      return { ok: true }
    },
  }
}

async function startStub(pollResponder, options = {}) {
  const standIn = createActivityStandIn(options)
  let pollCount = 0
  const server = http.createServer((req, res) => {
    if (isPushStreamRequest(req)) return refusePushStream(res)
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', async () => {
      const parsed = JSON.parse(body)
      const { name, arguments: args = {} } = parsed.params ?? {}
      let result
      if (name === 'poll_connection') {
        pollCount += 1
        standIn.calls.push({ name, args })
        if (args.busy === true && args.work_subject && args.work_subject.kind !== 'command') {
          const existing = standIn.attempts.find((a) => a.phase === 'working' && !a.sourceMessageId)
          if (existing) existing.workSubject = args.work_subject
          else standIn.attempts.push({ id: `poll-${pollCount}`, order: 100 + pollCount, phase: 'working', sourceMessageId: null, commandTurnId: null, workSubject: args.work_subject })
        }
        await new Promise((r) => setTimeout(r, 40))
        result = text(pollResponder(pollCount, args))
      } else {
        if (name === 'report_pickup' && args.work_subject?.kind === 'terminal' && options.terminalPickupDelayMs) {
          // A slow DevSpec: the answer comes back after the turn may have ended.
          standIn.terminalPickupArrivedAt = standIn.calls.length
          await new Promise((r) => setTimeout(r, options.terminalPickupDelayMs))
        }
        const out = standIn.handleCall(name, args)
        result = out?.isError ? out : text(out)
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result }))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}/mcp`,
    standIn,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function startPoller(stub, stateOverrides = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'devspec-unnamed-pickup-'))
  const dir = path.join(home, '.devspec', 'remote-control', 'connections')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, `${CONNECTION}.json`),
    JSON.stringify({
      enabled: true,
      connection_id: CONNECTION,
      session_id: SESSION,
      connection_capability: 'dvsc_hidden',
      speech_attachment_id: ATTACHMENT,
      attached_at: '2026-11-28T17:00:00.000Z',
      agent_name: 'Claude Code',
      local_id: LOCAL_ID,
      token: 'dvs_test_token',
      mcp_url: stub.url,
      ...stateOverrides,
    }),
    { mode: 0o600 },
  )
  // Live wait pid so Stop does not block asking to arm the listener.
  fs.writeFileSync(path.join(dir, `${CONNECTION}.wait.pid`), String(process.pid), { mode: 0o600 })
  const child = spawn(process.execPath, [POLL_SCRIPT, '--connection-id', CONNECTION], {
    env: { ...process.env, HOME: home },
  })
  let stderr = ''
  child.stdout.resume()
  child.stderr.on('data', (c) => { stderr += c })
  const runMirror = (mode, payload) =>
    new Promise((resolve) => {
      const proc = spawn(process.execPath, [MIRROR_SCRIPT, mode], {
        env: { ...process.env, HOME: home, CLAUDE_SESSION_ID: LOCAL_ID },
      })
      let stderrBuf = ''
      proc.stdout.resume()
      proc.stderr.on('data', (c) => { stderrBuf += c })
      proc.on('close', (status) => resolve({ status, stderr: stderrBuf }))
      proc.stdin.end(JSON.stringify({ session_id: LOCAL_ID, ...payload }))
    })
  return {
    home,
    dir,
    stderr: () => stderr,
    readMarker: () => {
      try { return JSON.parse(fs.readFileSync(path.join(dir, `${CONNECTION}.turn`), 'utf8')) } catch { return null }
    },
    runMirror,
    runMirrorPrompt(promptText, origin = { kind: 'task-notification' }) {
      return runMirror('user_prompt', {
        hook_event_name: 'UserPromptSubmit',
        prompt: promptText,
        origin,
        turn_id: null,
      })
    },
    runMirrorStop(extra = {}) {
      return runMirror('stop', {
        hook_event_name: 'Stop',
        last_assistant_message: 'Done.',
        background_tasks: [],
        ...extra,
      })
    },
    stop: () => {
      child.kill('SIGKILL')
      fs.rmSync(home, { recursive: true, force: true })
    },
  }
}

describe('real poller unnamed pickup with a waiting room command (item 2145bd84)', () => {
  it('automation_run turn: no unnamed pickup, waiting room command stays pending, reports work_subject + progress_marker, and cleans up on Stop', async () => {
    const automationDispatch = {
      id: AUTOMATION_RUN_ID,
      kind: 'automation_run',
      run_id: AUTOMATION_RUN_ID,
      automation_id: '71000000-0000-4000-8000-000000000071',
      automation_name: 'Nightly check',
      trigger_kind: 'scheduled',
      owner: { user_id: USER_ID, display_name: 'Ali Price' },
      permission: 'look_only',
      queued_at: '2026-11-28T17:00:00.000Z',
      delivery_connection_id: CONNECTION,
      requester: null,
    }
    const stub = await startStub((n) =>
      n === 1
        ? { connection_id: CONNECTION, session_id: SESSION, changed: true, dispatches: [automationDispatch], dispatch_cursor: 'dc-1' }
        : { connection_id: CONNECTION, session_id: SESSION, changed: false },
    )
    const poller = startPoller(stub)
    try {
      assert.ok(await until(() => stub.standIn.polls().length >= 3), poller.stderr())
      assert.deepEqual(stub.standIn.unnamedPickups(), [], `unexpected unnamed pickup: ${JSON.stringify(stub.standIn.pickups())}`)
      assert.equal(stub.standIn.waitingCommandPhase(), 'pending')
      // Poller opened non-command pickup with exact automation_run work_subject
      assert.ok(
        stub.standIn.pickups().some((c) => c.args.work_subject?.kind === 'automation_run' && c.args.work_subject?.id === AUTOMATION_RUN_ID),
        `expected automation_run pickup, got ${JSON.stringify(stub.standIn.pickups())}`,
      )
      // Poll carried busy: true, work_subject, progress_marker
      const busyPoll = stub.standIn.polls().find((p) => p.args.busy === true)
      assert.ok(busyPoll, 'expected busy poll')
      assert.deepEqual(busyPoll.args.work_subject, { kind: 'automation_run', id: AUTOMATION_RUN_ID })
      assert.equal(typeof busyPoll.args.progress_marker, 'string')

      // Stop ends cleanly with command_turn_unbound: true and busy: false, work_subject: null
      const stopRes = await poller.runMirrorStop()
      assert.equal(stopRes.status, 0, stopRes.stderr)
      const stopHb = stub.standIn.heartbeats().at(-1)
      assert.equal(stopHb.args.busy, false)
      assert.equal(stopHb.args.work_subject, null)
      assert.ok(stub.standIn.completes().some((c) => c.args.command_turn_unbound === true))
      assert.equal(stub.standIn.waitingCommandPhase(), 'pending')
    } finally {
      poller.stop()
      await stub.close()
    }
  })

  it('check_job turn: no unnamed pickup, waiting room command stays pending, reports work_subject + progress_marker, and closes unbound on Stop', async () => {
    const checkJobDispatch = {
      id: CHECK_JOB_ID,
      kind: 'check_job',
      check_job_id: CHECK_JOB_ID,
      check_kind: 'conflict',
      record: { type: 'task', id: '34343434-3434-4434-8434-343434343434', title: 'Check work' },
      entries: 2,
      yours: false,
      offered_at: '2026-11-28T17:00:00.000Z',
      delivery_connection_id: CONNECTION,
    }
    const stub = await startStub((n) =>
      n === 1
        ? { connection_id: CONNECTION, session_id: SESSION, changed: true, dispatches: [checkJobDispatch], dispatch_cursor: 'dc-2' }
        : { connection_id: CONNECTION, session_id: SESSION, changed: false },
    )
    const poller = startPoller(stub)
    try {
      assert.ok(await until(() => stub.standIn.polls().length >= 1), poller.stderr())
      const prompt = `<task-notification>{"type":"check_job","check_job_id":"${CHECK_JOB_ID}","connection_id":"${CONNECTION}","content":"A check is waiting."}</task-notification>`
      const res = await poller.runMirrorPrompt(prompt)
      assert.equal(res.status, 0, res.stderr)
      const pollsAfterPrompt = stub.standIn.polls().length
      assert.ok(await until(() => stub.standIn.polls().length >= pollsAfterPrompt + 2), poller.stderr())
      assert.deepEqual(stub.standIn.unnamedPickups(), [], `unexpected unnamed pickup: ${JSON.stringify(stub.standIn.pickups())}`)
      assert.equal(stub.standIn.waitingCommandPhase(), 'pending')

      assert.ok(
        stub.standIn.heartbeats().some((h) => h.args.busy === true && h.args.work_subject?.kind === 'check_job' && h.args.work_subject?.id === CHECK_JOB_ID && typeof h.args.progress_marker === 'string'),
        `expected check_job heartbeat, got ${JSON.stringify(stub.standIn.heartbeats())}`,
      )
      assert.ok(
        stub.standIn.pickups().some((c) => c.args.work_subject?.kind === 'check_job' && c.args.work_subject?.id === CHECK_JOB_ID),
        `expected check_job pickup, got ${JSON.stringify(stub.standIn.pickups())}`,
      )
      assert.ok(
        stub.standIn.polls().some((p) => p.args.busy === true && p.args.work_subject?.kind === 'check_job' && p.args.work_subject?.id === CHECK_JOB_ID && typeof p.args.progress_marker === 'string'),
      )

      const stopRes = await poller.runMirrorStop()
      assert.equal(stopRes.status, 0, stopRes.stderr)
      const pollsAfterStop = stub.standIn.polls().length
      assert.ok(await until(() => stub.standIn.polls().length >= pollsAfterStop + 1), poller.stderr())
      assert.ok(stub.standIn.polls().some((p) => p.args.busy === false && p.args.work_subject === null))
      assert.ok(stub.standIn.completes().some((c) => c.args.command_turn_unbound === true))
      assert.equal(stub.standIn.waitingCommandPhase(), 'pending')
    } finally {
      poller.stop()
      await stub.close()
    }
  })

  it('server_notice turn (PR requirement break): no unnamed pickup, waiting room command stays pending, reports server_notice work_subject', async () => {
    const stub = await startStub(() => ({ connection_id: CONNECTION, session_id: SESSION, changed: false }))
    const poller = startPoller(stub)
    try {
      assert.ok(await until(() => stub.standIn.polls().length >= 1), poller.stderr())
      const prompt = `<task-notification>{"type":"system_notice","kind":"server_notice","notice_id":"${NOTICE_ID}","audience":"for_the_record","topic":"pr_check_failed","notice_type":"requirement_failed","summary":"Requirement check failed"}</task-notification>`
      const res = await poller.runMirrorPrompt(prompt)
      assert.equal(res.status, 0, res.stderr)
      const pollsAfterPrompt = stub.standIn.polls().length
      assert.ok(await until(() => stub.standIn.polls().length >= pollsAfterPrompt + 2), poller.stderr())
      assert.deepEqual(stub.standIn.unnamedPickups(), [], `unexpected unnamed pickup: ${JSON.stringify(stub.standIn.pickups())}`)
      assert.equal(stub.standIn.waitingCommandPhase(), 'pending')
      assert.ok(stub.standIn.pickups().some((c) => c.args.work_subject?.kind === 'server_notice' && c.args.work_subject?.id === NOTICE_ID))
      assert.ok(stub.standIn.polls().some((p) => p.args.busy === true && p.args.work_subject?.kind === 'server_notice' && p.args.work_subject?.id === NOTICE_ID))
    } finally {
      poller.stop()
      await stub.close()
    }
  })

  it('system_notice turn (unlinked_commit_item_review): reports system_notice work_subject and leaves waiting room command pending', async () => {
    const stub = await startStub(() => ({ connection_id: CONNECTION, session_id: SESSION, changed: false }))
    const poller = startPoller(stub)
    try {
      assert.ok(await until(() => stub.standIn.polls().length >= 1), poller.stderr())
      const prompt = `<task-notification><event>{"type":"system_notice","kind":"unlinked_commit_item_review","notice_id":"${SYSTEM_NOTICE_ID}","commit_sha":"abc1234"}</event></task-notification>`
      const res = await poller.runMirrorPrompt(prompt)
      assert.equal(res.status, 0, res.stderr)
      const pollsAfterPrompt = stub.standIn.polls().length
      assert.ok(await until(() => stub.standIn.polls().length >= pollsAfterPrompt + 2), poller.stderr())
      assert.deepEqual(stub.standIn.unnamedPickups(), [])
      assert.equal(stub.standIn.waitingCommandPhase(), 'pending')
      assert.ok(stub.standIn.pickups().some((c) => c.args.work_subject?.kind === 'system_notice' && c.args.work_subject?.id === SYSTEM_NOTICE_ID))
      assert.ok(stub.standIn.polls().some((p) => p.args.busy === true && p.args.work_subject?.kind === 'system_notice' && p.args.work_subject?.id === SYSTEM_NOTICE_ID))
    } finally {
      poller.stop()
      await stub.close()
    }
  })

  it('typed terminal prompt (attached): uses exact startLocalTurn, never sends unnamed pickup, leaves waiting room command pending', async () => {
    const stub = await startStub(() => ({
      connection_id: CONNECTION,
      session_id: SESSION,
      speech_attachment_id: ATTACHMENT,
      attached_at: '2026-11-28T17:00:00.000Z',
      changed: false,
    }))
    const poller = startPoller(stub)
    try {
      assert.ok(await until(() => stub.standIn.polls().length >= 1), poller.stderr())
      const res = await poller.runMirrorPrompt('Check the build logs', { kind: 'composer' })
      assert.equal(res.status, 0, res.stderr)
      const pollsAfterPrompt = stub.standIn.polls().length
      assert.ok(await until(() => stub.standIn.polls().length >= pollsAfterPrompt + 2), poller.stderr())
      assert.deepEqual(stub.standIn.unnamedPickups(), [])
      assert.equal(stub.standIn.waitingCommandPhase(), 'pending')
      const localPickups = stub.standIn.pickups().filter((c) => c.args.local_activity_version === 1)
      assert.equal(localPickups.length, 1, 'exact local_turn pickup sent once by mirror-turn')
      assert.equal(Object.hasOwn(localPickups[0].args, 'work_subject'), false, 'never mix work_subject into startLocalTurn')
      // Poller does NOT send a duplicate pickup when mirror-turn already picked up local_turn.
      assert.equal(stub.standIn.pickups().length, 1)
      const busyPoll = stub.standIn.polls().find((p) => p.args.busy === true)
      assert.deepEqual(busyPoll?.args.work_subject, { kind: 'terminal' })
      assert.deepEqual(Object.keys(busyPoll.args.work_subject), ['kind'], 'terminal work_subject must have NO id field')
    } finally {
      poller.stop()
      await stub.close()
    }
  })

  it('typed terminal prompt (sessionless): uses report_pickup({ work_subject: { kind: "terminal" } }) with no id field', async () => {
    const stub = await startStub(() => ({ connection_id: CONNECTION, session_id: null, changed: false }))
    const poller = startPoller(stub, { session_id: null, speech_attachment_id: null, attached_at: null })
    try {
      assert.ok(await until(() => stub.standIn.polls().length >= 1), poller.stderr())
      const res = await poller.runMirrorPrompt('Inspect repo locally', { kind: 'composer' })
      assert.equal(res.status, 0, res.stderr)
      const pollsAfterPrompt = stub.standIn.polls().length
      assert.ok(await until(() => stub.standIn.polls().length >= pollsAfterPrompt + 2), poller.stderr())
      assert.deepEqual(stub.standIn.unnamedPickups(), [])
      assert.equal(stub.standIn.waitingCommandPhase(), 'pending')
      const terminalPickups = stub.standIn.pickups().filter((c) => c.args.work_subject?.kind === 'terminal')
      assert.equal(terminalPickups.length, 1)
      assert.deepEqual(terminalPickups[0].args, { connection_id: CONNECTION, work_subject: { kind: 'terminal' } })
    } finally {
      poller.stop()
      await stub.close()
    }
  })

  it('typed terminal prompt (sessionless) whose turn ends while its pickup is in flight is not reported busy again (item b512e247)', async () => {
    const stub = await startStub(() => ({ connection_id: CONNECTION, session_id: null, changed: false }), { terminalPickupDelayMs: 1_500 })
    const poller = startPoller(stub, { session_id: null, speech_attachment_id: null, attached_at: null })
    try {
      assert.ok(await until(() => stub.standIn.polls().length >= 1), poller.stderr())
      const res = await poller.runMirrorPrompt('Quick question', { kind: 'composer' })
      assert.equal(res.status, 0, res.stderr)
      assert.ok(await until(() => stub.standIn.terminalPickupArrivedAt !== undefined), poller.stderr())
      // The turn ends while DevSpec has not yet answered the pickup.
      const stopped = await poller.runMirrorStop()
      assert.equal(stopped.status, 0, stopped.stderr)
      const callsAtStop = stub.standIn.calls.length
      assert.ok(await until(() => stub.standIn.pickups().some((c) => c.args.work_subject?.kind === 'terminal')), poller.stderr())
      const pollsAfterPickup = stub.standIn.polls().length
      assert.ok(await until(() => stub.standIn.polls().length >= pollsAfterPickup + 2), poller.stderr())
      const busyAfterStop = stub.standIn.calls.slice(callsAtStop).filter((c) => c.name === 'poll_connection' && c.args.busy === true)
      assert.deepEqual(busyAfterStop, [], 'a turn that already ended was reported busy again')
      assert.equal(poller.readMarker(), null, 'the ended turn stays ended')
      // The late pickup opened work on DevSpec after Stop had completed the turn:
      // the poller closes exactly that work as soon as the answer arrives.
      const opened = stub.standIn.attempts.filter((a) => a.workSubject?.kind === 'terminal' && String(a.id).startsWith('sourceless-'))
      assert.equal(opened.length, 1, 'the late pickup opened one piece of work')
      assert.deepEqual(
        stub.standIn.completes().filter((c) => c.args.attempt_id === opened[0].id).map((c) => c.args),
        [{ connection_id: CONNECTION, attempt_id: opened[0].id, reason: 'turn_ended_during_pickup' }],
      )
      assert.deepEqual(stub.standIn.attempts.filter((a) => a.phase === 'working'), [], 'nothing is left Working on DevSpec')
    } finally {
      poller.stop()
      await stub.close()
    }
  })

  it('room command: sends exact named report_pickup without mixing work_subject, and reports command work_subject on poll', async () => {
    const stub = await startStub(() => ({ connection_id: CONNECTION, session_id: SESSION, changed: false }))
    const poller = startPoller(stub)
    try {
      assert.ok(await until(() => stub.standIn.polls().length >= 1), poller.stderr())
      fs.writeFileSync(
        path.join(poller.dir, `${CONNECTION}.inbox.jsonl`),
        `${JSON.stringify({
          type: 'canonical_commands',
          connection_id: CONNECTION,
          ingress: { commands: [{ message_id: DELIVERED_MSG_ID, delivery: { turn_id: DELIVERED_TURN_ID } }] },
        })}\n`,
      )
      const prompt = `<task-notification><event>{"type":"owner_message","message_id":"${DELIVERED_MSG_ID}","body":"Fix tests"}</event></task-notification>`
      const res = await poller.runMirrorPrompt(prompt)
      assert.equal(res.status, 0, res.stderr)
      const pollsAfterPrompt = stub.standIn.polls().length
      assert.ok(await until(() => stub.standIn.polls().length >= pollsAfterPrompt + 2), poller.stderr())
      assert.deepEqual(stub.standIn.unnamedPickups(), [])
      assert.equal(stub.standIn.waitingCommandPhase(), 'pending')
      assert.equal(stub.standIn.deliveredCommandPhase(), 'working')
      assert.deepEqual(
        stub.standIn.pickups().map((c) => c.args),
        [{ connection_id: CONNECTION, command_turn_id: DELIVERED_TURN_ID, command_message_id: DELIVERED_MSG_ID }],
      )
      assert.ok(
        stub.standIn.polls().some((p) => p.args.busy === true && p.args.work_subject?.kind === 'command' && p.args.work_subject?.id === DELIVERED_MSG_ID),
      )
    } finally {
      poller.stop()
      await stub.close()
    }
  })

  it('held Stop for owned background work preserves work_subject across held Stops until work finishes', async () => {
    const stub = await startStub(() => ({ connection_id: CONNECTION, session_id: SESSION, changed: false }))
    const poller = startPoller(stub)
    try {
      assert.ok(await until(() => stub.standIn.polls().length >= 1), poller.stderr())
      const prompt = `<task-notification>{"type":"check_job","check_job_id":"${CHECK_JOB_ID}","connection_id":"${CONNECTION}","content":"A check is waiting."}</task-notification>`
      assert.equal((await poller.runMirrorPrompt(prompt)).status, 0)
      // Launch an owned background subagent during the check_job turn.
      const launchRes = await poller.runMirror('background_launch', {
        hook_event_name: 'PostToolUse',
        tool_name: 'Agent',
        tool_response: { status: 'async_launched', agentId: 'sub-bg-1', description: 'Check conflict helper' },
      })
      assert.equal(launchRes.status, 0, launchRes.stderr)
      // Held Stop while sub-bg-1 is still running: keeps marker live + held: true + preserves workSubject!
      const heldStop = await poller.runMirrorStop({
        background_tasks: [{ id: 'sub-bg-1', type: 'subagent', status: 'running' }],
      })
      assert.equal(heldStop.status, 0, heldStop.stderr)
      const markerAfterHold = poller.readMarker()
      assert.equal(markerAfterHold?.held, true)
      assert.deepEqual(markerAfterHold?.workSubject, { kind: 'check_job', id: CHECK_JOB_ID })
      const heldHb = stub.standIn.heartbeats().at(-1)
      assert.equal(heldHb.args.busy, true)
      assert.deepEqual(heldHb.args.work_subject, { kind: 'check_job', id: CHECK_JOB_ID })

      // Final Stop once background work finishes clears the marker and sends busy: false, work_subject: null.
      const finalStop = await poller.runMirrorStop({ background_tasks: [] })
      assert.equal(finalStop.status, 0, finalStop.stderr)
      assert.equal(poller.readMarker(), null)
      assert.equal(stub.standIn.heartbeats().at(-1).args.busy, false)
      assert.equal(stub.standIn.heartbeats().at(-1).args.work_subject, null)
    } finally {
      poller.stop()
      await stub.close()
    }
  })

  it('keepalive "No working attempt to keep alive" on a live non-command turn does NOT clear .turn', async () => {
    const stub = await startStub(
      () => ({ connection_id: CONNECTION, session_id: SESSION, changed: false }),
      { failKeepalive: true },
    )
    const poller = startPoller(stub)
    try {
      assert.ok(await until(() => stub.standIn.polls().length >= 1), poller.stderr())
      const prompt = `<task-notification>{"type":"system_notice","kind":"server_notice","notice_id":"${NOTICE_ID}","summary":"Requirement check failed"}</task-notification>`
      assert.equal((await poller.runMirrorPrompt(prompt)).status, 0)
      // Wait for pickup + at least one failed keepalive
      assert.ok(await until(() => stub.standIn.keepalives().length >= 1), poller.stderr())
      // Even after the keepalive refusal, the live non-command turn marker stays intact!
      const marker = poller.readMarker()
      assert.ok(marker, 'live non-command turn marker must NOT be cleared on keepalive refusal')
      assert.deepEqual(marker.workSubject, { kind: 'server_notice', id: NOTICE_ID })
    } finally {
      poller.stop()
      await stub.close()
    }
  })
})
