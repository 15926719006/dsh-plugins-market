/**
 * Tests for @local/dsh-plan-quota.
 *
 * Run with `node --test test/plugin.test.mjs` (or bare `node --test`).
 */
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  apply as applyHost,
  projectBoosterWallet,
  projectGoUsage,
  projectGoWindow,
  projectKimiUsage,
  projectRatioWindow,
  GO_USAGE_PATH,
  KIMI_USAGE_PATH,
} from '../index.js'

const PACKAGE_DIR = dirname(dirname(fileURLToPath(import.meta.url)))

const KIMI_BODY = {
  usage: {
    limit: '100',
    used: '5',
    remaining: '95',
    resetTime: '2026-12-30T00:17:35.965159Z',
  },
  limits: [
    {
      window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' },
      detail: {
        limit: '100',
        used: '1',
        remaining: '99',
        resetTime: '2026-12-23T09:17:35.965159Z',
      },
    },
  ],
  booster_wallet: {
    id: '19fb78b0-b6b2-8ecf-8000-0000857cfcba',
    userId: 'cnt9tpcudu6f8a9ef3bg',
    balance: {
      id: '19fb78b0-b6a2-8667-8000-0000393f6fd9',
      feature: 'FEATURE_OMNI',
      type: 'BOOSTER',
      amount: '20000000000',
      amountLeft: '4421009900',
      unit: 'UNIT_CURRENCY',
      userId: 'cnt9tpcudu6f8a9ef3bg',
      walletId: '19fb78b0-b6b2-8ecf-8000-0000857cfcba',
      subscriptionId: '00000000-0000-0000-0000-000000000000',
    },
    status: 'STATUS_ACTIVE',
    currency: 'CNY',
    monthlyChargeLimit: { currency: 'CNY', priceInCents: '10000' },
    monthlyUsed: { currency: 'CNY', priceInCents: '0' },
    combinedMoneyLeft: { currency: 'CNY', priceInCents: '4421' },
    combinedMoneyTotal: { currency: 'CNY', priceInCents: '20000' },
  },
  usages: {
    limit_5h: { used_ratio: 0.0116, reset_time: '2026-12-23T09:17:35Z' },
    limit_7d: { used_ratio: 0.0493, reset_time: '2026-12-30T00:17:35Z' },
    limit_month_total: { used_ratio: 0.8256, reset_time: '2026-12-26T00:17:35Z' },
    limit_month_code: { used_ratio: 0.0827, reset_time: '2026-12-26T00:17:35Z' },
  },
}

