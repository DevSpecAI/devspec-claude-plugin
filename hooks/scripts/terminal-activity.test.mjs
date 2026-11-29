/**
 * The activity label on the terminal's DevSpec line (item abbf38d1): what each kind
 * of DevSpec work reads as, which wins when several are under way, and that a label
 * never outlives its work or shows an id in place of words.
 */
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  activityLabel,
  checkJobLabel,
  emptyTracker,
  noticeLabel,
  observeToolCall,
  observeWake,
  pruneTracker,
  readTurnView,
  turnActivityFilePath,
  turnMarkerPath,
  wakeDetails,
} from './terminal-activity.mjs'
import {
  NO_SIGN_OF_LIFE_MS,
  recordTurnActivity,
  turnActivityPath,
  turnIsLive as livenessTurnIsLive,
} from './turn-liveness.mjs'
import { turnIsLive as ruleTurnIsLive } from './turn-liveness-rule.mjs'
import { turnMarkerPath as mirrorTurnMarkerPath } from './mirror-turn.mjs'
import { extractWakeWorkSubject } from './work-subject.mjs'

const CONNECTION_ID = '40fb7b3f-cfe4-4468-9485-42e7ed2ce2a3'
const TASK_ID = 'c6dcb524-b140-49ce-ab54-456849d1ce86'
const CHECK_ID = '7f3c2a10-1b2c-4d5e-8f90-a1b2c3d4e5f6'
const OLD_CHECK_ID = '0a0b0c0d-1111-4222-8333-944455566677'
const NOTICE_ID = '9e8d7c6b-5a49-4382-9170-6f5e4d3c2b1a'
const RUN_ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f'
const MESSAGE_ID = '5b6c7d8e-9f01-4234-8567-89abcdef0123'
const T0 = 1_800_000_000_000

const tool = (verb) => `mcp__plugin_devspec_devspec__${verb}`
const call = (verb, input, answer, isError = false) => ({
  tool: tool(verb),
  input,
  resultText: typeof answer === 'string' ? answer : JSON.stringify(answer),
  isError,
})
const turn = (kind, id, { startedAt = T0, held = false } = {}) => ({
  startedAt,
  held,
  subject: kind === 'terminal' ? { kind } : { kind, id },
})

const claimTask = (tracker, at = T0 + 10) => observeToolCall(
  tracker,
  call('claim_work_item', { task_id: TASK_ID }, { id: TASK_ID, title: 'Fix the login redirect', claim_success: true }),
  at,
)

const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })

function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-activity-'))
  scratch.push(dir)
  fs.mkdirSync(path.join(dir, '.devspec', 'remote-control', 'connections'), { recursive: true })
  return dir
}
const readText = (file) => fs.promises.readFile(file, 'utf8').catch(() => null)

test('the files it reads are the ones the plugin writes, and liveness is the plugin\'s one rule', () => {
  const h = home()
  const dir = path.join(h, '.devspec', 'remote-control', 'connections')
  assert.equal(turnMarkerPath(h, CONNECTION_ID), mirrorTurnMarkerPath(CONNECTION_ID, dir))
  assert.equal(turnActivityFilePath(h, CONNECTION_ID), turnActivityPath(CONNECTION_ID, dir))
  // Not a copy: the poller's turnIsLive and the status line's are the same function.
  assert.equal(livenessTurnIsLive, ruleTurnIsLive)
})

