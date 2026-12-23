/**
 * One advisor consultation: resolve the reviewer model, send the transcript,
 * and turn every way the call can end into one result.
 *
 * The shape follows the same rule as any tool call: the main model always gets
 * exactly one text back. A failure is not thrown into the agent loop; it is
 * reported as a sentence the model can act on ("Continue with your own
 * judgement"), because losing a turn to a reviewer outage is worse than
 * continuing without the review.
 *
 * The call is read-only and bounded:
 * - no tools are declared, so the reviewer cannot act;
 * - `timeoutMs` aborts the request through its own signal;
 * - a user stop or steer aborts through the caller's `exec.signal`.
 *
 * @module @local/dsh-advisor/consult
 */

import { ADVISOR_FAILURE_TEXT, ADVISOR_TRUNCATED_NOTE, advisorSystemPrompt } from './prompt.js'

/** Default time limit for one consultation. */
export const DEFAULT_TIMEOUT_MS = 300_000

/** Default output cap; a review is short, but reasoning tokens count here too. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 8000

/** Default sampling temperature. */
export const DEFAULT_TEMPERATURE = 0.2

/**
 * Read one config field, accepting either a plain value or a schemastery ref.
 * @param {unknown} value - raw field value.
 * @param {string} fallback - value to use when unset.
 * @returns {string} the effective string.
 */
export function readString(value, fallback = '') {
  if (typeof value === 'string') return value
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
    const inner = value.get()
    return typeof inner === 'string' ? inner : fallback
  }
  return fallback
}

/**
 * Read one numeric config field.
 * @param {unknown} value - raw field value.
 * @param {number} fallback - value to use when unset or invalid.
 * @returns {number} the effective number.
 */
export function readNumber(value, fallback) {
  const raw = value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback
}

/**
 * Pick the reviewer route: explicit config first, the session default second.
 * @param {object} ctx - Host context.
 * @param {object} config - plugin config.
 * @returns {{ provider: string, model: string }} the route.
 */
export function resolveAdvisorRoute(ctx, config) {
  const configuredProvider = readString(config?.provider, '')
  const configuredModel = readString(config?.model, '')
  if (configuredProvider !== '' && configuredModel !== '') {
    return { provider: configuredProvider, model: configuredModel }
  }
  const selection = ctx?.agentDefaultModel?.currentSelection?.()
  if (selection !== null && typeof selection === 'object' && typeof selection.provider === 'string' && typeof selection.model === 'string') {
    return { provider: selection.provider, model: selection.model }
  }
  return { provider: configuredProvider, model: configuredModel }
}

/**
 * Combine the caller signal with the consultation's own deadline.
 * @param {AbortSignal | undefined} caller - the tool call's cancellation.
 * @param {number} timeoutMs - time limit.
 * @returns {{ signal: AbortSignal, cancel: () => void, timedOut: () => boolean }} the combined signal.
 */
export function withDeadline(caller, timeoutMs) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    const reason = new Error('The advisor call reached its time limit.')
    reason.name = 'AdvisorCallTimeout'
    controller.abort(reason)
  }, timeoutMs)
  const signal = caller === undefined ? controller.signal : AbortSignal.any([caller, controller.signal])
  return {
    signal,
    timedOut: () => timedOut,
    cancel: () => clearTimeout(timer),
  }
}

/**
 * Whether an error is the provider rejecting an over-long request.
 * @param {unknown} error - the thrown error.
 * @returns {boolean} true for a context-window rejection.
 */
export function overflowed(error) {
  const message = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase()
  return /context (window|length)|too many tokens|maximum context|input is too long|prompt is too long|reduce the length/u.test(message)
}

/**
 * The main model's text for a provider failure. The raw reason is appended
 * only when it is short enough to be useful, matching the reviewer's own
 * "continue with your own judgement" framing.
 * @param {unknown} error - the failure.
 * @returns {string} one sentence.
 */
export function providerText(error) {
  const reason = error === undefined ? '' : shortReason(error)
  return reason === ''
    ? ADVISOR_FAILURE_TEXT.provider_error
    : `The advisor returned no advice (${reason}). Continue with your own judgement.`
}

/** First line of an error, cut to a length that fits a tool result. */
export function shortReason(error) {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const firstLine = message.split(/\r?\n/u).map((line) => line.trim()).find((line) => line !== '') ?? ''
  if (firstLine === '') return 'the request failed'
  return firstLine.length > 200 ? `${firstLine.slice(0, 199)}…` : firstLine
}

