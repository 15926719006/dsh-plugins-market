/**
 * Pricing tests for @local/cost-stat.
 *
 * They pin the rules that are aligned with the dsh-context plugin: the
 * models.dev catalog shape, provider aliases, the DeepSeek-only peak surcharge,
 * the Beijing peak windows (no holiday special case), the CNY conversion, and
 * the end-to-end fold of a Session log.
 *
 * Run with `node --test test/`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  USD_PER_CNY,
  addBuckets,
  bucketCost,
  builtinBook,
  catalogProvider,
  createBook,
  isDeepSeek,
  isPeak,
  normalizeModel,
  priceFace,
  toCny,
} from '../pricing.js';
import { createUnit } from '../index.js';

/** A catalog shaped like models.dev's api.json, with the entries these tests need. */
const CATALOG = {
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
  'opencode-go': {
    models: {
      'deepseek-v4.1-flash': {
        cost: { input: 0.15, output: 0.6, cache_read: 0.003 },
        canonical_model_id: 'deepseek/deepseek-v4.1-flash-1017',
      },
      'gpt-6-luna': { cost: { input: 0.1, output: 0.5, cache_read: 0.01, cache_write: 0.125 } },
    },
  },
  minimax: {
    models: {
      'MiniMax-M3.1-Flash': {
        cost: { input: 0.15, output: 0.6, cache_read: 0.015 },
        canonical_model_id: 'minimax/MiniMax-M3.1-Flash',
      },
    },
  },
  'some-router': {
    models: {
      'MiniMax-M3.1-Flash': {
        cost: { input: 0.18, output: 0.72, cache_read: 0.018 },
        canonical_model_id: 'minimax/MiniMax-M3.1-Flash',
      },
    },
  },
  'a-coding-plan': {
    models: {
      'deepseek-flash': { cost: { input: 0, output: 0, cache_read: 0 } },
    },
  },
};

const book = createBook({ raw: CATALOG, source: 'test', fetchedAt: 0 });

/** 11:00 in Beijing - inside the morning peak window - as epoch milliseconds. */
function beijingPeak(year, month, day) {
  return Date.UTC(year, month - 1, day, 3, 0, 0);
}

test('catalog transform keeps per-token rates and canonical ids', () => {
  const transformed = createBook({ raw: CATALOG, source: 'test' });
  assert.equal(transformed.models, 7);
  assert.deepEqual(transformed.prices['opencode-go']['gpt-6-luna'], {
    miss: 0.1,
    hit: 0.01,
    write: 0.125,
    out: 0.5,
  });
  assert.equal(transformed.canonical.deepseek['deepseek-flash'], 'deepseek/deepseek-v4.1-flash-1017');
});

test('an exact provider/model entry wins', () => {
  const face = priceFace(book, 'opencode-go', 'deepseek-v4.1-flash');
  assert.equal(face.via, 'direct');
  assert.deepEqual(face.rate, { miss: 0.15, hit: 0.003, write: 0.15, out: 0.6 });
});

test('provider aliases resolve to the catalog provider', () => {
  assert.equal(catalogProvider('deepseek-account'), 'deepseek');
  assert.equal(catalogProvider('deepseek-official'), 'deepseek');
  assert.equal(catalogProvider('opencode-go'), 'opencode-go');
  const face = priceFace(book, 'deepseek-account', 'deepseek-flash');
  assert.equal(face.via, 'provider-alias');
  assert.deepEqual(face.rate, { miss: 0.15, hit: 0.003, write: 0.15, out: 0.6 });
});

test('an unknown gateway resolves through the canonical model id', () => {
  const face = priceFace(book, 'llm-router', 'MiniMax-M3.1-Flash');
  assert.equal(face.via, 'canonical-maker');
  assert.equal(face.provider, 'minimax');
  assert.deepEqual(face.rate, { miss: 0.15, hit: 0.015, write: 0.15, out: 0.6 });
});

test('a coding-plan provider is never used as a price source', () => {
  const face = priceFace(book, 'a-coding-plan', 'deepseek-flash');
  assert.equal(face.via, 'canonical-maker');
  assert.equal(face.provider, 'deepseek');
});

test('unknown models are reported as unpriced rather than guessed', () => {
  assert.equal(priceFace(book, 'opencode-go', 'no-such-model-9000'), null);
});

test('only DeepSeek has a peak surcharge', () => {
  assert.equal(isDeepSeek('deepseek-official'), true);
  assert.equal(isDeepSeek('deepseek-account'), true);
  assert.equal(isDeepSeek('opencode-go'), false);
  assert.equal(isDeepSeek('llm-router'), false);
});