const GO_BODY = {
  usage: {
    rolling: { status: 'ok', percent: 2, resetsAt: '2026-12-23T10:14:00.000Z' },
    weekly: { status: 'ok', percent: 12, resetsAt: '2026-12-28T00:00:00.000Z' },
    monthly: { status: 'ok', percent: 15, resetsAt: '2027-01-22T00:00:00.000Z' },
  },
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

/** Host context double whose credentials resolve from `credentialsByRef`. */
function makeHostContext(credentialsByRef = { OPENCODE_GO_API_KEY: 'oc_sk_test', KIMI_API_KEY: 'sk-kimi-test' }) {
  const routes = []
  const warnings = []
  const resolvedRefs = []
  const ctx = {
    credentials: {
      resolve: async (ref) => {
        resolvedRefs.push(ref)
        const value = credentialsByRef[ref]
        return typeof value === 'string' ? { value, source: 'test' } : undefined
      },
    },
    logger: { warn: (msg) => warnings.push(String(msg)) },
    effect: (factory) => factory(),
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
  }
  return { ctx, routes, warnings, resolvedRefs }
}

async function callRoute(route, method = 'GET') {
  const written = { status: 0, headers: undefined, body: undefined }
  await route.handler(
    { method },
    {
      writeHead(status, headers) {
        written.status = status
        written.headers = headers
      },
      end(body) {
        written.body = body
      },
    },
  )
  return written
}

function routeByPath(routes, path) {
  const found = routes.find((r) => r.path === path)
  assert.ok(found, `route ${path} must be registered`)
  return found
}

test('projectRatioWindow projects 0..1 ratios into 0..100 percentages and clamps noise', () => {
  assert.deepEqual(projectRatioWindow('monthly', { used_ratio: 0.8256, reset_time: '2026-12-26T00:17:35Z' }), {
    key: 'monthly',
    usedPercent: 82.56,
    remainingPercent: 17.44,
    resetsAt: '2026-12-26T00:17:35Z',
  })
  assert.deepEqual(projectRatioWindow('rolling', { used_ratio: '0.5' }), {
    key: 'rolling',
    usedPercent: 50,
    remainingPercent: 50,
    resetsAt: null,
  })
  assert.equal(projectRatioWindow('rolling', { used_ratio: 'abc' }), null)
  assert.equal(projectRatioWindow('rolling', null), null)
  assert.equal(projectRatioWindow('rolling', {}), null)
  assert.deepEqual(projectRatioWindow('rolling', { used_ratio: 2 }), {
    key: 'rolling',
    usedPercent: 100,
    remainingPercent: 0,
    resetsAt: null,
  })
  assert.deepEqual(projectRatioWindow('rolling', { used_ratio: -0.5 }), {
    key: 'rolling',
    usedPercent: 0,
    remainingPercent: 100,
    resetsAt: null,
  })
})

test('projectGoWindow clamps percentages and tolerates missing window objects', () => {
  assert.deepEqual(projectGoWindow('rolling', { status: 'ok', percent: 130, resetsAt: '2026-12-23T10:00:00Z' }), {
    key: 'rolling',
    usedPercent: 100,
    remainingPercent: 0,
    resetsAt: '2026-12-23T10:00:00Z',
  })
  assert.deepEqual(projectGoWindow('weekly', { percent: -5 }), {
    key: 'weekly',
    usedPercent: 0,
    remainingPercent: 100,
    resetsAt: null,
  })
  assert.deepEqual(projectGoWindow('monthly', null), {
    key: 'monthly',
    usedPercent: null,
    remainingPercent: null,
    resetsAt: null,
  })
})

test('Kimi 永不输出周额度窗口（忽略 limit_7d 与顶层 usage），Go 保留每周窗口', () => {
  const now = Date.parse('2026-12-23T05:00:00Z')

  const frozen = clone(KIMI_BODY)
  frozen.usages.limit_7d = { used_ratio: 0.02, reset_time: '2026-12-10T00:00:00Z' }
  assert.deepEqual(Object.keys(projectKimiUsage(frozen, now).windows).sort(), ['monthly', 'rolling'])

  const fresh = clone(KIMI_BODY)
  fresh.usages.limit_7d = { used_ratio: 0.0493, reset_time: '2026-12-30T00:17:35Z' }
  assert.equal(projectKimiUsage(fresh, now).windows.weekly, undefined)
  assert.ok(!('weekly' in projectKimiUsage(fresh, now).windows))

  const legacyFresh = {
    usage: { limit: '100', used: '5', resetTime: '2026-12-30T00:17:35Z' },
    usages: { limit_5h: KIMI_BODY.usages.limit_5h, limit_month_total: KIMI_BODY.usages.limit_month_total },
  }
  assert.equal(projectKimiUsage(legacyFresh, now).windows.weekly, undefined)

  // Payload carrying ONLY a weekly-looking bucket is NOT enough to build a Kimi snapshot.
  assert.throws(() => projectKimiUsage({ usage: { limit: '100', used: '5', resetTime: '2026-12-30T00:17:35Z' }, usages: {} }, now), /no usable windows/u)

  const go = projectGoUsage(GO_BODY, now)
  assert.equal(go.windows.weekly.remainingPercent, 88, 'OpenCode Go keeps its weekly window')
})

test('Kimi 不编造缺失的拆分与窗口，仅 monthCode 时标 codeOnly', () => {
  const body = clone(KIMI_BODY)
  delete body.usages.limit_7d
  delete body.usage
  delete body.usages.limit_month_code
  const onlyTotal = projectKimiUsage(body).windows
  assert.equal(onlyTotal.weekly, undefined)
  assert.ok(onlyTotal.monthly)
  assert.equal(onlyTotal.monthly.codeSharePercent, undefined)
  assert.equal(onlyTotal.monthly.otherSharePercent, undefined)

  const withCode = clone(body)
  withCode.usages.limit_month_code = { used_ratio: 0.0827 }
  const monthly = projectKimiUsage(withCode).windows.monthly
  assert.equal(monthly.codeSharePercent, 8.27)
  assert.equal(monthly.otherSharePercent, 74.29)

  const codeOnlyBody = clone(body)
  delete codeOnlyBody.usages.limit_month_total
  codeOnlyBody.usages.limit_month_code = { used_ratio: 0.2 }
  const codeOnly = projectKimiUsage(codeOnlyBody).windows.monthly
  assert.equal(codeOnly.codeOnly, true)
  assert.equal(codeOnly.usedPercent, 20)
  assert.equal(codeOnly.codeSharePercent, undefined)
})

test('Kimi rolling 缺少 limit_5h 时从 limits 300 分钟窗兜底', () => {
  const body = clone(KIMI_BODY)
  delete body.usages.limit_5h
  body.limits[0].detail.used = '25'
  body.limits[0].detail.remaining = '75'
  body.limits[0].detail.resetTime = '2026-12-23T09:20:00Z'
  const rolling = projectKimiUsage(body).windows.rolling
  assert.deepEqual(rolling, {
    key: 'rolling',
    usedPercent: 25,
    remainingPercent: 75,
    resetsAt: '2026-12-23T09:20:00Z',
  })
})

test('加油包投影剥离所有 ID 字段并正确换算固定点分', () => {
  const extra = projectBoosterWallet(KIMI_BODY.booster_wallet)
  assert.deepEqual(extra, { active: true, balanceCents: 4421, totalCents: 20000, currency: 'CNY' })
  assert.deepEqual(Object.keys(extra).sort(), ['active', 'balanceCents', 'currency', 'totalCents'])
  assert.ok(!JSON.stringify(extra).includes('cnt9tpcudu6f8a9ef3bg'))
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/iu.test(JSON.stringify(extra)))

  const noWallet = clone(KIMI_BODY)
  delete noWallet.booster_wallet
  assert.equal(projectKimiUsage(noWallet).extraUsage, null)
  assert.equal(projectBoosterWallet(null), null)

  const noAmountLeft = clone(KIMI_BODY.booster_wallet)
  noAmountLeft.balance.amountLeft = 'not-a-number'
  assert.equal(projectBoosterWallet(noAmountLeft).balanceCents, 4421)
})

test('projectKimiUsage 与 projectGoUsage 在全空响应时抛错', () => {
  assert.throws(() => projectKimiUsage({}), /no usable windows/u)
  assert.throws(() => projectKimiUsage({ usages: {} }), /no usable windows/u)
  assert.throws(() => projectGoUsage({}), /usage/u)
  const go = projectGoUsage(GO_BODY, 123456)
  assert.equal(go.ok, true)
  assert.equal(go.provider, 'go')
  assert.equal(go.fetchedAt, 123456)
  assert.equal(go.windows.weekly.remainingPercent, 88)
})

test('Host 路由请求正确的上游 URL 与 Bearer 头并返回投影结果', async (t) => {
  const { ctx, routes, resolvedRefs } = makeHostContext()
  applyHost(ctx)
  assert.equal(routes.length, 2)

  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, authorization: init?.headers?.authorization })
    const body = String(url).includes('kimi.com') ? KIMI_BODY : GO_BODY
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  })

  const kimiWritten = await callRoute(routeByPath(routes, KIMI_USAGE_PATH))
  assert.equal(kimiWritten.status, 200)
  assert.equal(kimiWritten.headers['cache-control'], 'no-store')
  const kimiPayload = JSON.parse(kimiWritten.body)
  assert.equal(kimiPayload.ok, true)
  assert.equal(kimiPayload.provider, 'kimi')
  assert.equal(kimiPayload.windows.monthly.remainingPercent, 17.44)
  assert.equal(kimiPayload.windows.weekly, undefined, 'Kimi route never exposes weekly window even if upstream sends limit_7d')
  assert.equal(kimiPayload.extraUsage.balanceCents, 4421)
  assert.ok(!kimiWritten.body.includes('cnt9tpcudu6f8a9ef3bg'))

  const goWritten = await callRoute(routeByPath(routes, GO_USAGE_PATH))
  assert.equal(goWritten.status, 200)
  const goPayload = JSON.parse(goWritten.body)
  assert.equal(goPayload.provider, 'go')
  assert.equal(goPayload.windows.rolling.remainingPercent, 98)

  assert.deepEqual(calls.map((c) => c.url), [
    'https://api.kimi.com/coding/v1/usages',
    'https://opencode.ai/zen/go/v1/usage',
  ])
  assert.deepEqual(calls.map((c) => c.authorization), ['Bearer sk-kimi-test', 'Bearer oc_sk_test'])
  assert.deepEqual(resolvedRefs, ['KIMI_API_KEY', 'OPENCODE_GO_API_KEY'])
})

