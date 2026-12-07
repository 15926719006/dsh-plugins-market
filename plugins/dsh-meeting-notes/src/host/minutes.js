/**
 * 纪要生成：把这场会的原文交给 DSH 当前模型，产出一份给自己看的中文纪要。
 *
 * 只用 `ctx.llm.stream`（Host 侧唯一受支持的模型调用入口），不建会话、不写会话日志。
 * 输出契约：Markdown；第一行 `# 标题`，第二行 `> 摘要：...`，其余按模板分节。
 */
import { flattenEntries, localMinute } from './store.js'
import { formatClock } from './wav.js'

/** 原文太长时按这个长度截断（正常 1 小时会议约 1.5 万字，远够用）。 */
const MAX_TRANSCRIPT_CHARS = 200_000

export const MINUTES_SYSTEM = [
  '你是一名严谨的中文会议记录员。你只依据用户给出的会议原文写纪要，不编造任何事实。',
  '原文里说话人只有两种标签：「我」是用户本人，「对方」是会议里的其他人。',
  '不要写客套话，不要复述全文，不要输出与模板无关的内容。',
].join('\n')

/** 原文里有没有「我」的发言：老档案没有 speakerMode，用内容判断。 */
function singleTrackMeta(meta, entries) {
  if (meta?.speakerMode === 'system-only') return true
  if (meta?.speakerMode === 'dual') return false
  if (!Array.isArray(entries) || entries.length === 0) return false
  return !entries.some((entry) => entry.speaker === 'me')
}

/** 只听系统声音时换一套说话人说明：原文里没有「我」，别让模型编出用户自己说了什么。 */
export function buildMinutesSystem(meta, entries = null) {
  if (!singleTrackMeta(meta, entries)) return MINUTES_SYSTEM
  return [
    '你是一名严谨的中文会议记录员。你只依据用户给出的会议原文写纪要，不编造任何事实。',
    '这场会用户只录了系统声音：原文里全部是会议中其他人的发言，没有用户本人的发言。',
    '不要写「我」说了什么，也不要编造用户的表态；需要归属时统一写「会上」。',
    '不要写客套话，不要复述全文，不要输出与模板无关的内容。',
  ].join('\n')
}

/** 会议信息那几行（有就写，没有就不写）。 */
function meetingInfoLines(meta) {
  const meeting = meta?.meeting ?? null
  if (meeting === null || typeof meeting !== 'object') return []
  const lines = []
  const app = meeting.app ?? null
  if (app !== null && typeof app.name === 'string' && app.name !== '') {
    lines.push(`- 会议软件：${app.viaBrowser === true ? `${app.name}（网页会议）` : app.name}`)
  }
  if (typeof meeting.outputDevice === 'string' && meeting.outputDevice !== '') {
    lines.push(`- 输出设备：${meeting.outputDevice}`)
  }
  return lines
}

/**
 * 原文太长时保留头尾、掐掉中间，并在缺口处留一行说明。
 * 一次吞不下整篇时（模型会把输出预算全花在推理上，正文一个字都不给），
 * 用压缩过的原文再试一次，比直接失败有用。
 */
export function compactBody(body, budget) {
  if (body.length <= budget) return { body, omitted: 0 }
  const half = Math.floor(budget / 2)
  const head = body.slice(0, half)
  const tail = body.slice(body.length - (budget - half))
  const omitted = body.length - head.length - tail.length
  return { body: `${head}\n…（原文中间省略 ${omitted} 字）…\n${tail}`, omitted }
}

