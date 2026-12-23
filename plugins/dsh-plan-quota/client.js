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
      'chip.title': '{plan} · 5 小时剩 {remaining}%',
      'chip.unknown': '{plan} 额度',
      'chip.reset': '{time} 刷新',
      'chip.resetSoon': '即将刷新',
      'chip.monthly.kimi': '月度共享剩 {value}%',
      'chip.monthly.go': '月度剩 {value}%',
      'panel.title': '套餐额度',
      'panel.refresh': '刷新',
      'panel.close': '关闭',
      'panel.loading': '读取中…',
      'panel.error': '额度读取失败',
      'panel.errorHint.go': '请确认凭据 OPENCODE_GO_API_KEY 可用',
      'panel.errorHint.kimi': '请确认凭据 KIMI_API_KEY 可用',
      'panel.retry': '重试',
      'panel.updated': '更新于 {time}',
      'panel.auto': '每 60 秒自动刷新',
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
      'chip.title': '{plan} · 5h {remaining}% left',
      'chip.unknown': '{plan} quota',
      'chip.reset': 'resets {time}',
      'chip.resetSoon': 'resets soon',
      'chip.monthly.kimi': 'monthly shared {value}% left',
      'chip.monthly.go': 'monthly {value}% left',
      'panel.title': 'Plan quota',
      'panel.refresh': 'Refresh',
      'panel.close': 'Close',
      'panel.loading': 'Loading…',
      'panel.error': 'Could not read the quota',
      'panel.errorHint.go': 'Check that the OPENCODE_GO_API_KEY credential is available',
      'panel.errorHint.kimi': 'Check that the KIMI_API_KEY credential is available',
      'panel.retry': 'Retry',
      'panel.updated': 'Updated {time}',
      'panel.auto': 'Refreshes every 60s',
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

    function computeChipPlacement(anchorRect, viewportWidth) {
      return {
        top: Math.round(anchorRect.bottom + 14),
        right: Math.max(8, Math.round(viewportWidth - anchorRect.right + 10)),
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

        const [plan, setPlan] = React.useState(() => readStoredPlan(window.localStorage))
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
          writeStoredPlan(window.localStorage, nextPlan)
        }, [])

        const place = React.useCallback(() => {
          const anchor = anchorRef.current
          if (anchor === null || typeof anchor.getBoundingClientRect !== 'function') return
          const rect = anchor.getBoundingClientRect()
          const vw = window.innerWidth
          const vh = window.innerHeight
          const chipPlacement = computeChipPlacement(rect, vw)
          setPlacement({
            chip: chipPlacement,
            panel: computePanelPlacement(rect, chipPlacement.top, vw, vh),
          })
        }, [])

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

        React.useEffect(() => {
          place()
          const onReposition = () => place()
          window.addEventListener('resize', onReposition)
          window.addEventListener('scroll', onReposition, true)
          return () => {
            window.removeEventListener('resize', onReposition)
            window.removeEventListener('scroll', onReposition, true)
          }
        }, [place, plan])

        React.useEffect(() => {
          if (!open) return undefined
          place()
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
        const narrow = props.wide === false
        const stale = slice.phase === 'error'
        const now = Date.now()
        const resetAt = summary.resetsAt === null ? Number.NaN : Date.parse(summary.resetsAt)
        const resetDue = Number.isFinite(resetAt) && resetAt <= now
        const resetClock = resetDue ? null : formatResetClock(summary.resetsAt, localeId, now)
        const resetText = resetDue
          ? t('chip.resetSoon')
          : resetClock === null
            ? null
            : t('chip.reset', { time: resetClock })

        const planName = t(`tab.${plan}`)
        let chipTitle =
          summary.remaining === null
            ? t('chip.unknown', { plan: planName })
            : t('chip.title', { plan: planName, remaining: summary.remaining })
        if (resetText !== null) chipTitle += ` · ${resetText}`
        if (summary.monthlyRemaining !== null) {
          chipTitle += ` · ${t(`chip.monthly.${plan}`, { value: summary.monthlyRemaining })}`
        }
        if (stale) chipTitle += ` · ${t('panel.error')}`

        const chipText = narrow
          ? null
          : summary.remaining === null
            ? t(`chip.label.${plan}`)
            : `${t(`chip.label.${plan}`)} ${summary.remaining}%`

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

        const chipStyle =
          narrow || placement === null
            ? undefined
            : { position: 'fixed', top: `${placement.chip.top}px`, right: `${placement.chip.right}px` }

        const chip = h(
          'button',
          {
            key: 'chip',
            ref: buttonRef,
            type: 'button',
            className: `pq-chip pq-${summary.severity}${narrow ? ' pq-compact' : ''}${!narrow && placement !== null ? ' pq-fixed' : ''}`,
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
          h('span', { key: 'anchor', ref: anchorRef, className: 'pq-anchor', 'aria-hidden': 'true' }),
          chip,
          panel,
        )
      }
    }

    const CSS = `
.pq-anchor{flex:0 0 0px;width:0;min-height:0;align-self:stretch;pointer-events:none}
.pq-chip{box-sizing:border-box;display:inline-flex;align-items:center;gap:5px;height:24px;max-width:128px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background-color .15s}
.pq-chip:hover{background-color:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.pq-chip:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.pq-chip.pq-ok .pq-ring{color:var(--dsw-alias-brand-primary)}
.pq-chip.pq-warn .pq-ring{color:var(--dsw-alias-state-warn-primary)}
.pq-chip.pq-error .pq-ring{color:var(--dsw-alias-state-error-primary)}
.pq-chip.pq-idle .pq-ring{color:var(--dsw-alias-label-tertiary)}
.pq-chip.pq-compact{width:24px;max-width:24px;padding:0;justify-content:center;gap:0}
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
        patchPlanState,
        rowModels,
        extraUsageModel,
        formatResetClock,
        formatTime,
        formatMoney,
        readStoredPlan,
        writeStoredPlan,
        computeChipPlacement,
        computePanelPlacement,
        buildRowElements,
        buildBody,
        buildPanel,
        createChip,
      },
    }
  },
})
