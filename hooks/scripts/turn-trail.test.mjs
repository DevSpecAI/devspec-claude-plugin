#!/usr/bin/env node
/**
 * Granular live trail streaming tests (item 2145bd84):
 * - Non-command wakes (`server_notice`, `system_notice`, `check_job`, `automation_run`)
 *   stream `phase: 'trail'` WITHOUT `command_turn_id` and WITHOUT `command_turn_unbound`,
 *   with non-empty `message` + `work_trail: message` + structured `trail_events`.
 * - Room commands and terminal prompts stream granular `thinking`, `tool`, `domain`,
 *   and `subagent` events with stable `seq`s, secret redaction, throttling, and dedupe.
 *
 * Run: node --test hooks/scripts/turn-trail.test.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'

import { turnIdentity } from './delegation-trail.mjs'
import { handlePostTool, recordOwnedLaunch, turnMarkerPath } from './mirror-turn.mjs'
import {
  buildToolTrailEntry,
  extractTranscriptTrailEntries,
  recordTurnToolEvent,
  redactTrailText,
  renderTrailText,
  updateTurnTrail,
} from './turn-trail.mjs'
import { extractWakeWorkSubject, normalizeWorkSubject } from './work-subject.mjs'

const CONNECTION = '11111111-2222-4333-8444-555555555555'
const SESSION = '86e8b437-8c8e-4882-b1e7-24b4a2aeb7c6'
const TURN_ID = 'ec0017b7-8bc7-4cff-92db-ca59550868f4'
const MESSAGE_ID = '0e6c1d9e-4ebe-48c7-a0ed-d320a8627778'
const CHECK_JOB_ID = '60000000-0000-4000-8000-000000000006'
const NOTICE_ID = 'f7d6a637-bb5a-4bcc-98ee-354e5f309a6b'
const AUTOMATION_RUN_ID = '70000000-0000-4000-8000-000000000007'
const TASK_ID = '2145bd84-1111-4222-8333-444444444444'
const T0 = Date.parse('2026-11-28T17:00:00.000Z')

const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devspec-turn-trail-'))
  scratch.push(dir)
  return dir
}

describe('work-subject extraction & normalization', () => {
  it('enforces exact server wire shapes (terminal has no id)', () => {
    assert.deepEqual(normalizeWorkSubject({ kind: 'terminal', id: 'extra-ignored' }), { kind: 'terminal' })
    assert.deepEqual(normalizeWorkSubject({ kind: 'server_notice', id: NOTICE_ID }), { kind: 'server_notice', id: NOTICE_ID })
    assert.equal(normalizeWorkSubject({ kind: 'server_notice', id: 'not-a-uuid' }), null)
    assert.equal(normalizeWorkSubject({ kind: 'unknown', id: NOTICE_ID }), null)
  })

  it('extracts work_subject mechanically from check_job, server_notice, system_notice, automation_run, and owner_message', () => {
    assert.deepEqual(
      extractWakeWorkSubject(`<task-notification>{"type":"check_job","check_job_id":"${CHECK_JOB_ID}"}</task-notification>`),
      { kind: 'check_job', id: CHECK_JOB_ID },
    )
    assert.deepEqual(
      extractWakeWorkSubject(`<task-notification><event>{"type":"system_notice","kind":"server_notice","notice_id":"${NOTICE_ID}"}</event></task-notification>`),
      { kind: 'server_notice', id: NOTICE_ID },
    )
    assert.deepEqual(
      extractWakeWorkSubject(`<task-notification><event>{"type":"system_notice","kind":"unlinked_commit_item_review","notice_id":"${NOTICE_ID}"}</event></task-notification>`),
      { kind: 'system_notice', id: NOTICE_ID },
    )
    assert.deepEqual(
      extractWakeWorkSubject(`<task-notification><event>{"type":"automation_run","dispatch":{"run_id":"${AUTOMATION_RUN_ID}"}}</event></task-notification>`),
      { kind: 'automation_run', id: AUTOMATION_RUN_ID },
    )
    assert.deepEqual(
      extractWakeWorkSubject(`<task-notification><event>{"type":"owner_message","message_id":"${MESSAGE_ID}","body":"hi"}</event></task-notification>`),
      { kind: 'command', id: MESSAGE_ID },
    )
    // Handles 500-char truncated Monitor lines cleanly.
    const truncated = `<event>{"type":"system_notice","kind":"server_notice","notice_id":"${NOTICE_ID}","summary":"long text...`
    assert.deepEqual(extractWakeWorkSubject(truncated), { kind: 'server_notice', id: NOTICE_ID })
  })
})

describe('buildToolTrailEntry & secret redaction', () => {
  it('redacts tokens, auth headers, and secrets in tool args and results', () => {
    const clean = redactTrailText('curl -H "Authorization: Bearer dvs_secret_token_1234567890" https://example.test?api_key=sk-proj-abcdef1234567890')
    assert.doesNotMatch(clean, /dvs_secret_token|sk-proj-abcdef/)
    assert.match(clean, /\[redacted\]/)
  })

  it('normalizes built-in tools and promotes DevSpec write verbs to domain events', () => {
    const readEntry = buildToolTrailEntry({
      toolName: 'Read',
      toolInput: { file_path: '/repo/hooks/scripts/mirror-turn.mjs' },
      toolUseId: 'toolu_1',
      occurredAt: new Date(T0).toISOString(),
    })
    assert.equal(readEntry.event.kind, 'tool')
    assert.equal(readEntry.event.name, 'read')
    assert.equal(readEntry.event.args, '/repo/hooks/scripts/mirror-turn.mjs')
    assert.equal(readEntry.highSignal, false)

    const domainEntry = buildToolTrailEntry({
      toolName: 'mcp__plugin_devspec_devspec__record_implementation',
      toolInput: { task_id: TASK_ID, title: 'Mechanical live working state' },
      toolResponse: { content: [{ type: 'text', text: JSON.stringify({ status: 'recorded', task_id: TASK_ID }) }] },
      toolUseId: 'toolu_2',
      occurredAt: new Date(T0 + 1_000).toISOString(),
    })
    assert.equal(domainEntry.event.kind, 'domain')
    assert.equal(domainEntry.event.domain, 'implementation')
    assert.equal(domainEntry.event.action, 'recorded')
    assert.equal(domainEntry.event.name, 'record_implementation')
    assert.equal(domainEntry.event.id, TASK_ID)
    assert.equal(domainEntry.event.title, 'Mechanical live working state')
    assert.equal(domainEntry.highSignal, true)

    // Transport / host-plumbing tools are skipped.
    assert.equal(buildToolTrailEntry({ toolName: 'mcp__devspec__post_session_message', toolInput: {} }), null)
    assert.equal(
      buildToolTrailEntry({ toolName: 'Monitor', toolInput: { command: 'node devspec-remote-wait.mjs --stream' } }),
      null,
    )

    // Structured JSON tool-error refusals preserve outcome/terminal/retryable/awaiting_input/next (requirement 4e32d1a5).
    const refusedTool = buildToolTrailEntry({
      toolName: 'mcp__plugin_devspec_devspec__update_task',
      toolInput: { task_id: TASK_ID },
      toolResponse: {
        isError: true,
        content: [{
          type: 'text',
          text: JSON.stringify({
            outcome: 'version_conflict',
            terminal: false,
            retryable: true,
            awaiting_input: false,
            error: 'Task version mismatch',
            next: 'Re-read task and retry',
          }),
        }],
      },
      isError: true,
    })
    assert.equal(refusedTool.event.status, 'error')
    assert.match(refusedTool.event.result, /outcome=version_conflict/)
    assert.match(refusedTool.event.result, /terminal=false/)
    assert.match(refusedTool.event.result, /retryable=true/)
    assert.match(refusedTool.event.result, /awaiting_input=false/)
    assert.match(refusedTool.event.result, /Task version mismatch/)
    assert.match(refusedTool.event.result, /next=Re-read task and retry/)
  })
})

describe('live trail streaming across ALL wake types (item 2145bd84)', () => {
  const auth = { token: 'dvs_test', mcpUrl: 'https://api.devspec.example/api/mcp' }
  const state = { connection_id: CONNECTION, session_id: SESSION }

  for (const [label, workSubject] of [
    ['server_notice', { kind: 'server_notice', id: NOTICE_ID }],
    ['system_notice', { kind: 'system_notice', id: NOTICE_ID }],
    ['check_job', { kind: 'check_job', id: CHECK_JOB_ID }],
    ['automation_run', { kind: 'automation_run', id: AUTOMATION_RUN_ID }],
  ]) {
    it(`${label} turn streams phase:'trail' WITHOUT command_turn_id / command_turn_unbound and with granular trail_events`, async () => {
      const dir = tempDir()
      const marker = {
        startedAt: T0,
        workSubject,
        workSubjectAttemptId: '99999999-9999-4999-8999-999999999999',
      }
      fs.writeFileSync(turnMarkerPath(CONNECTION, dir), JSON.stringify(marker))

      // Verify turnIdentity returns {} (source-less working attempt binding)
      assert.deepEqual(turnIdentity({ state, marker, latestCommand: null }), {})

      // Write a session JSONL transcript with a thinking block and a tool call
      const transcript = path.join(dir, 'session.jsonl')
      fs.writeFileSync(
        transcript,
        [
          JSON.stringify({
            uuid: 'u1',
            timestamp: new Date(T0 + 500).toISOString(),
            message: { role: 'assistant', content: [{ type: 'thinking', thinking: '**Checking conflict entries**' }] },
          }),
        ].join('\n') + '\n',
      )

      const calls = []
      const call = async (req) => { calls.push(req); return { delivery: { status: 'stored' } } }

      // PostToolUse: routine Read -> posts immediately on first event
      const r1 = await handlePostTool(
        JSON.stringify({
          session_id: 'conv-1',
          transcript_path: transcript,
          tool_name: 'Read',
          tool_input: { file_path: '/repo/src/index.ts' },
          tool_use_id: 'toolu_r1',
        }),
        { dir, load: () => state, call, auth, now: () => T0 + 1_000, throttleMs: 2_000 },
      )
      assert.equal(r1.posted, 1)
      assert.equal(calls.length, 1)
      const firstArgs = calls[0].arguments
      assert.equal(firstArgs.phase, 'trail')
      assert.equal(firstArgs.connection_id, CONNECTION)
      assert.equal(Object.hasOwn(firstArgs, 'command_turn_id'), false, 'must NOT pass command_turn_id on non-command wake')
      assert.equal(Object.hasOwn(firstArgs, 'command_turn_unbound'), false, 'must NOT pass command_turn_unbound on non-command wake')
      assert.ok(firstArgs.message.length > 0, 'message must be non-empty')
      assert.equal(firstArgs.work_trail, firstArgs.message)
      assert.ok(firstArgs.trail_events.some((e) => e.kind === 'thinking' && e.text.includes('Checking conflict entries')))
      assert.ok(firstArgs.trail_events.some((e) => e.kind === 'tool' && e.name === 'read' && e.args === '/repo/src/index.ts'))

      // Routine tool inside throttle window is recorded to disk but throttled from immediate HTTP post
      const r2 = await handlePostTool(
        JSON.stringify({
          session_id: 'conv-1',
          transcript_path: transcript,
          tool_name: 'Bash',
          tool_input: { command: 'npm test' },
          tool_use_id: 'toolu_b1',
        }),
        { dir, load: () => state, call, auth, now: () => T0 + 1_500, throttleMs: 2_000 },
      )
      assert.equal(r2.posted, 0)
      assert.equal(r2.throttled, true)

      // High-signal DevSpec domain tool flushes IMMEDIATELY (bypassing throttle) with all prior events + stable seqs!
      const r3 = await handlePostTool(
        JSON.stringify({
          session_id: 'conv-1',
          transcript_path: transcript,
          tool_name: 'mcp__plugin_devspec_devspec__record_implementation',
          tool_input: { task_id: TASK_ID },
          tool_response: { content: [{ type: 'text', text: '{"ok":true,"summary":"Recorded implementation"}' }] },
          tool_use_id: 'toolu_d1',
        }),
        { dir, load: () => state, call, auth, now: () => T0 + 1_800, throttleMs: 2_000 },
      )
      assert.equal(r3.posted, 1)
      assert.equal(calls.length, 2)
      const secondEvents = calls[1].arguments.trail_events
      assert.ok(secondEvents.some((e) => e.kind === 'tool' && e.name === 'bash' && e.args === 'npm test'))
      assert.ok(secondEvents.some((e) => e.kind === 'domain' && e.domain === 'implementation' && e.action === 'recorded'))
      // Stable seqs preserved across posts!
      const readSeq1 = firstArgs.trail_events.find((e) => e.kind === 'tool' && e.name === 'read').seq
      const readSeq2 = secondEvents.find((e) => e.kind === 'tool' && e.name === 'read').seq
      assert.equal(readSeq1, readSeq2)

      // Identical picture is deduped and NOT re-sent (item 8ea07be1).
      const r4 = await updateTurnTrail(state, {
        dir,
        marker,
        transcriptPath: transcript,
        force: true,
        call,
        auth,
        now: () => T0 + 5_000,
      })
      assert.equal(r4.posted, 0)
      assert.equal(calls.length, 2)
    })
  }

  it('combines thinking, tools, domain actions, AND subagent delegation on a room command turn', async () => {
    const dir = tempDir()
    const startedAt = T0 + 200
    const marker = { startedAt, workSubject: { kind: 'command', id: MESSAGE_ID } }
    fs.writeFileSync(turnMarkerPath(CONNECTION, dir), JSON.stringify(marker))
    fs.writeFileSync(
      path.join(dir, `${CONNECTION}.inbox.jsonl`),
      `${JSON.stringify({
        type: 'canonical_commands',
        received_at: new Date(T0).toISOString(),
        ingress: { commands: [{ message_id: MESSAGE_ID, delivery: { turn_id: TURN_ID, is_primary: true } }] },
      })}\n`,
    )
    recordOwnedLaunch(CONNECTION, { id: 'sub1', kind: 'subagent', label: 'Explore codebase', model: 'claude-sonnet-5-5' }, { dir, now: startedAt + 500 })
    recordTurnToolEvent(CONNECTION, marker, { tool_name: 'Edit', tool_input: { file_path: '/repo/app.ts' }, tool_use_id: 'toolu_e1' }, { dir, now: startedAt + 1_000 })

    const calls = []
    const res = await updateTurnTrail(state, {
      dir,
      marker,
      ownedLines: [{ id: 'sub1', kind: 'subagent', turn: startedAt, at: new Date(startedAt + 500).toISOString(), label: 'Explore codebase', model: 'claude-sonnet-5-5' }],
      force: true,
      call: async (req) => { calls.push(req); return {} },
      auth,
      now: () => startedAt + 1_200,
    })
    assert.equal(res.posted, 1)
    assert.equal(calls[0].arguments.command_turn_id, TURN_ID)
    assert.equal(calls[0].arguments.command_message_id, MESSAGE_ID)
    assert.ok(calls[0].arguments.trail_events.some((e) => e.kind === 'subagent' && e.seq === 1))
    assert.ok(calls[0].arguments.trail_events.some((e) => e.kind === 'tool' && e.name === 'edit' && e.seq === 2))
  })

  it('streams terminal turn trail with local_turn identity when admitted', async () => {
    const dir = tempDir()
    const marker = { startedAt: T0, workSubject: { kind: 'terminal' } }
    const localState = {
      ...state,
      local_turn: { attempt_id: '33333333-3333-4333-8333-333333333333', session_id: SESSION },
    }
    fs.writeFileSync(turnMarkerPath(CONNECTION, dir), JSON.stringify(marker))
    recordTurnToolEvent(CONNECTION, marker, { tool_name: 'Grep', tool_input: { pattern: 'work_subject', path: 'hooks/' }, tool_use_id: 'toolu_g1' }, { dir, now: T0 + 500 })

    const calls = []
    const res = await updateTurnTrail(localState, {
      dir,
      marker,
      force: true,
      call: async (req) => { calls.push(req); return {} },
      auth,
      now: () => T0 + 800,
    })
    assert.equal(res.posted, 1)
    assert.equal(calls[0].arguments.command_turn_unbound, true)
    assert.equal(calls[0].arguments.local_turn, true)
    assert.ok(calls[0].arguments.trail_events.some((e) => e.kind === 'tool' && e.name === 'grep'))
  })

  it('extractTranscriptTrailEntries ignores records from earlier turns', () => {
    const dir = tempDir()
    const transcript = path.join(dir, 't.jsonl')
    fs.writeFileSync(
      transcript,
      [
        JSON.stringify({
          uuid: 'old',
          timestamp: new Date(T0 - 60_000).toISOString(),
          message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'Old turn thought' }] },
        }),
        JSON.stringify({
          uuid: 'cur',
          timestamp: new Date(T0 + 500).toISOString(),
          message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'Current turn thought' }] },
        }),
      ].join('\n') + '\n',
    )
    const entries = extractTranscriptTrailEntries(transcript, T0)
    assert.equal(entries.length, 1)
    assert.equal(entries[0].event.text, 'Current turn thought')
  })

  it('preserves structured refusal details (delivery, terminal, retryable, awaiting_input) from post_session_message and stops retrying terminal refusals', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devspec-trail-refusal-'))
    const turn = Date.now()
    const marker = {
      startedAt: turn,
      workSubject: { kind: 'check_job', id: CHECK_JOB_ID },
      workSubjectAttemptId: '99999999-9999-4999-8999-999999999999',
    }
    recordTurnToolEvent(CONNECTION, marker, {
      toolName: 'Read',
      toolInput: { file_path: '/repo/src/index.ts' },
      toolResponse: 'ok',
    }, { dir })
    let callCount = 0
    const terminalRefusalPayload = {
      outcome: 'already_finalized',
      terminal: true,
      retryable: false,
      awaiting_input: false,
      delivery: { status: 'skipped', outcome: 'already_finalized', terminal: true, retryable: false },
      error: 'Turn already finalized',
    }
    const call = async () => {
      callCount += 1
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify(terminalRefusalPayload) }],
      }
    }
    try {
      const first = await updateTurnTrail(
        { connection_id: CONNECTION, session_id: SESSION },
        { dir, marker, force: true, call, auth: { mcpUrl: 'http://127.0.0.1/mcp', token: 't' } },
      )
      assert.equal(callCount, 1)
      assert.equal(first.reason, 'server_refused')
      assert.equal(first.outcome, 'already_finalized')
      assert.equal(first.terminal, true)
      assert.equal(first.retryable, false)
      assert.equal(first.awaiting_input, false)
      assert.deepEqual(first.delivery, terminalRefusalPayload.delivery)
      assert.equal(first.refusal.error, 'Turn already finalized')

      // Second tick on the same terminal turn short-circuits without hitting the server again,
      // while still returning the structured refusal details.
      const second = await updateTurnTrail(
        { connection_id: CONNECTION, session_id: SESSION },
        { dir, marker, force: true, call, auth: { mcpUrl: 'http://127.0.0.1/mcp', token: 't' } },
      )
      assert.equal(callCount, 1)
      assert.equal(second.terminal, true)
      assert.equal(second.retryable, false)
      assert.deepEqual(second.delivery, terminalRefusalPayload.delivery)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('appends ellipsis on multi-line thinking summaries in renderTrailText', () => {
    const rendered = renderTrailText([
      { seq: 1, kind: 'thinking', text: 'First line fits easily.\nSecond line carries details.' },
    ])
    assert.ok(rendered.includes('First line fits easily.…'), `expected ellipsis for multi-line thinking, got: ${rendered}`)
  })

  it('fences non-command phase:trail until workSubjectAttemptId is confirmed and ignores check-job plumbing tools', async () => {
    // Check-job claim/ruling tools never leak into command or diagnostic trails (decisions a2d9f38f & c1791ffa).
    assert.equal(buildToolTrailEntry({ toolName: 'mcp__devspec__claim_check_job', toolInput: { check_job_id: CHECK_JOB_ID } }), null)
    assert.equal(buildToolTrailEntry({ toolName: 'mcp__devspec__record_check_rulings', toolInput: { check_job_id: CHECK_JOB_ID } }), null)

    const dir = tempDir()
    const turn = Date.now()
    const markerWithoutPickup = { startedAt: turn, workSubject: { kind: 'check_job', id: CHECK_JOB_ID } }
    recordTurnToolEvent(CONNECTION, markerWithoutPickup, {
      toolName: 'Read',
      toolInput: { file_path: '/repo/src/a.ts' },
      toolResponse: 'ok',
    }, { dir })
    let calls = 0
    const res = await updateTurnTrail(
      { connection_id: CONNECTION, session_id: SESSION },
      { dir, marker: markerWithoutPickup, force: true, call: async () => { calls += 1; return {} }, auth },
    )
    assert.equal(calls, 0, 'non-command trail must not post without confirmed workSubjectAttemptId')
    assert.equal(res.reason, 'awaiting_work_subject_pickup')
  })

  it('does not silently drop events past 80 entries (requirements 3c5147a7 & 91d7b47c)', async () => {
    const dir = tempDir()
    const turn = Date.now()
    const marker = {
      startedAt: turn,
      workSubject: { kind: 'check_job', id: CHECK_JOB_ID },
      workSubjectAttemptId: '99999999-9999-4999-8999-999999999999',
    }
    for (let i = 0; i < 95; i += 1) {
      recordTurnToolEvent(CONNECTION, marker, {
        toolName: 'Read',
        toolInput: { file_path: `/repo/file-${i}.ts` },
        toolResponse: 'ok',
        toolUseId: `toolu_${i}`,
      }, { dir, now: turn + i * 10 })
    }
    const posted = []
    await updateTurnTrail(
      { connection_id: CONNECTION, session_id: SESSION },
      {
        dir,
        marker,
        force: true,
        call: async (req) => { posted.push(req); return { delivery: { status: 'stored' } } },
        auth,
      },
    )
    assert.equal(posted.length, 1)
    assert.equal(posted[0].arguments.trail_events.length, 95, 'all 95 events preserved without silent 80-entry truncation')
  })
})