/** 组装提示词。`maxChars` 可把原文压得更短（长会议重试时用）。 */
export function buildMinutesPrompt({ meta, transcript, maxChars = MAX_TRANSCRIPT_CHARS }) {
  const entries = flattenEntries(transcript)
  const singleTrack = singleTrackMeta(meta, entries)
  const lines = []
  for (const entry of entries) {
    // 单人轨时原文里没有「我」，不贴标签，免得模型以为用户在说话。
    const label = singleTrack ? '' : entry.speaker === 'me' ? '我' : entry.speaker === 'them' ? '对方' : ''
    const prefix = entry.startMs === null || entry.startMs === undefined ? '' : `[${formatClock(entry.startMs)}] `
    lines.push(`${prefix}${label === '' ? '' : `${label}：`}${entry.text}`)
  }
  let body = lines.join('\n')
  let truncated = false
  if (body.length > maxChars) {
    const compacted = compactBody(body, maxChars)
    body = compacted.body
    truncated = true
  }
  const startedAt = meta?.startedAt === undefined ? '未知' : localMinute(new Date(meta.startedAt))
  const duration = formatClock(meta?.durationMs ?? 0)
  const prompt = [
    `下面是会议「${meta?.title ?? '未命名会议'}」的逐字原文。`,
    '',
    `- 时间：${startedAt}`,
    `- 时长：${duration}`,
    ...meetingInfoLines(meta),
    truncated ? '- 注意：原文过长，后面被截断了，没出现的内容不要猜。' : '',
    ...minutesTemplate(meta, startedAt, duration),
    '',
    '会议原文：',
    '"""',
    body,
    '"""',
  ]
    .filter((line) => line !== '')
    .join('\n')
  return prompt
}

/**
 * 纪要模板（整篇生成与「分段要点合并」共用，保证输出结构一致）。
 * @returns {string[]} 模板各行
 */
export function minutesTemplate(meta, startedAt, duration) {
  const infoLines = meetingInfoLines(meta)
  return [
    '请按下面的结构输出 Markdown（严格用这些标题，不要加额外的开场白）：',
    '',
    '# <会议标题：10-20 字，概括这场会谈了什么，不要照抄我给的名字>',
    '> 摘要：<两三句话：讨论了什么、达成了什么、下一步是什么>',
    '',
    '## 会议信息',
    '- 时间：' + startedAt,
    '- 时长：' + duration,
    ...infoLines,
    '',
    '## 议题与讨论要点',
    '<按议题分小节写要点；有分歧、有取舍、有数字的地方要写清楚；每个小节 3-6 句>',
    '',
    '## 结论与决定',
    '<只写会上明确拍板/确认的事项；一条都没有就写「本次没有明确拍板的事项」>',
    '',
    '## 待办',
    '| 事项 | 负责人 | 期限 |',
    '| --- | --- | --- |',
    '<从原文里找「我/某某跟进」「下周给」「回去确认」这类；负责人和期限原文没说的写「未明确」>',
    '',
    '## 风险与未决',
    '<还没定、有风险、需要外部输入的事；没有就写「无」>',
    '',
    '## 关键原话',
    '<3-6 条最能代表这场会的原话，保留说话人和时间戳，格式：`[00:12] 对方：...`>',
  ]
}

/**
 * 纪要生成失败时写进 `minutes.md` 的占位内容：原文和录音都还在，别让整场会看起来报废。
 * @param {object} meta
 * @param {string} message 失败原因
 * @returns {string} Markdown
 */
export function minutesFailureMarkdown(meta, message) {
  return [
    `# ${meta?.title ?? '未命名会议'}`,
    '',
    '> 纪要生成失败，原文和录音都还在（见「原文」「录音」标签），可以点右上角「重新生成纪要」再试一次。',
    '',
    `- 失败原因：${String(message ?? '').trim()}`,
    '',
  ].join('\n')
}

/**
 * 从模型输出里拆出标题与摘要，顺便做兜底。
 * @returns {{ markdown: string, title: string, summary: string }}
 */
export function parseMinutes(markdown, fallbackTitle = '未命名会议') {
  const text = String(markdown ?? '').replace(/\r\n/gu, '\n').trim()
  let title = ''
  let summary = ''
  const lines = text.split('\n')
  for (const line of lines) {
    const heading = /^#{1,3}\s+(.+)$/u.exec(line.trim())
    if (heading !== null && title === '') {
      title = heading[1].trim()
      continue
    }
    const quote = /^>\s*(?:摘要[:：])?\s*(.+)$/u.exec(line.trim())
    if (quote !== null && summary === '' && title !== '') {
      summary = quote[1].trim()
      continue
    }
    if (title !== '' && summary !== '') break
  }
  if (title === '') title = fallbackTitle
  if (summary === '') {
    const paragraph = text.split(/\n{2,}/u).map((block) => block.trim()).find((block) => block !== '' && !block.startsWith('#'))
    summary = paragraph === undefined ? '' : paragraph.replace(/\n/gu, ' ').slice(0, 120)
  }
  return { markdown: text === '' ? '' : `${text}\n`, title: title.slice(0, 60), summary: summary.slice(0, 200) }
}

