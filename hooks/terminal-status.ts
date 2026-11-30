/**
 * The DevSpec line under Claude Code's prompt, and a toast when it changes (item
 * c6dcb524), naming the DevSpec work under way in the interface's own words (item
 * abbf38d1: scripts/terminal-activity.mjs).
 *
 * A Claude Code function-hooks module: `hooks.json` names it under `modules`, next
 * to the plugin's command hooks. With it present the command hooks still ran on
 * every build measured (2.1.132, 2.1.193, 2.1.246, 2.1.278, 2.1.289): builds that
 * predate the API ignore the key, and one whose API differs (2.1.246) refuses this
 * module alone. Either way the terminal is back to showing nothing, which is where
 * it started.
 *
 * Display only. It reads the conversation's own DevSpec state (see
 * scripts/terminal-status.mjs) and never writes it, never calls the model, and
 * never talks to DevSpec.
 *
 * Claude Code takes one hooks module per plugin, so this is also where the
 * terminal-wait clear for a denied prompt (terminal-wait.ts), the owner's controls
 * from DevSpec (devspec-control.ts), the runtime report of which model is running
 * (devspec-telemetry.ts), and the room's copy of a prompt typed here (local-prompt.ts)
 * with the project recall added at that prompt's tail (turn-recall.ts) are registered.
 * Those do reach DevSpec, through scripts/terminal-wait.mjs,
 * scripts/devspec-control.mjs, scripts/devspec-telemetry.mjs, scripts/mirror-turn.mjs
 * and scripts/turn-recall.mjs.
 */
import type { Register } from 'claude-code'

import { hookCommandKey, hookLimitMs } from './scripts/hook-limit-table.mjs'
import { startDevspecControls, watchTurnsForStop } from './devspec-control'
import { watchTurnsForTelemetry } from './devspec-telemetry'
import { clearTerminalWaitWhenAnswered } from './terminal-wait'
import { mirrorAndRecallPrompts } from './turn-recall'

import {
  STATUS_REFRESH_MS,
  applyWorkChange,
  devspecVerb,
  formatStatusLine,
  readConnectionView,
  transitionToast,
  workChange,
  oversizedResultFile,
  savedReplyText,
} from './scripts/terminal-status.mjs'
import {
  activityLabel,
  emptyTracker,
  observeToolCall,
  observeWake,
  pruneTracker,
  readTurnView,
} from './scripts/terminal-activity.mjs'

type View = Awaited<ReturnType<typeof readConnectionView>>
type Turn = Awaited<ReturnType<typeof readTurnView>>

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export const register: Register = (on) => {
  clearTerminalWaitWhenAnswered(on)
  watchTurnsForStop(on)
  watchTurnsForTelemetry(on)

  // Items this conversation's own claims hold, oldest first, as DevSpec answered
  // them. Held by the module, so a reload of the plugin starts it empty.
  let work: string[] = []
  // What this conversation has seen of DevSpec work (wakes and DevSpec's answers to
  // its own calls), in-process only, for the activity label.
  let tracker = emptyTracker()
  // undefined until the first reading, so the baseline is never announced.
  let lastView: View | undefined = undefined
  let lastTurn: Turn = null
  let lastLine: string | undefined = undefined

  const lineFor = (view: View | null, turn: Turn) =>
    formatStatusLine(view, view?.state === 'connected' ? activityLabel({ turn, tracker, work }) : null)

  on('session.start', async ($, e, next) => {
    // A `-p` run or an SDK host has no prompt to draw under.
    if (!e.isInteractive || e.surface === null) return next(e)
    const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
    if (!home) return next(e)

    const readText = (path: string) => $.fs.read(path).then((text) => String(text), () => null)

    const paint = async () => {
      // Asked every time: /clear starts a new conversation in the same process,
      // and the plugin moves the connection over to it.
      const conversationId = await $.session.id()
      const view = await readConnectionView({ home, conversationId, readText, sha256Hex })
      const toast = transitionToast(lastView, view)
      lastView = view
      if (toast) $.ui.toast(toast, { timeoutMs: 8_000 })
      const turn = view?.state === 'connected'
        ? await readTurnView({ home, connectionId: view.connectionId, readText }).catch(() => null)
        : null
      lastTurn = turn
      // Only the turn under way can change the label, so earlier turns' entries go.
      tracker = pruneTracker(tracker, { turn, work })
      const line = lineFor(view, turn)
      if (line !== lastLine) {
        lastLine = line
        $.ui.status(line)
      }
    }

    await paint().catch(() => undefined)
    $.clock.every(STATUS_REFRESH_MS, () => paint().catch(() => undefined))
    startDevspecControls({
      home,
      pluginRoot: $.plugin.root,
      conversationId: () => $.session.id(),
      readText,
      writeText: (path, text) => $.fs.write(path, text),
      abortTurn: (turnId) => $.turn.abort({ turnId }),
      runCommand: (command, args) => $.command.run({ command, args }),
      readSettings: () => $.settings.read(),
      // Telemetry sends and control acks: each run's limit is its command's own.
      run: (argv) => $.process.run(argv, { timeoutMs: hookLimitMs(hookCommandKey(argv) ?? '') }),
      every: (ms, fn) => {
        $.clock.every(ms, fn)
      },
    })
    return next(e)
  })

  // A wake from DevSpec (a check job, a notice, an automation run) names its work
  // before the model reads it. Observed only, on the module's one prompt hook: the
  // prompt goes on unchanged.
  mirrorAndRecallPrompts(on, {
    observe: (e) => {
      if (e.origin?.kind === 'task-notification' && typeof e.text === 'string') {
        tracker = observeWake(tracker, e.text, Date.now())
      }
    },
  })

  on('tool.call', { tool: /^mcp__(?:plugin_devspec_)?devspec__/ }, async ($, e, next) => {
    const ran = await next(e)
    if (devspecVerb(e.tool) === null || ran.deny !== undefined) return ran
    // A reply too large to hand back whole reaches us as a notice naming the file
    // Claude Code saved it to (item d38bcc78). The saved reply is DevSpec's answer,
    // so it is read in the notice's place; if it cannot be read, the notice itself
    // still counts the claim by the task the agent named (workChange).
    let resultText = ran.text
    let isError = ran.isError === true
    const savedFile = oversizedResultFile(ran.text, await $.session.id())
    if (savedFile) {
      const saved = await $.fs.read(savedFile).then((text) => String(text), () => null)
      if (saved !== null) {
        resultText = savedReplyText(saved)
        isError = false
      }
    }
    const call = {
      tool: e.tool,
      input: e,
      resultText,
      isError,
    }
    const change = workChange(call)
    if (change) work = applyWorkChange(work, change)
    tracker = observeToolCall(tracker, call, Date.now())
    const line = lineFor(lastView ?? null, lastTurn)
    if (line !== lastLine) {
      lastLine = line
      $.ui.status(line)
    }
    return ran
  })
}
