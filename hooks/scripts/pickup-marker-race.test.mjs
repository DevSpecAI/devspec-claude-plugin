#!/usr/bin/env node
/**
 * A pickup's answer only ever updates the turn it was sent for (item 108c4d26).
 * Run: node --test hooks/scripts/pickup-marker-race.test.mjs
 *
 * The poller reports a non-command wake's pickup to DevSpec and, when DevSpec
 * answers, records the work identity on the turn marker. Claude Code's Stop can end
 * the turn, and remove the marker, while that request is in flight. Recreating the
 * marker from the late answer reported the agent busy with the finished turn's work
 * until the 24-hour backstop cleared it (reproduced in the 29 November audit).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { recordPickupOnTurnMarker } from './devspec-remote-poll.mjs'
import { extractPickupAttemptId, markerAfterPickup } from './work-subject.mjs'

const CHECK = { kind: 'check_job', id: '0a5b4c3d-1111-4222-8333-444455556666' }
const NOTICE = { kind: 'system_notice', id: '0a5b4c3d-1111-4222-8333-777788889999' }
const T0 = Date.parse('2026-11-29T15:00:00.000Z')
const ATTEMPT = 'a79d06ab-0000-4000-8000-000000000001'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devspec-pickup-race-'))
after(() => fs.rmSync(root, { recursive: true, force: true }))
let n = 0
function markerFile(marker) {
  const file = path.join(root, `turn-${++n}.turn`)
  if (marker) fs.writeFileSync(file, JSON.stringify(marker))
  return file
}
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

describe('markerAfterPickup — which turn a pickup answer may update', () => {
  it('updates the same turn still doing the same work, keeping everything else on it', () => {
    const current = { startedAt: T0, held: true, ownWork: true, workSubject: CHECK }
    assert.deepEqual(markerAfterPickup(current, { startedAt: T0, subject: CHECK, attemptId: ATTEMPT }), {
      ...current,
      pickedUp: true,
      workSubjectAttemptId: ATTEMPT,
    })
  })

  it('leaves an ended turn ended, a newer turn alone, and a turn now doing other work alone', () => {
    assert.equal(markerAfterPickup(null, { startedAt: T0, subject: CHECK, attemptId: ATTEMPT }), null)
    assert.equal(markerAfterPickup({ startedAt: T0 + 5_000, workSubject: CHECK }, { startedAt: T0, subject: CHECK, attemptId: ATTEMPT }), null)
    assert.equal(markerAfterPickup({ startedAt: T0, workSubject: NOTICE }, { startedAt: T0, subject: CHECK, attemptId: ATTEMPT }), null)
  })

  it('records the pickup without an identity when DevSpec named none', () => {
    assert.deepEqual(markerAfterPickup({ startedAt: T0, workSubject: CHECK }, { startedAt: T0, subject: CHECK, attemptId: null }), {
      startedAt: T0,
      workSubject: CHECK,
      pickedUp: true,
    })
  })
})

describe('recordPickupOnTurnMarker — the race between a turn ending and its pickup answer', () => {
  it('never recreates a marker the turn\'s end removed while the pickup was in flight', () => {
    const file = markerFile({ startedAt: T0, workSubject: CHECK })
    // Stop ends the turn while report_pickup is still waiting for DevSpec.
    fs.rmSync(file)
    assert.equal(recordPickupOnTurnMarker(file, { startedAt: T0, subject: CHECK, attemptId: ATTEMPT }), false)
    assert.equal(fs.existsSync(file), false)
  })

  it('never gives a newer turn an older turn\'s work identity', () => {
    const newer = { startedAt: T0 + 30_000, workSubject: NOTICE }
    const file = markerFile(newer)
    assert.equal(recordPickupOnTurnMarker(file, { startedAt: T0, subject: CHECK, attemptId: ATTEMPT }), false)
    assert.deepEqual(read(file), newer)
  })

  it('records the identity on the turn it was for while that turn lasts', () => {
    const file = markerFile({ startedAt: T0, held: true, workSubject: CHECK })
    assert.equal(recordPickupOnTurnMarker(file, { startedAt: T0, subject: CHECK, attemptId: ATTEMPT }), true)
    assert.deepEqual(read(file), { startedAt: T0, held: true, workSubject: CHECK, pickedUp: true, workSubjectAttemptId: ATTEMPT })
  })

  it('leaves a marker it cannot read as it is', () => {
    const file = markerFile(null)
    fs.writeFileSync(file, '{"startedAt": 17')
    assert.equal(recordPickupOnTurnMarker(file, { startedAt: T0, subject: CHECK, attemptId: ATTEMPT }), false)
    assert.equal(fs.readFileSync(file, 'utf8'), '{"startedAt": 17')
  })
})

describe('extractPickupAttemptId — one reader for both the poller and the prompt hook', () => {
  it('reads the attempt from a raw or MCP-wrapped answer', () => {
    assert.equal(extractPickupAttemptId({ attempt_id: ATTEMPT }), ATTEMPT)
    assert.equal(extractPickupAttemptId({ content: [{ type: 'text', text: JSON.stringify({ attempt_id: ATTEMPT }) }] }), ATTEMPT)
    assert.equal(extractPickupAttemptId({ result: { content: [{ type: 'text', text: JSON.stringify({ attempt_id: ATTEMPT }) }] } }), ATTEMPT)
    assert.equal(extractPickupAttemptId({ content: [{ type: 'text', text: 'not json' }] }), null)
    assert.equal(extractPickupAttemptId(null), null)
  })
})
