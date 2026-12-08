/**
 * Price resolution for the cost-stat plugin, aligned with the dsh-context plugin
 * (0.91.x).
 *
 * The rules reproduced here are the ones dsh-context applies to its estimated
 * cost figure:
 *
 * - Rates come from the models.dev catalog, per provider and model, in USD per
 *   1,000,000 tokens. The catalog is read from the copy dsh-context keeps in
 *   $DSH_HOME/storages/dsh-context/price-book.v1.json so both plugins price with
 *   exactly the same table; without that file this plugin keeps its own cached
 *   copy, and failing that a small built-in DeepSeek table.
 * - Only DeepSeek's own provider (including aliases such as deepseek-official)
 *   bills at twice the listed rate during peak windows. Every other provider -
 *   including gateways serving DeepSeek models such as opencode-go - always
 *   bills at the listed rate.
 * - Peak windows are Beijing time (UTC+8, no DST) Monday-Friday 09:00-12:00 and
 *   14:00-18:00. Weekends are off-peak. Statutory holidays are not special
 *   cased, matching the context plugin.
 * - The models.dev DeepSeek rates are the off-peak rates, so peak is 2x.
 * - CNY is derived at 1 CNY = 0.15 USD, the conversion the context plugin uses.
 *
 * Tiered (context-over-N) and audio rates are ignored, again matching the
 * context plugin, which prices every request at its base rate.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** CNY conversion used by the context plugin: 1 CNY = 0.15 USD. */
export const USD_PER_CNY = 0.15;

/** The catalog the context plugin itself downloads. */
export const CATALOG_URL = 'https://models.dev/api.json';

/** Provider id -> catalog provider id, copied from the context plugin. */
const PROVIDER_ALIASES = {
  'deepseek-official': 'deepseek',
  'deepseek-account': 'deepseek',
  'kimi-coding': 'moonshotai',
  'minimax-cn': 'minimax',
  'zai-coding-cn': 'zhipuai',
  claude: 'anthropic',
  codex: 'openai',
  fireworks: 'fireworks-ai',
  together: 'togetherai',
  'vercel-ai-gateway': 'vercel',
  'kimi-code-plan-global': 'moonshotai',
  'kimi-code-plan-cn': 'moonshotai-cn',
  'zai-coding-plan': 'zai',
  'zhipuai-coding-plan': 'zhipuai',
  'xiaomi-token-plan-ams': 'xiaomi',
  'xiaomi-token-plan-cn': 'xiaomi',
  'xiaomi-token-plan-sgp': 'xiaomi',
  'minimax-coding-plan': 'minimax',
  'minimax-cn-coding-plan': 'minimax-cn',
};

/** Model id decorations stripped before normalised comparison. */
const MODEL_PREFIXES = [
  'accounts/fireworks/models/',
  'accounts/fireworks/routers/',
  'workers-ai/',
  '@cf/',
  'hf:',
];
const REGION_PREFIXES = ['global.', 'us.', 'eu.', 'apac.'];
const MODEL_SUFFIXES = [/@default$/i, /@\d{8}$/, /-v\d+(?::\d+)?$/i, /:\d+$/, /-\d{8}$/, /-\d{6}$/];

/** Model name prefix -> maker, used when the provider is unknown. */
const MODEL_FAMILIES = [
  ['codestral-', 'mistral'],
  ['pixtral-', 'mistral'],
  ['nemotron-', 'nvidia'],
  ['deepseek-', 'deepseek'],
  ['minimax-', 'minimax'],
  ['mimo-', 'xiaomi'],
  ['command-', 'cohere'],
  ['gemini-', 'google'],
  ['gemma-', 'google'],
  ['claude-', 'anthropic'],
  ['llama-', 'meta'],
  ['mistral-', 'mistral'],
  ['grok-', 'xai'],
  ['kimi-', 'moonshotai'],
  ['glm-', 'zhipuai'],
  ['gpt-', 'openai'],
  ['o1-', 'openai'],
  ['o3-', 'openai'],
  ['o4-', 'openai'],
  ['qwen', 'alibaba'],
];

/** The built-in table, used only when no catalog is available at all. */
const BUILTIN_CATALOG = {
  deepseek: {
    models: {
      'deepseek-flash': {
        cost: { input: 0.15, output: 0.6, cache_read: 0.003 },
        canonical_model_id: 'deepseek/deepseek-v4.1-flash-1017',
      },
      'deepseek-v4-pro': {
        cost: { input: 0.66, output: 1.98, cache_read: 0.022 },
        canonical_model_id: 'deepseek/deepseek-v4-pro-0813',
      },
    },
  },
};

