/**
 * 录音编排（Host 侧状态机）
 *
 * 一次录制就是「采集器写 WAV → 边录边按 20 秒出实时草稿 → 停止后用整段录音按静音切句重转
 * 一遍（质量明显更好）→ 生成纪要 → 归档」。
 *
 * 关键点：
 * - 默认只听系统声音（`recordMic=false`）：会议里对方的声音走系统输出，麦克风只会收进你自己
 *   和外放串音；实测外放时麦克风里全是对方的回声，还会被当成「我」的发言。要录自己就把
 *   `recordMic` 打开，此时会做文字级回声去重兜底。
 * - 实时草稿只是开会时看一眼的东西，最终原文以停止后的整段重转为准；实时版会留底在
 *   `transcript.live.json`。
 * - 采集器每 5 秒重写 WAV 头，所以录音随时可播放；DSH 崩溃留下的档案由 `recover()` 补完。
 */
import { execFile } from 'node:child_process'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  BYTES_PER_SAMPLE,
  SAMPLE_RATE,
  channelOf,
  fixHeader,
  formatClock,
  framesOfFile,
  framesToMs,
  peakOf,
  readFrames,
  speechWindow,
  wrapMonoWav,
} from './wav.js'
import { dropEchoEntries, scanLoud, segmentsFromLoud } from './segment.js'
import { collectMeetingInfo, defaultTitleFor } from './meeting-info.js'
import { flattenEntries, localMinute, recordIdOf } from './store.js'
import { generateMinutes, minutesFailureMarkdown } from './minutes.js'

/** 实时草稿一块 20 秒：说话人的停顿基本落在块内，延迟也可以接受。 */
export const BLOCK_SECONDS = 20
/** 整段重转时扫描「有声块」的窗口长度（只算能量，不占内存）。 */
const SCAN_WINDOW_SECONDS = 120
/** 整段重转时每段话最多 25 秒，太长就强制断开，避免 whisper 只出开头几个字。 */
const SEGMENT_MAX_MS = 25_000
/** 拼上下文用的上一段尾巴长度。 */
const CONTEXT_CHARS = 100

function execFileAsync(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { maxBuffer: 16 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      if (error !== null) {
        error.stdout = stdout
        error.stderr = stderr
        reject(error)
        return
      }
      resolve({ stdout, stderr })
    })
  })
}

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** 一块里声道峰值的下限：低于它就当没说话，省一次 whisper。 */
const SILENCE_PEAK = 0.004

/**
 * @param {{
 *   ctx: any,
 *   config: object,
 *   store: any,
 *   whisper: any,
 *   capture: any,
 *   log: (message: string) => void,
 * }} options
 */
