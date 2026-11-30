#!/usr/bin/env node
/**
 * An automation run's dispatch never takes over a live turn's subject (item 26eaa2c9).
 * Run: node --test hooks/scripts/automation-dispatch-subject.test.mjs
 *
 * The subject on the turn marker is what DevSpec and the terminal status line say
 * the agent is doing, and what the turn's Activity is filed under. A check job or a
 * notice already left a live turn alone; an automation dispatch overwrote it, so an
 * automation arriving while the agent answered a room message made both claim the
 * agent was running the automation, and a dispatch with no run id cleared it.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { activityLabel } from './terminal-activity.mjs'
import { automationDispatchTurnUpdate, extractWakeWorkSubject } from './work-subject.mjs'

const COMMAND = { kind: 'command', id: '5b6c7d8e-9f01-4234-8567-89abcdef0123' }
const RUN_ID = '7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f'
const RUN = { kind: 'automation_run', id: RUN_ID }

describe('automationDispatchTurnUpdate — what a dispatch does to the turn marker', () => {
  it('leaves a live room-command turn exactly as it is, so the status line still names the command', () => {
    assert.equal(automationDispatchTurnUpdate({ turnLive: true, runSubject: RUN }), null)
    // What the line reads while that turn runs: the marker was not touched.
    assert.equal(activityLabel({ turn: { startedAt: 1, held: false, subject: COMMAND, ownWork: false } }), 'Answering a room message')
  })

  it('starts the run\'s turn when nothing is live', () => {
    assert.deepEqual(automationDispatchTurnUpdate({ turnLive: false, runSubject: RUN }), { workSubject: RUN })
  })

  it('never writes a subject for a dispatch that names no run, so it cannot clear one', () => {
    assert.equal(automationDispatchTurnUpdate({ turnLive: true, runSubject: null }), null)
    assert.deepEqual(automationDispatchTurnUpdate({ turnLive: false, runSubject: null }), {})
    assert.deepEqual(automationDispatchTurnUpdate({ turnLive: false, runSubject: { kind: 'automation_run', id: 'not-a-uuid' } }), {})
  })
})

describe('the run\'s own turn', () => {
  it('takes the run as its subject from the wake that starts it', () => {
    const wake = `<event>${JSON.stringify({ type: 'automation_run', dispatch: { run_id: RUN_ID, automation_name: 'Nightly dependency sweep' } })}</event>`
    assert.deepEqual(extractWakeWorkSubject(wake), RUN)
  })
})