test('a turn is under way while its marker is live; a held turn stays live', async () => {
  const h = home()
  const dir = path.join(h, '.devspec', 'remote-control', 'connections')
  assert.equal(await readTurnView({ home: h, connectionId: CONNECTION_ID, readText, now: T0 }), null)

  const marker = { startedAt: T0, workSubject: { kind: 'command', id: MESSAGE_ID }, pickedUp: true }
  fs.writeFileSync(turnMarkerPath(h, CONNECTION_ID), JSON.stringify(marker))
  assert.deepEqual(
    await readTurnView({ home: h, connectionId: CONNECTION_ID, readText, now: T0 + 1_000 }),
    { startedAt: T0, held: false, subject: { kind: 'command', id: MESSAGE_ID }, ownWork: false },
  )

  // No sign of life for the whole window: the turn is over as far as the line goes.
  const late = T0 + NO_SIGN_OF_LIFE_MS + 1
  assert.equal(await readTurnView({ home: h, connectionId: CONNECTION_ID, readText, now: late }), null)
  // A tool call during the turn (the real writer) keeps it live.
  recordTurnActivity(CONNECTION_ID, { dir, now: late - 10 })
  assert.equal((await readTurnView({ home: h, connectionId: CONNECTION_ID, readText, now: late }))?.startedAt, T0)

  // Held open for its own background work: live however long that takes.
  fs.writeFileSync(turnMarkerPath(h, CONNECTION_ID), JSON.stringify({ ...marker, held: true }))
  assert.equal((await readTurnView({ home: h, connectionId: CONNECTION_ID, readText, now: T0 + 10 * NO_SIGN_OF_LIFE_MS }))?.held, true)
})

test('wake details are read from whole lines and from the front of a cut Monitor line', () => {
  const checkLine = JSON.stringify({ type: 'check_job', check_job_id: CHECK_ID, connection_id: CONNECTION_ID, content: 'x'.repeat(50), check_kind: 'duplicate' })
  const noticeLine = JSON.stringify({ type: 'system_notice', kind: 'server_notice', notice_id: NOTICE_ID, topic: 'pr_check_failed', notice_type: 'in_flight_pr_check_failed', summary: 'PR #412 failed its checks' })
  const runLine = JSON.stringify({ type: 'automation_run', session_id: null, dispatch: { run_id: RUN_ID, automation_name: 'Nightly dependency sweep' } })
  const details = wakeDetails([checkLine, noticeLine, runLine].join('\n'))
  assert.deepEqual(details.map((d) => [d.kind, d.id]), [['check_job', CHECK_ID], ['server_notice', NOTICE_ID], ['automation_run', RUN_ID]])
  assert.equal(details[0].checkKind, 'duplicate')
  assert.equal(details[1].prNumber, 412)
  assert.equal(details[2].name, 'Nightly dependency sweep')

  // Cut at 500 characters before check_kind: the id survives, the kind does not, and
  // the work subject the plugin records agrees on which job this is.
  const cut = JSON.stringify({ type: 'check_job', check_job_id: CHECK_ID, content: 'y'.repeat(600), check_kind: 'duplicate' }).slice(0, 500)
  const [front] = wakeDetails(`<event>${cut}`)
  assert.equal(front.id, CHECK_ID)
  assert.equal(front.checkKind, null)
  assert.deepEqual(extractWakeWorkSubject(`<event>${cut}`), { kind: 'check_job', id: CHECK_ID })
})

test('checks read in the interface\'s words, never as an id', () => {
  assert.equal(checkJobLabel('conflict'), 'Ruling on conflict check')
  assert.equal(checkJobLabel('conflict_decisions'), 'Ruling on conflict check')
  assert.equal(checkJobLabel('final'), 'Ruling on conflict check')
  assert.equal(checkJobLabel('duplicate'), 'Ruling on duplicate check')
  assert.equal(checkJobLabel('staleness'), 'Ruling on out-of-date check')
  assert.equal(checkJobLabel(null), 'Ruling on check')
  assert.equal(checkJobLabel('something_new'), 'Ruling on check')

  // Woken by a check job whose kind the wake line lost: general but truthful.
  assert.equal(activityLabel({ turn: turn('check_job', CHECK_ID) }), 'Ruling on check')
  // The claim says which kind it is.
  const claimed = observeToolCall(emptyTracker(), call('claim_check_job', { check_job_id: CHECK_ID }, { check_job_id: CHECK_ID, check_kind: 'staleness', entries: [] }), T0 + 5)
  assert.equal(activityLabel({ turn: turn('check_job', CHECK_ID), tracker: claimed }), 'Ruling on out-of-date check')
})