export function createRecorder({ ctx, config, store, whisper, capture, log }) {
  /** 正在录（或正在收停止）的那一场。 */
  let current = null
  /** 后台收尾中的档案：id → { phase }。 */
  const finalizing = new Map()
  /** 按块缓存的帧数。 */
  const blockFrames = () => Math.round((config.chunkSeconds ?? BLOCK_SECONDS) * SAMPLE_RATE)
  /** 是否同录麦克风。默认不录：外放时麦克风里全是对方的回声。 */
  const micOn = () => config.recordMic === true

  const logIt = (message) => {
    try {
      log(message)
    } catch {
      // 日志失败不影响录音。
    }
  }

  const helperPath = () => join(store.root, 'bin', 'dsh-meeting-capture')
  const sourcePath = () => new URL('../../helper/capture.swift', import.meta.url).pathname

  async function ensureHelper() {
    return capture.compileCapture({
      srcPath: sourcePath(),
      cacheDir: join(store.root, 'bin'),
      log: logIt,
    })
  }

  /** 转写时给模型的初始提示：术语词表 + 上一段结尾（让上下文接得上）。 */
  const buildPrompt = (context = '') => {
    const vocabulary = typeof config.vocabulary === 'string' ? config.vocabulary.trim() : ''
    const tail = String(context ?? '').replace(/\s+/gu, ' ').trim().slice(-CONTEXT_CHARS)
    return [vocabulary, tail].filter((part) => part !== '').join(' ')
  }

  function publicRecording() {
    if (current === null) return null
    return {
      id: current.id,
      title: current.title,
      startedAt: current.startedAt,
      elapsedMs: current.elapsedMs,
      status: current.phase === 'preparing' ? 'preparing' : 'recording',
      blocks: current.blockIndex,
      micPeak: current.micPeak,
      systemPeak: current.systemPeak,
      app: current.meeting?.app?.kind ?? null,
      micEnabled: micOn(),
    }
  }

  function liveEntries() {
    if (current === null) return []
    // 不再只给 10 条：一整场的草稿都留着，前端自己滚。
    return current.entries.slice(-400)
  }

  async function state() {
    const setup = await whisper.state()
    return {
      recording: publicRecording(),
      live: { entries: liveEntries(), blocks: current?.blockIndex ?? 0 },
      finalizing: [...finalizing.entries()].map(([id, value]) => ({ id, phase: value.phase })),
      setup,
      config: {
        recordsRoot: store.root,
        chunkSeconds: config.chunkSeconds ?? BLOCK_SECONDS,
        language: config.language ?? 'zh',
        keepWav: config.keepWav === true,
        recordMic: micOn(),
        retranscribe: config.retranscribe !== false,
        vocabulary: typeof config.vocabulary === 'string' ? config.vocabulary : '',
        whisperModel: whisper.modelName(),
        minutesProvider: config.minutesProvider ?? null,
        minutesModel: config.minutesModel ?? null,
      },
    }
  }

  /**
   * 转写一段单声道 PCM，返回相对这段开头的条目。
   * @returns {Promise<Array<{ startMs: number, text: string }>>}
   */
  async function transcribePcm({ mono, prompt, workDir, tag }) {
    if (mono.length === 0) return []
    const filePath = join(workDir, `seg-${tag}.wav`)
    await writeFile(filePath, wrapMonoWav(mono))
    try {
      const result = await whisper.transcribe(filePath, {
        language: config.language ?? 'zh',
        prompt: buildPrompt(prompt),
      })
      return result.entries
    } finally {
      await rm(filePath, { force: true })
    }
  }

  /** 收一块 20 秒：两/一条声道各自转写，返回相对块开头的条目。 */
  async function transcribeRange(wavPath, fromFrame, toFrame, index, context = '') {
    const pcm = await readFrames(wavPath, fromFrame, toFrame)
    if (pcm.length === 0) return { index, startMs: framesToMs(fromFrame), endMs: framesToMs(toFrame), entries: [] }
    const workDir = join(store.root, 'tmp')
    await mkdir(workDir, { recursive: true })
    // 名字带随机后缀：pump 与 finalize 可能同时切同一块，不能互相删临时文件。
    const tag = `${index}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const entries = []

    /** 掐掉首尾静音后转写，再把偏移加回去：时间轴更准，也少掉静音幻觉。 */
    const transcribeChannel = async (channel, speaker, suffix) => {
      const mono = channelOf(pcm, channel)
      const window = speechWindow(mono)
      if (window === null) return ''
      const trimmed = mono.subarray(window.startFrame * BYTES_PER_SAMPLE, window.endFrame * BYTES_PER_SAMPLE)
      if (peakOf(trimmed) < SILENCE_PEAK) return ''
      const list = await transcribePcm({
        mono: trimmed,
        prompt: context,
        workDir,
        tag: `${tag}-${suffix}`,
      })
      const offset = framesToMs(window.startFrame)
      let longest = ''
      for (const entry of list) {
        entries.push({ speaker, startMs: offset + entry.startMs, text: entry.text })
        if (entry.text.length > longest.length) longest = entry.text
      }
      return longest
    }

    let contextTail = ''
    contextTail = await transcribeChannel(1, 'them', 'them')
    if (micOn()) {
      const meTail = await transcribeChannel(0, 'me', 'me')
      if (meTail !== '') contextTail = meTail
    }
    entries.sort((a, b) => a.startMs - b.startMs)
    // 双轨模式下把「和对方重复」的麦克风条目丢掉（外放串音兜底）。
    const filtered = micOn() ? dropEchoEntries(entries) : { entries, dropped: 0 }
    if (filtered.dropped > 0) {
      logIt(`echo filtered in block ${index}: ${filtered.dropped}`)
      if (current !== null) current.echoDropped += filtered.dropped
    }
    return {
      index,
      startMs: framesToMs(fromFrame),
      endMs: framesToMs(toFrame),
      entries: filtered.entries,
      contextTail,
    }
  }

  /** 录音中：把已经写满的块追上去（实时草稿，只求快）。 */
  async function pump() {
    const session = current
    if (session === null || session.busy || session.phase !== 'recording') return
    session.busy = true
    try {
      const wavPath = store.paths(session.id).wav
      const fixed = await fixHeader(wavPath)
      if (fixed === null) return
      session.elapsedMs = framesToMs(fixed.frames)
      const per = blockFrames()
      const available = Math.floor(fixed.frames / per)
      // 一次最多追三块，别让一轮 tick 拖太久。
      for (let i = 0; i < 3 && session.blockIndex < available; i += 1) {
        const index = session.blockIndex
        const block = await transcribeRange(wavPath, index * per, (index + 1) * per, index, session.contextTail)
        // 转写期间用户可能已经点了停止：停止后的补块交给 finalize，这里不再写。
        if (current !== session) return
        await store.appendBlock(session.id, block)
        session.blockIndex = index + 1
        session.contextTail = block.contextTail ?? session.contextTail
        for (const entry of block.entries) {
          session.entries.push({ speaker: entry.speaker, startMs: block.startMs + entry.startMs, text: entry.text })
        }
        if (session.entries.length > 400) session.entries = session.entries.slice(-200)
      }
    } catch (error) {
      logIt(`pump failed: ${error?.message ?? error}`)
      session.failures += 1
      if (session.failures >= 5) throw error
    } finally {
      session.busy = false
    }
  }

  /** 开始一场会。 */
  async function start({ title } = {}) {
    if (current !== null) {
      const error = new Error('已经在录另一场了')
      error.code = 'busy'
      throw error
    }
    const setup = await whisper.state()
    if (!setup.ready) {
      const error = new Error(setup.binary.ok ? '语音模型还没准备好' : 'whisper.cpp 还没准备好')
      error.code = 'setup'
      throw error
    }
    const id = recordIdOf()
    const startedAt = new Date()
    const givenTitle = typeof title === 'string' ? title.trim() : ''
    const provisionalTitle = givenTitle !== '' ? givenTitle : `会议 ${localMinute(startedAt)}`
    current = {
      id,
      title: provisionalTitle,
      startedAt: startedAt.toISOString(),
      phase: 'preparing',
      entries: [],
      blockIndex: 0,
      elapsedMs: 0,
      busy: false,
      failures: 0,
      micPeak: 0,
      systemPeak: 0,
      helper: null,
      timer: null,
      info: null,
      meeting: null,
      echoDropped: 0,
      contextTail: '',
    }
    let helper = null
    try {
      const binPath = await ensureHelper()
      const view = await store.ensureRecordDirs(id)
      await store.createRecord({
        id,
        title: provisionalTitle,
        startedAt,
        whisperModel: whisper.modelName(),
        language: config.language ?? 'zh',
        speakerMode: micOn() ? 'dual' : 'system-only',
      })
      const started = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('采集器启动超时')), 8000)
        helper = capture.startCapture({
          binPath,
          outPath: view.wav,
          noMic: !micOn(),
          onEvent: (event) => {
            if (event?.event === 'info') {
              if (current !== null) current.info = event
            } else if (event?.event === 'started') {
              clearTimeout(timeout)
              resolve(event)
            } else if (event?.event === 'level') {
              if (current !== null) {
                current.micPeak = Number(event.mic ?? 0)
                current.systemPeak = Number(event.system ?? 0)
              }
            } else if (event?.event === 'error') {
              logIt(`capture error: ${event.message}`)
            }
          },
          onStderr: (line) => logIt(`capture stderr: ${line}`),
        })
        helper.child?.once?.('error', (error) => {
          clearTimeout(timeout)
          reject(error)
        })
        helper.child?.once?.('exit', (code) => {
          if (current !== null && current.phase === 'recording') logIt(`capture exited early: ${code}`)
        })
      })
      logIt(`capture started: ${JSON.stringify(started)}`)
      current.helper = helper
      current.phase = 'recording'

      // 会议信息：谁在放声音、什么设备、前台开着什么。失败不影响录音。
      const meeting = await collectMeetingInfo({
        info: current.info,
        startedAt,
        speakerMode: micOn() ? 'dual' : 'system-only',
      })
      current.meeting = meeting
      const autoTitle = givenTitle === '' && meeting.app !== null
        ? defaultTitleFor(meeting, startedAt)
        : null
      if (autoTitle !== null) current.title = autoTitle
      await store.patchMeta(id, {
        meeting,
        speakerMode: micOn() ? 'dual' : 'system-only',
        ...(autoTitle === null ? {} : { title: autoTitle }),
      })

      current.timer = setInterval(() => {
        pump().catch((error) => logIt(`pump: ${error?.message ?? error}`))
      }, 2000)
      return { id }
    } catch (error) {
      if (helper !== null) await helper.stop?.().catch(() => {})
      current = null
      await store.removeRecord(id).catch(() => {})
      throw error
    }
  }

  /** 停止并交给后台收尾。 */
  async function stop() {
    if (current === null) {
      const error = new Error('当前没有在录音')
      error.code = 'idle'
      throw error
    }
    const session = current
    // 先挡住 pump：后面的补块由 finalize 一次做完。
    session.phase = 'stopping'
    current = null
    if (session.timer !== null) clearInterval(session.timer)
    if (session.helper !== null) await session.helper.stop?.().catch(() => {})
    // 等正在跑的那一轮 pump 落地（最多 15 秒），避免同一块被 pump 与 finalize 各转一遍。
    const deadline = Date.now() + 15000
    while (session.busy && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200))
    const wavPath = store.paths(session.id).wav
    const fixed = await fixHeader(wavPath)
    const totalFrames = fixed?.frames ?? 0
    await store.patchMeta(session.id, {
      status: 'transcribing',
      durationMs: framesToMs(totalFrames),
      endedAt: new Date().toISOString(),
    })
    const task = finalize({
      id: session.id,
      totalFrames,
      blockIndex: session.blockIndex,
      contextTail: session.contextTail,
      echoDropped: session.echoDropped,
    }).catch((error) => {
      logIt(`finalize failed: ${error?.message ?? error}`)
    })
    void task
    return { id: session.id, status: 'transcribing' }
  }

  /** 放弃这场：删采集器进程与档案。 */
  async function cancel() {
    if (current === null) {
      const error = new Error('当前没有在录音')
      error.code = 'idle'
      throw error
    }
    const session = current
    current = null
    if (session.timer !== null) clearInterval(session.timer)
    if (session.helper !== null) await session.helper.stop?.().catch(() => {})
    await store.removeRecord(session.id).catch(() => {})
    return { ok: true }
  }

  /**
   * 整段重转：按静音切句重转整条录音，替换实时草稿（实时版留底）。
   *
   * 比实时草稿准的原因：句子是完整的（不在 20 秒墙上被劈开）、带着上一段的上下文、
   * 每段都掐掉静音（whisper 在静音段容易编句子）。
   *
   * @param {{ id: string, wavPath: string, totalFrames: number }} options
   * @returns {Promise<{ entries: number, blocks: number, echoDropped: number }>}
   */
  async function retranscribe({ id, wavPath, totalFrames }) {
    const workDir = join(store.root, 'tmp')
    await mkdir(workDir, { recursive: true })
    const windowFrames = SAMPLE_RATE * SCAN_WINDOW_SECONDS
    const tag = `${id}-${Date.now().toString(36)}`

    /** 一条声道整段的条目（绝对时间）。 */
    const transcribeChannel = async (channel, speaker) => {
      const loud = []
      for (let from = 0; from < totalFrames; from += windowFrames) {
        const to = Math.min(totalFrames, from + windowFrames)
        const pcm = channelOf(await readFrames(wavPath, from, to), channel)
        loud.push(...scanLoud(pcm).loud)
      }
      const segments = segmentsFromLoud(loud, { totalFrames, maxSegmentMs: SEGMENT_MAX_MS })
      const out = []
      let context = ''
      for (const [index, segment] of segments.entries()) {
        const pcm = channelOf(await readFrames(wavPath, segment.startFrame, segment.endFrame), channel)
        if (pcm.length === 0) continue
        const list = await transcribePcm({
          mono: pcm,
          prompt: context,
          workDir,
          tag: `${tag}-${speaker}-${index}`,
        })
        const offset = framesToMs(segment.startFrame)
        for (const entry of list) out.push({ speaker, startMs: offset + entry.startMs, text: entry.text })
        const last = list[list.length - 1]
        if (last !== undefined) context = last.text
      }
      return { entries: out, segments: segments.length }
    }

    const system = await transcribeChannel(1, 'them')
    const mic = micOn() ? await transcribeChannel(0, 'me') : { entries: [], segments: 0 }
    let entries = [...system.entries, ...mic.entries].sort((a, b) => a.startMs - b.startMs)
    let echoDropped = 0
    if (micOn() && mic.entries.length > 0) {
      const filtered = dropEchoEntries(entries)
      entries = filtered.entries
      echoDropped = filtered.dropped
    }

    // 实时草稿留底，正式原文换成重转结果；已经是重转结果就不再覆盖留底。
    const meta = await store.readMeta(id)
    const live = await store.readTranscript(id)
    if (meta?.retranscribed !== true && Array.isArray(live.blocks) && live.blocks.length > 0) {
      await store.archiveLiveTranscript(id, live)
    }
    const blocks = groupBlocks(entries)
    await store.saveTranscript(id, { source: 'auto', blocks })
    return { entries: entries.length, blocks: blocks.length, echoDropped, segments: system.segments + mic.segments }
  }

  /** 按时间把条目分块：一块最多 30 秒，间隔超过 4 秒就断开（只影响展示）。 */
  function groupBlocks(entries) {
    const blocks = []
    let currentBlock = null
    for (const entry of entries) {
      const startMs = Number.isFinite(entry.startMs) ? entry.startMs : 0
      if (currentBlock === null
        || startMs - currentBlock.startMs > 30_000
        || startMs - (currentBlock.endMs ?? currentBlock.startMs) > 4_000) {
        currentBlock = { index: blocks.length, startMs, endMs: startMs, entries: [] }
        blocks.push(currentBlock)
      }
      currentBlock.entries.push({ speaker: entry.speaker, startMs: Math.max(0, startMs - currentBlock.startMs), text: entry.text })
      currentBlock.endMs = Math.max(currentBlock.endMs, startMs)
    }
    for (const block of blocks) {
      const last = block.entries[block.entries.length - 1]
      block.endMs = Math.max(block.endMs, block.startMs + (last?.startMs ?? 0) + 1000)
    }
    return blocks
  }

  /** 把剩下的块转写掉（重转关掉或失败时的兜底）、生成纪要、归档。 */
  async function finalize({ id, totalFrames, blockIndex, contextTail = '', echoDropped = 0 }) {
    finalizing.set(id, { phase: 'transcribing' })
    const wavPath = store.paths(id).wav
    try {
      if (await exists(wavPath)) {
        const fixed = await fixHeader(wavPath)
        const frames = fixed?.frames ?? totalFrames
        const metaBefore = await store.readMeta(id)
        const imported = metaBefore?.transcriptSource === 'imported'
        if (!imported) {
          let retranscribed = false
          if (config.retranscribe !== false && frames > SAMPLE_RATE) {
            try {
              const result = await retranscribe({ id, wavPath, totalFrames: frames })
              retranscribed = true
              echoDropped += result.echoDropped
              logIt(`retranscribed ${id}: ${result.entries} entries / ${result.blocks} blocks / ${result.segments} segments`)
            } catch (error) {
              logIt(`retranscribe failed, fallback to live blocks: ${error?.message ?? error}`)
            }
          }
          if (!retranscribed) {
            // 兜底：把实时流程没赶上的块补完。
            const per = blockFrames()
            const available = Math.floor(frames / per)
            let context = contextTail
            for (let index = blockIndex; index < available; index += 1) {
              const block = await transcribeRange(wavPath, index * per, (index + 1) * per, index, context)
              await store.appendBlock(id, block)
              context = block.contextTail ?? context
            }
            // 尾巴不足一块但够 1 秒，也转掉，别把最后一句丢了。
            const tailStart = available * per
            const tailFrames = frames - tailStart
            if (tailFrames > SAMPLE_RATE) {
              const block = await transcribeRange(wavPath, tailStart, frames, available, context)
              await store.appendBlock(id, block)
            }
          }
          const patch = {
            transcriptSource: 'auto',
            retranscribed,
            speakerMode: micOn() ? 'dual' : 'system-only',
          }
          if (micOn() && echoDropped > 0) patch.echoDropped = echoDropped
          await store.patchMeta(id, patch)
        }
        await store.patchMeta(id, { durationMs: framesToMs(frames), endedAt: new Date().toISOString() })
      }
      finalizing.set(id, { phase: 'generating' })
      await store.patchMeta(id, { status: 'generating' })
      const meta = await store.readMeta(id)
      const transcript = await store.readTranscript(id)
      const hasText = flattenEntries(transcript).length > 0
      if (!hasText) {
        await store.writeMinutes(id, '# 没有识别到语音\n\n这场会没有识别到可用的语音内容（系统声音是静音）。\n')
        await store.patchMeta(id, { status: 'ready', summary: '没有识别到语音', error: 'no-speech' })
      } else {
        // 纪要失败不要把整场会标成「失败」：原文和录音都是好的，写一份占位说明，
        // 让用户还能看原文，也能点「重新生成纪要」重试。
        try {
          const result = await generateMinutes({ ctx, meta, transcript, config })
          await store.writeMinutes(id, result.markdown)
          await store.patchMeta(id, {
            status: 'ready',
            title: meta.title === undefined || /^会议 \d/u.test(meta.title) ? result.title : meta.title,
            summary: result.summary,
            minutesModel: result.model,
            error: null,
          })
        } catch (error) {
          const message = String(error?.message ?? error)
          logIt(`minutes failed ${id}: ${message}`)
          await store.writeMinutes(id, minutesFailureMarkdown(meta, message))
          await store.patchMeta(id, {
            status: 'ready',
            summary: '纪要生成失败，原文仍可查看',
            error: `纪要生成失败：${message}`,
          })
        }
      }
      finalizing.set(id, { phase: 'archiving' })
      await archiveAudio(id)
    } catch (error) {
      logIt(`finalize ${id}: ${error?.stack ?? error}`)
      await store.patchMeta(id, { status: 'failed', error: String(error?.message ?? error) }).catch(() => {})
    } finally {
      finalizing.delete(id)
    }
    return { id }
  }

  /** WAV → m4a，省 6 倍空间；没 ffmpeg 就保留 wav。 */
  async function archiveAudio(id) {
    const view = store.paths(id)
    if (!(await exists(view.wav))) return
    try {
      await execFileAsync('ffmpeg', ['-y', '-loglevel', 'error', '-i', view.wav, '-c:a', 'aac', '-b:a', '96k', view.m4a])
      if (config.keepWav !== true) await rm(view.wav, { force: true })
    } catch {
      // 转码失败就把 wav 留着，原档更重要。
    }
    await rm(view.tmp, { recursive: true, force: true }).catch(() => {})
  }

  /** 补完一场中途断掉的录制（DSH 被强杀、或点了补完）。 */
  async function recover(id) {
    if (finalizing.has(id)) return { id, status: 'busy' }
    const meta = await store.readMeta(id)
    if (meta === null) {
      const error = new Error('档案不存在')
      error.code = 'missing'
      throw error
    }
    const setup = await whisper.state()
    if (!setup.ready) {
      const error = new Error('语音模型还没准备好')
      error.code = 'setup'
      throw error
    }
    const wavPath = store.paths(id).wav
    const transcript = await store.readTranscript(id)
    const frames = (await exists(wavPath)) ? framesOfFile((await stat(wavPath)).size) : 0
    await store.patchMeta(id, { status: 'transcribing' })
    const task = finalize({ id, totalFrames: frames, blockIndex: transcript.blocks.length })
      .catch((error) => logIt(`recover failed: ${error?.message ?? error}`))
    void task
    return { id, status: 'transcribing' }
  }

  /** 插件启动时：把上一个进程留下的「录制中」标成中断，等用户点补完。 */
  async function markInterrupted() {
    for (const record of await store.recoverable()) {
      if (record.status !== 'recording') continue
      await store.patchMeta(record.id, { status: 'interrupted', error: 'DSH 在录制中被关闭' }).catch(() => {})
    }
  }

  return {
    state,
    start,
    stop,
    cancel,
    recover,
    markInterrupted,
    get blockFrames() {
      return blockFrames()
    },
    formatClock,
  }
}
