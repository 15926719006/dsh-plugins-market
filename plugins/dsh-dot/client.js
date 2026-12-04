/**
 * Browser half of `@local/dsh-dot`.
 *
 * A conversation, not a control panel: the left rail carries the Dot entry, and
 * the page it opens is a chat window — history bubbles, a composer, a paused
 * pill — with the Dot's instructions and wake-up rules kept in a settings sheet
 * behind one button. Talking here writes into the Dot's own Session, so the
 * same conversation is also openable as a normal Session.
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

    const CHAT_ROUTE = '/api/dot/chat'
    const CONFIG_ROUTE = '/api/dot/config'
    const ASK_ROUTE = '/api/dot/ask'
    const OPEN_ROUTE = '/api/dot/open'
    const AUTOMATION_ROUTE = '/api/dot/automations'

    /** How often the window catches up with the Session. */
    const POLL_MS = 1200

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
        display: 'flex',
        flexDirection: 'column',
        background: C.base,
        color: C.label1,
        font: '13px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif',
        position: 'relative',
      },
      topBar: {
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '14px 22px',
        borderBottom: `1px solid ${C.border1}`,
        background: C.base,
        flex: 'none',
      },
      name: { fontSize: 15, fontWeight: 650, letterSpacing: '-0.01em' },
      status: { fontSize: 11.5, color: C.label2 },
      spacer: { flex: 1 },
      ghost: {
        appearance: 'none',
        border: `1px solid ${C.border2}`,
        background: 'transparent',
        color: C.label2,
        borderRadius: 8,
        padding: '4px 10px',
        fontSize: 12,
        cursor: 'pointer',
      },
      scroll: { flex: 1, overflowY: 'auto', padding: '22px 22px 8px' },
      column: { maxWidth: 760, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 },
      day: { alignSelf: 'center', fontSize: 11.5, color: C.label2, margin: '6px 0 2px' },
      userRow: { display: 'flex', justifyContent: 'flex-end' },
      userBubble: {
        maxWidth: '72%',
        background: '#2f6bff',
        color: '#fff',
        borderRadius: '16px 16px 4px 16px',
        padding: '9px 13px',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
      botRow: { display: 'flex', gap: 10, alignItems: 'flex-start' },
      botBubble: {
        maxWidth: '78%',
        background: C.layer1,
        border: `1px solid ${C.border1}`,
        borderRadius: '4px 16px 16px 16px',
        padding: '9px 13px',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
      typing: {
        display: 'inline-flex',
        gap: 4,
        alignItems: 'center',
        color: C.label2,
        fontSize: 12,
        padding: '4px 2px',
      },
      composerWrap: { flex: 'none', padding: '10px 22px 18px' },
      composer: {
        maxWidth: 760,
        margin: '0 auto',
        display: 'flex',
        alignItems: 'flex-end',
        gap: 8,
        border: `1px solid ${C.border2}`,
        borderRadius: 22,
        background: C.layer1,
        padding: '7px 8px 7px 14px',
      },
      input: {
        flex: 1,
        minWidth: 0,
        border: 'none',
        outline: 'none',
        background: 'transparent',
        color: C.label1,
        font: 'inherit',
        fontSize: 13,
        lineHeight: 1.55,
        padding: '5px 0',
        resize: 'none',
        maxHeight: 140,
      },
      send: {
        appearance: 'none',
        border: 'none',
        width: 32,
        height: 32,
        borderRadius: 16,
        background: C.brand,
        color: '#fff',
        cursor: 'pointer',
        flex: 'none',
        fontSize: 15,
      },
      pausedPill: {
        maxWidth: 760,
        margin: '0 auto 8px',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        fontSize: 12,
        color: C.label2,
      },
      sheet: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        width: 360,
        background: C.base,
        borderLeft: `1px solid ${C.border1}`,
        boxShadow: '-12px 0 32px rgba(0,0,0,.08)',
        display: 'flex',
        flexDirection: 'column',
        padding: '16px 18px',
        gap: 14,
        overflowY: 'auto',
        zIndex: 5,
      },
      sheetTitle: { fontSize: 13, fontWeight: 650 },
      label: { fontSize: 11.5, color: C.label2, marginBottom: 6 },
      textarea: {
        width: '100%',
        minHeight: 140,
        resize: 'vertical',
        border: `1px solid ${C.border2}`,
        borderRadius: 8,
        background: C.layer1,
        color: C.label1,
        padding: '8px 10px',
        fontSize: 12,
        font: 'inherit',
        lineHeight: 1.6,
      },
      input2: {
        flex: 1,
        minWidth: 0,
        border: `1px solid ${C.border2}`,
        borderRadius: 8,
        background: C.layer1,
        color: C.label1,
        padding: '6px 9px',
        fontSize: 12,
        font: 'inherit',
      },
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
      row: { display: 'flex', gap: 8, alignItems: 'center' },
      rule: {
        display: 'flex',
        gap: 8,
        alignItems: 'flex-start',
        padding: '8px 0',
        borderBottom: `1px solid ${C.border1}`,
      },
      empty: { fontSize: 12, color: C.label2 },
      hero: {
        alignSelf: 'center',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 6,
        marginTop: '14vh',
        textAlign: 'center',
      },
      heroName: { fontSize: 18, fontWeight: 650, marginTop: 6 },
      heroStatus: { fontSize: 12, color: C.label2 },
      heroText: {
        marginTop: 12,
        maxWidth: 420,
        fontSize: 12.5,
        color: C.label2,
        whiteSpace: 'pre-wrap',
        lineHeight: 1.7,
      },
      toast: { fontSize: 12, color: C.error, marginTop: 6 },
    }

    /** Dot's face: the soft cloud from the reference. */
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
          h('linearGradient', { id: 'dot-face', x1: '0', y1: '0', x2: '0', y2: '1' },
            h('stop', { offset: '0', stopColor: '#f2f3fb' }),
            h('stop', { offset: '1', stopColor: '#d9dcef' }))),
        h('path', {
          d: 'M20 44c-6 0-10-4-10-9s4-9 9-9c1-7 7-12 14-12s13 5 14 12c5 0 9 4 9 9s-4 9-9 9H20z',
          fill: 'url(#dot-face)',
          stroke: '#c9cde4',
          strokeWidth: '1.2',
        }),
        h('circle', { cx: 26, cy: 34, r: 2.1, fill: '#3b3f52' }),
        h('circle', { cx: 38, cy: 34, r: 2.1, fill: '#3b3f52' }),
      )
    }

