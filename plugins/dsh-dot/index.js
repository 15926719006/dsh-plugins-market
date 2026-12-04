/**
 * Host half of `@local/dsh-dot`.
 *
 * One named companion with its own Session, its own instructions, its own
 * activity log and its own wake-up clock. Everything it does runs through the
 * ordinary Session machinery, so a Dot is a real agent and not a skin: the
 * browser half only draws it and pokes these routes.
 *
 * Files live in `~/.dsh/dot/`:
 * - `state.json`   name, instructions, paused flag, automations, activity
 * - `workspace/AGENTS.md`  the instructions as the agent reads them
 *
 * @module @local/dsh-dot
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

/** Cordis plugin name. */
export const name = 'dot'

/** Services this row needs; without them the plugin stays off. */
export const inject = ['connection', 'sessionController', 'sessionQuery']

const DIR = join(homedir(), '.dsh', 'dot')
const WORKSPACE = join(DIR, 'workspace')
const STATE_PATH = join(DIR, 'state.json')
const AGENTS_PATH = join(WORKSPACE, 'AGENTS.md')

const STATE_ROUTE = '/api/dot/state'
const CONFIG_ROUTE = '/api/dot/config'
const ASK_ROUTE = '/api/dot/ask'
const OPEN_ROUTE = '/api/dot/open'
const AUTOMATION_ROUTE = '/api/dot/automations'
const CHAT_ROUTE = '/api/dot/chat'

/** How often the wake-up clock is checked. */
const TICK_MS = 30_000

/** Activity entries kept in the state file. */
const MAX_ACTIVITY = 40

/** Fewest minutes a wake-up automation may ask for. */
const MIN_EVERY_MINUTES = 1

const DEFAULTS = {
  version: 1,
  name: 'Dot',
  paused: false,
  instructions: '',
  sessionId: null,
  automations: [],
  activity: [],
  createdAt: null,
}

const PERSONA = (state) => [
  '# Dot',
  '',
  '你是 Nemo 的 Dot：住在 DSH 里、替他盯事的人，不是一次性问答。',
  '',
  '## 怎么做事',
  '',
  '- 收到「定时检查」这类唤醒时：先用工具核实事实，再给一句结论，说明要不要他动手；没有变化就说没有。',
  '- 被问到时直接回答；不要复述自己是谁，也不要每次都重新介绍背景。',
  '- 不确定就说不确定，不编数据、不编链接。',
  '- 需要他的判断时，把选项和取舍一次说清，别追问三遍。',
  '',
  '## 他的交办',
  '',
  state.instructions.trim() === '' ? '（还没有写指令）' : state.instructions.trim(),
  '',
].join('\n')

/** Read the state file, filling in anything a fresh install lacks. */
async function readState() {
  try {
    const raw = await readFile(STATE_PATH, 'utf8')
    const parsed = JSON.parse(raw)
    return {
      ...DEFAULTS,
      ...parsed,
      automations: Array.isArray(parsed?.automations) ? parsed.automations : [],
      activity: Array.isArray(parsed?.activity) ? parsed.activity : [],
    }
  } catch {
    return { ...DEFAULTS }
  }
}

/** Write the state file. Small enough that a plain overwrite is fine. */
async function saveState(state) {
  await mkdir(DIR, { recursive: true })
  const next = {
    ...state,
    activity: state.activity.slice(0, MAX_ACTIVITY),
    updatedAt: Date.now(),
  }
  await writeFile(STATE_PATH, JSON.stringify(next, null, 2), 'utf8')
  return next
}

/** Keep AGENTS.md equal to the persona plus the user's instructions. */
async function syncInstructions(state) {
  await mkdir(WORKSPACE, { recursive: true })
  const body = PERSONA(state)
  let current = null
  try {
    current = await readFile(AGENTS_PATH, 'utf8')
  } catch {
    current = null
  }
  if (current !== body) await writeFile(AGENTS_PATH, body, 'utf8')
}

/** Add one line to the activity log. */
function note(state, kind, text) {
  state.activity.unshift({ at: Date.now(), kind, text })
  state.activity = state.activity.slice(0, MAX_ACTIVITY)
}

/** The Session this Dot speaks in, created on first use. */
async function ensureSession(ctx, state) {
  if (typeof state.sessionId === 'string' && state.sessionId !== '') return state.sessionId
  const created = await ctx.sessionController.create({ cwd: WORKSPACE })
  const sessionId = typeof created?.sessionId === 'string' ? created.sessionId : null
  if (sessionId === null) throw new Error('dot: session controller returned no sessionId')
  state.sessionId = sessionId
  await saveState(state)
  return sessionId
}