test('Host 路由只接受 GET 与 HEAD', async (t) => {
  const { ctx, routes } = makeHostContext()
  applyHost(ctx)
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(KIMI_BODY), { status: 200 }))

  for (const path of [KIMI_USAGE_PATH, GO_USAGE_PATH]) {
    const route = routeByPath(routes, path)
    const post = await callRoute(route, 'POST')
    assert.equal(post.status, 405)
    assert.equal(post.headers.allow, 'GET, HEAD')
    assert.equal(JSON.parse(post.body).ok, false)

    const head = await callRoute(route, 'HEAD')
    assert.equal(head.status, 200)
    assert.equal(head.body, undefined)
  }
})

test('路由失败响应与日志都不泄露上游正文或 key', async (t) => {
  const { ctx, routes, warnings } = makeHostContext({ KIMI_API_KEY: 'sk-kimi-secret-key' })
  applyHost(ctx)
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('{"userId":"secret-uuid","msg":"AuthError"}', { status: 401 }),
  )

  const written = await callRoute(routeByPath(routes, KIMI_USAGE_PATH))
  assert.equal(written.status, 502)
  assert.deepEqual(JSON.parse(written.body), { ok: false, provider: 'kimi', error: 'usage query failed' })
  assert.ok(!written.body.includes('AuthError'))
  assert.ok(!written.body.includes('secret'))
  assert.ok(!written.body.includes('KIMI_API_KEY'))

  const logs = warnings.join('\n')
  assert.ok(!logs.includes('AuthError'), 'logs must not contain upstream body')
  assert.ok(!logs.includes('sk-kimi-secret-key'), 'logs must not contain API key')
  assert.ok(warnings.length > 0, 'failure is logged host-side')
})

test('缺少凭证时路由返回固定 502 且不发起上游请求', async (t) => {
  const { ctx, routes } = makeHostContext({})
  applyHost(ctx)
  let fetchCount = 0
  t.mock.method(globalThis, 'fetch', async () => {
    fetchCount += 1
    return new Response('{}', { status: 200 })
  })

  const written = await callRoute(routeByPath(routes, KIMI_USAGE_PATH))
  assert.equal(written.status, 502)
  assert.equal(fetchCount, 0)
  assert.ok(!written.body.includes('KIMI_API_KEY'))
})

test('全空响应返回 502', async (t) => {
  for (const badBody of ['{}', '{"usages":{}}']) {
    const { ctx, routes } = makeHostContext()
    applyHost(ctx)
    t.mock.method(globalThis, 'fetch', async () => new Response(badBody, { status: 200 }))
    const written = await callRoute(routeByPath(routes, KIMI_USAGE_PATH))
    assert.equal(written.status, 502, `body ${badBody} must produce 502`)
  }
  const { ctx, routes } = makeHostContext()
  applyHost(ctx)
  t.mock.method(globalThis, 'fetch', async () => new Response('{"usage":null}', { status: 200 }))
  assert.equal((await callRoute(routeByPath(routes, GO_USAGE_PATH))).status, 502)
})

test('两源缓存与并发互不影响、失败不缓存', async (t) => {
  const { ctx, routes } = makeHostContext()
  applyHost(ctx)
  const kimiRoute = routeByPath(routes, KIMI_USAGE_PATH)
  const goRoute = routeByPath(routes, GO_USAGE_PATH)

  let kimiCalls = 0
  let goCalls = 0
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('kimi.com')) {
      kimiCalls += 1
      await gate
      return new Response(JSON.stringify(KIMI_BODY), { status: 200 })
    }
    goCalls += 1
    return new Response(JSON.stringify(GO_BODY), { status: 200 })
  })

  const first = callRoute(kimiRoute)
  const second = callRoute(kimiRoute)
  release()
  const [a, b] = await Promise.all([first, second])
  assert.equal(a.status, 200)
  assert.equal(b.status, 200)
  assert.equal(kimiCalls, 1, 'cold-cache burst issues one upstream request')

  await callRoute(kimiRoute)
  assert.equal(kimiCalls, 1, 'cached answer is reused within 30s')

  assert.equal((await callRoute(goRoute)).status, 200)
  assert.equal(goCalls, 1, 'Go has its own cache entry')

  // Fresh context with cold cache: a failed fetch is not cached.
  const fresh = makeHostContext()
  applyHost(fresh.ctx)
  let failCalls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    failCalls += 1
    if (failCalls === 1) return new Response('boom', { status: 500 })
    return new Response(JSON.stringify(KIMI_BODY), { status: 200 })
  })
  assert.equal((await callRoute(routeByPath(fresh.routes, KIMI_USAGE_PATH))).status, 502)
  assert.equal((await callRoute(routeByPath(fresh.routes, KIMI_USAGE_PATH))).status, 200)
  assert.equal(failCalls, 2, 'failure is retried immediately')
})

test('包清单符合市场与本机规格', async () => {
  const manifest = JSON.parse(await readFile(join(PACKAGE_DIR, 'package.json'), 'utf8'))
  assert.equal(manifest.name, '@local/dsh-plan-quota')
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/u)
  assert.equal(manifest.private, true)
  assert.equal(manifest.engines?.dsh, '^0.3.0-rc.4 || ^0.4.0-alpha.1', 'engines.dsh must accept both DSH 0.3.x and 0.4.x including prereleases')
  assert.equal(manifest.scripts, undefined)
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(manifest.exports['./client'], './client.js')
  assert.equal(manifest.exports['./icon'], './icon.svg')
  for (const entry of [
    'index.js',
    'client.js',
    'cordis.patch.yml',
    'icon.svg',
    'README.md',
    'docs/*.png',
    'locale/*.json',
    'test/plugin.test.mjs',
  ]) {
    assert.ok(manifest.files.includes(entry), `files must include ${entry}`)
  }
  const patch = await readFile(join(PACKAGE_DIR, 'cordis.patch.yml'), 'utf8')
  assert.ok(patch.includes('id: plan-quota'))
  assert.ok(patch.includes("name: '@local/dsh-plan-quota'"))
})