/** Inline markdown: `code`, **bold**, *italic*, [text](url). */
    function inline(text, keyPrefix) {
      const nodes = []
      const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(\[[^\]]+\]\([^)]+\))/g
      let last = 0
      let match
      let index = 0
      while ((match = pattern.exec(text)) !== null) {
        if (match.index > last) nodes.push(text.slice(last, match.index))
        const token = match[0]
        const key = keyPrefix + '-' + index
        index += 1
        if (token.startsWith('`')) {
          nodes.push(h('code', {
            key,
            style: {
              font: '12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace',
              background: 'rgba(127,127,127,.14)',
              borderRadius: 4,
              padding: '1px 4px',
            },
          }, token.slice(1, -1)))
        } else if (token.startsWith('**')) {
          nodes.push(h('strong', { key }, token.slice(2, -2)))
        } else if (token.startsWith('[')) {
          const hit = /\[([^\]]+)\]\(([^)]+)\)/.exec(token)
          nodes.push(h('a', { key, href: hit[2], target: '_blank', rel: 'noreferrer', style: { color: 'inherit', textDecoration: 'underline' } }, hit[1]))
        } else {
          nodes.push(h('em', { key }, token.slice(1, -1)))
        }
        last = match.index + token.length
      }
      if (last < text.length) nodes.push(text.slice(last))
      return nodes
    }

    /** Block markdown: fenced code, headings, list items, paragraphs. */
    function renderMarkdown(text, keyPrefix) {
      const blocks = []
      const parts = String(text).split(/```/)
      parts.forEach((part, partIndex) => {
        if (partIndex % 2 === 1) {
          blocks.push(h('pre', {
            key: keyPrefix + '-code' + partIndex,
            style: {
              margin: '6px 0',
              padding: '8px 10px',
              background: 'rgba(127,127,127,.12)',
              borderRadius: 8,
              overflowX: 'auto',
              font: '12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace',
              whiteSpace: 'pre',
            },
          }, part.replace(/^\n/, '').replace(/\n$/, '').replace(/^[a-zA-Z0-9+-]{1,12}\n/, '')))
          return
        }
        const lines = part.split('\n')
        let list = null
        const flush = () => {
          if (list === null) return
          blocks.push(h('ul', { key: keyPrefix + '-ul' + blocks.length, style: { margin: '4px 0', paddingLeft: 18 } }, list))
          list = null
        }
        lines.forEach((line, lineIndex) => {
          const key = keyPrefix + '-' + partIndex + '-' + lineIndex
          const trimmed = line.trim()
          if (trimmed === '') { flush(); return }
          if (/^[-*]\s+/.test(trimmed)) {
            if (list === null) list = []
            list.push(h('li', { key, style: { margin: '2px 0' } }, inline(trimmed.replace(/^[-*]\s+/, ''), key)))
            return
          }
          flush()
          if (/^#{1,6}\s+/.test(trimmed)) {
            blocks.push(h('div', { key, style: { fontWeight: 650, margin: '8px 0 2px' } }, inline(trimmed.replace(/^#{1,6}\s+/, ''), key)))
            return
          }
          blocks.push(h('p', { key, style: { margin: '4px 0' } }, inline(trimmed, key)))
        })
        flush()
      })
      return blocks
    }

    const clockOf = (at) => {
      const d = new Date(at)
      if (Number.isNaN(d.getTime())) return ''
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    }

    /** Open a Session in the ordinary conversation view. */
    function openSession(ctx, sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return
      try {
        const workspace = ctx.get('uiWorkspace')
        if (workspace !== undefined && typeof workspace.openSession === 'function') {
          workspace.openSession(sessionId)
        }
      } catch {
        // Nothing else to try.
      }
    }

    function DotChat(props) {
      const ctx = props?.ctx
      const [dot, setDot] = useState(null)
      const [draft, setDraft] = useState('')
      const [pending, setPending] = useState([])
      const [settingsOpen, setSettingsOpen] = useState(false)
      const [instructions, setInstructions] = useState('')
      const [toast, setToast] = useState(null)
      const [ruleMinutes, setRuleMinutes] = useState('180')
      const [rulePrompt, setRulePrompt] = useState('')
      const scroller = useRef(null)
      const atBottom = useRef(true)

      const load = useCallback(async () => {
        try {
          const response = await fetch(CHAT_ROUTE, { cache: 'no-store' })
          const body = await response.json()
          if (body?.ok === true) {
            setDot(body.dot)
            if (settingsOpen === false) setInstructions(body.dot.instructions ?? '')
            // A turn the Session has already recorded must not stay doubled
            // behind the local optimistic copy.
            const last = body.dot.messages[body.dot.messages.length - 1]
            if (last?.role === 'user') setPending((list) => list.filter((item) => item.text !== last.text))
          }
        } catch {
          // A missed poll is not worth a banner; the next one recovers.
        }
      }, [settingsOpen])

      useEffect(() => {
        void load()
        const timer = window.setInterval(() => { void load() }, POLL_MS)
        return () => window.clearInterval(timer)
      }, [load])

      const messages = dot === null ? [] : [...dot.messages, ...pending]

      useEffect(() => {
        const node = scroller.current
        if (node === null || atBottom.current === false) return
        node.scrollTop = node.scrollHeight
      }, [messages.length, dot?.running])

      const onScroll = () => {
        const node = scroller.current
        if (node === null) return
        atBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80
      }

      const post = async (route, payload) => {
        const response = await fetch(route, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload ?? {}),
        })
        return response.json()
      }

      const say = async () => {
        const text = draft.trim()
        if (text === '' || dot?.paused === true) return
        setDraft('')
        setPending((list) => [...list, { role: 'user', text, local: true }])
        try {
          const body = await post(ASK_ROUTE, { text })
          if (body?.ok !== true) {
            setPending([])
            setToast(`没发出去：${body?.error ?? '未知原因'}`)
            return
          }
          // The Session now owns this turn; drop the local copy once it shows up.
          setTimeout(() => setPending([]), 2500)
          void load()
        } catch (error) {
          setPending([])
          setToast(`没发出去：${error.message}`)
        }
      }

      const togglePause = async () => {
        const body = await post(CONFIG_ROUTE, { paused: dot?.paused !== true })
        if (body?.ok === true) setDot((current) => ({ ...current, paused: body.dot.paused }))
      }

      const saveInstructions = async () => {
        const body = await post(CONFIG_ROUTE, { instructions })
        if (body?.ok === true) {
          setToast('指令已保存')
          void load()
        } else setToast('保存失败')
      }

      const addRule = async () => {
        const minutes = Number(ruleMinutes)
        if (!Number.isFinite(minutes) || minutes < 1 || rulePrompt.trim() === '') {
          setToast('间隔和内容都要填')
          return
        }
        const body = await post(AUTOMATION_ROUTE, { action: 'add', everyMinutes: minutes, prompt: rulePrompt.trim() })
        if (body?.ok === true) {
          setRulePrompt('')
          void load()
        }
      }

      const removeRule = async (id) => {
        const body = await post(AUTOMATION_ROUTE, { action: 'remove', id })
        if (body?.ok === true) void load()
      }

      if (dot === null) {
        return h('div', { style: styles.page },
          h('div', { style: styles.scroll }, h('div', { style: styles.empty }, '正在读取 Dot…')))
      }

      const showTyping = dot.running || pending.length > 0
      const lastIsUser = messages.length > 0 && messages[messages.length - 1].role === 'user'

      return h('div', { style: styles.page },
        h('div', { style: styles.topBar },
          h(Face, { size: 38 }),
          h('div', null,
            h('div', { style: styles.name }, dot.name),
            h('div', { style: styles.status }, dot.paused === true ? '已暂停' : dot.running ? '正在想…' : '在线'),
          ),
          h('span', { style: styles.spacer }),
          h('button', { style: styles.ghost, onClick: togglePause }, dot.paused === true ? '继续' : '暂停'),
          h('button', { style: styles.ghost, onClick: () => setSettingsOpen((open) => !open) }, '设置'),
          h('button', { style: styles.ghost, onClick: async () => {
            const body = await post(OPEN_ROUTE, {})
            if (body?.ok === true) openSession(ctx, body.sessionId)
          } }, '打开完整会话'),
        ),

        h('div', { ref: scroller, style: styles.scroll, onScroll },
          h('div', { style: styles.column },
            messages.length === 0
              ? h('div', { style: styles.hero },
                  h(Face, { size: 76 }),
                  h('div', { style: styles.heroName }, dot.name),
                  h('div', { style: styles.heroStatus }, dot.paused === true ? '已暂停' : '在线'),
                  h('div', { style: styles.heroText },
                    '你好，Nemo。我是你的 dot，生活和工作里的那个助手。\n直接跟我说要做什么，或者在「设置」里给我写指令、加一条定期醒来的规则。'))
              : messages.map((message, index) => message.role === 'user'
                  ? h('div', { key: `u${index}`, style: styles.userRow },
                      h('div', { style: styles.userBubble }, message.text))
                  : h('div', { key: `a${index}`, style: styles.botRow },
                      h(Face, { size: 26 }),
                      h('div', { style: styles.botBubble }, renderMarkdown(message.text, `a${index}`)))),

            showTyping && lastIsUser
              ? h('div', { style: styles.botRow },
                  h(Face, { size: 26 }),
                  h('div', { style: styles.typing }, '正在想…'))
              : null,
          ),
        ),

        h('div', { style: styles.composerWrap },
          dot.paused === true
            ? h('div', { style: styles.pausedPill },
                h('span', null, '已暂停，它不会自己醒，也不接新活'),
                h('button', { style: styles.ghost, onClick: togglePause }, '继续'))
            : null,
          h('div', { style: styles.composer },
            h('textarea', {
              style: styles.input,
              rows: 1,
              value: draft,
              placeholder: dot.paused === true ? '已暂停' : '交给 Dot 一件事，或者问它现在什么情况…',
              disabled: dot.paused === true,
              onChange: (event) => setDraft(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  void say()
                }
              },
            }),
            h('button', {
              style: styles.send,
              onClick: say,
              disabled: dot.paused === true || draft.trim() === '',
              title: '发送',
            }, '↑'),
          ),
          toast === null ? null : h('div', { style: styles.toast }, toast),
        ),

        settingsOpen === false ? null : h('div', { style: styles.sheet },
          h('div', { style: { ...styles.row, justifyContent: 'space-between' } },
            h('div', { style: styles.sheetTitle }, '它的设置'),
            h('button', { style: styles.ghost, onClick: () => setSettingsOpen(false) }, '收起'),
          ),
          h('div', null,
            h('div', { style: styles.label }, '指令（它会一直照着做）'),
            h('textarea', {
              style: styles.textarea,
              value: instructions,
              placeholder: '我是谁、盯什么、什么情况来找我。比如：每周五下午汇总本周需求单和 MR，草稿给我看，不要直接发。',
              onChange: (event) => setInstructions(event.target.value),
            }),
            h('div', { style: { ...styles.row, justifyContent: 'flex-end', marginTop: 8 } },
              h('button', { style: styles.primary, onClick: saveInstructions }, '保存指令')),
          ),
          h('div', null,
            h('div', { style: styles.label }, `唤醒规则 · ${dot.automations.length} 条`),
            dot.automations.length === 0
              ? h('div', { style: styles.empty }, '还没有。加了之后它会按间隔自己醒过来做一次。')
              : dot.automations.map((rule) => h('div', { key: rule.id, style: styles.rule },
                  h('div', { style: { flex: 1, minWidth: 0 } },
                    h('div', { style: { fontSize: 12 } }, rule.prompt),
                    h('div', { style: { ...styles.label, marginTop: 2 } }, `每 ${rule.everyMinutes} 分钟`),
                  ),
                  h('button', { style: styles.ghost, onClick: () => void removeRule(rule.id) }, '删'),
                )),
            h('div', { style: { ...styles.row, marginTop: 10 } },
              h('input', {
                style: { ...styles.input2, flex: 'none', width: 56 },
                value: ruleMinutes,
                onChange: (event) => setRuleMinutes(event.target.value),
              }),
              h('span', { style: { fontSize: 11.5, color: C.label2, flex: 'none' } }, '分钟'),
              h('input', {
                style: styles.input2,
                value: rulePrompt,
                placeholder: '醒来做什么',
                onChange: (event) => setRulePrompt(event.target.value),
              }),
              h('button', { style: styles.ghost, onClick: addRule }, '加'),
            ),
          ),
          h('div', { style: styles.label }, `会话 ${dot.sessionId ?? '（还没建）'}`),
        ),
      )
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

      seat('main', 'main', { name: 'main', key: PANEL_ID, id: PANEL_ID }, (props) => h(DotChat, { ...props, ctx }))

      return undefined
    }

    return { inject: ['slots'], apply }
  },
})