test('notices read in the interface\'s words, and a notice that says too little reads as a notice', () => {
  assert.equal(noticeLabel({ topic: 'pr_check_failed', prNumber: 412 }), 'Fixing broken PR #412')
  assert.equal(noticeLabel({ noticeType: 'tracking_branch_check_failed', topic: 'pr_check_failed' }), 'Fixing broken tracking branch')
  assert.equal(noticeLabel({ topic: 'deploy_failed' }), 'Fixing failed deployment')
  assert.equal(noticeLabel({ systemKind: 'untagged_commit' }), 'Reviewing untagged commit')
  assert.equal(noticeLabel({ topic: 'pr_merge_when_cleared', prNumber: 7 }), 'Merging cleared PR #7')
  assert.equal(noticeLabel({ topic: 'coherence_finding' }), 'Handling check finding')
  assert.equal(noticeLabel(null), 'Handling a DevSpec notice')

  const wake = JSON.stringify({ type: 'system_notice', kind: 'server_notice', notice_id: NOTICE_ID, topic: 'pr_check_failed', summary: 'PR #412 failed' })
  const tracker = observeWake(emptyTracker(), wake, T0 - 5)
  assert.equal(activityLabel({ turn: turn('server_notice', NOTICE_ID), tracker }), 'Fixing broken PR #412')
})

test('room replies, terminal prompts, claimed tasks and automations are told apart', () => {
  assert.equal(activityLabel({ turn: turn('command', MESSAGE_ID) }), 'Answering a room message')
  assert.equal(activityLabel({ turn: turn('terminal') }), 'Answering a terminal prompt')
  assert.equal(activityLabel({ turn: { startedAt: T0, held: false, subject: null } }), 'Working')

  const withTask = claimTask(emptyTracker())
  assert.equal(activityLabel({ turn: turn('command', MESSAGE_ID), tracker: withTask, work: [TASK_ID] }), 'Implementing “Fix the login redirect”')
  // A task DevSpec gave no title for reads as a task, never as its id.
  assert.equal(activityLabel({ turn: turn('terminal'), tracker: withTask, work: [TASK_ID, CHECK_ID] }), 'Implementing a task +1')

  const wake = JSON.stringify({ type: 'automation_run', dispatch: { run_id: RUN_ID, automation_name: 'Nightly dependency sweep' } })
  let tracker = observeWake(emptyTracker(), wake, T0 - 5)
  assert.equal(activityLabel({ turn: turn('automation_run', RUN_ID), tracker }), 'Running “Nightly dependency sweep”')
  assert.equal(activityLabel({ turn: turn('automation_run', RUN_ID) }), 'Running an automation')
  // Recorded: the run is over even though the turn is still finishing.
  tracker = observeToolCall(tracker, call('record_automation_run', { run_id: RUN_ID }, { recorded: true }), T0 + 50)
  assert.equal(activityLabel({ turn: turn('automation_run', RUN_ID), tracker }), 'Working')
})