/**
 * Send one user turn into the Dot's Session.
 * @param kind - what put the words in the Dot's mouth, used by the activity log.
 */
async function say(ctx, state, text, kind = 'say') {
  const clean = typeof text === 'string' ? text.trim() : ''
  if (clean === '') throw new Error('dot: nothing to say')
  const sessionId = await ensureSession(ctx, state)
  const request = {
    requestId: randomUUID(),
    sessionId,
    mode: 'queue',
    content: [{ type: 'text', text: clean }],
    clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }
  const signal = new AbortController().signal
  try {
    await ctx.sessionController.prompt(request, signal)
  } catch (error) {
    // A Dot whose Session was deleted starts a fresh one instead of dying.
    if (error?.code !== 'session/not-found') throw error
    state.sessionId = null
    await saveState(state)
    const fresh = await ensureSession(ctx, state)
    await ctx.sessionController.prompt({ ...request, requestId: randomUUID(), sessionId: fresh }, new AbortController().signal)
  }
  note(state, kind, clean.slice(0, 200))
  await saveState(state)
  return sessionId
}

/** The automations whose interval has come round. */
function dueAutomations(state, now) {
  return state.automations.filter((rule) => {
    if (rule?.enabled === false) return false
    const every = Number(rule?.everyMinutes)
    if (!Number.isFinite(every) || every < MIN_EVERY_MINUTES) return false
    const last = Number(rule?.lastRunAt ?? 0)
    // A rule that has never run fires on the next pass, not one interval later.
    if (!Number.isFinite(last) || last <= 0) return true
    return now - last >= every * 60_000
  })
}

/** Flatten one message's content blocks into readable text. */
function textOf(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim()
}

/**
 * Turn a Session's events into the bubbles the page draws.
 * @param events - chronological Session events.
 * @returns the messages, and whether a turn is still running.
 */
function conversationOf(events) {
  const messages = []
  let running = false
  for (const event of Array.isArray(events) ? events : []) {
    if (event === null || typeof event !== 'object') continue
    if (event.surfaceOp !== undefined && event.surfaceOp !== 'append') continue
    if (event.type === 'turn/start') { running = true; continue }
    if (event.type === 'turn/end') { running = false; continue }
    if (event.type === 'user/message') {
      const data = event.data
      // Only the human's own words, never injected context.
      if (data?.source?.kind !== 'user') continue
      const text = textOf(data.content)
      if (text !== '') messages.push({ role: 'user', text })
      continue
    }
    if (event.type === 'assistant/message') {
      const text = textOf(event.data?.message?.content)
      if (text !== '') messages.push({ role: 'assistant', text })
    }
  }
  return { messages, running }
}

