/**
 * Host half of `@local/dsh-plan-quota` (套餐额度).
 *
 * Resolves `OPENCODE_GO_API_KEY` and `KIMI_API_KEY` exclusively in the Host
 * process via `ctx.credentials` and exposes two read-only routes:
 *
 *   GET /plugins/plan-quota/go    -> https://opencode.ai/zen/go/v1/usage
 *   GET /plugins/plan-quota/kimi  -> https://api.kimi.com/coding/v1/usages
 *
 * Responses are projected onto whitelisted fields only: per-window used and
 * remaining percentages and reset timestamps, plus the Kimi booster wallet's
 * balance/total cents and active flag. Account identifiers, wallet IDs and
 * upstream error bodies never reach the browser or the logs.
 *
 * @module @local/dsh-plan-quota
 */

export const name = 'plan-quota'
export const inject = ['credentials', 'webServer']

export const GO_USAGE_PATH = '/plugins/plan-quota/go'
export const KIMI_USAGE_PATH = '/plugins/plan-quota/kimi'

const GO_USAGE_URL = 'https://opencode.ai/zen/go/v1/usage'
const KIMI_USAGE_URL = 'https://api.kimi.com/coding/v1/usages'

const CREDENTIAL_REFS = {
  go: 'OPENCODE_GO_API_KEY',
  kimi: 'KIMI_API_KEY',
}

const CACHE_MS = 30_000
const TIMEOUT_MS = 12_000
const WEEKLY_STALE_GRACE_MS = 60_000
/** Fixed-point units per cent used by Kimi's booster wallet (`amount` / `amountLeft`). */
const FIXED_POINT_CENTS = 1_000_000

function isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function finiteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function round4(value) {
  return Math.round(value * 10_000) / 10_000
}