test('a check during task work keeps its label for the whole check, then the task returns', () => {
  const room = turn('command', MESSAGE_ID)
  const held = turn('command', MESSAGE_ID, { held: true })
  let tracker = claimTask(emptyTracker())
  const work = [TASK_ID]
  assert.equal(activityLabel({ turn: room, tracker, work }), 'Implementing “Fix the login redirect”')

  // A check job arrives between steps and is taken.
  tracker = observeWake(tracker, JSON.stringify({ type: 'check_job', check_job_id: CHECK_ID, check_kind: 'conflict' }), T0 + 20)
  tracker = observeToolCall(tracker, call('claim_check_job', { check_job_id: CHECK_ID }, { check_job_id: CHECK_ID, check_kind: 'conflict', entries: [] }), T0 + 21)
  assert.equal(activityLabel({ turn: room, tracker, work }), 'Ruling on conflict check')
  // Still the check while the turn waits on its own background work.
  assert.equal(activityLabel({ turn: held, tracker, work }), 'Ruling on conflict check')

  // Part-ruled: entries remain, so the check is still under way.
  tracker = observeToolCall(tracker, call('record_check_rulings', { check_job_id: CHECK_ID }, { check_job_id: CHECK_ID, remaining: 2, settled: false }), T0 + 30)
  assert.equal(activityLabel({ turn: room, tracker, work }), 'Ruling on conflict check')
  // Every entry ruled: back to the task.
  tracker = observeToolCall(tracker, call('record_check_rulings', { check_job_id: CHECK_ID }, { check_job_id: CHECK_ID, remaining: 0, settled: true }), T0 + 40)
  assert.equal(activityLabel({ turn: room, tracker, work }), 'Implementing “Fix the login redirect”')

  // A refused ruling changes nothing.
  let refused = observeToolCall(claimTask(emptyTracker()), call('claim_check_job', { check_job_id: CHECK_ID }, { check_job_id: CHECK_ID, check_kind: 'duplicate' }), T0 + 21)
  refused = observeToolCall(refused, call('record_check_rulings', { check_job_id: CHECK_ID }, 'This check job has ended, so nothing was recorded.', true), T0 + 22)
  assert.equal(activityLabel({ turn: room, tracker: refused, work }), 'Ruling on duplicate check')
  // Handed back: over for this agent.
  refused = observeToolCall(refused, call('record_check_rulings', { check_job_id: CHECK_ID, hand_back: true }, { check_job_id: CHECK_ID, handed_back: true, settled: false }), T0 + 23)
  assert.equal(activityLabel({ turn: room, tracker: refused, work }), 'Implementing “Fix the login redirect”')
})

test('a notice during task work shows while it is handled, then gives way to the task', () => {
  const room = turn('command', MESSAGE_ID)
  const work = [TASK_ID]
  let tracker = claimTask(emptyTracker())
  tracker = observeWake(tracker, JSON.stringify({ type: 'system_notice', kind: 'server_notice', notice_id: NOTICE_ID, topic: 'deploy_failed' }), T0 + 20)
  assert.equal(activityLabel({ turn: room, tracker, work }), 'Fixing failed deployment')
  // The agent writes about its task again: the notice gives way.
  const back = observeToolCall(tracker, call('report_progress', { task_id: TASK_ID }, { ok: true, outcome: 'committed' }), T0 + 30)
  assert.equal(activityLabel({ turn: room, tracker: back, work }), 'Implementing “Fix the login redirect”')
  // Or it answers the notice in the room.
  const answered = observeToolCall(tracker, call('post_session_message', { system_notice_ids: [NOTICE_ID], message: 'x' }, { delivery: { status: 'stored' } }), T0 + 30)
  assert.equal(activityLabel({ turn: room, tracker: answered, work }), 'Implementing “Fix the login redirect”')
})

test('a late completion never clears a newer label, and nothing outlives its turn', () => {
  // A check claimed in an earlier turn and never ruled.
  let tracker = observeToolCall(emptyTracker(), call('claim_check_job', { check_job_id: OLD_CHECK_ID }, { check_job_id: OLD_CHECK_ID, check_kind: 'duplicate' }), T0 - 1_000)
  const newTurn = turn('command', MESSAGE_ID, { startedAt: T0 })
  // It is not this turn's work.
  assert.equal(activityLabel({ turn: newTurn, tracker }), 'Answering a room message')

  // This turn takes a new check; the old one's ruling lands late.
  tracker = observeToolCall(tracker, call('claim_check_job', { check_job_id: CHECK_ID }, { check_job_id: CHECK_ID, check_kind: 'conflict' }), T0 + 10)
  tracker = observeToolCall(tracker, call('record_check_rulings', { check_job_id: OLD_CHECK_ID }, { check_job_id: OLD_CHECK_ID, settled: true }), T0 + 20)
  assert.equal(activityLabel({ turn: newTurn, tracker }), 'Ruling on conflict check')

  // A check job that woke an earlier turn and was ruled there does not hold the
  // label of a later turn woken by the same subject's id.
  const ruled = observeToolCall(emptyTracker(), call('record_check_rulings', { check_job_id: CHECK_ID }, { check_job_id: CHECK_ID, settled: true }), T0 + 5)
  assert.equal(activityLabel({ turn: turn('check_job', CHECK_ID, { startedAt: T0 }), tracker: ruled }), 'Working')
  assert.equal(activityLabel({ turn: turn('check_job', CHECK_ID, { startedAt: T0 + 60 }), tracker: ruled }), 'Ruling on check')

  // No turn under way: no activity label, only a claim the conversation still holds.
  assert.equal(activityLabel({ turn: null, tracker }), null)
  assert.equal(activityLabel({ turn: null, tracker: claimTask(tracker), work: [TASK_ID] }), 'working on “Fix the login redirect”')
})

