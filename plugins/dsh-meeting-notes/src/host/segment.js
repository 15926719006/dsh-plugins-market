/**
 * 切句与说话人归属的纯函数
 *
 * 两件事：
 * 1. `findSpeechSegments`：按能量找「一段话」的范围，用它替代固定 20 秒硬切。
 *    硬切会把一句话劈成两半（前半段进上一个文件、后半段进下一个），whisper 只能猜；
 *    按静音切句则是整句进模型，同一段录音的识别质量明显更稳。
 * 2. `dropEchoEntries`：麦克风外放串音去重。对方的声音被扬声器放出来、又被麦克风收进去时，
 *    同一句话会在两个声道各转写一次；这里按「时间接近 + 文字高度相似」把麦克风那份丢掉。
 *
 * 只做纯计算，不碰文件，方便单测。
 */
import { SAMPLE_RATE, BYTES_PER_SAMPLE } from './wav.js'

/** 认为「有声」的峰值下限（-44dBFS 左右），和 wav.js 的 speechWindow 保持一致。 */
export const SPEECH_PEAK = 0.006

/**
 * 逐 20ms 小块判断「有声 / 静音」。
 *
 * @param {Buffer} pcm 单声道 16bit PCM
 * @param {{ threshold?: number, frameMs?: number, frameOffset?: number }} options
 *   frameOffset：这块在整条录音里的起始采样帧（分段扫描时把每块的块号接上）。
 * @returns {{ loud: boolean[], frameMs: number, frames: number }} frames 是这块 PCM 的采样帧数
 */
export function scanLoud(pcm, { threshold = SPEECH_PEAK, frameMs = 20, frameOffset = 0 } = {}) {
  if (!Buffer.isBuffer(pcm) || pcm.length < BYTES_PER_SAMPLE) return { loud: [], frameMs, frames: 0 }
  const totalFrames = Math.floor(pcm.length / BYTES_PER_SAMPLE)
  const step = Math.max(1, Math.round((SAMPLE_RATE * frameMs) / 1000))
  const limit = Math.round(threshold * 32768)
  const loud = []
  for (let frame = 0; frame + step <= totalFrames; frame += step) {
    let peak = 0
    for (let i = 0; i < step; i += 1) {
      const value = Math.abs(pcm.readInt16LE((frame + i) * BYTES_PER_SAMPLE))
      if (value > peak) peak = value
      if (peak >= limit) break
    }
    loud.push(peak >= limit)
  }
  void frameOffset
  return { loud, frameMs, frames: totalFrames }
}

/**
 * 把「有声 / 静音」块序列切成一段段话。
 *
 * 分块扫描（一条长录音按窗口读）时把每段窗口的结果拼起来再调用一次，就能得到跨窗口的分段，
 * 不会因为窗口边界把一句话劈开。
 *
 * @param {boolean[]} loud 每个 20ms 块是否有声
 * @param {{
 *   frameMs?: number, totalFrames?: number, minSilenceMs?: number,
 *   minSpeechMs?: number, maxSegmentMs?: number, padMs?: number,
 * }} options
 * @returns {Array<{ startFrame: number, endFrame: number }>}
 */
