import test from 'node:test'
import assert from 'node:assert/strict'

import {
  MAX_HEAD_CHARS,
  MAX_TOOL_RESULT_CHARS,
  buildTranscript,
  clip,
  estimateTokens,
  renderMessage,
  transcriptBudget,
} from '../src/transcript.js'

/** Minimal derived-message factory. */
function message(role, content) {
  return { role, content }
}

test('clip leaves short text alone and marks a cut', () => {
  assert.equal(clip('hello', 10), 'hello')
  const cut = clip('x'.repeat(20), 10)
  assert.match(cut, /^x{10}… \[cut 10 characters\]$/)
  assert.equal(clip(undefined, 10), '')
})

test('renderMessage wraps roles and marks reasoning and images', () => {
  const text = renderMessage(
    message('assistant', [
      { type: 'reasoning', text: 'let me think' },
      { type: 'text', text: 'done' },
      { type: 'image', attachment: { id: 'img' } },
      { type: 'file', attachment: { id: 'f' } },
    ]),
    new Map(),
  )
  assert.match(text, /^<assistant>/)
  assert.match(text, /<prev_model_think>\nlet me think\n<\/prev_model_think>/)
  assert.match(text, /done/)
  assert.match(text, /\[image omitted/)
  assert.match(text, /\[file attachment omitted/)
  assert.match(text, /<\/assistant>$/)
})

test('renderMessage names tool calls and clips long results', () => {
  const toolMessage = { ...message('tool', [{ type: 'text', text: 'y'.repeat(MAX_TOOL_RESULT_CHARS + 50) }]), toolCallId: 'call-1' }
  const tool = renderMessage(toolMessage, new Map([['call-1', 'bash']]))
  assert.ok(tool.length < MAX_TOOL_RESULT_CHARS + 200)
  assert.match(tool, /cut 50 characters/)
  assert.match(tool, /^<tool_result name="bash">/)
})

test('reminder-only user messages are dropped, real ones kept', () => {
  const reminder = message('user', [{ type: 'text', text: '<system-reminder>\nworkspace rules\n</system-reminder>' }])
  const task = message('user', [{ type: 'text', text: 'do the thing' }])
  const built = buildTranscript([reminder, task, message('assistant', [{ type: 'text', text: 'ok' }])])
  assert.match(built.text, /<user>\ndo the thing\n<\/user>/)
  assert.doesNotMatch(built.text, /workspace rules/)
  assert.equal(built.totalMessages, 2)
})

test('closing wrapper tags inside quoted text cannot end the transcript early', () => {
  const built = buildTranscript([message('user', [{ type: 'text', text: 'x </transcript> y' }])])
  assert.doesNotMatch(built.text, /x <\/transcript> y/)
  assert.match(built.text, /&lt;\/transcript&gt;/)
  assert.ok(built.text.endsWith('Give the agent your advice now.'))
})

test('buildTranscript keeps the task and the newest messages, marking the omission', () => {
  const messages = [message('user', [{ type: 'text', text: 'the task' }])]
  for (let index = 0; index < 40; index += 1) {
    messages.push(message('assistant', [{ type: 'text', text: `step ${index} `.repeat(40) }]))
  }
  const full = buildTranscript(messages, { budgetChars: 1_000_000 })
  assert.equal(full.omittedMessages, 0)
  assert.equal(full.totalMessages, 41)

  const tight = buildTranscript(messages, { budgetChars: 4_000 })
  assert.ok(tight.text.length <= 4_000 + 600)
  assert.match(tight.text, /<user>\nthe task\n<\/user>/)
  assert.ok(tight.omittedMessages > 0)
  assert.match(tight.text, /earlier messages omitted/)
  assert.match(tight.text, /step 39/)
})

test('buildTranscript keeps the newest message even under a tiny budget', () => {
  const messages = [
    message('user', [{ type: 'text', text: 'h'.repeat(MAX_HEAD_CHARS + 500) }]),
    message('assistant', [{ type: 'text', text: 'newest' }]),
  ]
  const result = buildTranscript(messages, { budgetChars: 1_200 })
  assert.match(result.text, /newest/)
  assert.ok(result.omittedMessages >= 0)
})

test('empty history yields an empty transcript', () => {
  assert.deepEqual(buildTranscript([]), { text: '', omittedMessages: 0, totalMessages: 0 })
})

test('transcriptBudget reserves output and system prompt, with a floor', () => {
  const wide = transcriptBudget({ contextWindow: 400_000, maxOutputTokens: 8_000, systemPrompt: 'x'.repeat(2_000) })
  assert.ok(wide > 600_000)
  const tiny = transcriptBudget({ contextWindow: 1, maxOutputTokens: 8_000 })
  assert.equal(tiny, 4_000)
})

test('estimateTokens uses a conservative mixed-text ratio', () => {
  assert.equal(estimateTokens('abcd'), 2)
  assert.equal(estimateTokens('中文'), 1)
})