/** Read one Session's conversation, cold or live, without subscribing. */
async function readConversation(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return { messages: [], running: false }
  const observation = await ctx.sessionQuery.observeSession(sessionId, {
    signal: new AbortController().signal,
    projectionMode: 'none',
  })
  try {
    return conversationOf(observation?.events)
  } finally {
    observation?.[Symbol.dispose]?.()
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

/** Public shape of the state, with the activity trimmed for the page. */
function view(state) {
  return {
    name: state.name,
    paused: state.paused,
    instructions: state.instructions,
    sessionId: state.sessionId,
    automations: state.automations,
    activity: state.activity.slice(0, MAX_ACTIVITY),
    workspace: WORKSPACE,
  }
}

/**
 * Plugin entry.
 * @param ctx - Host context carrying `connection` and `sessionController`.
 */
export function apply(ctx) {
  ctx.effect(() => {
    void (async () => {
      try {
        const state = await readState()
        await syncInstructions(state)
        if (state.createdAt === null) {
          state.createdAt = Date.now()
          await saveState(state)
        }
      } catch (error) {
        ctx.logger?.warn?.(`dot: bootstrap failed: ${String(error)}`)
      }
    })()
    return () => {}
  }, 'dot: workspace')

  ctx.effect(() => ctx.connection.fetch.register({
    path: STATE_ROUTE,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => {
      const state = await readState()
      await syncInstructions(state)
      return json({ ok: true, dot: view(state) })
    },
  }), 'dot: state route')

  ctx.effect(() => ctx.connection.fetch.register({
    path: CHAT_ROUTE,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => {
      try {
        const state = await readState()
        const chat = await readConversation(ctx, state.sessionId)
        return json({
          ok: true,
          dot: {
            name: state.name,
            paused: state.paused,
            instructions: state.instructions,
            sessionId: state.sessionId,
            automations: state.automations,
            messages: chat.messages,
            running: chat.running,
          },
        })
      } catch (error) {
        ctx.logger?.warn?.(`dot: chat failed: ${String(error)}`)
        return json({ ok: false, error: 'chat failed' }, 500)
      }
    },
  }), 'dot: chat route')

  ctx.effect(() => ctx.connection.fetch.register({
    path: CONFIG_ROUTE,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        const body = await request.json()
        const state = await readState()
        if (typeof body?.name === 'string' && body.name.trim() !== '') state.name = body.name.trim().slice(0, 40)
        if (typeof body?.instructions === 'string') state.instructions = body.instructions.slice(0, 8000)
        if (typeof body?.paused === 'boolean') state.paused = body.paused
        await syncInstructions(state)
        const saved = await saveState(state)
        return json({ ok: true, dot: view(saved) })
      } catch (error) {
        ctx.logger?.warn?.(`dot: config failed: ${String(error)}`)
        return json({ ok: false, error: 'config failed' }, 500)
      }
    },
  }), 'dot: config route')

  ctx.effect(() => ctx.connection.fetch.register({
    path: ASK_ROUTE,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        const body = await request.json()
        const state = await readState()
        if (state.paused) return json({ ok: false, error: 'paused' }, 409)
        const sessionId = await say(ctx, state, body?.text)
        return json({ ok: true, sessionId })
      } catch (error) {
        ctx.logger?.warn?.(`dot: ask failed: ${String(error)}`)
        return json({ ok: false, error: String(error?.message ?? error) }, 500)
      }
    },
  }), 'dot: ask route')

  ctx.effect(() => ctx.connection.fetch.register({
    path: OPEN_ROUTE,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async () => {
      try {
        const state = await readState()
        const sessionId = await ensureSession(ctx, state)
        return json({ ok: true, sessionId })
      } catch (error) {
        ctx.logger?.warn?.(`dot: open failed: ${String(error)}`)
        return json({ ok: false, error: String(error?.message ?? error) }, 500)
      }
    },
  }), 'dot: open route')

  ctx.effect(() => ctx.connection.fetch.register({
    path: AUTOMATION_ROUTE,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        const body = await request.json()
        const state = await readState()
        const action = body?.action
        if (action === 'add') {
          const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : ''
          const everyMinutes = Number(body?.everyMinutes)
          if (prompt === '') return json({ ok: false, error: 'prompt is required' }, 400)
          if (!Number.isFinite(everyMinutes) || everyMinutes < MIN_EVERY_MINUTES) {
            return json({ ok: false, error: 'everyMinutes is too small' }, 400)
          }
          state.automations.push({
            id: randomUUID(),
            everyMinutes: Math.round(everyMinutes),
            prompt: prompt.slice(0, 2000),
            enabled: true,
            lastRunAt: 0,
            createdAt: Date.now(),
          })
        } else if (action === 'remove') {
          state.automations = state.automations.filter((rule) => rule.id !== body?.id)
        } else if (action === 'toggle') {
          state.automations = state.automations.map((rule) =>
            rule.id === body?.id ? { ...rule, enabled: body?.enabled !== false } : rule)
        } else {
          return json({ ok: false, error: 'unknown action' }, 400)
        }
        const saved = await saveState(state)
        return json({ ok: true, dot: view(saved) })
      } catch (error) {
        ctx.logger?.warn?.(`dot: automation failed: ${String(error)}`)
        return json({ ok: false, error: 'automation failed' }, 500)
      }
    },
  }), 'dot: automation route')

  // The wake-up clock: one pass every TICK_MS, never overlapping itself.
  ctx.effect(() => {
    let busy = false
    const timer = setInterval(() => {
      if (busy) return
      busy = true
      void (async () => {
        try {
          const state = await readState()
          if (state.paused) return
          const due = dueAutomations(state, Date.now())
          if (due.length === 0) return
          for (const rule of due) {
            await say(ctx, state, rule.prompt, 'wake')
            rule.lastRunAt = Date.now()
          }
          await saveState(state)
        } catch (error) {
          ctx.logger?.warn?.(`dot: wake failed: ${String(error)}`)
        } finally {
          busy = false
        }
      })()
    }, TICK_MS)
    return () => clearInterval(timer)
  }, 'dot: clock')
}

/** Pure helpers the plugin tests exercise without a Host. */
export const _internals = { dueAutomations, view, PERSONA, DEFAULTS, note, conversationOf, textOf, MIN_EVERY_MINUTES }
