/**
 * Browser half of `@local/dsh-plugin-panel-tight`.
 *
 * Reshapes the 「插件」 settings page into a tidy three-column grid of
 * hairline-bordered tiles: every plugin keeps its own icon, name, one-line
 * description and switch, and the switch stays inside the tile it belongs to
 * (the stock layout floats it to the edge of the column, where it reads as if
 * it belonged to the next column).
 *
 * Only type sizes, spacing and the grid are changed — the page keeps its own
 * DOM, markup, toggles and click behaviour.
 *
 * Every selector is anchored to a CSS-module class *fragment* rather than the
 * hashed class name (`[class*="_installedPanel"]`), because the six-character
 * hash in front of it changes with every DSH build while the authored suffix
 * does not. If a future build renames those suffixes the rules stop matching
 * and the page simply returns to its stock look — it never breaks the page.
 *
 * @module @local/dsh-plugin-panel-tight
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-plugin-panel-tight',
  factory() {
    const PAGE = '[class*="_pageBody"]:has([class*="_installedPanel"])';
    const PANEL = '[class*="_installedPanel"]';
    const CARD = PANEL + ' ul[class*="_cards"] > li';

    const CSS = [
      /* ---- 页头：标题、工具条、页签收紧 ---- */
      PAGE + ' [class*="_pageHead"]{padding-bottom:0!important;gap:16px!important}',
      PAGE + ' [class*="_pageHeading"]{gap:2px!important}',
      PAGE + ' [class*="_pageTitle"]{font-size:20px!important;line-height:26px!important;font-weight:600!important;letter-spacing:-.01em!important}',
      PAGE + ' [class*="_pageIntro"]{display:none!important}',
      PAGE + ' [class*="_pageTabs"]{margin-top:2px!important}',
      PAGE + ' [class*="_pageBody"]{gap:14px!important}',

      /* ---- 分组：小标签 + 品牌色竖条 + 细分割线 ---- */
      PANEL + '{gap:9px!important}',
      PANEL + ' > [class*="_group"]{gap:4px!important}',
      PANEL + ' [class*="_groupHead"]{padding:0 2px 4px!important;margin:0!important;min-height:0!important;' +
        'border-bottom:1px solid var(--dsw-alias-border-l1)!important}',
      PANEL + ' [class*="_groupTitle"]{font-size:12px!important;line-height:15px!important;font-weight:600!important;' +
        'letter-spacing:.02em!important;color:var(--dsw-alias-label-secondary)!important;' +
        'display:flex!important;align-items:center!important;gap:7px!important}',
      PANEL + ' [class*="_groupTitle"]::before{content:""!important;display:inline-block!important;' +
        'width:2px!important;height:11px!important;border-radius:1px!important;flex:none!important;' +
        'background:var(--dsw-alias-brand-primary)!important}',
      PANEL + ' [class*="_groupMore"]{font-size:12px!important;color:var(--dsw-alias-label-tertiary)!important}',

      /* ---- 卡片列表：自适应三列网格 ---- */
      PANEL + ' ul[class*="_cards"]{display:grid!important;' +
        'grid-template-columns:repeat(auto-fill,minmax(288px,1fr))!important;gap:3px!important}',

      /* ---- 一张卡片 = 一块有边界的「瓦片」，开关留在自己这块里 ---- */
      CARD + '{border:1px solid var(--dsw-alias-border-l1)!important;border-radius:8px!important;padding:0!important;' +
        'margin:0!important;background:transparent!important;height:auto!important;min-height:0!important;' +
        'transition:background-color .12s ease,border-color .12s ease!important}',
      CARD + ':hover{background:var(--dsw-alias-interactive-bg-hover)!important;' +
        'border-color:var(--dsw-alias-border-l2)!important}',
      CARD + ' [class*="_cardHead"]{gap:8px!important;padding:5px 9px!important;align-items:center!important}',
      CARD + ' [class*="_cardIcon"]{width:24px!important;height:24px!important;border-radius:6px!important;flex:none!important;' +
        'border:1px solid var(--dsw-alias-border-l1)!important}',
      CARD + ' [class*="_cardIcon"] :is(img,svg){width:15px!important;height:15px!important}',
      CARD + ' [class*="_cardMain"]{flex:1 1 auto!important;min-width:0!important;gap:0!important}',
      CARD + ' [class*="_titleRow"]{gap:6px!important;margin:0!important;align-items:center!important;' +
        'flex-wrap:nowrap!important;overflow:hidden!important}',
      CARD + ' [class*="_titleRow"] > *{flex:none!important;white-space:nowrap!important}',
      CARD + ' [class*="_cardTitle"]{font-size:12px!important;line-height:16px!important;font-weight:500!important;' +
        'overflow:hidden!important;text-overflow:ellipsis!important}',
      CARD + ' [class*="_cardDesc"]{font-size:10.5px!important;line-height:13px!important;margin:0!important;' +
        'color:var(--dsw-alias-label-tertiary)!important;display:block!important;white-space:nowrap!important;' +
        'overflow:hidden!important;text-overflow:ellipsis!important}',
      CARD + ' [class*="_cardEnd"]{flex:none!important;margin-left:auto!important;align-self:center!important}',
      CARD + ' [class*="_cardEnd"] > *{transform:scale(.82)!important;transform-origin:right center!important}',
    ].join('');

    return {
      inject: [],
      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style');
          style.setAttribute('data-plugin-panel-tight', '');
          style.textContent = CSS;
          document.head.append(style);
          return () => {
            style.remove();
          };
        }, 'plugin-panel-tight: styles');
      },
    };
  },
});