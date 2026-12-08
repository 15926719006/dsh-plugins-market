window.__ModuleLoader__.load({
  id: '@local/cost-stat',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'cost-stat';

    /** The CNY glyph; the catalog is USD, the display is RMB like the context plugin. */
    const CURRENCY = '¥';

    const CSS = [
      '.dsh-cost-stat__anchor{min-width:0;display:inline-flex;',
      'font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);',
      'line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));}',
      '.dsh-cost-stat__pill{box-sizing:border-box;display:inline-flex;align-items:center;gap:6px;',
      'padding:1px 8px;max-width:100%;border:none;border-radius:var(--dsw-radius-sm);background:0 0;',
      'color:var(--dsw-alias-label-tertiary);font:inherit;line-height:inherit;',
      'font-variant-numeric:tabular-nums;white-space:nowrap;}',
      '.dsh-cost-stat__pill:hover{background:var(--dsw-alias-interactive-bg-hover);',
      'color:var(--dsw-alias-label-secondary);}',
      '.dsh-cost-stat__pill svg{flex:none;width:14px;height:14px;}',
      '.dsh-cost-stat__label{min-width:0;overflow:hidden;text-overflow:ellipsis;}',
      '.dsh-cost-stat__turn{display:inline-flex;align-items:center;',
      'height:calc(28px + var(--dsh-content-font-delta,0px));padding:0 6px;',
      'border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-tertiary);',
      'font-size:calc(12px + var(--dsh-content-font-delta,0px));font-variant-numeric:tabular-nums;',
      'white-space:nowrap;line-height:1;cursor:default;}',
      '.dsh-cost-stat__turn:hover{color:var(--dsw-alias-label-secondary);}',
    ].join('');

    const ZH = {
      'tip.head': '本任务花费 {cost}',
      'line.uncached': '输入（未命中缓存） {tokens} tok = {cost}',
      'line.cacheRead': '输入（命中缓存） {tokens} tok = {cost}',
      'line.cacheWrite': '缓存写入 {tokens} tok = {cost}',
      'line.output': '输出 {tokens} tok = {cost}',
      'line.split': '高峰（DeepSeek 官方 2 倍价）{peak} · 标准价 {standard}',
      'line.splitStandard': '全部按挂牌价 {standard}（未走 DeepSeek 官方高峰价）',
      'line.price': '价目 {provider} · {model}：{miss} / {hit} / {write} / {out} 美元每百万 tok（未命中 / 命中 / 写入 / 输出）',
      'line.priceAlias': '价目 {provider} · {model}（按 {catalog} 计价）：{miss} / {hit} / {write} / {out} 美元每百万 tok',
      'line.more': '另有 {n} 个模型计价',
      'line.source': '按 models.dev 价目、逐条请求计费，与「上下文」插件同源；人民币按 1 元 = 0.15 美元折算。',
      'line.sourceBackground': '按 models.dev 价目、逐条请求计费；人民币按 1 元 = 0.15 美元折算。',
      'line.sourceBuiltin': '内置 DeepSeek 价目（未能读取 models.dev 目录）；人民币按 1 元 = 0.15 美元折算。',
      'line.unpriced': '未定价（不计入金额）：{models}',
      'turn.title': '本轮花费 {cost}',
    };

    const EN = {
      'tip.head': 'Spent on this task: {cost}',
      'line.uncached': 'Input (cache miss) {tokens} tok = {cost}',
      'line.cacheRead': 'Input (cache hit) {tokens} tok = {cost}',
      'line.cacheWrite': 'Cache write {tokens} tok = {cost}',
      'line.output': 'Output {tokens} tok = {cost}',
      'line.split': 'Peak (DeepSeek official, 2x) {peak} · standard {standard}',
      'line.splitStandard': 'All at the listed rate {standard} (no DeepSeek official peak pricing)',
      'line.price': 'Rates {provider} · {model}: {miss} / {hit} / {write} / {out} USD per 1M tok (miss / hit / write / out)',
      'line.priceAlias': 'Rates for {provider} · {model} (priced as {catalog}): {miss} / {hit} / {write} / {out} USD per 1M tok',
      'line.more': '{n} more models priced',
      'line.source': 'models.dev rates, priced per request, same catalog as the context plugin; CNY at 1 CNY = 0.15 USD.',
      'line.sourceBackground': 'models.dev rates, priced per request; CNY at 1 CNY = 0.15 USD.',
      'line.sourceBuiltin': 'Built-in DeepSeek rates (models.dev catalog was unavailable); CNY at 1 CNY = 0.15 USD.',
      'line.unpriced': 'Not priced (excluded): {models}',
      'turn.title': 'Spent on this turn: {cost}',
    };

    /**
     * Money text, matching the context plugin: two decimals from one yuan up,
     * two significant digits below, and ¥0.00 for nothing.
     */
    function money(value) {
      if (!Number.isFinite(value) || value <= 0) return CURRENCY + '0.00';
      return CURRENCY + (value >= 1 ? value.toFixed(2) : value.toPrecision(2));
    }

    /** A catalog rate in USD per 1,000,000 tokens. */
    function rateText(value) {
      if (!Number.isFinite(value)) return '?';
      return String(Number(value.toPrecision(3)));
    }

    function exactTokens(count) {
      return Math.round(count).toLocaleString('en-US');
    }

    /** Receipt glyph: a bill with two ruled lines, drawn in currentColor. */
    function ReceiptIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true, focusable: 'false' },
        h('path', {
          d: 'M4.4 2.4h7.2v11.2l-1.2-.8-1.2.8-1.2-.8-1.2.8-1.2-.8-1.2.8z',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M6.4 6h3.2M6.4 8.4h3.2',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinecap: 'round',
        }),
      );
    }

    function cell(title, label) {
      return h('span', { className: 'dsh-cost-stat__anchor', 'data-composer-stat': 'cost' },
        h('span', { className: 'dsh-cost-stat__pill', title },
          h(ReceiptIcon, null),
          h('span', { className: 'dsh-cost-stat__label' }, label),
        ),
      );
    }

    /**
     * Completed-Turn footer chip: what this Turn cost, taken from the Host
     * projection's per-message figure. Rendering nothing leaves the standard
     * action row untouched for a Turn whose final message is not priced yet.
     */
    function TurnCostAction(props) {
      const projected = props.useProjection('costUsage');
      const messageId = props.messageId;
      const t = props.t;
      if (projected === undefined || projected === null) return null;
      if (typeof messageId !== 'string') return null;
      const byMessage = projected.byMessage;
      if (byMessage === undefined || byMessage === null) return null;
      const cost = byMessage[messageId];
      if (typeof cost !== 'number' || cost <= 0) return null;
      const costText = money(cost);
      const title = typeof t === 'function' ? t('turn.title', { cost: costText }) : costText;
      return h('span', { className: 'dsh-cost-stat__turn', title }, costText);
    }

    /** The tooltip body: per-category totals, the peak/standard split and the rates. */
    function detailLines(projected, tr) {
      const lines = [tr('tip.head', { cost: money(projected.cost) })];
      const categories = [
        ['line.uncached', projected.uncachedInputTokens, projected.uncachedCost],
        ['line.cacheRead', projected.cacheReadTokens, projected.cacheReadCost],
        ['line.cacheWrite', projected.cacheWriteTokens, projected.cacheWriteCost],
        ['line.output', projected.outputTokens, projected.outputCost],
      ];
      for (const [key, tokens, cost] of categories) {
        if (!(tokens > 0)) continue;
        lines.push(tr(key, { tokens: exactTokens(tokens), cost: money(cost) }));
      }
      if (projected.peakCost > 0) {
        lines.push(tr('line.split', {
          peak: money(projected.peakCost),
          standard: money(projected.standardCost),
        }));
      } else {
        lines.push(tr('line.splitStandard', { standard: money(projected.standardCost) }));
      }
      const models = Array.isArray(projected.models) ? projected.models : [];
      const priced = models.filter((model) => model.priced === true);
      for (const model of priced.slice(0, 3)) {
        if (model.rate === undefined) continue;
        const catalog = model.as ?? model.provider + ' · ' + model.model;
        const key = model.via === undefined || model.via === 'direct' ? 'line.price' : 'line.priceAlias';
        lines.push(tr(key, {
          provider: model.provider,
          model: model.model,
          catalog,
          miss: rateText(model.rate.miss),
          hit: rateText(model.rate.hit),
          write: rateText(model.rate.write),
          out: rateText(model.rate.out),
        }));
      }
      if (priced.length > 3) lines.push(tr('line.more', { n: priced.length - 3 }));
      const unpriced = models.filter((model) => model.priced !== true);
      if (unpriced.length > 0) {
        lines.push(tr('line.unpriced', {
          models: unpriced.map((model) => model.provider + ' · ' + model.model).join(', '),
        }));
      }
      const sourceKey = projected.priceSource === 'builtin' ? 'line.sourceBuiltin'
        : projected.priceSource === 'dsh-context' ? 'line.source'
          : 'line.sourceBackground';
      lines.push(tr(sourceKey));
      return lines;
    }

    /**
     * One stat cell after the token count: the spend of this Session.
     *
     * The Host costUsage projection prices every request against the models.dev
     * catalog with the same rules as the dsh-context plugin, so the figure matches
     * that plugin's estimate. Without the projection there is nothing honest to
     * show, so the cell renders nothing.
     */
    function CostPill(props) {
      const projected = props.useProjection('costUsage');
      const t = props.t;
      if (projected === undefined || projected === null) return null;
      if (typeof projected.cost !== 'number' || projected.cost <= 0) return null;
      const tr = (key, params) => (typeof t === 'function' ? t(key, params) : key);
      return cell(detailLines(projected, tr).join('\n'), money(projected.cost));
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'cost-stat: dictionaries');
        ctx.effect(() => {
          const style = document.createElement('style');
          style.setAttribute('data-cost-stat', '');
          style.textContent = CSS;
          document.head.append(style);
          return () => {
            style.remove();
          };
        }, 'cost-stat: styles');
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'cost',
          order: 2,
          locale: NS,
        }, CostPill));
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'turn-cost',
          order: 20,
          locale: NS,
        }, TurnCostAction));
      },
    };
  },
});
