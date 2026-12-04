/**
 * Browser half of `@local/dsh-dot`.
 *
 * Two seats, same wiring as `workbench`:
 * - `sidebar.panellist`: the Dot entry in the left rail (id is also the page key)
 * - `main`: the whole page it opens onto
 *
 * The page is a window onto a real agent: it shows the Dot's name, whether it
 * is running, the instructions it works from, what it has done lately, and the
 * wake-up rules that make it act on its own. Talking to it goes through the Host
 * into its own Session, so the conversation is an ordinary DSH Session that the
 * user can also open in full.
 *
 * @module @local/dsh-dot
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-dot',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    /** Left rail entry id, and the `main` key it selects. */
    const PANEL_ID = 'dot'

    const STATE_ROUTE = '/api/dot/state'
    const CONFIG_ROUTE = '/api/dot/config'
    const ASK_ROUTE = '/api/dot/ask'
    const OPEN_ROUTE = '/api/dot/open'
    const AUTOMATION_ROUTE = '/api/dot/automations'

    /** How often the page re-reads the Dot's state. */
    const POLL_MS = 4000

    const C = {
      base: 'var(--dsw-alias-bg-base)',
      layer1: 'var(--dsw-alias-bg-layer-1)',
      layer2: 'var(--dsw-alias-bg-layer-2)',
      border1: 'var(--dsw-alias-border-l1)',
      border2: 'var(--dsw-alias-border-l2)',
      label1: 'var(--dsw-alias-label-primary)',
      label2: 'var(--dsw-alias-label-secondary)',
      brand: 'var(--dsw-alias-brand-primary)',
      success: 'var(--dsw-alias-state-success-primary)',
      idle: 'var(--dsw-alias-state-idle-primary)',
      error: 'var(--dsw-alias-state-error-primary)',
    }

    const styles = {
      page: {
        height: '100%',
        overflowY: 'auto',
        background: C.base,
        color: C.label1,
        font: '13px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif',
      },
      shell: { maxWidth: 780, margin: '0 auto', padding: '30px 28px 64px' },
      hero: { display: 'flex', alignItems: 'center', gap: 16, marginBottom: 22 },
      name: { fontSize: 22, fontWeight: 650, letterSpacing: '-0.01em' },
      sub: { fontSize: 12, color: C.label2, marginTop: 2 },
      card: {
        border: `1px solid ${C.border1}`,
        borderRadius: 12,
        background: C.layer1,
        padding: '14px 16px',
        marginBottom: 14,
      },
      cardTitle: { fontSize: 12, fontWeight: 600, color: C.label2, marginBottom: 10 },
      row: { display: 'flex', gap: 8, alignItems: 'center' },
      button: {
        appearance: 'none',
        border: `1px solid ${C.border2}`,
        background: C.layer1,
        color: C.label1,
        borderRadius: 8,
        padding: '5px 11px',
        fontSize: 12,
        cursor: 'pointer',
      },
      primary: {
        appearance: 'none',
        border: `1px solid ${C.border2}`,
        background: C.brand,
        color: '#fff',
        borderRadius: 8,
        padding: '5px 11px',
        fontSize: 12,
        cursor: 'pointer',
      },
      input: {
        flex: 1,
        minWidth: 0,
        border: `1px solid ${C.border2}`,
        borderRadius: 8,
        background: C.base,
        color: C.label1,
        padding: '6px 9px',
        fontSize: 12,
        font: 'inherit',
      },
      textarea: {
        width: '100%',
        minHeight: 96,
        resize: 'vertical',
        border: `1px solid ${C.border2}`,
        borderRadius: 8,
        background: C.base,
        color: C.label1,
        padding: '8px 10px',
        fontSize: 12,
        font: 'inherit',
        lineHeight: 1.6,
      },
      pill: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        fontSize: 11,
        padding: '2px 9px',
        borderRadius: 999,
        border: `1px solid ${C.border2}`,
        color: C.label2,
        background: C.layer2,
      },
      dot: (on) => ({ width: 6, height: 6, borderRadius: 999, background: on ? C.success : C.idle }),
      activity: { display: 'flex', flexDirection: 'column', gap: 8 },
      activityRow: { display: 'flex', gap: 10, alignItems: 'baseline' },
      time: { fontSize: 11, color: C.label2, width: 52, flex: 'none' },
      text: { flex: 1, minWidth: 0, wordBreak: 'break-word' },
      empty: { fontSize: 12, color: C.label2 },
      toast: {
        position: 'sticky',
        bottom: 12,
        marginTop: 14,
        fontSize: 12,
        color: C.error,
      },
    }

    /** Dot's own face: the soft cloud from the reference, drawn once. */
    function Face(props) {
      const size = typeof props?.size === 'number' ? props.size : 44
      return h('svg', {
        viewBox: '0 0 64 64',
        width: size,
        height: size,
        'aria-hidden': 'true',
        style: { flex: 'none' },
      },
        h('defs', null,
          h('linearGradient', { id: 'dot-cloud', x1: '0', y1: '0', x2: '0', y2: '1' },
            h('stop', { offset: '0', stopColor: '#f2f3fb' }),
            h('stop', { offset: '1', stopColor: '#d9dcef' }))),
        h('path', {
          d: 'M20 44c-6 0-10-4-10-9s4-9 9-9c1-7 7-12 14-12s13 5 14 12c5 0 9 4 9 9s-4 9-9 9H20z',
          fill: 'url(#dot-cloud)',
          stroke: '#c9cde4',
          strokeWidth: '1.2',
        }),
        h('circle', { cx: 26, cy: 34, r: 2.1, fill: '#3b3f52' }),
        h('circle', { cx: 38, cy: 34, r: 2.1, fill: '#3b3f52' }),
      )
    }

    const timeOf = (at) => {
      const d = new Date(at)
      if (Number.isNaN(d.getTime())) return ''
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    }

    const ago = (at) => {
      if (typeof at !== 'number' || at <= 0) return '还没跑过'
      const minutes = Math.floor((Date.now() - at) / 60000)
      if (minutes < 1) return '刚刚'
      if (minutes < 60) return `${minutes} 分钟前`
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return `${hours} 小时前`
      return `${Math.floor(hours / 24)} 天前`
    }

    /** Where a Session id leads on this page. */
    function openSession(ctx, sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return
      try {
        const workspace = ctx.get('uiWorkspace')
        if (workspace !== undefined && typeof workspace.openSession === 'function') {
          workspace.openSession(sessionId)
          return
        }
      } catch {
        // Fall through to the layout switcher below.
      }
      try {
        ctx.get('layout')?.selectPanel?.(sessionId)
      } catch {
        // Nothing else to try.
      }
    }

    /** The Dot page. */
    function DotPage(props) {
      const [dot, setDot] = useState(null)
      const [draft, setDraft] = useState('')
      const [message, setMessage] = useState('')
      const [busy, setBusy] = useState(false)
      const [toast, setToast] = useState(null)
      const [ruleMinutes, setRuleMinutes] = useState('30')
      const [rulePrompt, setRulePrompt] = useState('')
      const dirty = useRef(false)

      const ctx = props?.ctx

      const load = useCallback(async () => {
        try {
          const response = await fetch(STATE_ROUTE, { cache: 'no-store' })
          const body = await response.json()
          if (body?.ok === true && body.dot !== undefined) {
            setDot(body.dot)
            if (!dirty.current) setDraft(body.dot.instructions ?? '')
          }
        } catch (error) {
          setToast(`读取 Dot 状态失败：${error.message}`)
        }
      }, [])

      useEffect(() => {
        void load()
        const timer = window.setInterval(() => { void load() }, POLL_MS)
        return () => window.clearInterval(timer)
      }, [load])

      const post = async (route, payload) => {
        const response = await fetch(route, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload ?? {}),
        })
        return response.json()
      }

      const onSaveInstructions = async () => {
        setBusy(true)
        try {
          const body = await post(CONFIG_ROUTE, { instructions: draft })
          if (body?.ok === true) {
            dirty.current = false
            setDot(body.dot)
            setToast('指令已保存')
          } else {
            setToast('保存失败')
          }
        } finally {
          setBusy(false)
        }
      }

      const onTogglePause = async () => {
        setBusy(true)
        try {
          const body = await post(CONFIG_ROUTE, { paused: dot?.paused !== true })
          if (body?.ok === true) setDot(body.dot)
        } finally {
          setBusy(false)
        }
      }

      const onSay = async () => {
        const text = message.trim()
        if (text === '' || busy) return
        setBusy(true)
        try {
          const body = await post(ASK_ROUTE, { text })
          if (body?.ok === true) {
            setMessage('')
            setToast('已交给 Dot')
            void load()
          } else {
            setToast(`没发出去：${body?.error ?? '未知原因'}`)
          }
        } finally {
          setBusy(false)
        }
      }

      const onOpen = async () => {
        try {
          const body = await post(OPEN_ROUTE, {})
          if (body?.ok === true) openSession(ctx, body.sessionId)
          else setToast(`打开失败：${body?.error ?? '未知原因'}`)
        } catch (error) {
          setToast(`打开失败：${error.message}`)
        }
      }

      const onAddRule = async () => {
        const minutes = Number(ruleMinutes)
        if (!Number.isFinite(minutes) || minutes < 1 || rulePrompt.trim() === '') {
          setToast('自动化的间隔和指令都要填')
          return
        }
        const body = await post(AUTOMATION_ROUTE, { action: 'add', everyMinutes: minutes, prompt: rulePrompt.trim() })
        if (body?.ok === true) {
          setDot(body.dot)
          setRulePrompt('')
          setToast('已加一条唤醒')
        } else {
          setToast('新增失败')
        }
      }

      const onRemoveRule = async (id) => {
        const body = await post(AUTOMATION_ROUTE, { action: 'remove', id })
        if (body?.ok === true) setDot(body.dot)
      }

      if (dot === null) {
        return h('div', { style: styles.page }, h('div', { style: styles.shell },
          h('div', { style: styles.empty }, '正在读取 Dot…')))
      }

      return h('div', { style: styles.page }, h('div', { style: styles.shell },
        h('div', { style: styles.hero },
          h(Face, { size: 52 }),
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('div', { style: styles.name }, dot.name),
            h('div', { style: styles.sub }, '住在 DSH 里，替你盯事的那一个'),
          ),
          h('span', { style: styles.pill },
            h('span', { style: styles.dot(dot.paused !== true) }),
            dot.paused === true ? '已暂停' : '运行中'),
          h('button', { style: styles.button, onClick: onTogglePause, disabled: busy },
            dot.paused === true ? '继续' : '暂停'),
          h('button', { style: styles.button, onClick: onOpen }, '打开完整会话'),
        ),

        h('div', { style: styles.card },
          h('div', { style: styles.cardTitle }, '它的指令'),
          h('textarea', {
            style: styles.textarea,
            value: draft,
            placeholder: '告诉它你是谁、盯什么、什么情况该来找你。例如：每周五下午汇总本周需求单和 MR，草稿发我看，不要直接发出去。',
            onChange: (event) => {
              dirty.current = true
              setDraft(event.target.value)
            },
          }),
          h('div', { style: { ...styles.row, justifyContent: 'flex-end', marginTop: 10 } },
            h('span', { style: { ...styles.sub, flex: 1 } }, dot.workspace),
            h('button', { style: styles.primary, onClick: onSaveInstructions, disabled: busy }, '保存指令'),
          ),
        ),

        h('div', { style: styles.card },
          h('div', { style: styles.cardTitle }, '和它说话'),
          h('div', { style: styles.row },
            h('input', {
              style: styles.input,
              value: message,
              placeholder: '交给 Dot 一件事，或者问它现在什么情况…',
              disabled: dot.paused === true || busy,
              onChange: (event) => setMessage(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  void onSay()
                }
              },
            }),
            h('button', {
              style: styles.primary,
              onClick: onSay,
              disabled: dot.paused === true || busy || message.trim() === '',
            }, '交给它'),
          ),
        ),

        h('div', { style: styles.card },
          h('div', { style: styles.cardTitle }, `唤醒规则 · ${dot.automations.length} 条`),
          dot.automations.length === 0
            ? h('div', { style: styles.empty }, '还没有。加一条，它就会自己按间隔醒过来做一次。')
            : h('div', { style: styles.activity }, dot.automations.map((rule) => h('div', {
                key: rule.id,
                style: { ...styles.row, alignItems: 'flex-start' },
              },
                h('span', { style: { ...styles.pill, flex: 'none' } }, `每 ${rule.everyMinutes} 分钟`),
                h('span', { style: { ...styles.text, color: rule.enabled === false ? C.label2 : C.label1 } }, rule.prompt),
                h('span', { style: { ...styles.time, width: 'auto', flex: 'none' } }, ago(rule.lastRunAt)),
                h('button', { style: styles.button, onClick: () => void onRemoveRule(rule.id) }, '删'),
              ))),
          h('div', { style: { ...styles.row, marginTop: dot.automations.length === 0 ? 10 : 14 } },
            h('input', {
              style: { ...styles.input, flex: 'none', width: 64 },
              value: ruleMinutes,
              onChange: (event) => setRuleMinutes(event.target.value),
            }),
            h('span', { style: { ...styles.sub, flex: 'none' } }, '分钟一次'),
            h('input', {
              style: styles.input,
              value: rulePrompt,
              placeholder: '醒来后做什么，例如：看有没有新的告警需要我处理',
              onChange: (event) => setRulePrompt(event.target.value),
            }),
            h('button', { style: styles.button, onClick: onAddRule }, '加一条'),
          ),
        ),

        h('div', { style: styles.card },
          h('div', { style: styles.cardTitle }, '最近动态'),
          dot.activity.length === 0
            ? h('div', { style: styles.empty }, '还没有。给它一件事，或者让它醒一次。')
            : h('div', { style: styles.activity }, dot.activity.slice(0, 12).map((item, index) => h('div', {
                key: `${item.at}-${index}`,
                style: styles.activityRow,
              },
                h('span', { style: styles.time }, timeOf(item.at)),
                h('span', { style: styles.text }, `${item.kind === 'wake' ? '自己醒了' : '你说了'}：${item.text}`),
              ))),
        ),

        toast === null ? null : h('div', { style: styles.toast }, toast),
      ))
    }

    /** Left rail icon: the same face, small. */
    function DotIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 18
      const active = props?.active === true
      return h('span', { style: { display: 'inline-flex', opacity: active ? 1 : 0.66 } }, h(Face, { size }))
    }

    function apply(ctx) {
      const guard = (label, build) => {
        try {
          return ctx.effect(() => {
            try {
              return build()
            } catch {
              return () => {}
            }
          }, label)
        } catch {
          return () => {}
        }
      }

      const seat = (slotName, label, spec, Component) => guard(label, () => ctx.slots.inject(slotName, () => ctx.slots.register(spec, Component)))

      seat('sidebar.panellist', 'panellist', {
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 4,
        label: 'Dot',
      }, DotIcon)

      seat('main', 'main', { name: 'main', key: PANEL_ID, id: PANEL_ID }, (props) => h(DotPage, { ...props, ctx }))

      return undefined
    }

    return { inject: ['slots'], apply }
  },
})