/** The DSH home directory, honouring DSH_HOME. */
export function dshHome(env = process.env) {
  const configured = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : '';
  return configured === '' ? join(homedir(), '.dsh') : configured;
}

/** Where the context plugin keeps its catalog, and where this plugin keeps one. */
export function catalogPaths(home = dshHome()) {
  return {
    context: join(home, 'storages', 'dsh-context', 'price-book.v1.json'),
    own: join(home, 'storages', 'cost-stat', 'price-book.v1.json'),
  };
}

/** The provider id the catalog files a model under. */
export function catalogProvider(provider) {
  const key = typeof provider === 'string' ? provider : '';
  return Object.hasOwn(PROVIDER_ALIASES, key) ? PROVIDER_ALIASES[key] : key;
}

/** DeepSeek's own provider is the only one with a peak surcharge. */
export function isDeepSeek(provider) {
  return catalogProvider(provider) === 'deepseek';
}

/** Beijing wall clock: UTC+8, no daylight saving. */
function beijing(timeMs) {
  return new Date(timeMs + 8 * 3600000);
}

/**
 * Whether one instant falls in a peak window: weekdays 09:00-12:00 and
 * 14:00-18:00 Beijing time. Weekends are off-peak, holidays are not special
 * cased - exactly like the context plugin.
 */
export function isPeak(timeMs) {
  if (!Number.isFinite(timeMs)) return false;
  const shifted = beijing(timeMs);
  const weekday = shifted.getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  const hour = shifted.getUTCHours();
  return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18);
}

function lower(value) {
  return String(value).trim().toLowerCase();
}

function tailOf(value) {
  const at = value.lastIndexOf('/');
  return at >= 0 ? value.slice(at + 1) : value;
}

function orgOf(value) {
  const at = value.indexOf('/');
  return at > 0 ? value.slice(0, at).toLowerCase() : undefined;
}

function stripPrefixes(value, prefixes) {
  let current = value;
  for (;;) {
    const hit = prefixes.find((prefix) => current.startsWith(prefix));
    if (hit === undefined) return current;
    current = current.slice(hit.length);
  }
}

