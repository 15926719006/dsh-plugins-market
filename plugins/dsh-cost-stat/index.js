/**
 * Host half of the cost-stat plugin: the costUsage session projection.
 *
 * Every billed model request in the Session log is folded into three things:
 *
 * - a provider/model/peak bucket map, so the headline figure can be repriced
 *   with whatever catalog is current when the view is assembled;
 * - plain token totals, for the per-category lines in the tooltip;
 * - a per-Turn and per-message CNY running total, for the reply footer.
 *
 * Pricing rules (catalog, provider aliases, DeepSeek-only peak surcharge, CNY
 * conversion) live in pricing.js and are aligned with the dsh-context plugin,
 * so both plugins report the same number for the same Session.
 */

import {
  USD_PER_CNY,
  addBuckets,
  bucketCost,
  loadBook,
  refreshBook,
  emptyBuckets,
  isDeepSeek,
  isPeak,
  priceFace,
  toCny,
} from './pricing.js';

/** Cordis plugin name. */
export const name = 'cost-stat';

/** The projection registry is the whole purpose of this plugin. */
export const inject = ['sessionProjections'];

/** The price book in force for this process; refreshed in the background once. */
let book = loadBook();

/**
 * Load the catalog, and when it had to fall back, try to replace it with a
 * download for the next Session. Never throws and never blocks registration.
 */
function ensureCatalog() {
  const stale = book.source !== 'dsh-context' && Date.now() - book.fetchedAt > 24 * 3600000;
  if (!stale) return;
  refreshBook()
    .then((next) => {
      if (next !== null) book = next;
    })
    .catch(() => {});
}

/** Count one provider-reported bucket, treating absent or invalid values as zero. */
function tokensOf(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/**
 * The registry validates persisted-cache rows and wire views through the
 * unit's schemas. This unit owns plain numeric state, so an identity schema is
 * both sufficient and exact; it keeps the plugin dependency-free.
 */
const identitySchema = { parse: (value) => value };

const EMPTY = {
  /** provider -> model -> peak|off -> token buckets. */
  buckets: emptyBuckets(),
  provider: '',
  model: '',
  uncachedInputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  /** Turn number -> that Turn's running spend, in CNY at fold time. */
  byTurn: {},
  /** Final message id of each Turn -> that Turn's spend, for the footer. */
  byMessage: {},
  /** Turn number -> the message id currently held in byMessage. */
  lastMessage: {},
};

/**
 * Price one request against a price book.
 * @returns the CNY spend of this request.
 */
function requestCost(book, provider, model, timeMs, usage) {
  const face = priceFace(book, provider, model);
  if (face === null) return 0;
  const usd =
    (usage.uncached * face.rate.miss +
      usage.cacheRead * face.rate.hit +
      usage.cacheWrite * face.rate.write +
      usage.output * face.rate.out) /
    1e6;
  const multiplier = isDeepSeek(provider) && isPeak(timeMs) ? 2 : 1;
  return toCny(usd * multiplier);
}

/**
 * Build the costUsage projection unit.
 *
 * The book is read through a getter so a catalog refreshed after the unit is
 * registered is used the next time the wire view is assembled.
 * @param getBook - returns the price book in force.
 */
export function createUnit(getBook) {
  return {
    key: 'costUsage',
    // The state shape and the pricing rules both changed, so old rows must go.
    stateVersion: 3,
    stateSchema: identitySchema,
    init: () => ({ ...EMPTY, buckets: emptyBuckets(), byTurn: {}, byMessage: {}, lastMessage: {} }),
    apply: (state, event) => {
      if (event.type === 'request/header' || event.type === 'request/context') {
        const data = event.data;
        if (data === null || typeof data !== 'object') return state;
        const header = event.type === 'request/header' ? data.header?.config : data;
        if (header === null || header === undefined || typeof header !== 'object') return state;
        const provider = typeof header.provider === 'string' ? header.provider : state.provider;
        const model = typeof header.model === 'string' ? header.model : state.model;
        if (provider === state.provider && model === state.model) return state;
        return { ...state, provider, model };
      }
      if (event.type !== 'assistant/message') return state;
      const usage = event.data === undefined ? undefined : event.data.usage;
      if (usage === undefined || usage === null || typeof usage !== 'object') return state;

      const uncached = tokensOf(usage.inputTokens);
      const cacheRead = tokensOf(usage.cacheReadTokens);
      const cacheWrite = tokensOf(usage.cacheWriteTokens);
      const output = tokensOf(usage.outputTokens);
      if (uncached + cacheRead + cacheWrite + output === 0) return state;

      const buckets = addBuckets(state.buckets, state.provider, state.model, event.time, {
        uncached,
        cacheRead,
        cacheWrite,
        output,
      });
      const delta = requestCost(getBook(), state.provider, state.model, event.time, {
        uncached,
        cacheRead,
        cacheWrite,
        output,
      });

      // Turn-scoped spend, so the completed-Turn footer can show its own figure.
      const turnKey = String(event.data.turn);
      const nextTurnCost = (state.byTurn[turnKey] ?? 0) + delta;
      const byTurn = { ...state.byTurn, [turnKey]: nextTurnCost };
      const message = event.data.message;
      const messageId = message === undefined || message === null ? undefined : message.id;
      let byMessage = state.byMessage;
      let lastMessage = state.lastMessage;
      if (typeof messageId === 'string') {
        const previous = lastMessage[turnKey];
        byMessage = { ...byMessage };
        if (previous !== undefined) delete byMessage[previous];
        byMessage[messageId] = nextTurnCost;
        lastMessage = { ...lastMessage, [turnKey]: messageId };
      }

      return {
        ...state,
        buckets,
        uncachedInputTokens: state.uncachedInputTokens + uncached,
        cacheReadTokens: state.cacheReadTokens + cacheRead,
        cacheWriteTokens: state.cacheWriteTokens + cacheWrite,
        outputTokens: state.outputTokens + output,
        byTurn,
        byMessage,
        lastMessage,
      };
    },
    wire: {
      viewSchema: identitySchema,
      view: (state) => {
        const current = getBook();
        const priced = bucketCost(current, state.buckets);
        return {
          cost: toCny(priced.usd),
          peakCost: toCny(priced.peakUsd),
          standardCost: toCny(priced.standardUsd),
          usd: priced.usd,
          uncachedInputTokens: state.uncachedInputTokens,
          cacheReadTokens: state.cacheReadTokens,
          cacheWriteTokens: state.cacheWriteTokens,
          outputTokens: state.outputTokens,
          uncachedCost: toCny(priced.categories.uncached),
          cacheReadCost: toCny(priced.categories.cacheRead),
          cacheWriteCost: toCny(priced.categories.cacheWrite),
          outputCost: toCny(priced.categories.output),
          models: priced.models.map((model) => ({
            ...model,
            cny: toCny(model.usd),
          })),
          byTurn: state.byTurn,
          byMessage: state.byMessage,
          priceSource: current.source,
          priceFetchedAt: current.fetchedAt,
          exchange: USD_PER_CNY,
        };
      },
    },
  };
}

/**
 * Register costUsage. The registration is an effect on this fiber, so
 * unloading the plugin withdraws the key.
 * @param ctx - registrant context carrying the projection registry.
 */
export function apply(ctx) {
  ensureCatalog();
  ctx.sessionProjections.register(createUnit(() => book));
}