test('peak boundaries, weekends and holidays match the context plugin', () => {
  assert.equal(isPeak(beijingPeak(2026, 12, 8)), true);
  assert.equal(isPeak(Date.UTC(2026, 11, 8, 4, 0, 0)), false); // 12:00 sharp
  assert.equal(isPeak(Date.UTC(2026, 11, 8, 5, 59, 0)), false); // 13:59
  assert.equal(isPeak(Date.UTC(2026, 11, 8, 6, 0, 0)), true); // 14:00
  assert.equal(isPeak(Date.UTC(2026, 11, 8, 10, 0, 0)), false); // 18:00 sharp
  assert.equal(isPeak(beijingPeak(2026, 12, 12)), false); // Saturday
  assert.equal(isPeak(beijingPeak(2026, 11, 26)), true); // a plain Thursday
  // 2026-10-01 is National Day; the context plugin has no holiday table.
  assert.equal(isPeak(beijingPeak(2026, 10, 1)), true);
});

test('a DeepSeek request on peak bills twice the listed rate', () => {
  const usage = { uncached: 1e6, cacheRead: 0, cacheWrite: 0, output: 1e6 };
  const peak = bucketCost(book, addBuckets({}, 'deepseek-official', 'deepseek-flash', beijingPeak(2026, 12, 8), usage));
  const off = bucketCost(book, addBuckets({}, 'deepseek-official', 'deepseek-flash', beijingPeak(2026, 12, 12), usage));
  assert.equal(Number(peak.usd.toFixed(6)), 1.5); // 0.15 + 0.6, doubled
  assert.equal(Number(off.usd.toFixed(6)), 0.75);
  assert.equal(Number(peak.peakUsd.toFixed(6)), 1.5);
  assert.equal(peak.standardUsd, 0);
});

test('a gateway serving DeepSeek models bills the listed rate at peak', () => {
  const usage = { uncached: 1e6, cacheRead: 0, cacheWrite: 0, output: 1e6 };
  const priced = bucketCost(book, addBuckets({}, 'opencode-go', 'deepseek-v4.1-flash', beijingPeak(2026, 12, 8), usage));
  assert.equal(Number(priced.usd.toFixed(6)), 0.75);
  assert.equal(priced.peakUsd, 0);
  assert.equal(Number(toCny(priced.usd).toFixed(4)), Number((0.75 / USD_PER_CNY).toFixed(4)));
});

test('cache reads and writes use their own listed rates', () => {
  const usage = { uncached: 0, cacheRead: 1e6, cacheWrite: 1e6, output: 0 };
  const priced = bucketCost(book, addBuckets({}, 'opencode-go', 'gpt-6-luna', beijingPeak(2026, 12, 8), usage));
  assert.equal(Number(priced.usd.toFixed(6)), Number((0.01 + 0.125).toFixed(6)));
});

test('the built-in book still prices DeepSeek', () => {
  const face = priceFace(builtinBook(), 'deepseek-official', 'deepseek-flash');
  assert.deepEqual(face.rate, { miss: 0.15, hit: 0.003, write: 0.15, out: 0.6 });
});

test('model ids normalise like the context plugin', () => {
  assert.equal(normalizeModel('deepseek-v4.1-flash'), 'deepseek-v4-1-flash');
  assert.equal(normalizeModel('accounts/fireworks/models/llama-v3p1'), 'llama-v3-1');
  assert.equal(normalizeModel('GLM-5.3@default'), 'glm-5-3');
});

test('the projection prices a Session and reports per-Turn spends', () => {
  const unit = createUnit(() => book);
  assert.equal(unit.key, 'costUsage');
  assert.equal(unit.stateVersion, 3);

  let state = unit.init();
  const peak = beijingPeak(2026, 12, 8);
  const events = [
    { type: 'request/header', time: peak, data: { header: { config: { provider: 'opencode-go', model: 'deepseek-v4.1-flash' } } } },
    {
      type: 'assistant/message',
      time: peak,
      data: {
        turn: 1,
        message: { id: 'm1' },
        usage: { inputTokens: 1e6, outputTokens: 1e6 },
      },
    },
    {
      type: 'assistant/message',
      time: peak,
      data: {
        turn: 1,
        message: { id: 'm2' },
        usage: { inputTokens: 0, outputTokens: 1e6 },
      },
    },
  ];
  for (const event of events) state = unit.apply(state, event);
  const view = unit.wire.view(state);
  assert.equal(Number(view.usd.toFixed(6)), 1.35); // (0.15 + 0.6) + 0.6, gateway rate, no doubling
  assert.equal(view.models.length, 1);
  assert.equal(view.models[0].provider, 'opencode-go');
  assert.equal(view.byMessage.m2, view.byTurn['1']);
  assert.equal(Number(view.byTurn['1'].toFixed(6)), Number(view.cost.toFixed(6)));
});
