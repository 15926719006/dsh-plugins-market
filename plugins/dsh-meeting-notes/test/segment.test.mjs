/**
 * 切句与回声去重的纯函数测试。
 *
 * 造音频不依赖真实录音：用「静音 + 正弦音」拼出 PSTN 般的形状，
 * 断言分段边界、最短语音过滤、超长强制断开，以及文字相似度去重的行为。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { dropEchoEntries, findSpeechSegments, scanLoud, segmentsFromLoud, textSimilarity } from '../src/host/segment.js'

const SAMPLE_RATE = 16000

/** 造一段 16bit 单声道 PCM：silenceMs 静音 + toneMs 正弦。 */
function buildPcm(parts, { amplitude = 6000 } = {}) {
  const chunks = []
  for (const part of parts) {
    const frames = Math.round((part.ms / 1000) * SAMPLE_RATE)
    const buffer = Buffer.alloc(frames * 2)
    for (let i = 0; i < frames; i += 1) {
      const value = part.silence === true
        ? 0
        : Math.round(Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE) * amplitude)
      buffer.writeInt16LE(value, i * 2)
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

const msOf = (frame) => Math.round((frame * 1000) / SAMPLE_RATE)

test('三段话被静音切开，边界落在语音附近', () => {
  const pcm = buildPcm([
    { ms: 1000, silence: true },
    { ms: 1200 },
    { ms: 1000, silence: true },
    { ms: 1500 },
    { ms: 1000, silence: true },
    { ms: 900 },
    { ms: 1000, silence: true },
  ])
  const segments = findSpeechSegments(pcm)
  assert.equal(segments.length, 3)
  // 第一段：语音从 1000ms 开始，左边留 250ms padding
  assert.ok(msOf(segments[0].startFrame) >= 700 && msOf(segments[0].startFrame) <= 800, `start=${msOf(segments[0].startFrame)}`)
  assert.ok(msOf(segments[0].endFrame) >= 2350 && msOf(segments[0].endFrame) <= 2500, `end=${msOf(segments[0].endFrame)}`)
  // 段与段不重叠
  for (let i = 1; i < segments.length; i += 1) {
    assert.ok(segments[i].startFrame >= segments[i - 1].endFrame)
  }
})

test('太短的「咔哒」不当成一句话', () => {
  const pcm = buildPcm([
    { ms: 500, silence: true },
    { ms: 120 }, // 短于 minSpeechMs(500)
    { ms: 500, silence: true },
  ])
  assert.deepEqual(findSpeechSegments(pcm), [])
})

test('一直说不停会按最大长度强制断开', () => {
  const pcm = buildPcm([{ ms: 30_000 }])
  const segments = findSpeechSegments(pcm, { maxSegmentMs: 10_000, padMs: 0 })
  assert.ok(segments.length >= 3, `segments=${segments.length}`)
  for (const segment of segments) {
    assert.ok(msOf(segment.endFrame - segment.startFrame) <= 10_500, `len=${msOf(segment.endFrame - segment.startFrame)}`)
  }
})

test('全静音返回空数组', () => {
  assert.deepEqual(findSpeechSegments(buildPcm([{ ms: 3000, silence: true }])), [])
  assert.deepEqual(findSpeechSegments(Buffer.alloc(0)), [])
})

test('分窗口扫描拼起来能跨窗口分段', () => {
  // 两段窗口：每段 2 秒，前一段末尾有声、后一段开头继续有声 → 拼起来是一整句。
  const loud = [...Array(20).fill(false), ...Array(20).fill(true), ...Array(20).fill(true), ...Array(20).fill(false)]
  const segments = segmentsFromLoud(loud, { totalFrames: loud.length * 320, padMs: 0 })
  assert.equal(segments.length, 1)
})

test('scanLoud 标出有声块', () => {
  const pcm = buildPcm([{ ms: 200, silence: true }, { ms: 400 }])
  const { loud, frames } = scanLoud(pcm)
  assert.equal(frames, 9600)
  assert.equal(loud.length, 30)
  assert.equal(loud.filter(Boolean).length, 20)
})

test('文字相似度：同一句话的两个识别版本算高，不相干算低', () => {
  assert.ok(textSimilarity('第一个先说一下上周的一个任务情况', '第一个先说一下上车的一个任务情况') > 0.7)
  assert.ok(textSimilarity('我放大一下', '报销单下周一给') < 0.5)
  assert.equal(textSimilarity('', '随便'), 0)
})

test('回声去重：麦克风里和对方重复的条目被丢掉，自己真正说的留下', () => {
  const entries = [
    { speaker: 'them', startMs: 9200, text: '第一个先说一下上周的一个任务情况' },
    { speaker: 'me', startMs: 10_160, text: '第一个先说一下上车的一个任务情况' }, // 回声
    { speaker: 'them', startMs: 12_080, text: '就是旁规的一些外版 SDP 的优化' },
    { speaker: 'me', startMs: 12_160, text: '防备的一些 OSD 特优化' }, // 回声
    { speaker: 'me', startMs: 40_000, text: '我这边补一句，退款单下周三给时间点' }, // 真的自己说的
  ]
  const result = dropEchoEntries(entries)
  assert.equal(result.dropped, 2)
  assert.deepEqual(result.entries.map((entry) => entry.speaker), ['them', 'them', 'me'])
  assert.match(result.entries[2].text, /退款单/u)
})

test('回声去重：时间差太远的相同句子不算回声', () => {
  const entries = [
    { speaker: 'them', startMs: 0, text: '下周再对一下排期' },
    { speaker: 'me', startMs: 20_000, text: '下周再对一下排期' },
  ]
  assert.equal(dropEchoEntries(entries).dropped, 0)
})
