import assert from 'node:assert/strict'
import { test } from 'node:test'

import { _internals } from '../index.js'

const { dueAutomations, view, PERSONA, DEFAULTS, note } = _internals

const rule = (over) => ({
  id: 'r',
  everyMinutes: 10,
  prompt: 'check',
  enabled: true,
  lastRunAt: 0,
  createdAt: 0,
  ...over,
})

test('a rule that has never run is due', () => {
  const state = { ...DEFAULTS, automations: [rule({})] }
  assert.equal(dueAutomations(state, 1_000).length, 1)
})

test('a rule waits out its interval', () => {
  const now = 10_000_000
  const state = { ...DEFAULTS, automations: [rule({ everyMinutes: 10, lastRunAt: now - 9 * 60_000 })] }
  assert.equal(dueAutomations(state, now).length, 0)
  assert.equal(dueAutomations(state, now + 60_000).length, 1)
})

test('disabled and malformed rules never wake', () => {
  const state = {
    ...DEFAULTS,
    automations: [
      rule({ id: 'a', enabled: false }),
      rule({ id: 'b', everyMinutes: 0 }),
      rule({ id: 'c', everyMinutes: Number.NaN }),
    ],
  }
  assert.equal(dueAutomations(state, 10_000_000).length, 0)
})

test('view exposes the page fields without the internal ones', () => {
  const state = { ...DEFAULTS, name: 'Dot', activity: [{ at: 1, kind: 'say', text: 'hi' }] }
  const shown = view(state)
  assert.equal(shown.name, 'Dot')
  assert.equal(shown.activity.length, 1)
  assert.equal('createdAt' in shown ? shown.createdAt : undefined, undefined)
})

test('the persona carries the user instructions, or says there are none', () => {
  assert.match(PERSONA({ instructions: '盯着缺陷' }), /盯着缺陷/)
  assert.match(PERSONA({ instructions: '   ' }), /还没有写指令/)
})

test('the activity log keeps the newest first and bounded', () => {
  const state = { ...DEFAULTS, activity: [] }
  for (let i = 0; i < 50; i += 1) note(state, 'say', `${i}`)
  assert.equal(state.activity[0].text, '49')
  assert.ok(state.activity.length <= 40)
})