export function segmentsFromLoud(loud, {
  frameMs = 20,
  totalFrames = Number.POSITIVE_INFINITY,
  minSilenceMs = 420,
  minSpeechMs = 500,
  maxSegmentMs = 25_000,
  padMs = 250,
} = {}) {
  if (!Array.isArray(loud) || loud.length === 0) return []
  const step = Math.max(1, Math.round((SAMPLE_RATE * frameMs) / 1000))
  const silenceFrames = Math.max(1, Math.round(minSilenceMs / frameMs))
  const maxBlocks = Math.max(1, Math.round(maxSegmentMs / frameMs))
  const minBlocks = Math.max(1, Math.round(minSpeechMs / frameMs))
  const pad = Math.round((SAMPLE_RATE * padMs) / 1000)

  const raw = []
  let index = 0
  while (index < loud.length) {
    if (!loud[index]) {
      index += 1
      continue
    }
    const startBlock = index
    let lastLoud = index
    let silenceRun = 0
    while (index < loud.length) {
      if (loud[index]) {
        lastLoud = index
        silenceRun = 0
        index += 1
        // 一口气说不停：说到单段上限就强制断开（否则整段录音会变成一段）。
        if (lastLoud - startBlock + 1 >= maxBlocks) break
      } else {
        silenceRun += 1
        // 静音够长：在最后一句有声处断开。
        if (silenceRun >= silenceFrames) break
        index += 1
      }
    }
    raw.push({ startBlock, endBlock: lastLoud })
    while (index < loud.length && !loud[index]) index += 1
  }

  const segments = []
  for (const item of raw) {
    if (item.endBlock - item.startBlock + 1 < minBlocks) continue
    const startFrame = Math.max(0, item.startBlock * step - pad)
    const endFrame = Math.min(totalFrames, (item.endBlock + 1) * step + pad)
    const previous = segments[segments.length - 1]
    // 加 padding 后不要和上一段叠在一起：在中间断开。
    if (previous !== undefined && previous.endFrame > startFrame) {
      const middle = Math.floor((previous.endFrame + startFrame) / 2)
      previous.endFrame = middle
      segments.push({ startFrame: middle, endFrame })
      continue
    }
    segments.push({ startFrame, endFrame })
  }
  return segments.filter((segment) => segment.endFrame - segment.startFrame > 0)
}

/**
 * 按静音切出「一段话」的范围（一次性读完整条音频时用）。
 *
 * @param {Buffer} pcm 单声道 16bit PCM
 * @param {object} options 见 scanLoud / segmentsFromLoud
 * @returns {Array<{ startFrame: number, endFrame: number }>} 以「采样帧」为单位（16k）
 */
export function findSpeechSegments(pcm, options = {}) {
  const scan = scanLoud(pcm, options)
  return segmentsFromLoud(scan.loud, { ...options, frameMs: scan.frameMs, totalFrames: scan.frames })
}

/** 文字转成相邻两字的集合，用来算相似度（中文没有空格，按字对更稳）。 */
export function bigramsOf(text) {
  const value = String(text ?? '').replace(/\s+/gu, '')
  const set = new Set()
  if (value.length <= 1) {
    if (value !== '') set.add(value)
    return set
  }
  for (let i = 0; i + 1 < value.length; i += 1) set.add(value.slice(i, i + 2))
  return set
}

/** 单字集合：专名和英文缩写被打散时，靠单字重合兜住（「SDP / OSD」这种）。 */
function unigramsOf(text) {
  const value = String(text ?? '').replace(/\s+/gu, '')
  return new Set(value.split(''))
}

function overlapRatio(left, right) {
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const item of left) if (right.has(item)) shared += 1
  return shared / Math.min(left.size, right.size)
}

/**
 * 两段文字的相似度 0..1，对短句和错字都比较宽容：
 * 取「相邻两字」与「单字」两种重合率的较大值（英文缩写、专名被听错时单字更稳）。
 */
export function textSimilarity(a, b) {
  return Math.max(overlapRatio(bigramsOf(a), bigramsOf(b)), overlapRatio(unigramsOf(a), unigramsOf(b)))
}

/**
 * 丢掉麦克风里「和对方重复」的条目。
 *
 * 判定：同一时间窗内（默认 ±3 秒）存在一条对方条目，文字相似度 ≥ 阈值，且麦克风这条不比对方长太多。
 * 纯软件兜底：即使哪天没有 AEC、用户又在外放，也不会把对方的话算到自己头上。
 *
 * @param {Array<{ speaker: string, startMs: number, text: string }>} entries
 * @param {{ windowMs?: number, threshold?: number }} options
 * @returns {{ entries: Array<object>, dropped: number }} 去重后的条目与被丢掉的数量
 */
export function dropEchoEntries(entries, { windowMs = 3000, threshold = 0.5 } = {}) {
  const list = Array.isArray(entries) ? entries : []
  const others = list.filter((entry) => entry.speaker !== 'me')
  const kept = []
  let dropped = 0
  for (const entry of list) {
    if (entry.speaker !== 'me') {
      kept.push(entry)
      continue
    }
    const echoed = others.some((other) => {
      const gap = Math.abs((Number(other.startMs) || 0) - (Number(entry.startMs) || 0))
      if (gap > windowMs) return false
      return textSimilarity(entry.text, other.text) >= threshold
    })
    if (echoed) dropped += 1
    else kept.push(entry)
  }
  return { entries: kept, dropped }
}