/** Text for a model route that cannot be resolved, keeping the adapter's own reason. */
function modelUnavailableText(provider, model, error) {
  return `The advisor model ${provider}/${model} is currently unavailable (${shortReason(error)}). Continue with your own judgement.`
}

/** Whether a session id is present enough to forward to provider routing headers. */
function hasSessionId(sessionId) {
  return sessionId !== undefined && sessionId !== null && sessionId !== ''
}

/**
 * Run one consultation.
 *
 * @param {object} input - the consultation input.
 * @param {import('@deepseek-ai/cordis').Context} input.ctx - Host context with `llm`.
 * @param {string} input.provider - reviewer provider id.
 * @param {string} input.model - reviewer model id.
 * @param {string} input.transcript - the serialized conversation.
 * @param {object} [input.info] - pre-resolved model info, to avoid a second lookup.
 * @param {boolean} [input.seesImages] - whether result images reach the reviewer.
 * @param {string} [input.sessionId] - session id forwarded to the provider so per-session routing headers are set.
 * @param {AbortSignal} [input.signal] - tool-call cancellation.
 * @param {number} [input.timeoutMs] - time limit.
 * @param {number} [input.maxOutputTokens] - output cap.
 * @param {number} [input.temperature] - sampling temperature.
 * @returns {Promise<{ outcome: string, text: string, provider: string, model: string, durationMs: number, usage?: object }>} one settled consultation.
 */
export async function consultAdvisor(input) {
  const startedAt = Date.now()
  const { ctx, provider, model, transcript } = input
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxOutputTokens = input.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS
  const temperature = input.temperature ?? DEFAULT_TEMPERATURE
  const deadline = withDeadline(input.signal, timeoutMs)

  const settle = (outcome, text, extra = {}) => ({
    outcome,
    text,
    provider,
    model,
    durationMs: Date.now() - startedAt,
    ...extra,
  })

  try {
    if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') {
      return settle('model_unavailable', ADVISOR_FAILURE_TEXT.model_unavailable)
    }
    let info
    try {
      info = input.info ?? await ctx.llm.resolveModelInfo(provider, model, deadline.signal)
    } catch (error) {
      if (deadline.timedOut()) return settle('timed_out', ADVISOR_FAILURE_TEXT.timed_out)
      if (deadline.signal.aborted) return settle('cancelled', ADVISOR_FAILURE_TEXT.cancelled)
      return settle('model_unavailable', modelUnavailableText(provider, model, error), { reason: shortReason(error) })
    }
    const system = advisorSystemPrompt({ seesImages: false })
    const parts = []
    let finish = null
    const stream = ctx.llm.stream({
      provider,
      model,
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: transcript }] }],
      maxTokens: maxOutputTokens,
      temperature,
      ...(hasSessionId(input.sessionId) ? { sessionId: input.sessionId } : {}),
      signal: deadline.signal,
    })
    for await (const chunk of stream) {
      if (chunk === null || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') parts.push(chunk.text)
      if (chunk.type === 'finish') finish = chunk.reason ?? null
    }
    if (deadline.signal.aborted) {
      return deadline.timedOut()
        ? settle('timed_out', ADVISOR_FAILURE_TEXT.timed_out)
        : settle('cancelled', ADVISOR_FAILURE_TEXT.cancelled)
    }
    const advice = parts.join('').trim()
    const kind = finish?.kind ?? 'stop'
    if (kind === 'error') {
      return settle('provider_error', providerText(finish?.failure?.message))
    }
    if (kind === 'aborted') {
      return deadline.timedOut()
        ? settle('timed_out', ADVISOR_FAILURE_TEXT.timed_out)
        : settle('cancelled', ADVISOR_FAILURE_TEXT.cancelled)
    }
    if (advice === '') {
      return settle('provider_error', ADVISOR_FAILURE_TEXT.provider_error)
    }
    if (kind === 'max-tokens') {
      return settle('truncated', `${advice}${ADVISOR_TRUNCATED_NOTE}`, { modelInfo: info })
    }
    return settle('advice', advice, { modelInfo: info })
  } catch (error) {
    if (deadline.timedOut()) return settle('timed_out', ADVISOR_FAILURE_TEXT.timed_out)
    if (deadline.signal.aborted) return settle('cancelled', ADVISOR_FAILURE_TEXT.cancelled)
    const over = overflowed(error)
    return settle(over ? 'context_overflow' : 'provider_error',
      over ? ADVISOR_FAILURE_TEXT.context_overflow : providerText(error), { reason: shortReason(error) })
  } finally {
    deadline.cancel()
  }
}
