/**
 * 纪要生成的降级链测试。
 *
 * 用假的 `ctx.llm.stream` 复现线上遇到过的三种情况：
 * - 一次就出稿；
 * - 整篇空返回、压缩后出稿；
 * - 一直空返回，靠「分段提炼 + 合并」出稿；
 * - 三段都空 → 抛带上下文的错误；
 * - 模型卡住不返回 → 超时抛错，不会让档案一直停在「生成纪要」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_CALL_TIMEOUT_MS,
  buildMinutesPrompt,
  generateMinutes,
  minutesFailureMarkdown,
  minutesTemplate,
} from '../src/host/minutes.js'

const meta = {
  title: '收银台退款单评审',
  startedAt: '2026-12-02T02:00:00.000Z',
  durationMs: 92_000,
  speakerMode: 'system-only',
  meeting: { app: { name: 'Microsoft Teams' }, outputDevice: 'MacBook Pro扬声器', speakerMode: 'system-only' },
}

/** 造一场会：entryCount 条，每条 textLength 字。 */
function transcriptOf(entryCount, textLength) {
  const text = '退款单审批通过之后自动触发退款'.repeat(20).slice(0, textLength)
  const entries = []
  for (let index = 0; index < entryCount; index += 1) {
    entries.push({ speaker: 'them', startMs: index * 5000, text })
  }
  return { source: 'auto', blocks: [{ index: 0, startMs: 0, endMs: entryCount * 5000, entries }] }
}

/** 一次一个 text-delta 的假 stream。 */
async function* deltas(text) {
  if (text === '') return
  yield { type: 'text-delta', text }
}

/** 永不返回的 stream（模拟模型卡住）。 */
async function* hang() {
  await new Promise(() => {})
}

function stubCtx(plan) {
  const calls = []
  return {
    calls,
    ctx: {
      llm: {
        stream: (options) => {
          calls.push(options)
          const index = calls.length - 1
          const text = plan(index, options.messages[0].content[0].text)
          return text === null ? hang() : deltas(text)
        },
      },
      agentDefaultModel: { currentSelection: () => ({ provider: 'stub', model: 'stub-model' }) },
    },
  }
}

const ANSWER = '# 退款单改造\n> 摘要：定了收银台发起、审批后自动退款。\n\n## 待办\n| 事项 | 负责人 | 期限 |\n| --- | --- | --- |\n| 接口排期 | 未明确 | 下周三 |\n'

test('一次就出稿：只调一次模型', async () => {
  const { ctx, calls } = stubCtx(() => ANSWER)
  const result = await generateMinutes({ ctx, meta, transcript: transcriptOf(10, 30) })
  assert.equal(calls.length, 1)
  assert.equal(result.title, '退款单改造')
  assert.match(result.markdown, /## 待办/u)
  assert.equal(result.provider, 'stub')
})

test('整篇空返回 → 压缩原文重试后出稿', async () => {
  // 原文要长于 3 万字，压缩才会真正改变提示词
  const transcript = transcriptOf(400, 120)
  const full = buildMinutesPrompt({ meta, transcript })
  assert.ok(full.length > 30_000, `prompt=${full.length}`)
  const { ctx, calls } = stubCtx((index) => (index === 0 ? '' : ANSWER))
  const result = await generateMinutes({ ctx, meta, transcript })
  assert.equal(calls.length, 2)
  assert.ok(calls[1].messages[0].content[0].text.length < full.length)
  assert.equal(result.title, '退款单改造')
})

test('两次都空 → 分段提炼 + 合并出稿', async () => {
  const transcript = transcriptOf(400, 120)
  const { ctx, calls } = stubCtx((index) => {
    if (index <= 1) return '' // 整篇、压缩都空
    const prompt = calls[index].messages[0].content[0].text
    if (prompt.includes('请按下面的结构输出 Markdown')) return ANSWER // 合并那一次
    return '要点：退款单改成收银台发起；接口排期下周三。' // 分段提炼
  })
  const result = await generateMinutes({ ctx, meta, transcript })
  assert.ok(calls.length >= 4, `calls=${calls.length}`)
  assert.ok(calls.slice(2, -1).length >= 2, '至少要分两段提炼')
  assert.equal(result.title, '退款单改造')
  assert.equal(result.calls, calls.length)
})

test('三步都空 → 抛出带模型与原文长度的错误', async () => {
  const { ctx } = stubCtx(() => '')
  await assert.rejects(
    () => generateMinutes({ ctx, meta, transcript: transcriptOf(50, 40) }),
    (error) => {
      assert.match(error.message, /模型没有返回内容/u)
      assert.match(error.message, /stub\/stub-model/u)
      assert.match(error.message, /原文 \d+ 字/u)
      assert.match(error.message, /分段三步/u)
      return true
    },
  )
})

test('模型卡住 → 超时报错，不会一直挂着', async () => {
  const { ctx } = stubCtx(() => null)
  const startedAt = Date.now()
  await assert.rejects(
    () => generateMinutes({ ctx, meta, transcript: transcriptOf(5, 20), timeoutMs: 120 }),
    /模型调用超时/u,
  )
  assert.ok(Date.now() - startedAt < 5000)
})

test('默认超时是 180 秒，可由 config.minutesTimeoutMs 覆盖', async () => {
  assert.equal(DEFAULT_CALL_TIMEOUT_MS, 180_000)
  const { ctx } = stubCtx(() => null)
  await assert.rejects(
    () => generateMinutes({ ctx, meta, transcript: transcriptOf(5, 20), config: { minutesTimeoutMs: 80 } }),
    /模型调用超时/u,
  )
})

test('失败占位说明：原文还在、可以重新生成', () => {
  const markdown = minutesFailureMarkdown(meta, '模型没有返回内容')
  assert.match(markdown, /^# 收银台退款单评审/u)
  assert.match(markdown, /纪要生成失败/u)
  assert.match(markdown, /失败原因：模型没有返回内容/u)
})

test('模板含全部小节，且带会议信息', () => {
  const lines = minutesTemplate(meta, '2026-12-02 10:00', '01:32')
  const text = lines.join('\n')
  for (const section of ['## 议题与讨论要点', '## 结论与决定', '## 待办', '## 风险与未决', '## 关键原话']) {
    assert.ok(text.includes(section), `缺少 ${section}`)
  }
  assert.match(text, /会议软件：Microsoft Teams/u)
})