test('a refused claim, or a call that is not DevSpec\'s, changes nothing', () => {
  const before = emptyTracker()
  assert.deepEqual(observeToolCall(before, call('claim_work_item', { task_id: TASK_ID }, { claim_success: false, id: TASK_ID, title: 'x' }), T0), before)
  assert.deepEqual(observeToolCall(before, call('claim_check_job', { check_job_id: CHECK_ID }, 'not yours', true), T0), before)
  assert.deepEqual(observeToolCall(before, { tool: 'Bash', input: {}, resultText: '{}', isError: false }, T0), before)
})

test('titles and names are drawn as one line of text', () => {
  const tracker = observeToolCall(
    emptyTracker(),
    call('claim_work_item', { task_id: TASK_ID }, { id: TASK_ID, title: 'Fix\nthe\u001b[2J login', claim_success: true }),
    T0,
  )
  assert.equal(activityLabel({ turn: turn('terminal'), tracker, work: [TASK_ID] }), 'Implementing “Fix the [2J login”')
})

test('the tracker keeps only what the turn under way can use', () => {
  let tracker = observeToolCall(emptyTracker(), call('claim_check_job', { check_job_id: OLD_CHECK_ID }, { check_job_id: OLD_CHECK_ID, check_kind: 'duplicate' }), T0 - 1_000)
  tracker = observeWake(tracker, JSON.stringify({ type: 'system_notice', kind: 'server_notice', notice_id: NOTICE_ID, topic: 'deploy_failed' }), T0 - 900)
  tracker = claimTask(tracker, T0 - 800)
  // The wake that starts this turn is seen a moment before its marker is written.
  tracker = observeWake(tracker, JSON.stringify({ type: 'check_job', check_job_id: CHECK_ID, check_kind: 'staleness' }), T0 - 5)
  const now = turn('check_job', CHECK_ID, { startedAt: T0 })

  const kept = pruneTracker(tracker, { turn: now, work: [TASK_ID] })
  assert.deepEqual(kept.checks, [])
  assert.deepEqual(kept.notices, [])
  assert.deepEqual(kept.details.map((d) => d.id), [CHECK_ID])
  assert.deepEqual(kept.titles.map((t) => t.id), [TASK_ID])
  // Pruning never changes the label.
  assert.equal(activityLabel({ turn: now, tracker: kept, work: [TASK_ID] }), activityLabel({ turn: now, tracker, work: [TASK_ID] }))
  assert.equal(activityLabel({ turn: now, tracker: kept, work: [TASK_ID] }), 'Ruling on out-of-date check')
  // A released task's title goes with it; nothing is dropped between turns.
  assert.deepEqual(pruneTracker(tracker, { turn: now, work: [] }).titles, [])
  assert.equal(pruneTracker(tracker, { turn: null, work: [] }), tracker)
})

// Item 1feff4c8: a turn Claude Code resumed by itself (after a usage limit, a helper
// finishing) is the agent's own work, not an answer to a typed prompt.
test('names the agent\'s own resumed work as Working, not as a terminal prompt', () => {
  assert.equal(activityLabel({ turn: { ...turn('terminal'), ownWork: true } }), 'Working')
  assert.equal(activityLabel({ turn: turn('terminal') }), 'Answering a terminal prompt')
})