/** 从 stream 块里取出正文。 */
export function textOfChunk(chunk) {
  if (chunk === null || typeof chunk !== 'object') return ''
  if (chunk.type === 'text-delta' && typeof chunk.text === 'string') return chunk.text
  return ''
}

/** 单次模型调用的默认超时：卡住不返回就别让档案一直「生成纪要」。 */
export const DEFAULT_CALL_TIMEOUT_MS = 180_000
/** 分段提炼时每段的原文长度。 */
const CHUNK_CHARS = 12_000
/** 分段提炼每次的输出预算（要点列表，不需要很长）。 */
const CHUNK_MAX_TOKENS = 4096
/** 整篇/合并的输出预算：要挡住「思考把预算吃光、正文为空」。 */
const MINUTES_MAX_TOKENS = 16384

/**
 * 调模型生成纪要。
 *
 * 长会议一次吞不下时，模型会把输出预算全花在推理上、正文一个字都不给（表现就是
 * 「模型没有返回内容」）。所以这里是一条降级链，任何一环成功就出稿：
 *
 *   1. 整篇原文（预算 16384）
 *   2. 原文压到 3 万字（头尾保留、中间省略）
 *   3. 分段提炼要点 → 再合并成最终纪要（map-reduce）
 *
 * 每次调用都有超时；仍然失败时抛出带「模型 / 原文长度 / 试过几次」的错误。
 *
 * @param {{ ctx: any, meta: object, transcript: object, config?: object, signal?: AbortSignal, timeoutMs?: number }} options
 */