/** Normalised model id: decoration-free, punctuation-folded, lower case. */
export function normalizeModel(model) {
  let value = stripPrefixes(lower(model), MODEL_PREFIXES);
  value = stripPrefixes(value, REGION_PREFIXES);
  for (;;) {
    const suffix = MODEL_SUFFIXES.find((pattern) => pattern.test(value));
    if (suffix !== undefined) {
      value = value.replace(suffix, '');
      continue;
    }
    if (value.endsWith('-latest')) {
      value = value.slice(0, -7);
      continue;
    }
    break;
  }
  return value
    .replace(/v(\d+)p(\d+)/g, 'v$1-$2')
    .replace(/[._]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Suffixes of a model id split on '/' and '-'. */
function modelSuffixes(value) {
  const parts = value.split(/[/-]+/).filter((part) => part.length > 0);
  const suffixes = [];
  for (let index = 1; index < parts.length; index += 1) {
    suffixes.push(parts.slice(index).join('-'));
  }
  return suffixes;
}

function isCodingPlan(provider) {
  return /(?:^|-)(?:coding|code|token)-plan(?:-|$)/.test(provider.toLowerCase());
}

function sameRate(a, b) {
  const close = (left, right) => Math.abs(left - right) <= 1e-9 * Math.max(1, Math.abs(left));
  return close(a.hit, b.hit) && close(a.miss, b.miss) && close(a.write, b.write) && close(a.out, b.out);
}

function validRate(value) {
  if (value === null || typeof value !== 'object') return null;
  const finite = (candidate) => typeof candidate === 'number' && Number.isFinite(candidate);
  return finite(value.hit) && finite(value.miss) && finite(value.write) && finite(value.out) ? value : null;
}

/**
 * Convert a models.dev api.json document into lookup tables.
 * @param raw - the catalog as downloaded.
 */
export function transformCatalog(raw) {
  const prices = {};
  const canonical = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { prices, canonical, models: 0 };
  }
  let models = 0;
  for (const provider of Object.keys(raw)) {
    if (provider === '__proto__' || provider === 'constructor' || provider === 'prototype') continue;
    const entry = raw[provider];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const table = entry.models;
    if (table === null || typeof table !== 'object' || Array.isArray(table)) continue;
    for (const model of Object.keys(table)) {
      if (model === '__proto__' || model === 'constructor' || model === 'prototype') continue;
      const record = table[model];
      if (record === null || typeof record !== 'object' || Array.isArray(record)) continue;
      const cost = record.cost;
      if (cost === null || typeof cost !== 'object' || Array.isArray(cost)) continue;
      const number = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
      const miss = number(cost.input);
      const out = number(cost.output);
      if (miss === null || out === null) continue;
      const hit = number(cost.cache_read) ?? miss;
      const write = number(cost.cache_write) ?? miss;
      if (prices[provider] === undefined) prices[provider] = {};
      prices[provider][model] = { miss, hit, write, out };
      const id = record.canonical_model_id;
      if (typeof id === 'string' && id.length > 0) {
        if (canonical[provider] === undefined) canonical[provider] = {};
        canonical[provider][model] = id;
      }
      models += 1;
    }
  }
  return { prices, canonical, models };
}

/** Build a price book from a catalog document. */
export function createBook({ raw, source, fetchedAt = 0 }) {
  const { prices, canonical, models } = transformCatalog(raw);
  return { prices, canonical, models, source, fetchedAt };
}

/** The built-in book. */
export function builtinBook() {
  return createBook({ raw: BUILTIN_CATALOG, source: 'builtin', fetchedAt: 0 });
}

/**
 * Load the price book synchronously from disk, preferring the context plugin's
 * catalog so both plugins read the same numbers.
 */
export function loadBook(home = dshHome()) {
  const paths = catalogPaths(home);
  const candidates = [
    [paths.context, 'dsh-context'],
    [paths.own, 'models.dev'],
  ];
  for (const [file, source] of candidates) {
    try {
      if (!existsSync(file)) continue;
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      const raw = parsed === null || typeof parsed !== 'object' ? null : parsed.source;
      if (raw === null || typeof raw !== 'object') continue;
      const book = createBook({ raw, source, fetchedAt: Number(parsed.fetchedAt) || 0 });
      if (book.models === 0) continue;
      return book;
    } catch {
      // A corrupt cache must never stop the plugin: fall through.
    }
  }
  return builtinBook();
}

/**
 * Download the catalog and cache it under this plugin's storage directory.
 * @returns the fresh book, or null when the download failed.
 */
export async function refreshBook(home = dshHome(), fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') return null;
  const response = await fetchImpl(CATALOG_URL, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return null;
  const raw = await response.json();
  const fetchedAt = Date.now();
  const book = createBook({ raw, source: 'models.dev', fetchedAt });
  if (book.models === 0) return null;
  try {
    const { own } = catalogPaths(home);
    mkdirSync(dirname(own), { recursive: true });
    writeFileSync(own, JSON.stringify({ format: 1, fetchedAt, source: raw }), 'utf8');
  } catch {
    // A cache write failure only costs a download next start.
  }
  return book;
}

/* -------- price resolution, mirroring the context plugin's lookup chain -------- */

function branch(book, provider) {
  if (isCodingPlan(provider)) return null;
  const rates = book.prices[provider];
  if (rates === null || typeof rates !== 'object' || Array.isArray(rates)) return null;
  const table = book.canonical[provider];
  return { provider, rates, canonical: table && typeof table === 'object' && !Array.isArray(table) ? table : undefined };
}

function faceOf(entry, model) {
  const valid = validRate(entry.rates[model]);
  if (valid === null) return null;
  const id = entry.canonical === undefined ? undefined : entry.canonical[model];
  const lab = typeof id === 'string' ? orgOf(id) : undefined;
  return { provider: entry.provider, model, rate: valid, canonical: id, lab };
}

function collect(entry, predicate) {
  const found = [];
  for (const model of Object.keys(entry.rates)) {
    if (!predicate(model)) continue;
    const face = faceOf(entry, model);
    if (face === null) continue;
    if (!found.some((other) => other.provider === face.provider && sameRate(other.rate, face.rate))) found.push(face);
  }
  return found;
}

function anyEqual(faces) {
  if (faces.length === 0) return { kind: 'miss' };
  const first = faces[0];
  return faces.every((other) => sameRate(other.rate, first.rate))
    ? { kind: 'hit', face: first }
    : { kind: 'ambiguous', count: faces.length };
}

function named(face, via, confidence) {
  return { ...face, via, confidence };
}

function suffixMatch(value, target) {
  return modelSuffixes(value).includes(target);
}

function withinBranch(entry, model) {
  const exact = lower(model);
  const normalized = normalizeModel(model);
  const steps = [
    [(candidate) => lower(candidate) === exact, 'direct', 'high'],
    [(candidate) => suffixMatch(lower(candidate), exact), 'branch-suffix', 'high'],
    [(candidate) => normalizeModel(candidate) === normalized, 'branch-normalized', 'medium'],
    [(candidate) => suffixMatch(normalizeModel(candidate), normalized), 'branch-normalized', 'medium'],
  ];
  for (const [predicate, via, confidence] of steps) {
    const picked = anyEqual(collect(entry, predicate));
    if (picked.kind === 'miss') continue;
    return picked.kind === 'ambiguous' ? picked : { kind: 'hit', face: named(picked.face, via, confidence) };
  }
  return { kind: 'miss' };
}

function withinBranchOrTail(entry, model) {
  const direct = withinBranch(entry, model);
  if (direct.kind !== 'miss') return direct;
  const name = tailOf(model);
  return name === model ? direct : withinBranch(entry, name);
}

function acrossCatalog(book, predicate) {
  const found = [];
  for (const provider of Object.keys(book.prices)) {
    const entry = branch(book, provider);
    if (entry === null) continue;
    for (const face of collect(entry, predicate)) {
      if (!found.some((other) => other.provider === face.provider && sameRate(other.rate, face.rate))) found.push(face);
    }
  }
  return found;
}

function labsOf(faces) {
  const set = new Set();
  for (const face of faces) if (face.lab !== undefined) set.add(face.lab);
  return set;
}

function familyOf(model) {
  const normalized = normalizeModel(tailOf(model));
  const hit = MODEL_FAMILIES.find(([prefix]) => normalized.startsWith(prefix));
  return hit === undefined ? undefined : hit[1];
}

function pickLab(model, known) {
  const inferred = orgOf(model);
  if (inferred !== undefined && known.has(inferred)) return inferred;
  const byFamily = familyOf(model);
  return byFamily !== undefined && known.has(byFamily) ? byFamily : undefined;
}

function branchIsMultiLab(entry) {
  return labsOf(collect(entry, () => true)).size > 1;
}

function lookup(book, provider, model) {
  const mapped = catalogProvider(provider);
  const direct = branch(book, mapped);
  if (direct !== null) {
    const hit = withinBranchOrTail(direct, model);
    if (hit.kind === 'hit') return mapped === provider ? hit.face : named(hit.face, 'provider-alias', hit.face.confidence);
    if (hit.kind === 'ambiguous') return { ambiguous: hit.count };
    if (!branchIsMultiLab(direct)) return null;
  }
  const maker = orgOf(model);
  if (maker !== undefined) {
    const entry = branch(book, maker);
    if (entry !== null) {
      const hit = withinBranch(entry, tailOf(model));
      if (hit.kind === 'hit') return named(hit.face, 'org-branch', 'high');
      if (hit.kind === 'ambiguous') return { ambiguous: hit.count };
    }
  }
  let resolved = acrossCatalog(book, (candidate) => lower(candidate) === lower(model));
  const tailName = lower(tailOf(model));
  if (resolved.length === 0 && tailName !== lower(model)) {
    resolved = acrossCatalog(book, (candidate) => lower(candidate) === tailName);
  }
  if (resolved.length === 0) {
    const normalized = normalizeModel(model);
    resolved = acrossCatalog(book, (candidate) => normalizeModel(candidate) === normalized);
    if (resolved.length === 0) {
      const tailNormalized = normalizeModel(tailOf(model));
      if (tailNormalized !== normalized) {
        resolved = acrossCatalog(book, (candidate) => normalizeModel(candidate) === tailNormalized);
      }
    }
  }
  const known = labsOf(resolved);
  if (known.size === 1) {
    const hit = withinBranchOrTail(branch(book, [...known][0]), model);
    if (hit.kind === 'hit') return named(hit.face, 'canonical-maker', 'high');
    if (hit.kind === 'ambiguous') return { ambiguous: hit.count };
  } else if (known.size > 1) {
    const chosen = pickLab(model, known);
    if (chosen === undefined) return { ambiguous: resolved.length };
    const hit = withinBranchOrTail(branch(book, chosen), model);
    if (hit.kind === 'hit') return named(hit.face, 'canonical-maker', 'high');
    if (hit.kind === 'ambiguous') return { ambiguous: hit.count };
  } else {
    const byFamily = familyOf(model);
    if (byFamily !== undefined) {
      const entry = branch(book, byFamily);
      if (entry !== null) {
        const hit = withinBranchOrTail(entry, model);
        if (hit.kind === 'hit') return named(hit.face, 'family', 'medium');
        if (hit.kind === 'ambiguous') return { ambiguous: hit.count };
      }
    }
  }
  const last = anyEqual(resolved);
  if (last.kind === 'hit') return named(last.face, 'index', 'low');
  if (last.kind === 'ambiguous') return { ambiguous: last.count };
  return null;
}

const faceCache = new WeakMap();

/**
 * The rate row for one provider/model pair, or null when the catalog has no
 * unambiguous entry.
 */
export function priceFace(book, provider, model) {
  if (book === null || typeof book !== 'object') return null;
  if (typeof provider !== 'string' || typeof model !== 'string' || model === '') return null;
  let cache = faceCache.get(book);
  if (cache === undefined) {
    cache = new Map();
    faceCache.set(book, cache);
  }
  const key = provider + '\u0000' + model;
  if (cache.has(key)) return cache.get(key);
  let face = null;
  try {
    const resolved = lookup(book, provider, model);
    if (resolved !== null && resolved.ambiguous === undefined) face = resolved;
  } catch {
    face = null;
  }
  cache.set(key, face);
  return face;
}

/* ------------------------------- cost folding ------------------------------- */

/** An empty per-provider/model/segment token map. */
export function emptyBuckets() {
  return {};
}

/**
 * Fold one request's usage into the bucket map. The segment follows the
 * context plugin: only DeepSeek's own provider distinguishes peak from
 * off-peak; every other provider always bills at the listed rate.
 */
export function addBuckets(buckets, provider, model, timeMs, usage) {
  const segment = isDeepSeek(provider) && !isPeak(timeMs) ? 'off' : 'peak';
  const providerKey = provider === '' ? 'unknown' : provider;
  const perProvider = { ...(buckets[providerKey] ?? {}) };
  const perModel = { ...(perProvider[model] ?? {}) };
  const current = perModel[segment] ?? { uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  perModel[segment] = {
    uncached: current.uncached + usage.uncached,
    cacheRead: current.cacheRead + usage.cacheRead,
    cacheWrite: current.cacheWrite + usage.cacheWrite,
    output: current.output + usage.output,
  };
  perProvider[model] = perModel;
  return { ...buckets, [providerKey]: perProvider };
}

/**
 * Price a bucket map with the catalog.
 * @returns totals in USD plus a per-model breakdown.
 */
export function bucketCost(book, buckets) {
  const categories = { uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  const models = [];
  let usd = 0;
  let peakUsd = 0;
  for (const provider of Object.keys(buckets)) {
    const perProvider = buckets[provider];
    for (const model of Object.keys(perProvider)) {
      const perModel = perProvider[model];
      const face = priceFace(book, provider, model);
      const tokens = { uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
      for (const segment of ['peak', 'off']) {
        const part = perModel[segment];
        if (part === undefined) continue;
        tokens.uncached += part.uncached;
        tokens.cacheRead += part.cacheRead;
        tokens.cacheWrite += part.cacheWrite;
        tokens.output += part.output;
      }
      if (face === null) {
        models.push({ provider, model, tokens, usd: 0, priced: false });
        continue;
      }
      let modelUsd = 0;
      for (const segment of ['peak', 'off']) {
        const part = perModel[segment];
        if (part === undefined) continue;
        const multiplier = isDeepSeek(provider) && segment === 'peak' ? 2 : 1;
        const uncached = (part.uncached * face.rate.miss * multiplier) / 1e6;
        const cacheRead = (part.cacheRead * face.rate.hit * multiplier) / 1e6;
        const cacheWrite = (part.cacheWrite * face.rate.write * multiplier) / 1e6;
        const output = (part.output * face.rate.out * multiplier) / 1e6;
        modelUsd += uncached + cacheRead + cacheWrite + output;
        if (multiplier === 2) peakUsd += uncached + cacheRead + cacheWrite + output;
        categories.uncached += uncached;
        categories.cacheRead += cacheRead;
        categories.cacheWrite += cacheWrite;
        categories.output += output;
      }
      usd += modelUsd;
      models.push({
        provider,
        model,
        tokens,
        usd: modelUsd,
        priced: true,
        rate: face.rate,
        via: face.via,
        confidence: face.confidence,
        ...(face.provider === provider && face.model === model
          ? {}
          : { as: face.provider + ' · ' + face.model }),
      });
    }
  }
  return { usd, peakUsd, standardUsd: usd - peakUsd, categories, models };
}

/** Convert USD to CNY the way the context plugin does. */
export function toCny(usd) {
  return usd / USD_PER_CNY;
}