// ---------------------------------------------------------------------------
// Client half tests (loaded against stub module loader and stub React)
// ---------------------------------------------------------------------------

let clientLoadSeq = 0

function makeStubReact() {
  return {
    createElement: (type, props, ...children) => ({
      type,
      props: { ...(props || {}), children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) },
    }),
    Fragment: Symbol('Fragment'),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useRef: (v) => ({ current: v }),
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useSyncExternalStore: () => 'zh',
  }
}

async function loadClientModule(options = {}) {
  let definition
  globalThis.window = {
    __ModuleLoader__: {
      load(candidate) {
        definition = candidate
      },
    },
    localStorage: {
      getItem: () => null,
      setItem: () => {},
    },
  }
  clientLoadSeq += 1
  const url = join(PACKAGE_DIR, 'client.js')
  const { pathToFileURL } = await import('node:url')
  await import(`${pathToFileURL(url).href}?test=${clientLoadSeq}`)
  assert.ok(definition !== undefined, 'client.js must call window.__ModuleLoader__.load')
  assert.equal(definition.id, '@local/dsh-plan-quota')
  const React = { ...makeStubReact(), ...(options.reactOverrides || {}) }
  return definition.factory((id) => {
    assert.equal(id, 'react', 'Client half must only require react')
    return React
  })
}

function collectElements(node, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out)
    return out
  }
  out.push(node)
  if (node.props && Array.isArray(node.props.children)) {
    for (const child of node.props.children) collectElements(child, out)
  }
  return out
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.props?.children)
}

test('存储异常安全回退并可读写往返', async () => {
  const { _internals } = await loadClientModule()
  assert.equal(_internals.readStoredPlan(undefined), 'kimi')
  assert.equal(_internals.readStoredPlan({ getItem: () => { throw new Error('denied') } }), 'kimi')
  assert.equal(_internals.readStoredPlan({ getItem: () => 'bogus' }), 'kimi')
  assert.equal(_internals.readStoredPlan({ getItem: () => null }), 'kimi')
  assert.equal(_internals.readStoredPlan({ getItem: () => 'go' }), 'go')
  assert.doesNotThrow(() => _internals.writeStoredPlan({ setItem: () => { throw new Error('quota') } }, 'go'))
  assert.doesNotThrow(() => _internals.writeStoredPlan(undefined, 'go'))

  const data = new Map()
  const mem = { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, v) }
  _internals.writeStoredPlan(mem, 'go')
  assert.equal(_internals.readStoredPlan(mem), 'go')
  _internals.writeStoredPlan(mem, 'kimi')
  assert.equal(_internals.readStoredPlan(mem), 'kimi')
})

test('summarizePlan 数字取滚动窗、颜色取最紧窗口', async () => {
  const { _internals } = await loadClientModule()
  assert.deepEqual(
    _internals.summarizePlan({
      rolling: { remainingPercent: 98.84, resetsAt: '2026-12-23T09:17:35Z' },
      monthly: { remainingPercent: 17.44 },
    }),
    { remaining: 99, severity: 'warn', resetsAt: '2026-12-23T09:17:35Z', monthlyRemaining: 17 },
  )
  const low = _internals.summarizePlan({ rolling: { remainingPercent: 5 }, monthly: { remainingPercent: 50 } })
  assert.equal(low.remaining, 5)
  assert.equal(low.severity, 'error')
  const fallback = _internals.summarizePlan({ weekly: { remainingPercent: 42, resetsAt: 'iso' } })
  assert.equal(fallback.remaining, 42)
  assert.equal(fallback.resetsAt, 'iso')
  assert.deepEqual(_internals.summarizePlan(null), {
    remaining: null,
    severity: 'idle',
    resetsAt: null,
    monthlyRemaining: null,
  })
  assert.equal(_internals.severityOf(9.9), 'error')
  assert.equal(_internals.severityOf(10), 'warn')
  assert.equal(_internals.severityOf(30), 'ok')
  assert.equal(_internals.severityOf(null), 'idle')
})

test('rowModels 跳过缺席窗口且不编造拆分', async () => {
  const { _internals } = await loadClientModule()
  const t = (key, params) => _internals.translate(_internals.dictOf('zh'), key, params)
  const kimiWindows = {
    rolling: { key: 'rolling', usedPercent: 1.16, remainingPercent: 98.84, resetsAt: null },
    monthly: {
      key: 'monthly',
      usedPercent: 82.56,
      remainingPercent: 17.44,
      resetsAt: null,
      codeSharePercent: 8.27,
      otherSharePercent: 74.29,
    },
  }
  const rows = _internals.rowModels('kimi', kimiWindows, t, 'zh')
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((r) => r.label), ['滚动（5 小时）', '月度共享额度'])
  assert.equal(rows[0].remainingText, '剩余 99%')
  assert.equal(rows[0].usedText, '已用 1.2%')
  assert.equal(rows[1].breakdownText, 'Code 占 8.3% · 其他功能 74.3%')
  assert.equal(rows[1].bucket, 'warn')
  assert.equal(rows[0].bucket, 'ok')

  const noBreakdown = _internals.rowModels(
    'kimi',
    { monthly: { key: 'monthly', usedPercent: 10, remainingPercent: 90, resetsAt: null } },
    t,
    'zh',
  )
  assert.equal(noBreakdown.length, 1)
  assert.equal(noBreakdown[0].breakdownText, null)

  const codeOnly = _internals.rowModels(
    'kimi',
    { monthly: { key: 'monthly', usedPercent: 20, remainingPercent: 80, resetsAt: null, codeOnly: true } },
    t,
    'zh',
  )
  assert.equal(codeOnly[0].label, '每月（Code）')
  assert.equal(codeOnly[0].breakdownText, null)

  const goRows = _internals.rowModels(
    'go',
    {
      rolling: { key: 'rolling', usedPercent: 2, remainingPercent: 98 },
      weekly: { key: 'weekly', usedPercent: 1, remainingPercent: 99 },
      monthly: { key: 'monthly', usedPercent: 15, remainingPercent: 85 },
    },
    t,
    'zh',
  )
  assert.deepEqual(goRows.map((r) => r.label), ['滚动（5 小时）', '每周', '每月'])
  assert.equal(goRows[0].usedText, '已用 2%')
  assert.deepEqual(_internals.rowModels('kimi', null, t, 'zh'), [])
})

