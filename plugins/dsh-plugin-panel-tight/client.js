/**
 * Browser half of `@local/dsh-plugin-panel-tight`.
 *
 * Adds one scoped stylesheet that turns the 「插件」 settings page from a single
 * column of tall cards into a three-column grid of 41px rows, so the installed
 * list (31 cards today) is visible without scrolling. Nothing is drawn by this
 * plugin: the page keeps its own DOM, markup, toggles and click behaviour, and
 * only type sizes, spacing and the grid are changed.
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
      /* ---- page head: title, toolbar and tabs on one compact block ---- */
      PAGE + ' [class*="_pageHead"]{padding-bottom:2px!important;gap:4px!important}',
      PAGE + ' [class*="_pageHeading"]{gap:0!important}',
      PAGE + ' [class*="_pageTitle"]{font-size:20px!important;line-height:26px!important}',
      PAGE + ' [class*="_pageIntro"]{display:none!important}',
      PAGE + ' [class*="_pageTabs"]{margin-top:4px!important}',

      /* ---- group labels become thin section captions ---- */
      PANEL + '{gap:10px!important}',
      PANEL + ' > [class*="_group"]{margin:0 0 2px!important}',
      PANEL + ' > [class*="_group"] + [class*="_group"]{border-top:1px solid var(--dsw-alias-border-l1)!important;' +
        'padding-top:10px!important}',
      PANEL + ' [class*="_groupHead"]{margin:0 0 2px!important;padding:0 2px!important;min-height:0!important}',
      PANEL + ' [class*="_groupTitle"]{font-size:11.5px!important;line-height:16px!important;font-weight:600!important;' +
        'letter-spacing:.04em!important;color:var(--dsw-alias-label-tertiary)!important}',
      PANEL + ' [class*="_groupMore"]{font-size:12px!important}',

      /* ---- the card list becomes a responsive grid ---- */
      PANEL + ' ul[class*="_cards"]{display:grid!important;' +
        'grid-template-columns:repeat(auto-fill,minmax(266px,1fr))!important;gap:2px!important}',

      /* ---- one card = icon, name, one-line description, switch ---- */
      CARD + '{border-radius:9px!important;padding:2px 7px!important;min-height:0!important;' +
        'height:auto!important;border:1px solid transparent!important}',
      CARD + ':hover{background:var(--dsw-alias-interactive-bg-hover)!important;' +
        'border-color:var(--dsw-alias-border-l2)!important}',
      CARD + ' [class*="_cardHead"]{gap:7px!important;align-items:center!important;padding:2px 0!important}',
      CARD + ' [class*="_cardIcon"]{width:22px!important;height:22px!important;border-radius:6px!important;flex:none!important}',
      CARD + ' [class*="_cardIcon"] :is(img,svg){width:17px!important;height:17px!important}',
      CARD + ' [class*="_cardMain"]{min-width:0!important;gap:0!important}',
      CARD + ' [class*="_titleRow"]{margin:0!important;gap:5px!important;flex-wrap:nowrap!important;' +
        'align-items:center!important;overflow:hidden!important}',
      CARD + ' [class*="_titleRow"] > *{flex:none!important;white-space:nowrap!important}',
      CARD + ' [class*="_cardTitle"]{font-size:12.5px!important;line-height:17px!important;font-weight:500!important;' +
        'overflow:hidden!important;text-overflow:ellipsis!important}',
      CARD + ' [class*="_cardDesc"]{font-size:11px!important;line-height:13.5px!important;margin:0!important;' +
        'color:var(--dsw-alias-label-tertiary)!important;display:-webkit-box!important;' +
        '-webkit-line-clamp:1!important;-webkit-box-orient:vertical!important;overflow:hidden!important}',
      CARD + ' [class*="_cardEnd"]{flex:none!important;min-width:0!important}',
      CARD + ' [class*="_cardEnd"] > *{transform:scale(.76)!important;transform-origin:right center!important}',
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
