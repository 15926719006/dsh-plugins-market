/**
 * Browser half of `@local/dsh-plan-quota` (套餐额度).
 *
 * Registers one chip into the official `sidebar.footer.action` list slot. On a
 * wide sidebar the chip positions itself (position: fixed, from its own zero-size
 * anchor's rect) into the empty right-hand space of the account launcher row,
 * to the right of the user name. On the collapsed rail it renders inline as a
 * compact ring. Opening the chip shows an opaque popover whose top tab bar
 * switches between OpenCode Go and Kimi; the chip follows the active tab.
 *
 * All numbers come from the Host routes `/plugins/plan-quota/go` and
 * `/plugins/plan-quota/kimi`; credentials never reach the browser.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-plan-quota',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'plan-quota'
    const ENDPOINTS = {
      go: '/plugins/plan-quota/go',
      kimi: '/plugins/plan-quota/kimi',
    }
    const PLAN_ORDER = ['go', 'kimi']
    const DEFAULT_PLAN = 'kimi'
    const STORAGE_KEY = 'dsh-plan-quota:active-plan'
    const WINDOW_ORDER = ['rolling', 'weekly', 'monthly']
    const POLL_IDLE_MS = 5 * 60 * 1000
    const POLL_OPEN_MS = 60 * 1000
    const PANEL_WIDTH = 300

    const zh = {
      'tab.go': 'OpenCode Go',
      'tab.kimi': 'Kimi',
      'chip.label.go': 'Go',
      'chip.label.kimi': 'Kimi',
      'chip.unknown': '{plan} 额度',
      'chip.reset': '{time} 刷新',
      'chip.resetSoon': '即将刷新',
      'chip.tip.rolling': '5 小时剩 {value}%',
      'chip.tip.weekly': '每周剩 {value}%',
      'chip.tip.monthly.kimi': '月度共享剩 {value}%',
      'chip.tip.monthly.go': '每月剩 {value}%',
      'chip.tip.ringRule': '圆环按最紧窗口标色',
      'panel.title': '套餐额度',
      'panel.refresh': '刷新',
      'panel.close': '关闭',
      'panel.loading': '读取中…',
      'panel.error': '额度读取失败',
      'panel.errorHint.go': '请确认凭据 OPENCODE_GO_API_KEY 可用',
      'panel.errorHint.kimi': '请确认凭据 KIMI_API_KEY 可用',
      'panel.retry': '重试',
      'panel.updated': '更新于 {time}',
      'panel.auto': '打开 60 秒 · 关闭 5 分钟刷新',
      'panel.stale': '刷新失败，显示上次结果',
      'window.rolling': '滚动（5 小时）',
      'window.weekly': '每周',
      'window.monthly': '每月',
      'window.monthTotal': '月度共享额度',
      'window.monthCode': '每月（Code）',
      'window.remaining': '剩余 {value}%',
      'window.usedGo': '已用 {value}%',
      'window.usedRatio': '已用 {value}%',
      'window.codeShare': 'Code 占 {code}% · 其他功能 {other}%',
      'window.reset': '{time} 重置',
      'window.unknown': '暂无数据',
      'extra.labelActive': '加油包（已开启）',
      'extra.labelInactive': '加油包（未开启）',
      'extra.balance': '余额 {amount}',
      'extra.sub': '总额 {total} · 订阅额度用尽后按量扣减',
    }

    const en = {
      'tab.go': 'OpenCode Go',
      'tab.kimi': 'Kimi',
      'chip.label.go': 'Go',
      'chip.label.kimi': 'Kimi',
      'chip.unknown': '{plan} quota',
      'chip.reset': 'resets {time}',
      'chip.resetSoon': 'resets soon',
      'chip.tip.rolling': '5h {value}% left',
      'chip.tip.weekly': 'weekly {value}% left',
      'chip.tip.monthly.kimi': 'monthly shared {value}% left',
      'chip.tip.monthly.go': 'monthly {value}% left',
      'chip.tip.ringRule': 'ring colored by tightest window',
      'panel.title': 'Plan quota',
      'panel.refresh': 'Refresh',
      'panel.close': 'Close',
      'panel.loading': 'Loading…',
      'panel.error': 'Could not read the quota',
      'panel.errorHint.go': 'Check that the OPENCODE_GO_API_KEY credential is available',
      'panel.errorHint.kimi': 'Check that the KIMI_API_KEY credential is available',
      'panel.retry': 'Retry',
      'panel.updated': 'Updated {time}',
      'panel.auto': '60s open · 5m closed',
      'panel.stale': 'Refresh failed; showing the last result',
      'window.rolling': 'Rolling (5h)',
      'window.weekly': 'Weekly',
      'window.monthly': 'Monthly',
      'window.monthTotal': 'Monthly shared pool',
      'window.monthCode': 'Monthly (Code)',
      'window.remaining': '{value}% left',
      'window.usedGo': '{value}% used',
      'window.usedRatio': '{value}% used',
      'window.codeShare': 'Code {code}% · other features {other}%',
      'window.reset': 'resets {time}',
      'window.unknown': 'No data',
      'extra.labelActive': 'Extra usage (active)',
      'extra.labelInactive': 'Extra usage (inactive)',
      'extra.balance': 'Balance {amount}',
      'extra.sub': 'Total {total} · used after plan quota runs out',
    }

    function dictOf(localeId) {
      return String(localeId === undefined || localeId === null ? '' : localeId).toLowerCase().startsWith('zh')
        ? zh
        : en
    }

    function translate(dict, key, params) {
      const template = dict[key] === undefined ? (en[key] === undefined ? key : en[key]) : dict[key]
      if (params === undefined) return template
      return template.replace(/\{(\w+)\}/g, (match, name) =>
        params[name] === undefined ? match : String(params[name]),
      )
    }

    function severityOf(remaining) {
      if (typeof remaining !== 'number' || !Number.isFinite(remaining)) return 'idle'
      if (remaining < 10) return 'error'
      if (remaining < 30) return 'warn'
      return 'ok'
    }

    function finiteOrNull(value) {
      return typeof value === 'number' && Number.isFinite(value) ? value : null
    }

    function clampPercent(value) {
      return Math.max(0, Math.min(100, value))
    }

    function summarizePlan(windows) {
      if (windows === null || typeof windows !== 'object') {
        return { remaining: null, severity: 'idle', resetsAt: null, monthlyRemaining: null }
      }
      const list = []
      for (const key of WINDOW_ORDER) {
        const entry = windows[key]
        if (entry !== null && typeof entry === 'object') {
          const rem = finiteOrNull(entry.remainingPercent)
          if (rem !== null) list.push({ remainingPercent: clampPercent(rem), resetsAt: entry.resetsAt })
        }
      }
      const monthlyEntry = windows.monthly
      const monthlyRaw =
        monthlyEntry !== null && typeof monthlyEntry === 'object'
          ? finiteOrNull(monthlyEntry.remainingPercent)
          : null
      const monthlyRemaining = monthlyRaw === null ? null : Math.round(clampPercent(monthlyRaw))
      if (list.length === 0) return { remaining: null, severity: 'idle', resetsAt: null, monthlyRemaining }

      const rollingEntry = windows.rolling
      const rollingRem =
        rollingEntry !== null && typeof rollingEntry === 'object'
          ? finiteOrNull(rollingEntry.remainingPercent)
          : null
      let primary = rollingEntry
      if (rollingRem === null) {
        primary = list.reduce((min, item) => (item.remainingPercent < min.remainingPercent ? item : min), list[0])
      }
      const primaryRem = rollingRem === null ? primary.remainingPercent : clampPercent(rollingRem)
      const minRemaining = list.reduce((min, item) => Math.min(min, item.remainingPercent), 100)
      return {
        remaining: Math.round(primaryRem),
        severity: severityOf(minRemaining),
        resetsAt: primary !== null && typeof primary.resetsAt === 'string' ? primary.resetsAt : null,
        monthlyRemaining,
      }
    }

    function patchPlanState(byPlan, plan, patch) {
      return { ...byPlan, [plan]: { ...byPlan[plan], ...patch } }
    }

    function chipTooltip(windows, plan, t, localeId, options = {}) {
      const planName = t(`tab.${plan}`)
      const opts = options || {}
      if (windows === null || typeof windows !== 'object') {
        return t('chip.unknown', { plan: planName }) + (opts.stale ? ` · ${t('panel.error')}` : '')
      }
      const segs = [planName]
      let count = 0
      const remOf = (entry) =>
        entry !== null && typeof entry === 'object' && finiteOrNull(entry.remainingPercent) !== null
          ? Math.round(clampPercent(entry.remainingPercent))
          : null
      const rollRem = remOf(windows.rolling)
      if (rollRem !== null) {
        segs.push(t('chip.tip.rolling', { value: rollRem }))
        count += 1
      }
      const weekRem = remOf(windows.weekly)
      if (plan !== 'kimi' && weekRem !== null) {
        segs.push(t('chip.tip.weekly', { value: weekRem }))
        count += 1
      }
      const monthRem = remOf(windows.monthly)
      if (monthRem !== null) {
        segs.push(t(plan === 'kimi' ? 'chip.tip.monthly.kimi' : 'chip.tip.monthly.go', { value: monthRem }))
        count += 1
      }
      if (count === 0) return t('chip.unknown', { plan: planName }) + (opts.stale ? ` · ${t('panel.error')}` : '')

      if (summarizePlan(windows).severity !== 'ok') segs.push(t('chip.tip.ringRule'))

      const now = typeof opts.now === 'number' && Number.isFinite(opts.now) ? opts.now : Date.now()
      const resetIso = windows.rolling && typeof windows.rolling.resetsAt === 'string' ? windows.rolling.resetsAt : null
      const resetAt = resetIso === null ? Number.NaN : Date.parse(resetIso)
      if (Number.isFinite(resetAt) && resetAt <= now) {
        segs.push(t('chip.resetSoon'))
      } else {
        const clock = formatResetClock(resetIso, localeId, now)
        if (clock !== null) segs.push(t('chip.reset', { time: clock }))
      }
      if (opts.stale) {
        if (typeof opts.fetchedAt === 'number' && Number.isFinite(opts.fetchedAt)) {
          segs.push(t('panel.updated', { time: formatTime(opts.fetchedAt) }))
        }
        segs.push(t('panel.error'))
      }
      return segs.join(' · ')
    }

    function formatResetClock(iso, localeId, now) {
      if (typeof iso !== 'string') return null
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return null
      const reference = new Date(typeof now === 'number' && Number.isFinite(now) ? now : Date.now())
      const sameDay =
        date.getFullYear() === reference.getFullYear() &&
        date.getMonth() === reference.getMonth() &&
        date.getDate() === reference.getDate()
      try {
        return new Intl.DateTimeFormat(dictOf(localeId) === zh ? 'zh-CN' : 'en-US', {
          ...(sameDay ? {} : { month: '2-digit', day: '2-digit' }),
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(date)
      } catch {
        return iso
      }
    }

    function formatTime(millis) {
      if (typeof millis !== 'number' || !Number.isFinite(millis)) return '—'
      try {
        return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }).format(
          new Date(millis),
        )
      } catch {
        return '—'
      }
    }

    function formatMoney(cents, currency, localeId) {
      const value = (typeof cents === 'number' && Number.isFinite(cents) ? cents : 0) / 100
      const code = typeof currency === 'string' && currency.length > 0 ? currency : 'CNY'
      try {
        return new Intl.NumberFormat(dictOf(localeId) === zh ? 'zh-CN' : 'en-US', {
          style: 'currency',
          currency: code,
        }).format(value)
      } catch {
        return value.toFixed(2)
      }
    }

    function rowModels(plan, windows, t, localeId) {
      const rows = []
      if (windows === null || typeof windows !== 'object') return rows
      const isKimi = plan === 'kimi'
      for (const key of WINDOW_ORDER) {
        const entry = windows[key]
        if (entry === null || typeof entry !== 'object') continue
        if (key === 'weekly' && isKimi) continue
        const usedRaw = finiteOrNull(entry.usedPercent)
        const remRaw = finiteOrNull(entry.remainingPercent)
        const remaining =
          remRaw !== null
            ? clampPercent(remRaw)
            : usedRaw !== null
              ? clampPercent(100 - usedRaw)
              : null
        const used =
          usedRaw !== null ? clampPercent(usedRaw) : remaining !== null ? clampPercent(100 - remaining) : null

        let label
        if (key === 'rolling') label = t('window.rolling')
        else if (key === 'weekly') label = t('window.weekly')
        else if (isKimi) label = entry.codeOnly === true ? t('window.monthCode') : t('window.monthTotal')
        else label = t('window.monthly')

        let breakdownText = null
        if (
          isKimi &&
          key === 'monthly' &&
          entry.codeOnly !== true &&
          finiteOrNull(entry.codeSharePercent) !== null &&
          finiteOrNull(entry.otherSharePercent) !== null
        ) {
          breakdownText = t('window.codeShare', {
            code: entry.codeSharePercent.toFixed(1),
            other: entry.otherSharePercent.toFixed(1),
          })
        }

        const resetText = formatResetClock(entry.resetsAt, localeId)
        rows.push({
          key,
          label,
          remaining,
          remainingText: remaining === null ? t('window.unknown') : t('window.remaining', { value: Math.round(remaining) }),
          usedText:
            used === null
              ? t('window.unknown')
              : isKimi
                ? t('window.usedRatio', { value: used.toFixed(1) })
                : t('window.usedGo', { value: Math.round(used) }),
          breakdownText,
          resetText,
          bucket: severityOf(remaining),
        })
      }
      return rows
    }

    function extraUsageModel(extraUsage, t, localeId) {
      if (extraUsage === null || typeof extraUsage !== 'object') return null
      const currency = typeof extraUsage.currency === 'string' ? extraUsage.currency : 'CNY'
      return {
        label: extraUsage.active === true ? t('extra.labelActive') : t('extra.labelInactive'),
        balanceText: t('extra.balance', {
          amount: formatMoney(extraUsage.balanceCents, currency, localeId),
        }),
        subText: t('extra.sub', {
          total: formatMoney(extraUsage.totalCents, currency, localeId),
        }),
      }
    }

    function readStoredPlan(storage) {
      try {
        if (storage === undefined || storage === null || typeof storage.getItem !== 'function') return DEFAULT_PLAN
        const value = storage.getItem(STORAGE_KEY)
        return PLAN_ORDER.includes(value) ? value : DEFAULT_PLAN
      } catch {
        return DEFAULT_PLAN
      }
    }

    function writeStoredPlan(storage, plan) {
      try {
        if (storage === undefined || storage === null || typeof storage.setItem !== 'function') return
        if (PLAN_ORDER.includes(plan)) storage.setItem(STORAGE_KEY, plan)
      } catch {
        // Storage disabled or full: selection still works for this session.
      }
    }

    function getLocalStorage() {
      try {
        return window.localStorage
      } catch {
        // Accessing window.localStorage itself can throw SecurityError when storage is blocked.
        return undefined
      }
    }

    function findLayoutContainer(el) {
      let cur = el === null || el === undefined ? null : el.parentElement
      for (let i = 0; cur !== null && cur !== undefined && i < 6; i += 1, cur = cur.parentElement) {
        if (typeof cur.getBoundingClientRect === 'function') {
          const r = cur.getBoundingClientRect()
          if (r.width > 0) return cur
        }
      }
      return null
    }

    const CHIP_FULL_MIN_WIDTH = 104
    const CHIP_PERCENT_MIN_WIDTH = 64
    const CHIP_SOLO_WIDTH = 24

    /**
     * Place the chip immediately after the account name (`labelRight + 10`), on the
     * account row's vertical center, never extending into right-hand host buttons
     * (such as「新版本」) or past the account container's right edge. Shrinks from
     * full `Kimi NN%` to `NN%` to ring-only when horizontal room is tight.
     */
    function computeNextToNameChip(labelRect, accountRect, containerRect, limitRight) {
      const top =
        accountRect !== null && typeof accountRect === 'object' && Number.isFinite(accountRect.top) && Number.isFinite(accountRect.height)
          ? Math.round(accountRect.top + accountRect.height / 2 - 12)
          : Math.round(containerRect.bottom + 14)
      const desiredLeft =
        labelRect !== null && typeof labelRect === 'object' && Number.isFinite(labelRect.right)
          ? Math.round(labelRect.right + 10)
          : Math.round(containerRect.left + 100)

      let rightLimit = Math.min(
        accountRect !== null && typeof accountRect === 'object' && Number.isFinite(accountRect.right)
          ? accountRect.right - 8
          : Number.POSITIVE_INFINITY,
        containerRect.right - 8,
      )
      if (typeof limitRight === 'number' && Number.isFinite(limitRight)) {
        rightLimit = Math.min(rightLimit, limitRight - 8)
      }

      const avail = rightLimit - desiredLeft
      if (avail >= CHIP_FULL_MIN_WIDTH) return { left: desiredLeft, top, mode: 'full' }
      if (avail >= CHIP_PERCENT_MIN_WIDTH) return { left: desiredLeft, top, mode: 'percent' }
      const soloLeft = Math.max(containerRect.left, Math.min(desiredLeft, rightLimit - CHIP_SOLO_WIDTH))
      return { left: Math.round(soloLeft), top, mode: 'ring' }
    }

    function computeRightObstacleLeft(candidateRects, rowCenterY) {
      let minLeft = null
      for (const r of candidateRects) {
        if (
          r === null ||
          typeof r !== 'object' ||
          !(r.width > 0) ||
          !Number.isFinite(r.left) ||
          !Number.isFinite(r.top) ||
          !Number.isFinite(r.height)
        ) {
          continue
        }
        const centerY = r.top + r.height / 2
        if (Math.abs(centerY - rowCenterY) > 16) continue
        if (minLeft === null || r.left < minLeft) minLeft = r.left
      }
      return minLeft
    }

    function chipTextFor(mode, plan, remaining, t) {
      if (mode === 'ring') return null
      const hasRem = typeof remaining === 'number' && Number.isFinite(remaining)
      if (mode === 'percent') return hasRem ? `${remaining}%` : t(`chip.label.${plan}`)
      return hasRem ? `${t(`chip.label.${plan}`)} ${remaining}%` : t(`chip.label.${plan}`)
    }

    /** Read-only geometry of our footer slot, the account label and host row buttons. */
    function collectLayoutInfo(anchorEl, chipEl, panelEl) {
      const container = findLayoutContainer(anchorEl)
      const containerRect =
        container !== null
          ? container.getBoundingClientRect()
          : anchorEl.getBoundingClientRect()

      let footArea = container
      let acctBtn = null
      for (let i = 0; footArea !== null && i < 5; i += 1) {
        if (typeof footArea.querySelector === 'function') {
          const candidate = footArea.querySelector('button[aria-haspopup="menu"]')
          if (candidate !== null && candidate !== chipEl) {
            acctBtn = candidate
            break
          }
        }
        footArea = footArea.parentElement
      }

      let labelRect = null
      let accountRect = null
      let limitRight = null
      if (acctBtn !== null && typeof acctBtn.getBoundingClientRect === 'function') {
        accountRect = acctBtn.getBoundingClientRect()
        const spans = [...acctBtn.querySelectorAll('span')].filter(
          (s) => (s.textContent || '').trim().length > 0 && !s.querySelector('svg'),
        )
        const labelEl = spans[spans.length - 1]
        if (labelEl !== undefined) {
          const lr = labelEl.getBoundingClientRect()
          if (lr.width > 0) labelRect = lr
        }
        const obstacleRects = [...footArea.querySelectorAll('button')]
          .filter(
            (b) =>
              b !== chipEl &&
              (chipEl === null || !chipEl.contains(b)) &&
              !acctBtn.contains(b) &&
              (panelEl === null || !panelEl.contains(b)) &&
              (container === null || !container.contains(b)),
          )
          .map((b) => b.getBoundingClientRect())
        const rowCenterY = accountRect.top + accountRect.height / 2
        limitRight = computeRightObstacleLeft(obstacleRects, rowCenterY)
      }

      return {
        containerRect,
        labelRect,
        accountRect,
        limitRight,
        chipRect: chipEl !== null && typeof chipEl.getBoundingClientRect === 'function' ? chipEl.getBoundingClientRect() : null,
      }
    }

    function computePanelPlacement(anchorRect, chipTop, viewportWidth, viewportHeight) {
      const width = Math.max(40, Math.min(PANEL_WIDTH, viewportWidth - 16))
      const maxLeft = Math.max(0, viewportWidth - width)
      const left = Math.max(0, Math.min(Math.max(0, anchorRect.left), maxLeft))
      return {
        left,
        bottom: Math.max(8, viewportHeight - chipTop + 4),
        width,
        maxHeight: Math.max(120, Math.min(chipTop - 16, viewportHeight - 24)),
      }
    }

    function computePlacements(layoutInput, viewportWidth, viewportHeight, narrow) {
      const input = layoutInput || {}
      const containerRect = input.containerRect
      if (narrow) {
        const ref = input.chipRect || containerRect
        return {
          chip: null,
          panel: computePanelPlacement({ left: ref.left }, ref.top, viewportWidth, viewportHeight),
        }
      }
      const layout = computeNextToNameChip(
        input.labelRect || null,
        input.accountRect || null,
        containerRect,
        input.limitRight === undefined ? null : input.limitRight,
      )
      const chip = { left: layout.left, top: layout.top, mode: layout.mode }
      return {
        chip,
        panel: computePanelPlacement(containerRect, layout.top, viewportWidth, viewportHeight),
      }
    }

    function samePlacement(a, b) {
      if (a === b) return true
      if (a === null || b === null || a === undefined || b === undefined) return false
      const chipEqual =
        a.chip === null || b.chip === null
          ? a.chip === b.chip
          : a.chip.left === b.chip.left && a.chip.top === b.chip.top && a.chip.mode === b.chip.mode
      if (!chipEqual) return false
      if (a.panel === null || b.panel === null) return a.panel === b.panel
      return (
        a.panel.left === b.panel.left &&
        a.panel.bottom === b.panel.bottom &&
        a.panel.width === b.panel.width &&
        a.panel.maxHeight === b.panel.maxHeight
      )
    }

    function buildRowElements(models, t) {
      const out = []
      models.forEach((row, index) => {
        if (index > 0) out.push(h('div', { key: `sep-${row.key}`, className: 'pq-sep' }))
        out.push(
          h(
            'div',
            { key: row.key, className: 'pq-row' },
            h(
              'div',
              { className: 'pq-row-head' },
              h('span', { className: 'pq-k' }, row.label),
              h('span', { className: `pq-v pq-${row.bucket}` }, row.remainingText),
            ),
            h(
              'div',
              { className: 'pq-bar' },
              h('span', {
                className: `pq-bar-fill pq-${row.bucket}`,
                style: { width: row.remaining === null ? '0%' : `${Math.round(row.remaining)}%` },
              }),
            ),
            h(
              'div',
              { className: 'pq-sub' },
              row.usedText,
              row.resetText === null ? null : ` · ${t('window.reset', { time: row.resetText })}`,
            ),
            row.breakdownText === null ? null : h('div', { className: 'pq-sub pq-breakdown' }, row.breakdownText),
          ),
        )
      })
      return out
    }

    function buildBody({ plan, windows, extraModel, phase, rows, t, localeId, onRetry }) {
      if (windows !== null) {
        const nodes = buildRowElements(rows, t)
        if (plan === 'kimi' && extraModel !== null) {
          nodes.push(h('div', { key: 'sep-extra', className: 'pq-sep' }))
          nodes.push(
            h(
              'div',
              { key: 'extra', className: 'pq-row' },
              h(
                'div',
                { className: 'pq-row-head' },
                h('span', { className: 'pq-k' }, extraModel.label),
                h('span', { className: 'pq-v' }, extraModel.balanceText),
              ),
              h('div', { className: 'pq-sub pq-extra-sub' }, extraModel.subText),
            ),
          )
        }
        if (nodes.length === 0) return h('div', { className: 'pq-note' }, t('window.unknown'))
        return nodes
      }
      if (phase === 'error') {
        return h(
          'div',
          { className: 'pq-note pq-error' },
          h('div', { className: 'pq-error-title' }, t('panel.error')),
          h('div', { className: 'pq-error-hint' }, t(`panel.errorHint.${plan}`)),
          h('button', { type: 'button', className: 'pq-retry', onClick: onRetry }, t('panel.retry')),
        )
      }
      return h('div', { className: 'pq-note' }, t('panel.loading'))
    }

    function buildPanel({
      t,
      placement,
      plan,
      onSelectPlan,
      onTabKeyDown,
      tabRefs,
      refreshing,
      data,
      phase,
      body,
      panelRef,
      onRefresh,
      onClose,
    }) {
      if (placement === null) return null
      let footLeft
      if (phase === 'error') footLeft = data !== null ? t('panel.stale') : t('panel.error')
      else footLeft = data === null ? t('panel.loading') : t('panel.updated', { time: formatTime(data.fetchedAt) })

      return h(
        'div',
        {
          key: 'panel',
          ref: panelRef,
          className: 'pq-panel',
          role: 'dialog',
          'aria-label': t('panel.title'),
          style: {
            left: `${placement.left}px`,
            bottom: `${placement.bottom}px`,
            width: `${placement.width}px`,
            maxHeight: `${placement.maxHeight}px`,
          },
        },
        h(
          'div',
          { className: 'pq-head' },
          h(
            'div',
            { className: 'pq-tabs', role: 'tablist', 'aria-label': t('panel.title') },
            PLAN_ORDER.map((key) =>
              h(
                'button',
                {
                  key,
                  ref: (el) => {
                    if (tabRefs !== null && typeof tabRefs === 'object' && tabRefs.current !== null) {
                      tabRefs.current[key] = el
                    }
                  },
                  type: 'button',
                  role: 'tab',
                  id: `pq-tab-${key}`,
                  'aria-selected': plan === key,
                  className: `pq-tab${plan === key ? ' pq-tab-active' : ''}`,
                  onClick: () => onSelectPlan(key),
                  onKeyDown: onTabKeyDown,
                },
                t(`tab.${key}`),
              ),
            ),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'pq-tool',
              title: t('panel.refresh'),
              'aria-label': t('panel.refresh'),
              disabled: refreshing === true,
              onClick: onRefresh,
            },
            '↻',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'pq-tool',
              title: t('panel.close'),
              'aria-label': t('panel.close'),
              onClick: onClose,
            },
            '×',
          ),
        ),
        h('div', { className: 'pq-body', role: 'tabpanel' }, body),
        h(
          'div',
          { className: 'pq-foot' },
          h('span', null, footLeft),
          h('span', null, t('panel.auto')),
        ),
      )
    }

    function createChip(ctx) {
      const localeNow = () => ctx.locale.getSnapshot().active

      return function PlanQuotaChip(props) {
        const localeId = React.useSyncExternalStore(
          (onStoreChange) => ctx.locale.subscribe(onStoreChange),
          localeNow,
          localeNow,
        )
        const t = (key, params) => translate(dictOf(localeId), key, params)

        const [plan, setPlan] = React.useState(() => readStoredPlan(getLocalStorage()))
        const [byPlan, setByPlan] = React.useState(() => ({
          go: { phase: 'loading', data: null, refreshing: false },
          kimi: { phase: 'loading', data: null, refreshing: false },
        }))
        const [open, setOpen] = React.useState(false)
        const [placement, setPlacement] = React.useState(null)
        const anchorRef = React.useRef(null)
        const buttonRef = React.useRef(null)
        const panelRef = React.useRef(null)
        const busyRef = React.useRef({ go: false, kimi: false })
        const tabRefs = React.useRef({})
        const narrow = props.wide === false

        const load = React.useCallback((targetPlan) => {
          if (!Object.prototype.hasOwnProperty.call(ENDPOINTS, targetPlan)) return
          if (busyRef.current[targetPlan]) return
          busyRef.current[targetPlan] = true
          setByPlan((prev) => patchPlanState(prev, targetPlan, { refreshing: true }))
          fetch(ENDPOINTS[targetPlan], { cache: 'no-store', headers: { accept: 'application/json' } })
            .then(async (response) => {
              const payload = await response.json().catch(() => null)
              if (!response.ok || payload === null || payload.ok !== true) {
                throw new Error(`plan-quota: HTTP ${response.status}`)
              }
              setByPlan((prev) => patchPlanState(prev, targetPlan, { phase: 'ready', data: payload, refreshing: false }))
            })
            .catch(() => {
              setByPlan((prev) => patchPlanState(prev, targetPlan, { phase: 'error', refreshing: false }))
            })
            .finally(() => {
              busyRef.current[targetPlan] = false
            })
        }, [])

        const selectPlan = React.useCallback((nextPlan) => {
          if (!PLAN_ORDER.includes(nextPlan)) return
          setPlan(nextPlan)
          writeStoredPlan(getLocalStorage(), nextPlan)
        }, [])

        const place = React.useCallback(() => {
          const anchor = anchorRef.current
          if (anchor === null) return
          const info = collectLayoutInfo(anchor, buttonRef.current, panelRef.current)
          if (info.containerRect === null || !(info.containerRect.width > 0)) return
          const vw = window.innerWidth
          const vh = window.innerHeight
          const next = computePlacements(info, vw, vh, narrow)
          setPlacement((prev) => (samePlacement(prev, next) ? prev : next))
        }, [narrow])

        React.useEffect(() => {
          load('go')
          load('kimi')
          const id = window.setInterval(
            () => {
              load('go')
              load('kimi')
            },
            open ? POLL_OPEN_MS : POLL_IDLE_MS,
          )
          return () => window.clearInterval(id)
        }, [open, load])

        React.useLayoutEffect(() => {
          // Initial shell entry transitions can move `footArea` by a few px
          // after first paint without firing resize. Track our own anchor on
          // rAF for a bounded window (~3s), and restart on later layout
          // transitions / ancestor resizes. `place` bails out via samePlacement
          // so still frames never re-render.
          let rafId = null
          let frames = 0
          const tick = () => {
            rafId = null
            place()
            frames += 1
            if (frames < 180) rafId = window.requestAnimationFrame(tick)
          }
          const startSettle = () => {
            if (rafId !== null) window.cancelAnimationFrame(rafId)
            frames = 0
            rafId = window.requestAnimationFrame(tick)
          }
          place()
          startSettle()
          const onReposition = () => startSettle()
          const onTransitionEnd = (event) => {
            if (panelRef.current !== null && panelRef.current.contains(event.target)) return
            startSettle()
          }
          window.addEventListener('resize', onReposition)
          window.addEventListener('scroll', onReposition, true)
          window.addEventListener('transitionend', onTransitionEnd, true)
          window.addEventListener('animationend', onTransitionEnd, true)
          let observer = null
          const observed =
            findLayoutContainer(anchorRef.current) !== null
              ? findLayoutContainer(anchorRef.current)
              : anchorRef.current !== null
                ? anchorRef.current.parentElement
                : null
          if (typeof window.ResizeObserver === 'function' && observed !== null && observed !== undefined) {
            observer = new window.ResizeObserver(onReposition)
            observer.observe(observed)
          }
          // Host's「新版本」/connection buttons mount and unmount dynamically inside
          // the account row; watch DOM insertions/removals there (not attributes, so
          // our own style updates never retrigger it) to re-avoid obstacles.
          let mutationObserver = null
          const footArea =
            observed !== null && observed !== undefined
              ? (() => {
                  let cur = observed.parentElement
                  for (let i = 0; cur !== null && i < 5; i += 1, cur = cur.parentElement) {
                    if (typeof cur.querySelector === 'function' && cur.querySelector('button[aria-haspopup="menu"]') !== null) {
                      return cur
                    }
                  }
                  return observed.parentElement
                })()
              : null
          if (typeof window.MutationObserver === 'function' && footArea !== null && footArea !== undefined) {
            mutationObserver = new window.MutationObserver((records) => {
              const relevant = records.some((m) => {
                const t = m.target
                if (buttonRef.current !== null && buttonRef.current.contains(t)) return false
                if (panelRef.current !== null && panelRef.current.contains(t)) return false
                return true
              })
              if (relevant) place()
            })
            mutationObserver.observe(footArea, { childList: true, characterData: true, subtree: true, attributes: false })
          }
          return () => {
            if (rafId !== null) window.cancelAnimationFrame(rafId)
            if (observer !== null) observer.disconnect()
            if (mutationObserver !== null) mutationObserver.disconnect()
            window.removeEventListener('resize', onReposition)
            window.removeEventListener('scroll', onReposition, true)
            window.removeEventListener('transitionend', onTransitionEnd, true)
            window.removeEventListener('animationend', onTransitionEnd, true)
          }
        }, [place])

        React.useLayoutEffect(() => {
          if (open) place()
        }, [open, place])

        React.useEffect(() => {
          if (!open) return undefined
          const onKeyDown = (event) => {
            if (event.key === 'Escape') setOpen(false)
          }
          const onPointerDown = (event) => {
            const panel = panelRef.current
            const chip = buttonRef.current
            if (panel !== null && panel.contains(event.target)) return
            if (chip !== null && chip.contains(event.target)) return
            setOpen(false)
          }
          document.addEventListener('keydown', onKeyDown)
          document.addEventListener('mousedown', onPointerDown, true)
          return () => {
            document.removeEventListener('keydown', onKeyDown)
            document.removeEventListener('mousedown', onPointerDown, true)
          }
        }, [open, place])

        const onTabKeyDown = React.useCallback(
          (event) => {
            if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
            event.preventDefault()
            const idx = Math.max(0, PLAN_ORDER.indexOf(plan))
            const delta = event.key === 'ArrowRight' ? 1 : -1
            const nextPlan = PLAN_ORDER[(idx + delta + PLAN_ORDER.length) % PLAN_ORDER.length]
            selectPlan(nextPlan)
            const target = tabRefs.current === null ? null : tabRefs.current[nextPlan]
            if (target !== null && target !== undefined && typeof target.focus === 'function') target.focus()
          },
          [plan, selectPlan],
        )

        const slice = byPlan[plan] || { phase: 'loading', data: null, refreshing: false }
        const data = slice.data
        const windows = data !== null && data.windows !== undefined && data.windows !== null ? data.windows : null
        const summary = summarizePlan(windows)
        const stale = slice.phase === 'error'
        const now = Date.now()
        const chipTitle = chipTooltip(windows, plan, t, localeId, {
          now,
          stale,
          fetchedAt: data === null ? undefined : data.fetchedAt,
        })

        const chipMode = narrow
          ? 'ring'
          : placement !== null && placement.chip !== null
            ? placement.chip.mode
            : 'full'
        const chipText = chipTextFor(chipMode, plan, summary.remaining, t)

        const ringRadius = 6.2
        const ringLength = 2 * Math.PI * ringRadius
        const ringArc = summary.remaining === null ? 0 : (summary.remaining / 100) * ringLength
        const ring = h(
          'svg',
          {
            key: 'ring',
            className: 'pq-ring',
            viewBox: '0 0 16 16',
            width: 16,
            height: 16,
            'aria-hidden': 'true',
            focusable: 'false',
          },
          h('circle', {
            cx: 8,
            cy: 8,
            r: ringRadius,
            fill: 'none',
            stroke: 'currentColor',
            strokeOpacity: 0.2,
            strokeWidth: 2.2,
          }),
          h('circle', {
            cx: 8,
            cy: 8,
            r: ringRadius,
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 2.2,
            strokeLinecap: 'round',
            strokeDasharray: `${ringArc} ${ringLength - ringArc}`,
            transform: 'rotate(-90 8 8)',
          }),
        )

        const chipStyle = narrow
          ? undefined
          : placement === null || placement.chip === null
            ? { position: 'fixed', left: '8px', top: '0px', visibility: 'hidden' }
            : { position: 'fixed', left: `${placement.chip.left}px`, top: `${placement.chip.top}px` }

        const sizeClass =
          narrow || chipMode === 'ring' ? ' pq-compact' : chipMode === 'percent' ? ' pq-chip-pct' : ''
        const chipClassName = `pq-chip pq-${summary.severity}${sizeClass}${narrow ? '' : ' pq-fixed'}`

        const chip = h(
          'button',
          {
            key: 'chip',
            ref: buttonRef,
            type: 'button',
            className: chipClassName,
            style: chipStyle,
            title: chipTitle,
            'aria-label': chipTitle,
            'aria-haspopup': 'dialog',
            'aria-expanded': open ? 'true' : 'false',
            onClick: () => {
              if (!open) place()
              setOpen(!open)
            },
          },
          ring,
          chipText === null ? null : h('span', { className: 'pq-chip-text' }, chipText),
        )

        const rows = rowModels(plan, windows, t, localeId)
        const extraModel = plan === 'kimi' && data !== null ? extraUsageModel(data.extraUsage, t, localeId) : null
        const body = buildBody({
          plan,
          windows,
          extraModel,
          phase: slice.phase,
          rows,
          t,
          localeId,
          onRetry: () => load(plan),
        })

        const panel = open
          ? buildPanel({
              t,
              placement: placement === null ? computePanelPlacement({ left: 8 }, 800, window.innerWidth || 1440, window.innerHeight || 900) : placement.panel,
              plan,
              onSelectPlan: selectPlan,
              onTabKeyDown,
              tabRefs,
              refreshing: slice.refreshing,
              data,
              phase: slice.phase,
              body,
              panelRef,
              onRefresh: () => load(plan),
              onClose: () => setOpen(false),
            })
          : null

        return h(
          React.Fragment,
          null,
          h('style', { key: 'css' }, CSS),
          h('span', {
            key: 'anchor',
            ref: anchorRef,
            className: 'pq-anchor',
            style: { position: 'fixed', left: '0px', top: '0px', width: 0, height: 0, pointerEvents: 'none' },
            'aria-hidden': 'true',
          }),
          chip,
          panel,
        )
      }
    }

    const CSS = `
.pq-chip{box-sizing:border-box;display:inline-flex;align-items:center;gap:5px;height:24px;max-width:128px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background-color .15s}
.pq-chip:hover{background-color:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.pq-chip:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.pq-chip.pq-ok .pq-ring{color:var(--dsw-alias-brand-primary)}
.pq-chip.pq-warn .pq-ring{color:var(--dsw-alias-state-warn-primary)}
.pq-chip.pq-error .pq-ring{color:var(--dsw-alias-state-error-primary)}
.pq-chip.pq-idle .pq-ring{color:var(--dsw-alias-label-tertiary)}
.pq-chip.pq-compact{width:24px;max-width:24px;padding:0;justify-content:center;gap:0}
.pq-chip.pq-chip-pct{padding:0 6px;max-width:100px}
.pq-chip.pq-fixed{z-index:40}
.pq-chip-text{min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-label-primary);font-weight:500;font-variant-numeric:tabular-nums}
.pq-ring{flex:none;display:block}
.pq-panel{position:fixed;z-index:1100;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;isolation:isolate;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2,#fff);border-radius:var(--dsw-radius-lg,16px);box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px rgba(0,0,0,.16),0 3px 8px rgba(0,0,0,.04),0 0 20px rgba(0,0,0,.05));font-size:13px;line-height:20px;padding:4px}
.pq-head{display:flex;align-items:center;gap:4px;flex:0 0 auto;padding:2px 2px 6px 6px;border-bottom:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1))}
.pq-tabs{display:inline-flex;align-items:center;flex:1 1 auto;min-width:0;gap:2px;padding:2px;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-skeleton,rgba(0,0,0,.05))}
.pq-tab{box-sizing:border-box;flex:1 1 0%;min-width:0;height:24px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:20px;font-weight:500;cursor:pointer;white-space:nowrap}
.pq-tab:hover{color:var(--dsw-alias-label-primary)}
.pq-tab.pq-tab-active{background:var(--dsw-alias-bg-layer-2,#fff);color:var(--dsw-alias-label-primary);box-shadow:0 0 0 .5px var(--dsw-alias-border-l2,rgba(0,0,0,.1))}
.pq-tab:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-1px}
.pq-tool{width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;margin:0;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:15px;line-height:1;cursor:pointer}
.pq-tool:hover{background-color:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.pq-tool:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.pq-tool:disabled{opacity:.4;cursor:default}
.pq-body{flex:1 1 auto;min-height:0;overflow-y:auto;padding:0 0 4px}
.pq-row{display:flex;flex-direction:column;gap:6px;box-sizing:border-box;min-height:34px;padding:8px 8px 6px}
.pq-sep{height:.5px;margin:2px 8px;background:var(--dsw-alias-border-l2,rgba(0,0,0,.1))}
.pq-row-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.pq-k{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;white-space:nowrap}
.pq-v{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap}
.pq-v.pq-warn{color:var(--dsw-alias-state-warn-primary)}
.pq-v.pq-error{color:var(--dsw-alias-state-error-primary)}
.pq-bar{position:relative;height:2px;border-radius:1px;overflow:hidden;background:var(--dsw-alias-bg-skeleton,rgba(0,0,0,.04))}
.pq-bar-fill{display:block;height:100%;border-radius:1px;background:var(--dsw-alias-brand-primary);transition:width .3s}
.pq-bar-fill.pq-warn{background:var(--dsw-alias-state-warn-primary)}
.pq-bar-fill.pq-error{background:var(--dsw-alias-state-error-primary)}
.pq-bar-fill.pq-idle{background:var(--dsw-alias-label-tertiary)}
.pq-sub{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:15px;font-variant-numeric:tabular-nums}
.pq-breakdown{margin-top:-2px}
.pq-extra-sub{margin-top:-2px}
.pq-note{padding:12px 8px 14px;color:var(--dsw-alias-label-secondary)}
.pq-error-title{color:var(--dsw-alias-state-error-primary);font-size:13px;line-height:20px;font-weight:500}
.pq-error-hint{margin-top:2px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:15px}
.pq-retry{margin-top:10px;display:inline-flex;align-items:center;height:28px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.12));border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}
.pq-retry:hover{background-color:var(--dsw-alias-interactive-bg-hover)}
.pq-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px 4px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:15px}
.pq-foot span{white-space:nowrap}
`

    const inject = ['slots', 'locale']

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'plan-quota: dictionaries')
      const Chip = createChip(ctx)
      ctx.slots.inject('sidebar.footer.action', () =>
        ctx.slots.register(
          {
            name: 'sidebar.footer.action',
            id: 'plan-quota',
            order: 10,
          },
          Chip,
        ),
      )
    }

    return {
      apply,
      inject,
      _internals: {
        PLAN_ORDER,
        DEFAULT_PLAN,
        STORAGE_KEY,
        ENDPOINTS,
        dictOf,
        translate,
        severityOf,
        summarizePlan,
        chipTooltip,
        patchPlanState,
        rowModels,
        extraUsageModel,
        formatResetClock,
        formatTime,
        formatMoney,
        readStoredPlan,
        writeStoredPlan,
        getLocalStorage,
        findLayoutContainer,
        computeNextToNameChip,
        computeRightObstacleLeft,
        chipTextFor,
        collectLayoutInfo,
        computePanelPlacement,
        computePlacements,
        samePlacement,
        buildRowElements,
        buildBody,
        buildPanel,
        createChip,
      },
    }
  },
})