export async function generateMinutes({ ctx, meta, transcript, config = {}, signal, timeoutMs }) {
  const llm = ctx?.llm
  if (llm === undefined || llm === null) throw new Error('当前环境没有可用的模型服务（ctx.llm）')
  let provider = typeof config.minutesProvider === 'string' && config.minutesProvider !== '' ? config.minutesProvider : null
  let model = typeof config.minutesModel === 'string' && config.minutesModel !== '' ? config.minutesModel : null
  if (provider === null || model === null) {
    let selection = null
    try {
      selection = ctx.agentDefaultModel?.currentSelection?.() ?? null
    } catch {
      selection = null
    }
    if (selection === null || typeof selection.provider !== 'string') throw new Error('拿不到默认模型选择（agentDefaultModel）')
    provider = provider ?? selection.provider
    model = model ?? selection.model
  }

  const entries = flattenEntries(transcript)
  const singleTrack = singleTrackMeta(meta, entries)
  const system = buildMinutesSystem(meta, entries)
  const callTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : Number.isFinite(config.minutesTimeoutMs) && config.minutesTimeoutMs > 0 ? config.minutesTimeoutMs : DEFAULT_CALL_TIMEOUT_MS
  const calls = []

  /** 把一条条目渲染成一行（时间戳 + 可选说话人）。 */
  const renderEntry = (entry) => {
    const label = singleTrack ? '' : entry.speaker === 'me' ? '我' : entry.speaker === 'them' ? '对方' : ''
    const prefix = entry.startMs === null || entry.startMs === undefined ? '' : `[${formatClock(entry.startMs)}] `
    return `${prefix}${label === '' ? '' : `${label}：`}${entry.text}`
  }

  /**
   * 跑一次模型，把正文 chunk 拼起来；超时或外部取消都会抛错。
   * @param {string} prompt
   * @param {number} maxTokens
   * @returns {Promise<string>}
   */
  const callModel = async (prompt, maxTokens) => {
    calls.push(prompt.length)
    const controller = new AbortController()
    const signalForCall = typeof AbortSignal.any === 'function' && signal !== undefined
      ? AbortSignal.any([signal, controller.signal])
      : signal ?? controller.signal
    const timer = setTimeout(() => controller.abort(new Error(`模型调用超时（${Math.round(callTimeout / 1000)} 秒）`)), callTimeout)
    timer.unref?.()
    const parts = []
    try {
      const consume = (async () => {
        const stream = llm.stream({
          provider,
          model,
          system,
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
          maxTokens,
          temperature: 0.2,
          signal: signalForCall,
        })
        for await (const chunk of stream) {
          const text = textOfChunk(chunk)
          if (text !== '') parts.push(text)
        }
        return parts.join('')
      })()
      return await Promise.race([
        consume,
        new Promise((_, reject) => {
          const guard = setTimeout(() => reject(new Error(`模型调用超时（${Math.round(callTimeout / 1000)} 秒）`)), callTimeout)
          guard.unref?.()
          consume.finally(() => clearTimeout(guard))
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  /** 分段提炼要点，再合并成最终纪要。 */
  const mapReduce = async () => {
    const lines = entries.map(renderEntry)
    const chunks = []
    let currentChunk = []
    let size = 0
    for (const line of lines) {
      if (currentChunk.length > 0 && size + line.length > CHUNK_CHARS) {
        chunks.push(currentChunk)
        currentChunk = []
        size = 0
      }
      currentChunk.push(line)
      size += line.length
    }
    if (currentChunk.length > 0) chunks.push(currentChunk)
    if (chunks.length === 0) return ''

    const partials = []
    for (const [index, chunk] of chunks.entries()) {
      const prompt = [
        `下面是一场会议逐字原文的第 ${index + 1}/${chunks.length} 段（按时间顺序）。`,
        '',
        '请只提取这一段里的：议题要点、结论/决定、待办（事项/负责人/期限）、风险与未决、值得记录的原话。',
        '用简洁的中文要点列表输出，不要写开场白，不要编造，没提到的项就不写。',
        '',
        '原文：',
        '"""',
        chunk.join('\n'),
        '"""',
      ].join('\n')
      const text = await callModel(prompt, CHUNK_MAX_TOKENS)
      if (text.trim() !== '') partials.push(text.trim())
    }
    if (partials.length === 0) return ''

    const startedAt = meta?.startedAt === undefined ? '未知' : localMinute(new Date(meta.startedAt))
    const duration = formatClock(meta?.durationMs ?? 0)
    const mergePrompt = [
      `下面是会议「${meta?.title ?? '未命名会议'}」按时间顺序分成 ${partials.length} 段提炼出的要点。`,
      '',
      `- 时间：${startedAt}`,
      `- 时长：${duration}`,
      ...meetingInfoLines(meta),
      ...minutesTemplate(meta, startedAt, duration),
      '',
      '分段要点：',
      '"""',
      partials.map((text, index) => `【第 ${index + 1} 段】\n${text}`).join('\n\n'),
      '"""',
    ]
      .filter((line) => line !== '')
      .join('\n')
    return callModel(mergePrompt, MINUTES_MAX_TOKENS)
  }

  const prompt = buildMinutesPrompt({ meta, transcript })
  let raw = await callModel(prompt, MINUTES_MAX_TOKENS)
  // 整篇没吐出正文：压到 3 万字再试。
  if (raw.trim() === '') {
    const compact = buildMinutesPrompt({ meta, transcript, maxChars: 30_000 })
    if (compact !== prompt) raw = await callModel(compact, MINUTES_MAX_TOKENS)
  }
  // 还不行：分段提炼再合并，长会议走这条基本都能出稿。
  if (raw.trim() === '') raw = await mapReduce()
  if (raw.trim() === '') {
    throw new Error(
      `模型没有返回内容（${provider}/${model}；原文 ${prompt.length} 字，整篇、压缩、分段三步都没出稿；可在设置里换个纪要模型）`,
    )
  }
  const parsed = parseMinutes(raw, meta?.title ?? '未命名会议')
  return { ...parsed, provider, model, calls: calls.length }
}
