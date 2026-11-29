#!/usr/bin/env node
/**
 * A hook's DevSpec requests always give up before Claude Code kills the hook
 * (item 10a04957). Run: node --test hooks/scripts/hook-limits.test.mjs
 *
 * Claude Code kills a hook at its hooks.json `timeout`. A request that waited as
 * long died with the hook, so the hook never recorded the failure and the event it
 * reported (a helper agent finishing, a background job starting) was lost.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { HOOK_LIMITS as TABLE, hookLimitMs } from './hook-limit-table.mjs'
import { boundedRequestTimeout, HOOK_EXIT_MARGIN_MS, HOOK_LIMITS, hookKey, hookRequestDeadline } from './hook-limits.mjs'
import { mcpToolsCall } from './mcp-call.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const hooksJson = JSON.parse(fs.readFileSync(path.join(here, '..', 'hooks.json'), 'utf8'))

/** Every node script hooks.json runs, with the argument it runs it with and its limit. */
function hookCommands() {
  const out = []
  for (const [event, groups] of Object.entries(hooksJson.hooks)) {
    for (const group of groups) {
      for (const hook of group.hooks) {
        const re = /hooks\/scripts\/([a-z0-9-]+\.mjs)"?(?:\s+([a-z_-]+))?/g
        for (const m of String(hook.command).matchAll(re)) {
          out.push({ event, script: m[1], mode: m[2] || null, timeout: hook.timeout })
        }
      }
    }
  }
  return out
}

describe('HOOK_LIMITS — one limit per hook command, never longer than hooks.json allows', () => {
  const commands = hookCommands()

  it('finds the hook commands hooks.json runs', () => {
    assert.ok(commands.length > 20, `expected the plugin's hook commands, found ${commands.length}`)
  })

  it('has every hook command, with a limit no longer than any event hooks.json runs it under', () => {
    const problems = []
    for (const { event, script, mode, timeout } of commands) {
      const key = hookKey(['node', `/x/${script}`, ...(mode ? [mode] : [])])
      if (!key) {
        problems.push(`${event}: ${script}${mode ? ` ${mode}` : ''} has no entry in HOOK_LIMITS`)
        continue
      }
      if (typeof timeout !== 'number') problems.push(`${event}: ${key} has no timeout in hooks.json`)
      else if (HOOK_LIMITS[key] > timeout) problems.push(`${event}: ${key} allows ${HOOK_LIMITS[key]} s, hooks.json gives ${timeout} s`)
    }
    assert.deepEqual(problems, [])
  })

  it('leaves every hook its exit margin, so its requests give up with time to spare', () => {
    for (const [key, seconds] of Object.entries(HOOK_LIMITS)) {
      const deadline = hookRequestDeadline({ argv: ['node', `/x/${key.split(' ')[0]}`, ...key.split(' ').slice(1)], startedAt: 0 })
      assert.equal(deadline, seconds * 1000 - HOOK_EXIT_MARGIN_MS, key)
      assert.ok(deadline > 0 && deadline < seconds * 1000, key)
    }
  })

  it('gives anything that is not a hook (the poller, a slash command) no deadline', () => {
    assert.equal(hookRequestDeadline({ argv: ['node', '/x/devspec-remote-poll.mjs', '--connection-id', 'c'], startedAt: 0 }), null)
    assert.equal(hookRequestDeadline({ argv: ['node', '/x/devspec-login.mjs'], startedAt: 0 }), null)
  })
})

describe('the hooks module takes every run limit from the one table', () => {
  const moduleDir = path.join(here, '..')
  const moduleFiles = fs.readdirSync(moduleDir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))

  it('is the same table hook-limits.mjs uses', () => {
    assert.equal(HOOK_LIMITS, TABLE)
  })

  it('states no run timeout as a number of its own', () => {
    const bare = []
    for (const file of moduleFiles) {
      const lines = fs.readFileSync(path.join(moduleDir, file), 'utf8').split('\n')
      lines.forEach((line, i) => {
        // A toast's display time is not a run limit.
        if (/timeoutMs:\s*[\d_]+/.test(line) && !/\.ui\.toast\(/.test(line)) bare.push(`${file}:${i + 1}: ${line.trim()}`)
      })
    }
    assert.deepEqual(bare, [])
  })

  it('names only limits the table has, for scripts it really runs', () => {
    const problems = []
    for (const file of moduleFiles) {
      const text = fs.readFileSync(path.join(moduleDir, file), 'utf8')
      for (const m of text.matchAll(/hookLimitMs\('([^']+)'\)/g)) {
        if (!Object.hasOwn(TABLE, m[1])) problems.push(`${file}: no limit for ${m[1]}`)
        const [script, mode] = m[1].split(' ')
        const runs = new RegExp(`scripts/${script.replace('.', '\\.')}\`${mode ? `, '${mode}'` : ''}`)
        if (!runs.test(text)) problems.push(`${file}: names ${m[1]} but does not run it`)
      }
    }
    assert.deepEqual(problems, [])
  })

  it('refuses a command the table does not know, instead of running it with no limit', () => {
    assert.equal(hookLimitMs('devspec-control.mjs ack'), 15_000)
    assert.throws(() => hookLimitMs(''), /No hook limit/)
  })
})

describe('boundedRequestTimeout — a request held inside the hook\'s deadline', () => {
  it('keeps a shorter timeout, shortens a longer one, and gives one to a request that had none', () => {
    assert.equal(boundedRequestTimeout(2_500, 10_000, 0), 2_500)
    assert.equal(boundedRequestTimeout(20_000, 7_500, 0), 7_500)
    assert.equal(boundedRequestTimeout(0, 7_500, 1_000), 6_500)
  })
  it('leaves a request outside a hook exactly as its caller set it', () => {
    assert.equal(boundedRequestTimeout(0, null), 0)
    assert.equal(boundedRequestTimeout(30_000, null), 30_000)
  })
  it('still sends a request whose deadline has passed, as one that will time out at once', () => {
    assert.equal(boundedRequestTimeout(10_000, 5_000, 9_000), 1)
  })
})

describe('a DevSpec that never answers', () => {
  let server
  let url
  before(async () => {
    // Accepts the request and never replies, as a stalled DevSpec would.
    server = http.createServer(() => {})
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    url = `http://127.0.0.1:${server.address().port}/api/mcp`
  })
  after(() => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve) }))

  it('makes a hook\'s request give up at the hook\'s deadline, even with no timeout of its own', async () => {
    const started = Date.now()
    await assert.rejects(
      mcpToolsCall({ mcpUrl: url, token: 'dvs_test', name: 'heartbeat_connection', arguments: {}, hookDeadline: started + 300 }),
      (err) => err.code === 'timeout',
    )
    const took = Date.now() - started
    assert.ok(took >= 250 && took < 2_000, `gave up after ${took} ms`)
  })
})