function cleanIso(value) {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Project a Go-style window `{ percent, resetsAt }` (`percent` = used %).
 */
export function projectGoWindow(key, raw) {
  const entry = isObj(raw) ? raw : {}
  const pct = finiteNumber(entry.percent)
  const usedPercent = pct === null ? null : round4(clamp(pct, 0, 100))
  return {
    key,
    usedPercent,
    remainingPercent: usedPercent === null ? null : round4(clamp(100 - usedPercent, 0, 100)),
    resetsAt: cleanIso(entry.resetsAt),
  }
}

/**
 * Project a Kimi `usages.*` entry `{ used_ratio, reset_time }`.
 * Returns null when `used_ratio` is missing or not a finite number.
 */
export function projectRatioWindow(key, raw) {
  if (!isObj(raw)) return null
  const ratio = finiteNumber(raw.used_ratio)
  if (ratio === null) return null
  const usedPercent = round4(clamp(ratio, 0, 1) * 100)
  return {
    key,
    usedPercent,
    remainingPercent: round4(clamp(100 - usedPercent, 0, 100)),
    resetsAt: cleanIso(raw.reset_time),
  }
}

/** Project Kimi's legacy count detail `{ limit, used, resetTime }` into a window. */
function fromCountDetail(key, raw) {
  if (!isObj(raw)) return null
  const limit = finiteNumber(raw.limit)
  const used = finiteNumber(raw.used)
  if (limit === null || limit <= 0 || used === null) return null
  const usedPercent = round4(clamp(used / limit, 0, 1) * 100)
  return {
    key,
    usedPercent,
    remainingPercent: round4(clamp(100 - usedPercent, 0, 100)),
    resetsAt: cleanIso(raw.resetTime),
  }
}

/**
 * Project the booster wallet onto 4 whitelisted fields. Never copies IDs.
 * `amount` / `amountLeft` are fixed-point where 1_000_000 = 1 cent.
 */
export function projectBoosterWallet(raw) {
  if (!isObj(raw) || !isObj(raw.balance)) return null
  const balance = raw.balance
  if (balance.type !== undefined && balance.type !== 'BOOSTER') return null

  const amount = finiteNumber(balance.amount)
  const amountLeft = finiteNumber(balance.amountLeft)
  const combinedLeft = isObj(raw.combinedMoneyLeft) ? finiteNumber(raw.combinedMoneyLeft.priceInCents) : null
  const combinedTotal = isObj(raw.combinedMoneyTotal) ? finiteNumber(raw.combinedMoneyTotal.priceInCents) : null

  const totalCents = amount !== null ? Math.round(amount / FIXED_POINT_CENTS) : Math.round(combinedTotal ?? 0)
  const balanceCents = amountLeft !== null ? Math.round(amountLeft / FIXED_POINT_CENTS) : Math.round(combinedLeft ?? 0)

  const leftCurrency = isObj(raw.combinedMoneyLeft) && typeof raw.combinedMoneyLeft.currency === 'string'
    ? raw.combinedMoneyLeft.currency
    : ''
  const limitCurrency = isObj(raw.monthlyChargeLimit) && typeof raw.monthlyChargeLimit.currency === 'string'
    ? raw.monthlyChargeLimit.currency
    : ''
  const ownCurrency = typeof raw.currency === 'string' ? raw.currency : ''
  const currency = leftCurrency || limitCurrency || ownCurrency || 'CNY'

  return {
    active: raw.status === 'STATUS_ACTIVE',
    balanceCents,
    totalCents,
    currency,
  }
}

/** Project the OpenCode Go usage payload. */
export function projectGoUsage(payload, now = Date.now()) {
  if (!isObj(payload) || !isObj(payload.usage)) {
    throw new Error('opencode-go usage response is missing "usage"')
  }
  const usage = payload.usage
  return {
    ok: true,
    provider: 'go',
    fetchedAt: now,
    windows: {
      rolling: projectGoWindow('rolling', usage.rolling),
      weekly: projectGoWindow('weekly', usage.weekly),
      monthly: projectGoWindow('monthly', usage.monthly),
    },
  }
}

/**
 * Project Kimi `/coding/v1/usages` onto whitelisted windows and extraUsage.
 *
 * - `limit_5h` -> rolling (falls back to `limits[]` 300-minute detail)
 * - `limit_7d` -> weekly (falls back to top-level `usage` counts; omitted when
 *   `reset_time` is older than `now - 60s`, which guards against frozen legacy
 *   weekly buckets on newer plans)
 * - `limit_month_total` -> monthly shared pool; `limit_month_code` is only the
 *   Code-consumed share of that same pool, never a separate monthly limit
 * - `limit_month_code` alone -> `monthly` with `codeOnly: true` (no breakdown)
 */
export function projectKimiUsage(payload, now = Date.now()) {
  const data = isObj(payload) ? payload : {}
  const usages = isObj(data.usages) ? data.usages : {}
  const windows = {}

  let rolling = projectRatioWindow('rolling', usages.limit_5h)
  if (rolling === null && Array.isArray(data.limits)) {
    const fiveHour = data.limits.find(
      (entry) =>
        isObj(entry) &&
        isObj(entry.window) &&
        finiteNumber(entry.window.duration) === 300 &&
        entry.window.timeUnit === 'TIME_UNIT_MINUTE',
    )
    if (fiveHour !== undefined) rolling = fromCountDetail('rolling', fiveHour.detail)
  }
  if (rolling !== null) windows.rolling = rolling

  let weekly = projectRatioWindow('weekly', usages.limit_7d)
  if (weekly === null && isObj(data.usage)) weekly = fromCountDetail('weekly', data.usage)
  if (weekly !== null && weekly.resetsAt !== null) {
    const resetMs = Date.parse(weekly.resetsAt)
    if (Number.isFinite(resetMs) && resetMs < now - WEEKLY_STALE_GRACE_MS) weekly = null
  }
  if (weekly !== null) windows.weekly = weekly

  let monthly = projectRatioWindow('monthly', usages.limit_month_total)
  if (monthly !== null) {
    const totalRatioRaw = finiteNumber(usages.limit_month_total.used_ratio)
    const codeRatioRaw = isObj(usages.limit_month_code)
      ? finiteNumber(usages.limit_month_code.used_ratio)
      : null
    if (totalRatioRaw !== null && codeRatioRaw !== null) {
      const codeRatio = clamp(codeRatioRaw, 0, 1)
      const totalRatio = clamp(totalRatioRaw, 0, 1)
      const otherRatio = Math.round(clamp(totalRatio - codeRatio, 0, 1) * 1e6) / 1e6
      monthly.codeSharePercent = Math.round(codeRatio * 1e6) / 1e4
      monthly.otherSharePercent = Math.round(otherRatio * 1e6) / 1e4
    }
  } else {
    const codeOnly = projectRatioWindow('monthly', usages.limit_month_code)
    if (codeOnly !== null) {
      codeOnly.codeOnly = true
      monthly = codeOnly
    }
  }
  if (monthly !== null) windows.monthly = monthly

  if (windows.rolling === undefined && windows.weekly === undefined && windows.monthly === undefined) {
    throw new Error('kimi usage response has no usable windows')
  }

  return {
    ok: true,
    provider: 'kimi',
    fetchedAt: now,
    windows,
    extraUsage: projectBoosterWallet(data.booster_wallet !== undefined ? data.booster_wallet : data.boosterWallet),
  }
}

async function fetchUsage(plan, apiKey) {
  const url = plan === 'kimi' ? KIMI_USAGE_URL : GO_USAGE_URL
  const response = await fetch(url, {
    method: 'GET',
    headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: 'no-store',
  })
  if (!response.ok) {
    // Drain so the socket can be reused, but never include upstream text in errors.
    await response.text().catch(() => '')
    throw new Error(`${plan} usage API returned HTTP ${response.status}`)
  }
  const text = await response.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${plan} usage API returned invalid JSON`)
  }
}

async function collectUsage(ctx, plan) {
  const ref = CREDENTIAL_REFS[plan]
  const resolved = await ctx.credentials.resolve(ref)
  const value = resolved === undefined || resolved === null ? undefined : resolved.value
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('credential is not configured')
  }
  const payload = await fetchUsage(plan, value)
  return plan === 'kimi' ? projectKimiUsage(payload) : projectGoUsage(payload)
}

export function apply(ctx) {
  const states = {
    go: { at: 0, value: null, inflight: null },
    kimi: { at: 0, value: null, inflight: null },
  }

  const snapshot = (plan) => {
    const state = states[plan]
    if (state.value !== null && Date.now() - state.at < CACHE_MS) return Promise.resolve(state.value)
    if (state.inflight !== null) return state.inflight
    state.inflight = collectUsage(ctx, plan)
      .then((value) => {
        state.at = Date.now()
        state.value = value
        return value
      })
      .finally(() => {
        state.inflight = null
      })
    return state.inflight
  }

  const makeHandler = (plan) => async (req, res) => {
    const method = req.method === undefined ? 'GET' : req.method
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, {
        allow: 'GET, HEAD',
        'content-type': 'application/json; charset=utf-8',
      })
      res.end(JSON.stringify({ ok: false, provider: plan, error: 'method not allowed' }))
      return
    }
    try {
      const body = JSON.stringify(await snapshot(plan))
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      res.end(method === 'HEAD' ? undefined : body)
    } catch (error) {
      ctx.logger.warn(`plan-quota: ${plan} usage query failed: ${messageOf(error)}`)
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, provider: plan, error: 'usage query failed' }))
    }
  }

  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: GO_USAGE_PATH, handler: makeHandler('go') }),
    'plan-quota: Go usage route',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: KIMI_USAGE_PATH, handler: makeHandler('kimi') }),
    'plan-quota: Kimi usage route',
  )
}
