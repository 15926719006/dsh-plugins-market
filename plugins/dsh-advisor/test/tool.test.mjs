import test from 'node:test'
import assert from 'node:assert/strict'

import { createAdvisorTool } from '../index.js'

function fakeSession(id) {
  return {
    id,
    deriveMessages: () => [{ role: 'user', content: [{ type: 'text', text: '帮我审一下这段改动' }] }],
  }
}

test('tool execute forwards session.id and configured route to llm.stream', async () => {
  const seen = []
  const ctx = {
    llm: {
      async resolveModelInfo(provider, model) {
        return { provider, id: model, context: { contextWindow: 1_000_000 } }
      },
      stream(options) {
        seen.push(options)
        return (async function* stream() {
          yield { type: 'text-delta', text: '建议：可以交付' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    },
  }
  const tool = createAdvisorTool(ctx, { provider: 'opencode-go', model: 'deepseek-v4.1-flash' })
  const result = await tool.execute({}, {
    agent: { session: fakeSession('session-e2e-42') },
    signal: new AbortController().signal,
  })
  assert.equal(result.outcome, 'advice')
  assert.equal(result.advice, '建议：可以交付')
  assert.equal(result.provider, 'opencode-go')
  assert.equal(result.model, 'deepseek-v4.1-flash')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].sessionId, 'session-e2e-42')
  assert.equal(seen[0].provider, 'opencode-go')
  assert.equal(seen[0].model, 'deepseek-v4.1-flash')
})

test('tool execute surfaces the model lookup failure reason in advice', async () => {
  const ctx = {
    llm: {
      async resolveModelInfo(provider, model) {
        throw new Error(`pi-ai provider "${provider}" has no configured model "${model}"`)
      },
      stream() { throw new Error('should not stream when model cannot resolve') },
    },
  }
  const tool = createAdvisorTool(ctx, { provider: 'opencode-go', model: 'deepseek-v4-pro' })
  const result = await tool.execute({}, {
    agent: { session: fakeSession('session-e2e-43') },
    signal: new AbortController().signal,
  })
  assert.equal(result.outcome, 'model_unavailable')
  assert.match(result.advice, /opencode-go\/deepseek-v4-pro/)
  assert.match(result.advice, /no configured model "deepseek-v4-pro"/)
  assert.match(result.advice, /Continue with your own judgement/)
})
