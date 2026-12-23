/**
 * Host half of `@local/dsh-advisor`.
 *
 * A second, read-only reviewer for the main model. The mechanism is one tool
 * with no parameters: when the main model calls `advisor`, the plugin reads
 * the Session's derived history, serializes it, and sends it to a separate
 * model. The reply is returned as an ordinary tool result, so the main model
 * continues its turn with the advice in hand and the user keeps the whole
 * exchange in the conversation.
 *
 * Deliberate limits, each one paid for by a failure mode it prevents:
 *
 * - read-only: the reviewer gets no tools and no working directory, so it
 *   cannot act on the workspace and cannot bypass permissions;
 * - one result: every outcome (advice, timeout, unavailable, truncation, user
 *   stop) settles into exactly one text, so a reviewer outage never strands
 *   the turn;
 * - isolated context: the transcript is sent as one auxiliary request with its
 *   own budget; it never enters the main conversation's token count beyond the
 *   returned advice;
 * - explicit route: the same model or a stronger one, chosen in config, not
 *   silently substituted.
 *
 * @module @local/dsh-advisor
 */

import { ADVISOR_PROMPT_SECTION, ADVISOR_TOOL_DESCRIPTION } from './src/prompt.js'
import { buildTranscript, transcriptBudget } from './src/transcript.js'
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  DEFAULT_TEMPERATURE,
  DEFAULT_TIMEOUT_MS,
  consultAdvisor,
  readNumber,
  resolveAdvisorRoute,
} from './src/consult.js'

/** Cordis plugin name. */
export const name = 'advisor'

/** The registry, the model service, and the prompt assembly are all required. */
export const inject = ['tools', 'llm', 'systemPrompt']

/**
 * Keep a configured number inside its supported range.
 * @param {number} value - configured value.
 * @param {number} min - lower bound.
 * @param {number} max - upper bound.
 * @returns {number} the clamped value.
 */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

/** Tool name the main model sees. */
export const TOOL_NAME = 'advisor'

/** Section order for the guidance; after the harness sections, before user context. */
const PROMPT_SECTION_ORDER = 610

/**
 * Build the `advisor` tool definition.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {object} config - plugin config.
 * @returns {object} a registry-ready tool definition.
 */
export function createAdvisorTool(ctx, config) {
  return {
    name: TOOL_NAME,
    description: ADVISOR_TOOL_DESCRIPTION,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          outcome: { type: 'string', description: 'advice, truncated, timed_out, cancelled, unavailable, empty, or overflow' },
          advice: { type: 'string', description: '顾问返回的建议，或继续工作的提示' },
          provider: { type: 'string' },
          model: { type: 'string' },
          durationMs: { type: 'integer' },
          omittedMessages: { type: 'integer' },
          totalMessages: { type: 'integer' },
        },
        required: ['outcome', 'advice'],
      },
      render: (_args, value) => [{ type: 'text', text: value?.advice ?? '' }],
      presentationMeta: (_args, value) => ({
        outcome: value?.outcome ?? 'provider_error',
        model: value?.model ?? '',
        durationMs: value?.durationMs ?? 0,
      }),
    },
    presentCall: () => ({ card: 'generic', title: '咨询顾问' }),
    presentResult: (_args, result) => {
      const meta = result?.meta !== null && typeof result?.meta === 'object' ? result.meta : {}
      const model = typeof meta.model === 'string' && meta.model !== '' ? meta.model : ''
      const seconds = Number.isFinite(meta.durationMs) ? `${Math.max(1, Math.round(meta.durationMs / 1000))} 秒` : ''
      const answered = meta.outcome === 'advice' || meta.outcome === 'truncated'
      const title = ['咨询顾问', model, answered ? seconds : '未返回建议'].filter((part) => part !== '').join(' · ')
      return { card: 'generic', title }
    },
    async execute(_args, exec) {
      const session = exec?.agent?.session
      if (session === undefined) {
        return {
          outcome: 'unavailable',
          advice: 'The advisor needs a live session. Continue with your own judgement.',
        }
      }
      const route = resolveAdvisorRoute(ctx, config)
      const maxOutputTokens = clamp(readNumber(config?.maxOutputTokens, DEFAULT_MAX_OUTPUT_TOKENS), 512, 64_000)
      const timeoutMs = clamp(readNumber(config?.timeoutMs, DEFAULT_TIMEOUT_MS), 10_000, 900_000)

      let info = null
      try {
        if (route.provider !== '' && route.model !== '') {
          info = await ctx.llm.resolveModelInfo(route.provider, route.model, exec.signal)
        }
      } catch {
        info = null
      }

      const transcript = buildTranscript(session.deriveMessages(), {
        budgetChars: transcriptBudget({
          contextWindow: info?.context?.contextWindow,
          maxOutputTokens,
          systemPrompt: ADVISOR_TOOL_DESCRIPTION,
        }),
      })

      const result = await consultAdvisor({
        ctx,
        provider: route.provider,
        model: route.model,
        transcript: transcript.text,
        info,
        sessionId: session.id,
        signal: exec.signal,
        timeoutMs,
        maxOutputTokens,
        temperature: DEFAULT_TEMPERATURE,
      })

      return {
        outcome: result.outcome,
        advice: result.text,
        provider: result.provider,
        model: result.model,
        durationMs: result.durationMs,
        omittedMessages: transcript.omittedMessages,
        totalMessages: transcript.totalMessages,
      }
    },
  }
}

/**
 * Mount the Host half: the guidance section and the tool share one lifecycle.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {object} config - resolved plugin config.
 */
export function apply(ctx, config) {
  ctx.effect(() => {
    const disposers = [
      ctx.systemPrompt.section({
        name: 'advisor:guidance',
        order: PROMPT_SECTION_ORDER,
        text: ADVISOR_PROMPT_SECTION,
      }),
      ctx.tools.register(createAdvisorTool(ctx, config)),
    ]
    return () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch {
          /* a registration that is already gone is not a problem */
        }
      }
    }
  }, 'advisor: tool and guidance')
}
