#!/usr/bin/env node
/**
 * The poll log stays readable and bounded (item 8c3cba6a).
 * Run: node --test hooks/scripts/poll-log.test.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { handleKeepaliveResponse, keepaliveRefusalPath } from './devspec-remote-poll.mjs'
import { createRefusalLogger, POLL_LOG_KEEP_BYTES, POLL_LOG_MAX_BYTES, REFUSAL_REPEAT_LOG_INTERVAL_MS, trimLogFile } from './poll-log.mjs'
import { standingRefusals } from './remote-control-state.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devspec-poll-log-'))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const CONNECTION = '55555555-5555-4555-8555-555555555555'

/** What DevSpec answers (as mcpToolsCall hands it on) when it declines to renew the lease. */
const refusal = (attemptId) => ({ outcome: 'committed', connection_id: CONNECTION, attempt_id: attemptId, phase: 'working', renewed: false, message: 'Lease NOT renewed: the progress marker has not advanced within the staleness bound.' })
const renewed = { outcome: 'committed', connection_id: CONNECTION, renewed: true, message: 'Working lease refreshed.' }

describe('a refusal that keeps repeating', () => {
  it('adds a handful of lines over an hour of 25-second ticks, with how many times it repeated', () => {
    let clock = 0
    const refusals = createRefusalLogger({ now: () => clock })
    const lines = []
    const dir = fs.mkdtempSync(path.join(root, 'conn-'))
    for (let tick = 0; tick < 144; tick += 1, clock += 25_000) {
      handleKeepaliveResponse(refusal('a79d06ab-0000-4000-8000-000000000001'), { connectionId: CONNECTION, dir, log: (line) => lines.push(line), refusals })
    }
    // One full refusal, then one line a quarter hour while it lasts.
    assert.ok(lines.length <= 5, `${lines.length} lines for an hour`)
    assert.match(lines[0], /lease not renewed: .*staleness bound/)
    assert.match(lines.at(-1), /same refusal \d+ times since/)
    // The state file keeps the whole refusal and the count.
    const kept = JSON.parse(fs.readFileSync(keepaliveRefusalPath(CONNECTION, dir), 'utf8'))
    assert.equal(kept.repeats, 144)
    assert.equal(kept.refusal.attempt_id, 'a79d06ab-0000-4000-8000-000000000001')

    // The first renewal says how many there were, and clears the standing refusal.
    handleKeepaliveResponse(renewed, { connectionId: CONNECTION, dir, log: (line) => lines.push(line), refusals })
    assert.match(lines.at(-1), /renewed again after 144 refusals/)
    assert.equal(fs.existsSync(keepaliveRefusalPath(CONNECTION, dir)), false)
  })

  it('writes a changed refusal in full, closing the count of the one before', () => {
    let clock = 0
    const refusals = createRefusalLogger({ now: () => clock })
    const lines = []
    for (let tick = 0; tick < 3; tick += 1, clock += 25_000) {
      for (const line of refusals.observe('keepalive', 'refusal A')) lines.push(line)
    }
    for (const line of refusals.observe('keepalive', 'refusal B')) lines.push(line)
    assert.deepEqual(lines.map((line) => line.replace(/since \S+/, 'since T')), [
      'devspec-remote-poll: activity verb keepalive lease not renewed: refusal A\n',
      'devspec-remote-poll: activity verb keepalive previous refusal repeated 3 times since T\n',
      'devspec-remote-poll: activity verb keepalive lease not renewed: refusal B\n',
    ])
  })

  it('says a repeat again only after the stated interval', () => {
    let clock = 0
    const refusals = createRefusalLogger({ now: () => clock })
    refusals.observe('keepalive', 'x')
    clock = REFUSAL_REPEAT_LOG_INTERVAL_MS - 1
    assert.deepEqual(refusals.observe('keepalive', 'x'), [])
    clock = REFUSAL_REPEAT_LOG_INTERVAL_MS
    assert.equal(refusals.observe('keepalive', 'x').length, 1)
  })
})

describe('the poll log\'s size limit', () => {
  it('trims a log past the limit to its newest output, starting at a whole line', () => {
    const file = path.join(root, 'big.poll.log')
    const line = (n) => `line ${String(n).padStart(8, '0')} ${'x'.repeat(100)}\n`
    const lines = []
    let size = 0
    for (let n = 0; size <= POLL_LOG_MAX_BYTES + 1000; n += 1) { const l = line(n); lines.push(l); size += l.length }
    fs.writeFileSync(file, lines.join(''))
    assert.equal(trimLogFile(file), true)
    const after = fs.readFileSync(file, 'utf8')
    assert.ok(Buffer.byteLength(after) <= POLL_LOG_KEEP_BYTES + 200, `${Buffer.byteLength(after)} bytes after trimming`)
    assert.match(after.split('\n')[0], /^devspec-remote-poll: log trimmed at .* keeping the newest \d+ bytes of \d+$/)
    assert.match(after.split('\n')[1], /^line \d{8} x+$/, 'the kept output starts at a whole line')
    assert.ok(after.endsWith(lines.at(-1)), 'the newest output is kept')
  })

  it('leaves a log within the limit, or one that is not there, as it is', () => {
    const file = path.join(root, 'small.poll.log')
    fs.writeFileSync(file, 'one line\n')
    assert.equal(trimLogFile(file), false)
    assert.equal(fs.readFileSync(file, 'utf8'), 'one line\n')
    assert.equal(trimLogFile(path.join(root, 'missing.poll.log')), false)
  })

  it('keeps appends landing at the end after a trim, as the poller\'s own descriptors do', () => {
    const file = path.join(root, 'append.poll.log')
    fs.writeFileSync(file, 'y'.repeat(2048) + '\n')
    const fd = fs.openSync(file, 'a')
    try {
      assert.equal(trimLogFile(file, { maxBytes: 1024, keepBytes: 512 }), true)
      fs.writeSync(fd, 'after the trim\n')
    } finally {
      fs.closeSync(fd)
    }
    const text = fs.readFileSync(file, 'utf8')
    assert.ok(text.endsWith('after the trim\n'))
    assert.ok(!text.includes('\0'), 'no gap of empty bytes where the old end was')
  })
})

describe('standing refusals', () => {
  it('are shown for the connection they belong to, each with its whole refusal', () => {
    const dir = fs.mkdtempSync(path.join(root, 'standing-'))
    fs.writeFileSync(path.join(dir, `${CONNECTION}.keepalive-refusal.json`), JSON.stringify({ verb: 'keepalive', repeats: 3, refusal: { renewed: false, attempt_id: 'a1' } }))
    fs.writeFileSync(path.join(dir, `${CONNECTION}.local-turn-refusal.json`), JSON.stringify({ refusal: { status: 'predecessor_changed' } }))
    assert.deepEqual(standingRefusals(CONNECTION, dir), [
      { kind: 'lease_renewal', verb: 'keepalive', repeats: 3, refusal: { renewed: false, attempt_id: 'a1' } },
      { kind: 'local_turn', refusal: { status: 'predecessor_changed' } },
    ])
    assert.deepEqual(standingRefusals('66666666-6666-4666-8666-666666666666', dir), [])
  })
})