test('每个 Tab 独立维护 loading/error/data 状态（patchPlanState）', async () => {
  const { _internals } = await loadClientModule()
  const kimiData = { ok: true, windows: {} }
  const prev = {
    go: { phase: 'ready', data: { ok: true }, refreshing: false },
    kimi: { phase: 'ready', data: kimiData, refreshing: false },
  }
  const next = _internals.patchPlanState(prev, 'go', { phase: 'error', data: null, refreshing: false })
  assert.notEqual(next, prev)
  assert.equal(next.go.phase, 'error')
  assert.equal(next.go.data, null)
  assert.equal(next.kimi, prev.kimi)
  assert.equal(next.kimi.data, kimiData)
})

test('extraUsageModel 与 formatMoney 展示余额、总额和开关状态', async () => {
  const { _internals } = await loadClientModule()
  const t = (key, params) => _internals.translate(_internals.dictOf('zh'), key, params)
  const model = _internals.extraUsageModel(
    { active: true, balanceCents: 4421, totalCents: 20000, currency: 'CNY' },
    t,
    'zh',
  )
  assert.ok(model.label.includes('加油包'))
  assert.ok(model.label.includes('已开启'))
  assert.match(model.balanceText, /44\.21/)
  assert.match(model.subText, /200\.00/)
  assert.ok(_internals.extraUsageModel({ active: false, balanceCents: 0, totalCents: 0, currency: 'CNY' }, t, 'zh').label.includes('未开启'))
  assert.equal(_internals.extraUsageModel(null, t, 'zh'), null)
  assert.match(_internals.formatMoney(4421, 'CNY', 'zh'), /44\.21/)
  assert.match(_internals.formatMoney(4421, 'CNY', 'en'), /44\.21/)
})

test('computeNextToNameChip 与弹层位置基础边界', async () => {
  const { _internals } = await loadClientModule()
  assert.deepEqual(
    _internals.computeNextToNameChip(
      { left: 48, right: 104.6, width: 56.6 },
      { left: 10, right: 270, top: 846, bottom: 890, height: 44 },
      { left: 8, right: 272, top: 842, bottom: 842 },
      null,
    ),
    { left: 115, top: 856, mode: 'full' },
  )
  const panel = _internals.computePanelPlacement({ left: 8 }, 856, 1440, 900)
  assert.deepEqual(panel, { left: 8, bottom: 48, width: 300, maxHeight: 840 })
  for (const vw of [280, 200]) {
    const narrow = _internals.computePanelPlacement({ left: 8 }, 300, vw, 600)
    assert.ok(narrow.left >= 0)
    assert.ok(narrow.left + narrow.width <= vw, `panel fits viewport ${vw}`)
  }
})

test('昵称右侧避让「新版本」按钮：真实桌面坐标下徽章落在昵称旁且远离 x=340..412 的更新按钮', async () => {
  const { _internals } = await loadClientModule()
  // Measured from real desktop AX tree (window top 25 subtracted):
  // account row y 940..984, account button x 10..330, label NnNeMo right ~104.6, update button x 340..412.
  const layout = _internals.computeNextToNameChip(
    { left: 48, right: 104.6, width: 56.6 },
    { left: 10, right: 330, top: 940, bottom: 984, height: 44 },
    { left: 8, right: 412, top: 936, bottom: 940 },
    340,
  )
  assert.deepEqual(layout, { left: 115, top: 950, mode: 'full' })
  assert.ok(layout.left >= 104.6 + 8, 'sits right next to NnNeMo')
  // Even with a generous chip width of 100px, chip right edge (215) is far left of update button left (340).
  assert.ok(layout.left + 100 <= 340 - 20, 'never reaches update button')

  // Narrower sidebar with update button close to the name -> drops Kimi prefix first, then ring-only.
  const medium = _internals.computeNextToNameChip(
    { left: 48, right: 104.6 },
    { left: 10, right: 200, top: 846, bottom: 890, height: 44 },
    { left: 8, right: 280, top: 842, bottom: 842 },
    208,
  )
  assert.equal(medium.mode, 'percent')
  assert.equal(medium.left, 115)
  assert.ok(medium.left + 64 <= 200 - 8, 'percent chip fits before update button')

  const tight = _internals.computeNextToNameChip(
    { left: 48, right: 104.6 },
    { left: 10, right: 178, top: 846, bottom: 890, height: 44 },
    { left: 8, right: 280, top: 842, bottom: 842 },
    186,
  )
  assert.equal(tight.mode, 'ring')
  assert.ok(tight.left + 24 < 170, 'ring-only chip stays clear of update button')

  // Missing label/account rects falls back safely without throwing.
  assert.deepEqual(
    _internals.computeNextToNameChip(null, null, { left: 8, right: 272, top: 842, bottom: 842 }, null),
    { left: 108, top: 856, mode: 'full' },
  )
})

test('computeRightObstacleLeft 只取同一水平带内按钮的最左左缘，忽略上方槽位行按钮', async () => {
  const { _internals } = await loadClientModule()
  const rects = [
    { left: 8, right: 163, top: 918, bottom: 942, width: 155, height: 24 }, // old Go chip row above (center 930 vs row 962 diff 32)
    { left: 340, right: 412, top: 948, bottom: 976, width: 72, height: 28 }, // 新版本 button (center 962)
    { left: 365, right: 390, top: 951, bottom: 973, width: 25, height: 22 },
  ]
  assert.equal(_internals.computeRightObstacleLeft(rects, 962), 340)
  assert.equal(_internals.computeRightObstacleLeft([rects[0]], 962), null)
  assert.equal(_internals.computeRightObstacleLeft([], 962), null)
})

test('chipTextFor 按布局模式输出文案', async () => {
  const { _internals } = await loadClientModule()
  const t = (k) => ({ 'chip.label.kimi': 'Kimi', 'chip.label.go': 'Go' })[k] || k
  assert.equal(_internals.chipTextFor('full', 'kimi', 98, t), 'Kimi 98%')
  assert.equal(_internals.chipTextFor('full', 'kimi', null, t), 'Kimi')
  assert.equal(_internals.chipTextFor('percent', 'kimi', 100, t), '100%')
  assert.equal(_internals.chipTextFor('percent', 'go', null, t), 'Go')
  assert.equal(_internals.chipTextFor('ring', 'kimi', 98, t), null)
})