test('reads the own-work flag off the turn marker', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'devspec-own-work-'))
  try {
    const file = path.join(home, '.devspec/remote-control/connections', `${CONNECTION_ID}.turn`)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ startedAt: Date.now(), held: true, workSubject: { kind: 'terminal' }, ownWork: true }))
    const view = await readTurnView({ home, connectionId: CONNECTION_ID, readText })
    assert.equal(view?.ownWork, true)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

// Item b517f4ce: DevSpec asks agents to settle most notices quietly, with no room
// reply, so a notice taken mid-turn must give way once the agent has acted on it.
test('a notice settled quietly mid-turn gives way to the turn\'s own work at the next repaint', () => {
  const room = turn('command', MESSAGE_ID)
  let tracker = observeWake(emptyTracker(), JSON.stringify({ type: 'system_notice', kind: 'server_notice', notice_id: NOTICE_ID, topic: 'coherence_finding' }), T0 + 20)
  assert.equal(activityLabel({ turn: room, tracker }), 'Handling check finding')
  // Reading what the notice is about is not dealing with it.
  tracker = observeToolCall(tracker, call('get_task', { task_id: TASK_ID }, { id: TASK_ID }), T0 + 25)
  assert.equal(activityLabel({ turn: room, tracker }), 'Handling check finding')
  // The agent settles the flag, with no room reply: back to the room message.
  tracker = observeToolCall(tracker, call('resolve_task_flag', { task_id: TASK_ID }, { outcome: 'committed' }), T0 + 30)
  assert.equal(activityLabel({ turn: room, tracker }), 'Answering a room message')
  // A refused write settles nothing.
  const refused = observeToolCall(
    observeWake(emptyTracker(), JSON.stringify({ type: 'system_notice', kind: 'server_notice', notice_id: NOTICE_ID, topic: 'coherence_finding' }), T0 + 20),
    call('resolve_task_flag', { task_id: TASK_ID }, 'Not your flag.', true),
    T0 + 30,
  )
  assert.equal(activityLabel({ turn: room, tracker: refused }), 'Handling check finding')
})

test('a for-the-record notice taken mid-turn needs nothing, so it never takes the line', () => {
  const room = turn('command', MESSAGE_ID)
  const tracker = observeWake(emptyTracker(), JSON.stringify({ type: 'system_notice', kind: 'server_notice', notice_id: NOTICE_ID, topic: 'pr_check_failed', audience: 'for_the_record', summary: 'A check failed on PR #74.' }), T0 + 20)
  assert.equal(activityLabel({ turn: room, tracker }), 'Answering a room message')
})

test('a turn a notice started keeps the notice\'s label while it handles it, writes and all', () => {
  const noticeTurn = turn('server_notice', NOTICE_ID)
  let tracker = observeWake(emptyTracker(), JSON.stringify({ type: 'system_notice', kind: 'server_notice', notice_id: NOTICE_ID, topic: 'pr_check_failed', summary: 'PR #412 failed' }), T0 - 5)
  tracker = observeToolCall(tracker, call('add_commit_reference', { task_id: TASK_ID }, { outcome: 'committed' }), T0 + 30)
  assert.equal(activityLabel({ turn: noticeTurn, tracker }), 'Fixing broken PR #412')
})

test('a write made before a notice arrived never clears that newer notice', () => {
  const room = turn('command', MESSAGE_ID)
  let tracker = observeToolCall(emptyTracker(), call('resolve_task_flag', { task_id: TASK_ID }, { outcome: 'committed' }), T0 + 10)
  tracker = observeWake(tracker, JSON.stringify({ type: 'system_notice', kind: 'server_notice', notice_id: NOTICE_ID, topic: 'deploy_failed' }), T0 + 20)
  assert.equal(activityLabel({ turn: room, tracker }), 'Fixing failed deployment')
  // And the tracker keeps what it knows about writes across repaints.
  assert.equal(pruneTracker(tracker, { turn: room }).lastWriteAt, T0 + 10)
})
