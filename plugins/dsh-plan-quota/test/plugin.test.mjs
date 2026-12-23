/**
 * Tests for @local/dsh-plan-quota.
 *
 * Run with `node --test test/plugin.test.mjs` (or bare `node --test`).
 */
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { readFile } from 'node:fs/promises'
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

test('Kimi weekly 过滤过期超过 60 秒的 reset_time，包含顶层 usage 兜底', () => {
  const now = Date.parse('2026-12-23T05:00:00Z')

  const frozen = clone(KIMI_BODY)
  frozen.usages.limit_7d = { used_ratio: 0.02, reset_time: '2026-12-10T00:00:00Z' }
  assert.equal(projectKimiUsage(frozen, now).windows.weekly, undefined)

  const fresh = clone(KIMI_BODY)
  fresh.usages.limit_7d = { used_ratio: 0.0493, reset_time: '2026-12-30T00:17:35Z' }
  const freshWeekly = projectKimiUsage(fresh, now).windows.weekly
  assert.equal(freshWeekly.usedPercent, 4.93)
  assert.equal(freshWeekly.remainingPercent, 95.07)

  const legacyStale = { usage: { limit: '100', used: '5', resetTime: '2026-12-10T00:00:00Z' }, usages: { limit_5h: KIMI_BODY.usages.limit_5h } }
  assert.equal(projectKimiUsage(legacyStale, now).windows.weekly, undefined)

  const legacyFresh = {
    usage: { limit: '100', used: '5', resetTime: '2026-12-30T00:17:35Z' },
    usages: { limit_5h: KIMI_BODY.usages.limit_5h },
  }
  const legacyWindow = projectKimiUsage(legacyFresh, now).windows.weekly
  assert.equal(legacyWindow.key, 'weekly')
  assert.equal(legacyWindow.usedPercent, 5)
  assert.equal(legacyWindow.remainingPercent, 95)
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
  assert.equal(manifest.engines?.dsh, '^0.3.0-rc.4')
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
