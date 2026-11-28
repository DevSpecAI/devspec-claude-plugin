#!/usr/bin/env node
/**
 * Working lasts as long as the work, not a fixed hour (item 9e8dda57).
 * Run: node --test hooks/scripts/turn-liveness.test.mjs
 *
 * Measured 2026-10-06: three Claude Code commands (Wary Egret, Drifting Pika, Bold
 * Octopus) were closed at exactly 60 minutes from pickup with work still running. The
 * open bubble was sealed empty and the answer arrived later as a separate message.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { after, describe, it } from 'node:test'

import {
  NO_SIGN_OF_LIFE_MS,
  connectionsDir,
  readTurnActivity,
  readTurnProgressMarker,
  recordTurnActivity,
  touch,
  turnIsLive,
  turnMarkerFile,
  turnProgressMarker,
} from './turn-liveness.mjs'
import { extractKeepaliveErrorRefusal, ID_WORK_SUBJECT_KINDS } from './work-subject.mjs'
import { McpToolRefusalError } from './mcp-call.mjs'
import { handleKeepaliveResponse, keepaliveRefusalPath } from './devspec-remote-poll.mjs'
import { bondPath } from './terminal-status.mjs'

const CONNECTION = '11111111-2222-4333-8444-555555555555'
const CONVERSATION = '62e52186-8e2f-4fca-81bd-544e89df6d2c'
const NOW = Date.parse('2026-10-06T19:06:35.662Z')
const HOUR = 60 * 60 * 1000
const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'turn-liveness.mjs')

const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })
function tempHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'devspec-liveness-'))
  scratch.push(home)
  fs.mkdirSync(connectionsDir(home), { recursive: true })
  return home
}
function bond(home) {
  fs.mkdirSync(path.dirname(bondPath(home, CONVERSATION)), { recursive: true })
  fs.writeFileSync(bondPath(home, CONVERSATION), JSON.stringify({ connection_id: CONNECTION }))
}
function openTurn(home, marker) {
  fs.writeFileSync(turnMarkerFile(CONNECTION, connectionsDir(home)), JSON.stringify(marker))
}

describe('turnIsLive — what Claude Code shows decides, not the time since pickup', () => {
  const startedAt = NOW - NO_SIGN_OF_LIFE_MS - 1

  it('uses a 24-hour last-resort cutoff (decision 6459a009 / ACTIVITY_PROGRESS_STALENESS_HOURS)', () => {
    assert.equal(NO_SIGN_OF_LIFE_MS, 24 * HOUR)
    assert.equal(turnIsLive({ startedAt: NOW - 2 * HOUR }, { now: NOW }), true)
    assert.equal(turnIsLive({ startedAt: NOW - 23 * HOUR }, { now: NOW }), true)
  })

  it('pins NO_SIGN_OF_LIFE_MS and work_subject kinds against DevSpecV2 server TS and SQL migration (requirement 3c5147a7)', async (t) => {
    const SERVER_WORK_SUBJECT = 'packages/core/src/connections/work-subject.ts'
    const SERVER_MIGRATION = 'supabase/migrations/1772_agent_work_subject_and_24h_staleness_bound.sql'
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
    const named = process.env.DEVSPEC_V2_ROOT?.trim()
    let serverRoot = null
    if (named) {
      serverRoot = path.resolve(named)
      assert.ok(
        fs.existsSync(path.join(serverRoot, SERVER_WORK_SUBJECT)),
        `DEVSPEC_V2_ROOT names ${serverRoot}, which has no ${SERVER_WORK_SUBJECT}`,
      )
      assert.ok(
        fs.existsSync(path.join(serverRoot, SERVER_MIGRATION)),
        `DEVSPEC_V2_ROOT names ${serverRoot}, which has no ${SERVER_MIGRATION}`,
      )
    } else {
      for (let dir = path.dirname(repoRoot); ; dir = path.dirname(dir)) {
        const candidate = path.join(dir, 'devspecv2')
        if (
          fs.existsSync(path.join(candidate, SERVER_WORK_SUBJECT)) &&
          fs.existsSync(path.join(candidate, SERVER_MIGRATION))
        ) {
          serverRoot = candidate
          break
        }
        if (path.dirname(dir) === dir) break
      }
      if (!serverRoot) {
        t.skip('no paired devspecv2 checkout with work-subject staleness contract beside this repo')
        return
      }
    }

    const workSubjectPath = path.join(serverRoot, SERVER_WORK_SUBJECT)
    const tsx = path.join(serverRoot, 'node_modules/.bin/tsx')
    let serverContract
    if (fs.existsSync(tsx)) {
      const script = `import { ACTIVITY_PROGRESS_STALENESS_HOURS, ACTIVITY_PROGRESS_STALENESS_MS, WORK_SUBJECT_KINDS } from ${JSON.stringify(workSubjectPath)}
process.stdout.write(JSON.stringify({ ACTIVITY_PROGRESS_STALENESS_HOURS, ACTIVITY_PROGRESS_STALENESS_MS, WORK_SUBJECT_KINDS }))`
      serverContract = JSON.parse(
        execFileSync(tsx, ['-e', script], { cwd: serverRoot, encoding: 'utf8' }),
      )
    } else {
      serverContract = await import(pathToFileURL(workSubjectPath).href)
    }

    const migrationSql = fs.readFileSync(path.join(serverRoot, SERVER_MIGRATION), 'utf8')
    const sqlMatch = migrationSql.match(
      /v_stale_before\s+timestamptz\s*:=\s*coalesce\(p_now,\s*now\(\)\)\s*-\s*interval\s*'(\d+)\s+hours'/i,
    )
    assert.ok(sqlMatch, 'server migration must define v_stale_before interval in hours')
    const sqlHours = Number(sqlMatch[1])

    assert.equal(NO_SIGN_OF_LIFE_MS, serverContract.ACTIVITY_PROGRESS_STALENESS_MS)
    assert.equal(NO_SIGN_OF_LIFE_MS, serverContract.ACTIVITY_PROGRESS_STALENESS_HOURS * HOUR)
    assert.equal(NO_SIGN_OF_LIFE_MS, sqlHours * HOUR)
    assert.deepEqual([...ID_WORK_SUBJECT_KINDS, 'terminal'].sort(), [...serverContract.WORK_SUBJECT_KINDS].sort())
  })

  it('a command past 24 hours is live while its tool calls keep coming', () => {
    assert.equal(turnIsLive({ startedAt }, { activity: { turn: startedAt, at: NOW - 30_000 }, now: NOW }), true)
  })

  it('a held command is live however long Claude waits for its own work', () => {
    assert.equal(turnIsLive({ startedAt: NOW - 48 * HOUR, held: true }, { now: NOW }), true)
  })

  it('a turn whose end was never reported goes once nothing has happened for the 24h backstop', () => {
    assert.equal(turnIsLive({ startedAt }, { now: NOW }), false)
    assert.equal(turnIsLive({ startedAt }, { activity: { turn: startedAt, at: NOW - NO_SIGN_OF_LIFE_MS }, now: NOW }), false)
  })

  it('a short turn is unchanged: live from the moment it starts', () => {
    assert.equal(turnIsLive({ startedAt: NOW - 1_000 }, { now: NOW }), true)
  })

  it("a previous turn's activity never keeps the next one alive", () => {
    assert.equal(turnIsLive({ startedAt }, { activity: { turn: startedAt - 1, at: NOW - 1_000 }, now: NOW }), false)
  })

  it('no marker is no turn', () => {
    assert.equal(turnIsLive(null, { now: NOW }), false)
  })
})

describe('recordTurnActivity — a sign of life never opens or reopens a turn', () => {
  it("stamps the open turn's activity with the turn it belongs to and advances progress_marker", () => {
    const home = tempHome()
    const dir = connectionsDir(home)
    openTurn(home, { startedAt: NOW - HOUR })
    const before = readTurnProgressMarker(CONNECTION, { startedAt: NOW - HOUR }, dir)
    assert.equal(recordTurnActivity(CONNECTION, { dir, now: NOW }), true)
    assert.deepEqual(readTurnActivity(CONNECTION, dir), { turn: NOW - HOUR, at: NOW, count: 1 })
    const afterFirst = readTurnProgressMarker(CONNECTION, { startedAt: NOW - HOUR }, dir)
    assert.notEqual(afterFirst, before)
    // Even within the same millisecond, count increments so progress_marker strictly advances.
    assert.equal(recordTurnActivity(CONNECTION, { dir, now: NOW }), true)
    assert.deepEqual(readTurnActivity(CONNECTION, dir), { turn: NOW - HOUR, at: NOW, count: 2 })
    const afterSecond = readTurnProgressMarker(CONNECTION, { startedAt: NOW - HOUR }, dir)
    assert.notEqual(afterSecond, afterFirst)
    // Owned work changes also advance progress_marker.
    const withOwned = turnProgressMarker({ marker: { startedAt: NOW - HOUR }, activity: { turn: NOW - HOUR, at: NOW, count: 2 }, ownedLinesCount: 1 })
    assert.notEqual(withOwned, afterSecond)
  })

  it('with no turn open it writes nothing, so a turn that just ended stays ended', () => {
    const home = tempHome()
    assert.equal(recordTurnActivity(CONNECTION, { dir: connectionsDir(home), now: NOW }), false)
    assert.equal(fs.existsSync(turnMarkerFile(CONNECTION, connectionsDir(home))), false)
    assert.equal(readTurnActivity(CONNECTION, connectionsDir(home)), null)
  })

  it('leaves the marker exactly as it was', () => {
    const home = tempHome()
    const marker = { startedAt: NOW - HOUR, held: true, workSubject: { kind: 'check_job', id: CONNECTION } }
    openTurn(home, marker)
    recordTurnActivity(CONNECTION, { dir: connectionsDir(home), now: NOW })
    assert.deepEqual(JSON.parse(fs.readFileSync(turnMarkerFile(CONNECTION, connectionsDir(home)), 'utf8')), marker)
  })
})

describe('touch — the PostToolUse hook', () => {
  it("records activity for the conversation's own connection, a subagent's tool call included", () => {
    const home = tempHome()
    bond(home)
    openTurn(home, { startedAt: NOW - HOUR })
    const input = JSON.stringify({ session_id: CONVERSATION, agent_id: 'a5d2', hook_event_name: 'PostToolUse', tool_name: 'Bash' })
    assert.equal(touch(input, { env: {}, home, now: NOW }), true)
    assert.deepEqual(readTurnActivity(CONNECTION, connectionsDir(home)), { turn: NOW - HOUR, at: NOW, count: 1 })
  })

  it('does nothing for a conversation that is not connected', () => {
    const home = tempHome()
    openTurn(home, { startedAt: NOW - HOUR })
    assert.equal(touch(JSON.stringify({ session_id: CONVERSATION }), { env: {}, home, now: NOW }), false)
  })

  it('as a command it always exits 0 and prints nothing, whatever it is given', () => {
    const home = tempHome()
    bond(home)
    openTurn(home, { startedAt: Date.now() - 1_000 })
    for (const stdin of [JSON.stringify({ session_id: CONVERSATION }), 'not json', '']) {
      const run = spawnSync(process.execPath, [SCRIPT, 'touch'], { input: stdin, env: { HOME: home, PATH: process.env.PATH }, encoding: 'utf8' })
      assert.equal(run.status, 0)
      assert.equal(run.stdout, '')
    }
    assert.equal(readTurnActivity(CONNECTION, connectionsDir(home))?.turn > 0, true)
  })
})

describe('handleKeepaliveResponse — preserves structured renewed:false refusals (requirement 4e32d1a5)', () => {
  it('reads, logs, persists, and returns the full structured non-renewal payload instead of discarding it', () => {
    const home = tempHome()
    const dir = connectionsDir(home)
    const logs = []
    const seenRefusals = []
    const serverRefusal = {
      outcome: 'committed',
      connection_id: CONNECTION,
      attempt_id: '99999999-9999-4999-8999-999999999999',
      phase: 'working',
      renewed: false,
      message:
        'Lease NOT renewed: this attempt continues an answered question or a dismissal, and only that continuation renews it. Keep it alive with report_keepalive carrying the continuation identity and its attempt_id.',
      guidance: { required_fields: ['attempt_id', 'interaction_event_id'] },
    }
    const result = handleKeepaliveResponse(serverRefusal, {
      connectionId: CONNECTION,
      dir,
      verb: 'keepalive',
      log: (line) => logs.push(line),
      onRefusal: (refusal) => seenRefusals.push(refusal),
    })
    assert.deepEqual(result, { renewed: false, refusal: serverRefusal })
    assert.deepEqual(seenRefusals, [serverRefusal])
    assert.equal(logs.length, 1)
    assert.ok(logs[0].includes('"renewed":false'))
    assert.ok(logs[0].includes('"attempt_id":"99999999-9999-4999-8999-999999999999"'))
    assert.ok(logs[0].includes('"required_fields":["attempt_id","interaction_event_id"]'))
    const stored = JSON.parse(fs.readFileSync(keepaliveRefusalPath(CONNECTION, dir), 'utf8'))
    assert.deepEqual(stored.refusal, serverRefusal)

    // Subsequent renewed keepalive clears the persisted refusal cleanly.
    const ok = handleKeepaliveResponse(
      { outcome: 'committed', connection_id: CONNECTION, attempt_id: serverRefusal.attempt_id, phase: 'working', renewed: true, message: 'Working lease refreshed.' },
      { connectionId: CONNECTION, dir, verb: 'keepalive', log: (line) => logs.push(line) },
    )
    assert.deepEqual(ok, { renewed: true, refusal: null })
    assert.equal(fs.existsSync(keepaliveRefusalPath(CONNECTION, dir)), false)

    // Thrown McpToolRefusalError stores structured refusal details in err.details
    const errDetails = { error: 'Keepalive refused', attempt_id: serverRefusal.attempt_id, retryable: false }
    const mcpErr = new McpToolRefusalError(JSON.stringify(errDetails), errDetails)
    assert.deepEqual(extractKeepaliveErrorRefusal(mcpErr), errDetails)
  })
})