test('中英文字典键一致且 translate 插值正确', async () => {
  const { _internals } = await loadClientModule()
  const zh = _internals.dictOf('zh')
  const en = _internals.dictOf('en')
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
  assert.equal(_internals.translate(zh, 'window.remaining', { value: 17 }), '剩余 17%')
  assert.equal(_internals.translate(en, 'window.remaining', { value: 12 }), '12% left')
  assert.equal(_internals.translate(zh, 'missing.key'), 'missing.key')
})

function registerClientApply(module) {
  const localeRegs = []
  const slotInjections = []
  const registrations = []
  const ctx = {
    effect: (factory) => factory(),
    locale: {
      register: (ns, dicts) => {
        localeRegs.push({ ns, dicts })
        return () => {}
      },
      getSnapshot: () => ({ active: 'zh', locales: [], revision: 0 }),
      subscribe: () => () => {},
    },
    slots: {
      inject: (key, callback) => {
        slotInjections.push(key)
        return callback()
      },
      register: (options, component) => {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  module.apply(ctx)
  return { localeRegs, slotInjections, registrations }
}

test('Client apply 注册 locale 与 sidebar.footer.action', async () => {
  const module = await loadClientModule()
  assert.deepEqual(module.inject, ['slots', 'locale'])
  const { localeRegs, slotInjections, registrations } = registerClientApply(module)
  assert.equal(localeRegs.length, 1)
  assert.equal(localeRegs[0].ns, 'plan-quota')
  assert.deepEqual(Object.keys(localeRegs[0].dicts).sort(), ['en', 'zh'])
  assert.deepEqual(slotInjections, ['sidebar.footer.action'])
  assert.equal(registrations.length, 1)
  assert.deepEqual(registrations[0].options, {
    name: 'sidebar.footer.action',
    id: 'plan-quota',
    order: 10,
  })
  assert.equal(typeof registrations[0].component, 'function')
})

test('buildPanel 顶部渲染套餐 Tab 并标记选中项', async () => {
  const { _internals } = await loadClientModule()
  assert.equal(
    _internals.buildPanel({
      t: (k, p) => _internals.translate(_internals.dictOf('zh'), k, p),
      placement: null,
    }),
    null,
  )
  const panel = _internals.buildPanel({
    t: (k, p) => _internals.translate(_internals.dictOf('zh'), k, p),
    placement: { left: 8, bottom: 48, width: 300, maxHeight: 840 },
    plan: 'kimi',
    onSelectPlan: () => {},
    onTabKeyDown: () => {},
    tabRefs: { current: {} },
    refreshing: false,
    data: { fetchedAt: 1700000000000 },
    phase: 'ready',
    body: { type: 'div', props: { children: [] } },
    panelRef: { current: null },
    onRefresh: () => {},
    onClose: () => {},
  })
  const els = collectElements(panel)
  assert.ok(els.some((e) => e.props?.role === 'dialog'))
  assert.ok(els.some((e) => e.props?.role === 'tablist'))
  const tabs = els.filter((e) => e.props?.role === 'tab')
  assert.equal(tabs.length, 2)
  assert.deepEqual(tabs.map(textOf), ['OpenCode Go', 'Kimi'])
  assert.deepEqual(tabs.map((t) => t.props['aria-selected']), [false, true])
  assert.ok(els.some((e) => e.type === 'button' && e.props['aria-label'] === '刷新'))
  assert.ok(els.some((e) => e.type === 'button' && e.props['aria-label'] === '关闭'))
})

test('Chip 渲染零占位锚点，窄轨道回退内联紧凑样式', async () => {
  const module = await loadClientModule()
  const { registrations } = registerClientApply(module)
  const Chip = registrations[0].component
  const wideTree = Chip({ wide: true })
  const wideEls = collectElements(wideTree)
  assert.ok(wideEls.some((e) => e.type === 'span' && String(e.props.className).includes('pq-anchor')))

  const railTree = Chip({ wide: false })
  const railButtons = collectElements(railTree).filter(
    (e) => e.type === 'button' && String(e.props.className).includes('pq-chip'),
  )
  assert.equal(railButtons.length, 1)
  assert.ok(railButtons[0].props.className.includes('pq-compact'))
  assert.notEqual(railButtons[0].props.style?.position, 'fixed')
})

test('宽屏首帧徽章即 fixed 隐藏不撑高文档流，锚点自身也脱离流不占 flex 宽', async () => {
  const module = await loadClientModule()
  const { registrations } = registerClientApply(module)
  const Chip = registrations[0].component
  const wideTree = Chip({ wide: true })
  const els = collectElements(wideTree)
  const anchor = els.find((e) => e.type === 'span' && String(e.props.className).includes('pq-anchor'))
  assert.ok(anchor, 'anchor exists')
  assert.equal(anchor.props.style?.position, 'fixed', 'anchor out of flow so never pushes siblings in footerActions')
  assert.equal(anchor.props.style?.width, 0, 'anchor has zero width')
  assert.equal(anchor.props.style?.height, 0, 'anchor has zero height')

  const chipBtn = els.find((e) => e.type === 'button' && String(e.props.className).includes('pq-chip'))
  assert.equal(chipBtn.props.style?.position, 'fixed', 'chip is fixed from the very first render (never enters flow)')
  assert.equal(chipBtn.props.style?.visibility, 'hidden', 'hidden until measured placement lands')
})

test('computePlacements 宽屏给徽章与弹层坐标，窄轨道徽章内联且弹层贴流内徽章上方', async () => {
  const { _internals } = await loadClientModule()
  const wide = _internals.computePlacements(
    {
      containerRect: { left: 8, right: 272, top: 842, bottom: 842 },
      labelRect: { left: 48, right: 104.6 },
      accountRect: { left: 10, right: 270, top: 846, bottom: 890, height: 44 },
      limitRight: null,
      chipRect: null,
    },
    1440,
    900,
    false,
  )
  assert.deepEqual(wide, {
    chip: { left: 115, top: 856, mode: 'full' },
    panel: { left: 8, bottom: 48, width: 300, maxHeight: 840 },
  })
  const rail = _internals.computePlacements(
    { containerRect: { left: 8, right: 52, top: 818, bottom: 818 }, chipRect: { left: 16, top: 816 } },
    1440,
    900,
    true,
  )
  assert.equal(rail.chip, null)
  assert.equal(rail.panel.bottom, 88, 'panel bottom edge at 900 - 88 = 812, 4px above inline chip top 816')
  assert.equal(rail.panel.left, 16)
})

test('samePlacement 只在两组几何数值完全一致时为真，避免稳定采样反复重渲染', async () => {
  const { _internals } = await loadClientModule()
  const a = {
    chip: { left: 115, top: 856, mode: 'full' },
    panel: { left: 8, bottom: 48, width: 300, maxHeight: 840 },
  }
  assert.equal(_internals.samePlacement(null, null), true)
  assert.equal(_internals.samePlacement(null, a), false)
  assert.equal(_internals.samePlacement(a, { chip: { left: 115, top: 856, mode: 'full' }, panel: { left: 8, bottom: 48, width: 300, maxHeight: 840 } }), true)
  assert.equal(_internals.samePlacement(a, { ...a, chip: { left: 115, top: 868, mode: 'full' } }), false)
  assert.equal(_internals.samePlacement(a, { ...a, chip: { left: 115, top: 856, mode: 'percent' } }), false)
  assert.equal(_internals.samePlacement(a, { ...a, chip: null }), false)
  assert.equal(_internals.samePlacement(a, { ...a, panel: { ...a.panel, width: 280 } }), false)
})

test('窄轨道残留 placement.chip 为 null 时切回宽屏渲染不抛错且先隐藏待重测', async () => {
  let callIdx = 0
  const stalePlacement = { chip: null, panel: { left: 8, bottom: 86, width: 300, maxHeight: 800 } }
  const module = await loadClientModule({
    reactOverrides: {
      useState: (init) => {
        const idx = callIdx++
        callIdx = idx + 1
        if (idx === 3) return [stalePlacement, () => {}]
        return [typeof init === 'function' ? init() : init, () => {}]
      },
    },
  })
  const { registrations } = registerClientApply(module)
  const Chip = registrations[0].component
  let tree
  assert.doesNotThrow(() => {
    callIdx = 0
    tree = Chip({ wide: true })
  })
  const chipBtn = collectElements(tree).find((e) => e.type === 'button' && String(e.props.className).includes('pq-chip'))
  assert.ok(chipBtn, 'chip button rendered')
  assert.equal(chipBtn.props.style?.visibility, 'hidden', 'waits for fresh wide placement before showing')
})

test('窄轨道下锚点同样脱离文档流，不与流内紧凑圆环争宽度', async () => {
  const module = await loadClientModule()
  const { registrations } = registerClientApply(module)
  const Chip = registrations[0].component
  const railTree = Chip({ wide: false })
  const anchor = collectElements(railTree).find((e) => e.type === 'span' && String(e.props.className).includes('pq-anchor'))
  assert.ok(anchor, 'anchor still rendered for panel measurement')
  assert.equal(anchor.props.style?.position, 'fixed', 'anchor fixed (out of flow) in rail too')
  assert.equal(anchor.props.style?.width, 0, 'anchor width 0 in rail')
})

test('UX 必修1：chipTooltip 说明 5h 数字与各窗口剩余及非健康色圆环口径，月度名称与面板一致', async () => {
  const { _internals } = await loadClientModule()
  const t = (key, params) => _internals.translate(_internals.dictOf('zh'), key, params)
  const goTip = _internals.chipTooltip(
    {
      rolling: { remainingPercent: 100, resetsAt: null },
      weekly: { remainingPercent: 97 },
      monthly: { remainingPercent: 7 },
    },
    'go',
    t,
    'zh',
    { now: 1700000000000 },
  )
  assert.equal(goTip, 'OpenCode Go · 5 小时剩 100% · 每周剩 97% · 每月剩 7% · 圆环按最紧窗口标色')

  const kimiOkTip = _internals.chipTooltip(
    {
      rolling: { remainingPercent: 98.84, resetsAt: null },
      monthly: { remainingPercent: 80 },
    },
    'kimi',
    t,
    'zh',
  )
  assert.equal(kimiOkTip, 'Kimi · 5 小时剩 99% · 月度共享剩 80%')

  const staleTip = _internals.chipTooltip(
    { rolling: { remainingPercent: 72, resetsAt: null } },
    'kimi',
    t,
    'zh',
    { stale: true, fetchedAt: 1700000000000 },
  )
  assert.match(staleTip, /更新于 \d{2}:\d{2}/)
  assert.ok(staleTip.endsWith('额度读取失败'))

  assert.equal(_internals.chipTooltip(null, 'kimi', t, 'zh'), 'Kimi 额度')
})

test('UX 必修2：脚注轮询文案同时说明打开与关闭时的真实间隔', async () => {
  const { _internals } = await loadClientModule()
  assert.equal(_internals.dictOf('zh')['panel.auto'], '打开 60 秒 · 关闭 5 分钟刷新')
  assert.equal(_internals.dictOf('en')['panel.auto'], '60s open · 5m closed')
})

test('插件 patch 插入独立 plan-quota 行，不覆盖其他行', async () => {
  const patch = await readFile(join(PACKAGE_DIR, 'cordis.patch.yml'), 'utf8')
  const ids = [...patch.matchAll(/^\s+-\s+id:\s*([^\s#]+)\s*$/gmu)].map((m) => m[1])
  assert.deepEqual(ids, ['plan-quota'])
})

test('locale meta 与 README 结构一致（市场仓库内同时核对 plugins.json）', async () => {
  const zh = JSON.parse(await readFile(join(PACKAGE_DIR, 'locale', 'zh.json'), 'utf8'))
  const en = JSON.parse(await readFile(join(PACKAGE_DIR, 'locale', 'en.json'), 'utf8'))
  assert.equal(zh.meta.title, '套餐额度')
  assert.equal(en.meta.title, 'Plan Quota')
  assert.equal(zh.meta.detail, undefined)
  assert.equal(en.meta.detail, undefined)
  assert.ok(zh.meta.description.includes('Kimi') && zh.meta.description.includes('OpenCode Go'))
  assert.ok(zh.meta.description.length >= 40)
  assert.ok(en.meta.description.includes('Kimi') && en.meta.description.includes('OpenCode Go'))

  // plugins.json belongs to the market index repo, not the installed package;
  // verify it whenever this package runs inside the market checkout.
  const marketIndexPath = resolve(PACKAGE_DIR, '..', '..', 'plugins.json')
  if (existsSync(marketIndexPath)) {
    const display = JSON.parse(await readFile(marketIndexPath, 'utf8'))
    const entry = display.plugins['dsh-plan-quota']
    assert.ok(entry, 'plugins.json has dsh-plan-quota entry')
    assert.equal(entry.title.zh, zh.meta.title)
    assert.equal(entry.title.en, en.meta.title)
    assert.equal(entry.description.zh, zh.meta.description)
    assert.equal(entry.description.en, en.meta.description)
    assert.ok(Object.prototype.hasOwnProperty.call(display.metadata.categories, entry.category))
  }

  const readme = await readFile(join(PACKAGE_DIR, 'README.md'), 'utf8')
  assert.ok(readme.startsWith('# 套餐额度'))
  const firstH2 = readme.match(/^## .+$/mu)
  assert.equal(firstH2?.[0], '## 效果图')
  for (const file of ['docs/preview.png', 'docs/preview-go.png', 'docs/preview-dark.png']) {
    assert.ok(readme.includes(`](${file})`), `README references ${file}`)
  }
})

test('icon.svg 为原创自包含矢量且体积受限', async () => {
  const icon = await readFile(join(PACKAGE_DIR, 'icon.svg'), 'utf8')
  assert.ok(icon.trimStart().startsWith('<svg'))
  assert.ok(icon.includes('viewBox="0 0 36 36"'))
  assert.ok(Buffer.byteLength(icon, 'utf8') < 32768)
  for (const banned of ['<text', '<script', '<style', 'foreignObject', 'onload', '<image']) {
    assert.ok(!icon.includes(banned), `icon must not contain ${banned}`)
  }
})

test('评审 I-1：window.localStorage getter 抛 SecurityError 时渲染、点击徽章与切 Tab 都不抛错', async () => {
  let callIdx = 0
  const module = await loadClientModule({
    reactOverrides: {
      useState: (init) => {
        const idx = callIdx++
        if (idx === 2) return [true, () => {}] // open = true so panel tabs render
        return [typeof init === 'function' ? init() : init, () => {}]
      },
    },
  })
  const { registrations } = registerClientApply(module)
  const Chip = registrations[0].component
  Object.defineProperty(globalThis.window, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('SecurityError: storage disabled')
    },
  })

  let tree
  assert.doesNotThrow(() => {
    callIdx = 0
    tree = Chip({ wide: true })
  }, 'render must not throw when localStorage getter throws')
  const els = collectElements(tree)
  const chipBtn = els.find((e) => e.type === 'button' && String(e.props.className).includes('pq-chip'))
  assert.doesNotThrow(() => chipBtn.props.onClick(), 'chip click must not throw')
  const tabs = els.filter((e) => e.props?.role === 'tab')
  assert.equal(tabs.length, 2)
  for (const tab of tabs) {
    assert.doesNotThrow(() => tab.props.onClick(), 'tab click must not throw when storage getter throws')
  }
  assert.ok(tabs.some((t) => t.props['aria-selected'] === true), 'default tab selection still renders (kimi)')
})

test('评审 I-2：findLayoutContainer 跳过 display:contents 零宽包装层找到真实容器', async () => {
  const { _internals } = await loadClientModule()
  const container = {
    getBoundingClientRect: () => ({ left: 8, right: 272, top: 818, bottom: 842, width: 264, height: 24 }),
    parentElement: null,
  }
  const wrapB = {
    getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
    parentElement: container,
  }
  const wrapA = {
    getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
    parentElement: wrapB,
  }
  const anchor = { parentElement: wrapA }
  assert.equal(_internals.findLayoutContainer(anchor), container)
  assert.equal(_internals.findLayoutContainer(null), null)
  const orphan = { getBoundingClientRect: () => ({ width: 0 }), parentElement: null }
  assert.equal(_internals.findLayoutContainer(orphan), null)
})

test('评审 I-2：同槽位有 24px 兄弟插件时宽屏徽章与弹层位置与无兄弟时完全一致', async () => {
  const { _internals } = await loadClientModule()
  const base = {
    labelRect: { left: 48, right: 104.6 },
    accountRect: { left: 10, right: 270, top: 846, bottom: 890, height: 44 },
    limitRight: null,
    chipRect: null,
  }
  const noSibling = _internals.computePlacements({ ...base, containerRect: { left: 8, right: 272, top: 842, bottom: 842 } }, 1440, 900, false)
  // A 24px-tall sibling sits in footerActions (y 818..842); account row rects are unchanged.
  const withSibling = _internals.computePlacements({ ...base, containerRect: { left: 8, right: 272, top: 818, bottom: 842 } }, 1440, 900, false)
  assert.deepEqual(withSibling, noSibling)
  assert.deepEqual(withSibling.chip, { left: 115, top: 856, mode: 'full' })
})

test('Kimi 前端即使收到含 weekly 的数据也不渲染每周行或 tooltip，Go 保留每周', async () => {
  const { _internals } = await loadClientModule()
  const t = (key, params) => _internals.translate(_internals.dictOf('zh'), key, params)
  const withWeekly = {
    rolling: { key: 'rolling', usedPercent: 10, remainingPercent: 90, resetsAt: null },
    weekly: { key: 'weekly', usedPercent: 5, remainingPercent: 95, resetsAt: null },
    monthly: { key: 'monthly', usedPercent: 40, remainingPercent: 60, resetsAt: null },
  }
  const kimiRows = _internals.rowModels('kimi', withWeekly, t, 'zh')
  assert.deepEqual(kimiRows.map((r) => r.key), ['rolling', 'monthly'])
  const kimiTip = _internals.chipTooltip(withWeekly, 'kimi', t, 'zh', { now: Date.now() })
  assert.ok(!kimiTip.includes('每周'), `Kimi tooltip must not mention weekly: ${kimiTip}`)

  const goRows = _internals.rowModels('go', withWeekly, t, 'zh')
  assert.deepEqual(goRows.map((r) => r.key), ['rolling', 'weekly', 'monthly'])
  assert.ok(_internals.chipTooltip(withWeekly, 'go', t, 'zh', { now: Date.now() }).includes('每周剩 95%'))
})

test('Kimi 插件描述不再承诺周额度', async () => {
  const zh = JSON.parse(await readFile(join(PACKAGE_DIR, 'locale', 'zh.json'), 'utf8'))
  const en = JSON.parse(await readFile(join(PACKAGE_DIR, 'locale', 'en.json'), 'utf8'))
  assert.ok(!zh.meta.description.includes('接口下发的每周'))
  assert.ok(zh.meta.description.includes('不设周额度'))
  assert.ok(!en.meta.description.includes('weekly window when served'))
  assert.ok(en.meta.description.includes('no weekly quota window'))
})
