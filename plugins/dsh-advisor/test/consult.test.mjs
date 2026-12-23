import test from 'node:test'
import assert from 'node:assert/strict'

import { consultAdvisor, overflowed, resolveAdvisorRoute, shortReason } from '../src/consult.js'

/** A fake ctx whose llm yields the given chunks. */
function fakeCtx(chunks, { failWith } = {}) {
  return {
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
    llm: {
      async resolveModelInfo() { return { provider: 'p', id: 'm', context: { contextWindow: 128000 } } },
      stream() {
        return (async function* stream() {
          if (failWith !== undefined) throw failWith
          for (const chunk of chunks) yield chunk
        })()
      },
    },
  }
}

const base = { provider: 'p', model: 'm', transcript: '<transcript>x</transcript>' }

test('returns advice text and model', async () => {
  const result = await consultAdvisor({ ctx: fakeCtx([{ type: 'text-delta', text: 'hello ' }, { type: 'text-delta', text: 'world' }, { type: 'finish', reason: { kind: 'stop' } }]), ...base })
  assert.equal(result.outcome, 'advice')
  assert.equal(result.text, 'hello world')
  assert.equal(result.provider, 'p')
})

test('marks truncated advice', async () => {
  const result = await consultAdvisor({ ctx: fakeCtx([{ type: 'text-delta', text: 'part' }, { type: 'finish', reason: { kind: 'max-tokens' } }]), ...base })
  assert.equal(result.outcome, 'truncated')
  assert.match(result.text, /cut off at the advisor model's output limit/)
})

test('an unavailable reviewer never falls back to the main model', async () => {
  const ctx = fakeCtx([], { failWith: new Error('boom') })
  const result = await consultAdvisor({ ctx, ...base })
  assert.equal(result.outcome, 'provider_error')
  assert.match(result.text, /Continue with your own judgement/)
})

test('times out instead of hanging', async () => {
  const ctx = {
    llm: {
      async resolveModelInfo() { return {} },
      stream() {
        return (async function* stream() {
          await new Promise((resolve) => setTimeout(resolve, 5_000))
          yield { type: 'text-delta', text: 'late' }
        })()
      },
    },
  }
  const result = await consultAdvisor({ ctx, ...base, timeoutMs: 50 })
  assert.equal(result.outcome, 'timed_out')
})

test('caller cancellation settles as cancelled', async () => {
  const controller = new AbortController()
  const ctx = fakeCtx([])
  const pending = consultAdvisor({ ctx, ...base, signal: controller.signal, timeoutMs: 60_000 })
  controller.abort()
  const result = await pending
  assert.equal(result.outcome, 'cancelled')
})

test('route prefers explicit config, then the default selection', () => {
  assert.deepEqual(resolveAdvisorRoute({ agentDefaultModel: { currentSelection: () => ({ provider: 'a', model: 'b' }) } }, {}), { provider: 'a', model: 'b' })
  assert.deepEqual(resolveAdvisorRoute({}, { provider: 'x', model: 'y' }), { provider: 'x', model: 'y' })
})

test('context-overflow wording is recognized', () => {
  assert.equal(overflowed(new Error('maximum context length exceeded')), true)
  assert.equal(overflowed(new Error('network down')), false)
})

test('shortReason keeps one trimmed line', () => {
  assert.equal(shortReason(new Error('\n  first line\nsecond')), 'first line')
  assert.equal(shortReason(undefined), 'the request failed')
})

test('forwards sessionId to llm.stream so providers can route the request', async () => {
  const seen = []
  const ctx = fakeCtx([{ type: 'text-delta', text: 'ok' }, { type: 'finish', reason: { kind: 'stop' } }])
  const inner = ctx.llm.stream
  ctx.llm.stream = (options) => {
    seen.push(options)
    return inner(options)
  }
  const result = await consultAdvisor({ ctx, ...base, sessionId: 'session-123' })
  assert.equal(result.outcome, 'advice')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].sessionId, 'session-123')
})

test('omits sessionId from llm.stream when it is missing or empty', async () => {
  for (const sessionId of [undefined, '', null]) {
    const seen = []
    const ctx = fakeCtx([{ type: 'text-delta', text: 'ok' }, { type: 'finish', reason: { kind: 'stop' } }])
    const inner = ctx.llm.stream
    ctx.llm.stream = (options) => {
      seen.push(options)
      return inner(options)
    }
    const result = await consultAdvisor({ ctx, ...base, sessionId })
    assert.equal(result.outcome, 'advice')
    assert.equal('sessionId' in seen[0], false)
  }
})

test('model lookup failure names the route and keeps the underlying reason', async () => {
  let streamed = false
  const reason = 'pi-ai provider "opencode-go" has no configured model "deepseek-v4-pro"'
  const ctx = {
    llm: {
      async resolveModelInfo() { throw new Error(reason) },
      stream() {
        streamed = true
        return (async function* stream() {})()
      },
    },
  }
  const result = await consultAdvisor({ ctx, provider: 'opencode-go', model: 'deepseek-v4-pro', transcript: 'x' })
  assert.equal(streamed, false)
  assert.equal(result.outcome, 'model_unavailable')
  assert.match(result.text, /opencode-go\/deepseek-v4-pro/)
  assert.ok(result.text.includes(reason), `expected real reason in: ${result.text}`)
  assert.match(result.text, /Continue with your own judgement/)
})

test('model lookup timeout settles as timed_out instead of model_unavailable', async () => {
  const ctx = {
    llm: {
      async resolveModelInfo(_provider, _model, signal) {
        await new Promise((resolve) => {
          if (signal.aborted) resolve()
          else signal.addEventListener('abort', resolve, { once: true })
        })
        throw new Error('aborted')
      },
      stream() { throw new Error('should not stream') },
    },
  }
  const result = await consultAdvisor({ ctx, ...base, timeoutMs: 30 })
  assert.equal(result.outcome, 'timed_out')
})
