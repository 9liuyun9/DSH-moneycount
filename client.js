window.__ModuleLoader__.load({
  id: '@local/dsh-session-cost-dock',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useLayoutEffect, useRef, useCallback, useId } = React
    const ENDPOINT = '/session-cost-dock/api/balance'
    const REFRESH_UI_MS = 30_000

    const STRINGS = {
      en: {
        'dock.cost': 'Cost',
        'dock.aria': 'Token {tokens}, cost {cost}, {remainingLabel} {remaining}. Open details.',
        'panel.title': 'Session bill',
        'panel.live': 'Live',
        'panel.partial': 'Partial pricing',
        'panel.close': 'Close details',
        'row.token': 'Token',
        'row.cost': 'Session cost',
        'row.remaining': 'Est. balance after session',
        'row.remainingBudget': 'Session budget remaining',
        'badge.estimate': 'estimated',
        'row.balanceLive': 'Account balance minus local unsettled estimate',
        'row.balanceRaw': 'DeepSeek account balance',
        'row.otherProvider': 'This session is not billed to the DeepSeek wallet; set sessionBudget to track a remainder',
        'row.budgetNote': 'Session budget minus this estimate',
        'row.loading': 'Reading account balance…',
        'row.signedOut': 'DeepSeek account not signed in',
        'row.unavailable': 'Balance is temporarily unavailable',
        'row.unsupported': 'Balance can be read in the local app only',
        'row.unpriced': 'Cost is not fully priced yet',
        'balance.updated': 'queried {time}',
        'balance.stale': 'cached balance · last success {time}',
        'balance.refresh': 'Refresh balance',
        'balance.refreshing': 'Refreshing…',
        'breakdown.title': 'Token breakdown',
        'breakdown.input': 'Input · cache miss',
        'breakdown.cacheRead': 'Input · cache hit',
        'breakdown.cacheWrite': 'Input · cache write',
        'breakdown.output': 'Output',
        'breakdown.reasoning': 'of which reasoning',
        'pricing.title': 'Rate breakdown',
        'pricing.empty': 'No model usage yet. Send a message to start measuring.',
        'pricing.period.peak': 'Peak',
        'pricing.period.offpeak': 'Off-peak',
        'pricing.period.flat': 'Standard',
        'pricing.tierAbove': '>{tokens} input',
        'pricing.included': 'Free / included',
        'pricing.calls': '{count} calls',
        'pricing.rate': 'Input {input} · hit {cacheRead} · output {output} / 1M',
        'pricing.unpricedShort': 'Unpriced',
        'pricing.unpricedModel': 'No rate is configured for {model}.',
        'pricing.partial': 'Unpriced models: {models}. Showing the priced portion only.',
        'pricing.asOf': 'Rates checked {date}',
        'footer.note': 'Estimated from provider-reported tokens and public rates. DeepSeek billing prevails.',
        'footer.auto': 'Auto-updates in the background; balance refreshes at most once per minute.',
        'cost.unpricedShort': 'Pending rate',
      },
      zh: {
        'dock.cost': '费用',
        'dock.aria': 'Token {tokens}，费用 {cost}，{remainingLabel} {remaining}。点击展开明细。',
        'panel.title': '本次会话账单',
        'panel.live': '实时',
        'panel.partial': '部分定价',
        'panel.close': '关闭明细',
        'row.token': 'Token',
        'row.cost': '本次费用',
        'row.remaining': '会话后预计余额',
        'row.remainingBudget': '会话后剩余预算',
        'badge.estimate': '估算',
        'row.balanceLive': '最近账户余额 − 此后新增的本地估算',
        'row.balanceRaw': 'DeepSeek 账户余额',
        'row.otherProvider': '当前会话不通过 DeepSeek 钱包结算；可设置 sessionBudget 跟踪剩余预算',
        'row.budgetNote': '会话预算扣除本次估算',
        'row.loading': '正在读取账户余额…',
        'row.signedOut': '未登录 DeepSeek 账号',
        'row.unavailable': '余额暂时不可用',
        'row.unsupported': '只能在运行 DSH 的本机读取余额',
        'row.unpriced': '费用尚未完整定价',
        'balance.updated': '查询于 {time}',
        'balance.stale': '缓存余额 · 上次成功 {time}',
        'balance.refresh': '刷新余额',
        'balance.refreshing': '更新中…',
        'breakdown.title': 'Token 构成',
        'breakdown.input': '未命中输入',
        'breakdown.cacheRead': '缓存命中',
        'breakdown.cacheWrite': '缓存写入',
        'breakdown.output': '输出',
        'breakdown.reasoning': '其中思考',
        'pricing.title': '计价明细',
        'pricing.empty': '尚无模型用量，发送消息后开始记录。',
        'pricing.period.peak': '高峰',
        'pricing.period.offpeak': '空闲',
        'pricing.period.flat': '标准价',
        'pricing.tierAbove': '>{tokens} 输入',
        'pricing.included': '免费/订阅内',
        'pricing.calls': '{count} 次',
        'pricing.rate': '输入 {input} · 命中 {cacheRead} · 输出 {output} / 百万',
        'pricing.unpricedShort': '待定价',
        'pricing.unpricedModel': '尚未为 {model} 配置价目。',
        'pricing.partial': '未定价模型：{models}。当前只展示已定价部分。',
        'pricing.asOf': '价目核对 {date}',
        'footer.note': '按模型实际返回的 Token 与公开价目估算，最终以 DeepSeek 账单为准。',
        'footer.auto': '后台自动更新；余额最快每分钟刷新一次。',
        'cost.unpricedShort': '待定价',
      },
    }

    const EMPTY_VIEW = {
      asOf: '',
      currency: 'CNY',
      budgetCurrency: 'CNY',
      tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0, total: 0 },
      requests: 0,
      cost: { total: 0, totals: {}, currencies: [], complete: true, buckets: [], unpricedModels: [] },
      budget: null,
      budgetRemaining: null,
      updatedAt: null,
    }

    const CSS = `
.scd-root{display:inline-flex;position:relative;max-width:100%;flex:none;font-family:inherit}
.scd-trigger{box-sizing:border-box;display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:3px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;white-space:nowrap;cursor:pointer;transition:background-color .15s ease,border-color .15s ease,color .15s ease}
.scd-trigger:hover{background:var(--dsw-alias-bg-overlay);border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.scd-trigger[aria-expanded='true']{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary)}
.scd-trigger:focus-visible,.scd-close:focus-visible,.scd-refresh:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.scd-icon{width:14px;height:14px;flex:none;display:block}
.scd-brand{width:18px;height:18px;margin:-2px -1px -2px -3px}
.scd-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--dsw-alias-state-success-primary)}
.scd-dot[data-busy='true']{background:var(--dsw-alias-brand-primary)}
.scd-dot[data-error='true']{background:var(--dsw-alias-state-error-primary)}
@media (prefers-reduced-motion:no-preference){.scd-dot[data-busy='true']{animation:scd-pulse 1.1s ease-in-out infinite alternate}}
@keyframes scd-pulse{from{opacity:.35}to{opacity:1}}
.scd-strong{color:var(--dsw-alias-label-primary);font-weight:600;font-variant-numeric:tabular-nums}
.scd-sep{color:var(--dsw-alias-label-secondary);opacity:.6}
.scd-chevron{transition:transform .15s ease}
.scd-chevron[data-open='true']{transform:rotate(180deg)}
.scd-panel{position:fixed;z-index:1200;box-sizing:border-box;overflow-x:hidden;overflow-y:auto;padding:14px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-secondary);box-shadow:0 10px 28px color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent);font:inherit;font-size:12px;line-height:1.5;text-align:left;cursor:default;outline:none;transform-origin:bottom right}
@media (prefers-reduced-motion:no-preference){.scd-panel{animation:scd-pop-up .16s cubic-bezier(.2,.8,.2,1)}}
@keyframes scd-pop-up{from{opacity:0;transform:translateY(8px) scale(.96)}to{opacity:1;transform:translateY(0) scale(1)}}
.scd-panel *{box-sizing:border-box}
.scd-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px}
.scd-title{display:flex;align-items:center;gap:7px;color:var(--dsw-alias-label-primary);font-size:13px;font-weight:600}
.scd-live{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:400;color:var(--dsw-alias-label-secondary)}
.scd-live[data-warn='true']{color:var(--dsw-alias-state-warn-primary)}
.scd-live[data-warn='true'] .scd-dot{background:var(--dsw-alias-state-warn-primary)}
.scd-close{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.scd-close:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.scd-primary{display:flex;flex-direction:column;gap:2px}
.scd-row{padding:7px 0}
.scd-row-main{display:flex;align-items:baseline;justify-content:space-between;gap:16px}
.scd-label{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary)}
.scd-value{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:650;line-height:1.35;font-variant-numeric:tabular-nums;text-align:right}
.scd-row-note{margin-top:2px;font-size:11px;color:var(--dsw-alias-label-secondary);opacity:.86;font-variant-numeric:tabular-nums}
.scd-badge{display:inline-flex;align-items:center;padding:0 5px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;font-size:10px;line-height:16px;font-weight:500;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.scd-divider{height:1px;margin:8px 0 10px;background:var(--dsw-alias-border-l1)}
.scd-section{margin:0 0 10px}
.scd-section-title{margin:0 0 5px;color:var(--dsw-alias-label-primary);font-size:11px;font-weight:600;letter-spacing:.02em}
.scd-kv{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:1.5px 0}
.scd-kv dt{color:var(--dsw-alias-label-secondary)}
.scd-kv dd{margin:0;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;text-align:right}
.scd-list{margin:0}
.scd-bucket{padding:5px 0}
.scd-bucket+.scd-bucket{border-top:1px solid var(--dsw-alias-border-l1)}
.scd-bucket-top{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.scd-bucket-model{display:inline-flex;align-items:center;gap:6px;min-width:0;color:var(--dsw-alias-label-primary);font-weight:550}
.scd-bucket-model-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.scd-bucket-cost{flex:none;color:var(--dsw-alias-label-primary);font-weight:600;font-variant-numeric:tabular-nums}
.scd-rate{margin-top:2px;font-size:11px;color:var(--dsw-alias-label-secondary);opacity:.86;font-variant-numeric:tabular-nums}
.scd-warning{margin-bottom:6px;padding:6px 8px;border:1px solid var(--dsw-alias-state-warn-primary);border-radius:6px;color:var(--dsw-alias-state-warn-primary);font-size:11px}
.scd-empty{padding:3px 0 6px;color:var(--dsw-alias-label-secondary)}
.scd-footer{padding-top:2px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.scd-footer-note{margin-bottom:4px;opacity:.88}
.scd-foot-meta{display:flex;align-items:center;justify-content:space-between;gap:10px}
.scd-asof{opacity:.72;white-space:nowrap}
.scd-refresh{flex:none;padding:1px 7px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;line-height:18px;cursor:pointer}
.scd-refresh:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l2)}
.scd-refresh:disabled{opacity:.55;cursor:default}
@media (max-width:420px){.scd-trigger{font-size:11px;gap:5px;padding:2px 8px}.scd-panel{padding:12px}}
`

    function fallbackT(key, params) {
      let text = STRINGS.en[key] ?? key
      if (params) {
        for (const [name, value] of Object.entries(params)) {
          text = text.replaceAll(`{${name}}`, String(value))
        }
      }
      return text
    }

    function compactTokens(value) {
      const n = Math.max(0, Math.round(Number(value) || 0))
      if (n >= 1e9) return trimZero(n / 1e9) + 'B'
      if (n >= 1e6) return trimZero(n / 1e6) + 'M'
      if (n >= 1e3) return trimZero(n / 1e3) + 'K'
      return String(n)
    }

    function trimZero(value) {
      const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10
      return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
    }

    function exactNumber(value) {
      return Math.max(0, Math.round(Number(value) || 0)).toLocaleString('en-US')
    }

    function symbolOf(currency) {
      return currency === 'USD' ? '$' : '¥'
    }

    function formatRateValue(value, currency) {
      const n = Number(value) || 0
      return symbolOf(currency) + n.toLocaleString('en-US', { maximumFractionDigits: 4 })
    }

    function formatCost(value, currency) {
      const n = Number(value)
      if (!Number.isFinite(n)) return '—'
      const abs = Math.abs(n)
      const digits = abs > 0 && abs < 0.0001 ? 6 : abs >= 100 ? 2 : 4
      const sign = n < 0 ? '-' : ''
      return sign + symbolOf(currency) + abs.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
    }

    function formatCostSummary(cost, preferredCurrency, tr) {
      const rawTotals = cost.totals && typeof cost.totals === 'object'
        ? cost.totals
        : { [preferredCurrency]: Number(cost.total) || 0 }
      const order = Array.isArray(cost.currencies) ? cost.currencies : Object.keys(rawTotals)
      const entries = Object.entries(rawTotals).filter(([, value]) => Number.isFinite(Number(value)))
      if (entries.length === 0) return cost.complete ? formatCost(0, preferredCurrency) : tr('cost.unpricedShort')
      entries.sort(([left], [right]) => {
        const a = order.indexOf(left)
        const b = order.indexOf(right)
        return (a < 0 ? 999 : a) - (b < 0 ? 999 : b)
      })
      const body = entries.map(([currency, value]) => formatCost(value, currency)).join(' + ')
      return cost.complete ? body : cost.total > 0 ? '≥' + body : tr('cost.unpricedShort')
    }

    function formatBalance(value, currency) {
      const n = Number(value)
      if (!Number.isFinite(n)) return '—'
      const abs = Math.abs(n)
      const sym = symbolOf(currency)
      if (abs === 0) return sym + '0.00'
      if (n < 0) {
        if (abs < 0.01) return '-' + sym + '0.01'
        return '-' + sym + (Math.floor((abs + 1e-9) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      }
      if (abs < 0.01) return '<' + sym + '0.01'
      return sym + (Math.floor((abs + 1e-9) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    }

    function clockTime(timestamp) {
      if (!timestamp) return ''
      try {
        return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      } catch (_error) {
        return ''
      }
    }

    function readBalanceAmount(balance, preferredCurrency) {
      if (!balance || balance.status !== 'ready') return null
      const source = [...(Array.isArray(balance.wallets) ? balance.wallets : []), ...(Array.isArray(balance.bonusWallets) ? balance.bonusWallets : [])]
      const wallets = source.filter(wallet => wallet && (wallet.currency === 'CNY' || wallet.currency === 'USD') && Number.isFinite(Number(wallet.balance)))
      if (wallets.length === 0) return null
      const matching = wallets.filter(wallet => wallet.currency === preferredCurrency)
      const chosen = matching.length > 0 ? matching : wallets
      const currencies = [...new Set(chosen.map(wallet => wallet.currency))]
      if (currencies.length === 1) {
        const currency = currencies[0]
        const total = chosen.reduce((sum, wallet) => sum + Number(wallet.balance), 0)
        return { text: formatBalance(total, currency), currency, value: total }
      }
      return {
        text: currencies.map(currency => formatBalance(
          chosen.filter(wallet => wallet.currency === currency).reduce((sum, wallet) => sum + Number(wallet.balance), 0),
          currency,
        )).join(' + '),
        currency: preferredCurrency,
        value: null,
      }
    }

    function brandIcon(props, gradientId) {
      return h('svg', { ...props, viewBox: '0 0 36 36', 'aria-hidden': true },
        h('defs', null,
          h('linearGradient', { id: gradientId, x1: 4, y1: 3, x2: 32, y2: 33, gradientUnits: 'userSpaceOnUse' },
            h('stop', { offset: 0, stopColor: '#2b8fe0' }),
            h('stop', { offset: 1, stopColor: '#155b9e' }),
          ),
          h('linearGradient', { id: gradientId + '-lock', x1: 15, y1: 7, x2: 29, y2: 29, gradientUnits: 'userSpaceOnUse' },
            h('stop', { offset: 0, stopColor: '#ffe9a8' }),
            h('stop', { offset: 1, stopColor: '#f1bd52' }),
          ),
          h('mask', { id: gradientId + '-cut', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: 36, height: 36 },
            h('rect', { width: 36, height: 36, fill: '#fff' }),
            h('g', { fill: '#000', stroke: '#000', strokeLinejoin: 'round' },
              h('rect', { x: 15, y: 15.1, width: 16, height: 13.6, rx: 4.1, strokeWidth: 2.6 }),
              h('path', { d: 'M17.8 15.6v-3.3a5.2 5.2 0 0 1 10.4 0v3.3', fill: 'none', strokeWidth: 5.4, strokeLinecap: 'round' }),
            ),
          ),
        ),
        h('rect', { x: 2.2, y: 2.2, width: 31.6, height: 31.6, rx: 9.2, fill: `url(#${gradientId})` }),
        h('rect', { x: 3.2, y: 3.2, width: 29.6, height: 29.6, rx: 8.2, fill: 'none', stroke: '#a3d6ff', strokeOpacity: 0.26 }),
        h('g', { mask: `url(#${gradientId}-cut)`, fill: 'none', stroke: '#fff', strokeWidth: 2.65, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: 'M5.1 6.8 12.8 15.5 20.5 6.8' }),
          h('path', { d: 'M12.8 15.5v12.1' }),
          h('path', { d: 'M5.6 18.1h14.4' }),
          h('path', { d: 'M5.6 21.9h14.4' }),
        ),
        h('path', { d: 'M17.8 15.8v-3.5a5.2 5.2 0 0 1 10.4 0v3.5', fill: 'none', stroke: `url(#${gradientId}-lock)`, strokeWidth: 3 }),
        h('rect', { x: 15, y: 15.1, width: 16, height: 13.6, rx: 4.1, fill: `url(#${gradientId}-lock)` }),
        h('circle', { cx: 23, cy: 21.4, r: 1.65, fill: '#104d84' }),
        h('path', { d: 'M23 22.2v3', stroke: '#104d84', strokeWidth: 1.8, strokeLinecap: 'round' }),
      )
    }

    function chevronIcon(props) {
      return h('svg', { ...props, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M4.5 6.25 8 9.75l3.5-3.5', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function closeIcon(props) {
      return h('svg', { ...props, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'm4.5 4.5 7 7m0-7-7 7', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round' }))
    }

    function SessionCostDock({ useProjection, useDocumentPortal, useSession, t }) {
      const projection = useProjection('sessionCostDock')
      const data = projection ?? EMPTY_VIEW
      const running = useSession(state => state.running) ?? false
      const Portal = useDocumentPortal()
      const tr = typeof t === 'function' ? t : fallbackT
      const [open, setOpen] = useState(false)
      const [coords, setCoords] = useState(null)
      const [balance, setBalance] = useState(null)
      const [refreshing, setRefreshing] = useState(false)
      const rootRef = useRef(null)
      const triggerRef = useRef(null)
      const panelRef = useRef(null)
      const balanceAnchor = useRef(null)
      const mounted = useRef(true)
      const requestSeq = useRef(0)
      const iconKey = useId().replace(/[^\w-]/g, '')
      const panelId = 'scd-panel-' + iconKey
      const requests = data.requests ?? 0

      const loadBalance = useCallback(async (force = false) => {
        const mine = ++requestSeq.current
        if (force) setRefreshing(true)
        try {
          const response = await fetch(ENDPOINT + (force ? '?refresh=1' : ''), {
            cache: 'no-store',
            credentials: 'same-origin',
          })
          const payload = await response.json().catch(() => ({}))
          if (!response.ok || typeof payload !== 'object' || payload === null) {
            if (mounted.current && mine === requestSeq.current) {
              setBalance({ status: 'error', error: payload?.error || `http_${response.status}`, wallets: [], bonusWallets: [], refreshedAt: 0, stale: false })
            }
            return
          }
          if (mounted.current && mine === requestSeq.current) setBalance(payload)
        } catch (_error) {
          if (mounted.current && mine === requestSeq.current) {
            setBalance(previous => previous && previous.status === 'ready'
              ? { ...previous, stale: true, error: 'offline' }
              : { status: 'error', error: 'offline', wallets: [], bonusWallets: [], refreshedAt: 0, stale: false })
          }
        } finally {
          if (mounted.current && force) setRefreshing(false)
        }
      }, [])

      useEffect(() => {
        mounted.current = true
        void loadBalance(false)
        const timer = setInterval(() => { void loadBalance(false) }, REFRESH_UI_MS)
        return () => {
          mounted.current = false
          clearInterval(timer)
        }
      }, [loadBalance])

      useEffect(() => {
        if (requests === 0) return undefined
        const timer = setTimeout(() => { void loadBalance(false) }, 1_800)
        return () => clearTimeout(timer)
      }, [requests, loadBalance])

      const close = useCallback((restoreFocus = false) => {
        setOpen(false)
        if (restoreFocus) triggerRef.current?.focus()
      }, [])

      useEffect(() => {
        if (!open) return undefined
        const onPointerDown = event => {
          if (rootRef.current?.contains(event.target) || panelRef.current?.contains(event.target)) return
          setOpen(false)
        }
        const onKeyDown = event => {
          if (event.key === 'Escape') {
            event.preventDefault()
            close(true)
          }
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
        }
      }, [open, close])

      useEffect(() => {
        if (!open) return undefined
        const frame = requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }))
        return () => cancelAnimationFrame(frame)
      }, [open])

      const updateCoords = useCallback(() => {
        const anchor = rootRef.current
        if (!anchor) return
        const rect = anchor.getBoundingClientRect()
        const viewportW = window.innerWidth
        const viewportH = window.innerHeight
        const width = Math.min(352, Math.max(240, viewportW - 24))
        const maxRight = Math.max(12, viewportW - width - 12)
        const right = Math.min(Math.max(12, viewportW - rect.right), maxRight)
        const bottom = Math.max(0, viewportH - rect.bottom)
        const maxHeight = Math.min(560, Math.max(180, viewportH - bottom - 12))
        setCoords({ right, bottom, width, maxHeight })
      }, [])

      useLayoutEffect(() => {
        if (!open) return undefined
        updateCoords()
        window.addEventListener('resize', updateCoords)
        window.addEventListener('scroll', updateCoords, true)
        return () => {
          window.removeEventListener('resize', updateCoords)
          window.removeEventListener('scroll', updateCoords, true)
        }
      }, [open, updateCoords, requests, balance?.refreshedAt])

      const tokens = data.tokens ?? EMPTY_VIEW.tokens
      const cost = data.cost ?? EMPTY_VIEW.cost
      const currency = data.currency || 'CNY'
      const budgetCurrency = data.budgetCurrency || currency
      const sessionCurrencies = Array.isArray(cost.currencies) ? cost.currencies : []
      const hasBudget = typeof data.budget === 'number' && Number.isFinite(data.budget)
      const partialPricing = !cost.complete
      const tickerCost = formatCostSummary(cost, currency, tr)
      const balanceAmount = readBalanceAmount(balance, currency)
      let remainingLabel = tr('row.remaining')
      let remainingValue = '…'
      let remainingNote = tr('row.loading')
      if (hasBudget) {
        remainingLabel = tr('row.remainingBudget')
        if (data.budgetRemaining === null || data.budgetRemaining === undefined) {
          remainingValue = '—'
          remainingNote = tr('row.unpriced')
        } else {
          remainingValue = formatCost(data.budgetRemaining, budgetCurrency)
          remainingNote = tr('row.budgetNote')
        }
      } else if (balanceAmount) {
        const stamp = clockTime(balance?.refreshedAt)
        const noPricedUsage = sessionCurrencies.length === 0
        const matchesWallet = sessionCurrencies.length === 1 && sessionCurrencies[0] === balanceAmount.currency
        const canEstimate = balanceAmount.value !== null && cost.complete && (noPricedUsage || matchesWallet)
        const foreignProvider = !noPricedUsage && !matchesWallet
        if (foreignProvider) {
          remainingValue = '—'
          remainingNote = tr('row.otherProvider')
        } else if (canEstimate) {
          const signature = JSON.stringify([balance.wallets || [], balance.bonusWallets || []])
          if (balanceAnchor.current === null || balanceAnchor.current.signature !== signature || balanceAnchor.current.currency !== currency) {
            balanceAnchor.current = { signature, currency, rawValue: balanceAmount.value, costAtAnchor: cost.total }
          }
          const unsettled = Math.max(0, cost.total - balanceAnchor.current.costAtAnchor)
          remainingValue = formatBalance(balanceAnchor.current.rawValue - unsettled, currency)
        } else {
          remainingValue = balanceAmount.text
        }
        if (foreignProvider) {
          // The DeepSeek wallet does not settle this session's model charges.
        } else if (balance?.stale && stamp) remainingNote = tr(canEstimate ? 'row.balanceLive' : 'row.balanceRaw') + ' · ' + tr('balance.stale', { time: stamp })
        else if (balance?.stale) remainingNote = tr('row.unavailable')
        else remainingNote = tr(canEstimate ? 'row.balanceLive' : 'row.balanceRaw') + (stamp ? ' · ' + tr('balance.updated', { time: stamp }) : '')
      } else if (balance === null || balance.status === 'loading') {
        remainingValue = '…'
        remainingNote = tr('row.loading')
      } else if (balance.status === 'signed_out') {
        remainingValue = '—'
        remainingNote = tr('row.signedOut')
      } else if (balance.error === 'local_only') {
        remainingValue = '—'
        remainingNote = tr('row.unsupported')
      } else {
        remainingValue = '—'
        remainingNote = tr('row.unavailable')
      }
      const remainingForAria = remainingValue === '…' ? tr('row.loading') : remainingValue
      const aria = tr('dock.aria', {
        tokens: compactTokens(tokens.total),
        cost: tickerCost,
        remainingLabel,
        remaining: remainingForAria,
      })

      const trigger = h('button', {
        ref: triggerRef,
        type: 'button',
        className: 'scd-trigger',
        'aria-label': aria,
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        'aria-controls': open ? panelId : undefined,
        onClick: () => setOpen(value => !value),
      },
        brandIcon({ className: 'scd-icon scd-brand' }, 'scd-brand-' + iconKey + '-trigger'),
        h('span', null, 'Token'),
        h('span', { className: 'scd-strong' }, compactTokens(tokens.total)),
        h('span', { className: 'scd-sep', 'aria-hidden': true }, '·'),
        h('span', null, tr('dock.cost')),
        h('span', { className: 'scd-strong' }, tickerCost),
        h(chevronIcon, { className: 'scd-icon scd-chevron', 'data-open': open }),
      )

      let panel = null
      if (open) {
        const tokenRows = [
          ['input', 'breakdown.input', tokens.input],
          ['cacheRead', 'breakdown.cacheRead', tokens.cacheRead],
        ]
        if (tokens.cacheWrite > 0) tokenRows.push(['cacheWrite', 'breakdown.cacheWrite', tokens.cacheWrite])
        tokenRows.push(['output', 'breakdown.output', tokens.output])
        if (tokens.reasoning > 0) tokenRows.push(['reasoning', 'breakdown.reasoning', tokens.reasoning])

        const primary = h('div', { className: 'scd-primary' },
          h('div', { className: 'scd-row' },
            h('div', { className: 'scd-row-main' }, h('span', { className: 'scd-label' }, tr('row.token')), h('span', { className: 'scd-value' }, exactNumber(tokens.total))),
            h('div', { className: 'scd-row-note' }, tr('pricing.calls', { count: exactNumber(requests) })),
          ),
          h('div', { className: 'scd-row' },
            h('div', { className: 'scd-row-main' },
              h('span', { className: 'scd-label' }, tr('row.cost'), h('span', { className: 'scd-badge' }, tr('badge.estimate'))),
              h('span', { className: 'scd-value' }, formatCostSummary(cost, currency, tr)),
            ),
          ),
          h('div', { className: 'scd-row' },
            h('div', { className: 'scd-row-main' }, h('span', { className: 'scd-label' }, remainingLabel), h('span', { className: 'scd-value' }, remainingValue)),
            h('div', { className: 'scd-row-note' }, remainingNote),
          ),
        )

        const breakdown = h('section', { className: 'scd-section', 'aria-label': tr('breakdown.title') },
          h('h3', { className: 'scd-section-title' }, tr('breakdown.title')),
          h('dl', { className: 'scd-list' }, ...tokenRows.map(([key, label, value]) => h('div', { className: 'scd-kv', key },
            h('dt', null, tr(label)),
            h('dd', null, exactNumber(value)),
          ))),
        )

        const buckets = Array.isArray(cost.buckets) ? cost.buckets : []
        const pricing = h('section', { className: 'scd-section', 'aria-label': tr('pricing.title') },
          h('h3', { className: 'scd-section-title' }, tr('pricing.title')),
          buckets.length === 0
            ? h('div', { className: 'scd-empty' }, tr('pricing.empty'))
            : h('div', { className: 'scd-list' }, ...buckets.map((bucket, index) => {
                const model = bucket.pricedModel || bucket.model
                const bucketCurrency = bucket.currency || currency
                return h('div', { className: 'scd-bucket', key: `${bucket.provider}:${bucket.model}:${bucket.period}:${index}` },
                  h('div', { className: 'scd-bucket-top' },
                    h('span', { className: 'scd-bucket-model' },
                      h('span', { className: 'scd-bucket-model-name' }, model),
                      h('span', { className: 'scd-badge' }, tr('pricing.period.' + bucket.period)),
                      bucket.tierThreshold > 0 && h('span', { className: 'scd-badge' }, tr('pricing.tierAbove', { tokens: compactTokens(bucket.tierThreshold) })),
                      bucket.included && h('span', { className: 'scd-badge' }, tr('pricing.included')),
                    ),
                    h('span', { className: 'scd-bucket-cost' }, bucket.cost === null ? tr('pricing.unpricedShort') : formatCost(bucket.cost, bucketCurrency)),
                  ),
                  bucket.rates
                    ? h('div', { className: 'scd-rate' }, tr('pricing.rate', {
                        input: formatRateValue(bucket.rates.input, bucketCurrency),
                        cacheRead: formatRateValue(bucket.rates.cacheRead, bucketCurrency),
                        output: formatRateValue(bucket.rates.output, bucketCurrency),
                      }))
                    : h('div', { className: 'scd-rate' }, tr('pricing.unpricedModel', { model: bucket.model })),
                )
              })),
        )

        const footer = h('footer', { className: 'scd-footer' },
          !cost.complete && h('div', { className: 'scd-warning', role: 'status' }, tr('pricing.partial', { models: (cost.unpricedModels || []).join(', ') })),
          h('div', { className: 'scd-footer-note' }, tr('footer.note')),
          h('div', { className: 'scd-foot-meta' },
            h('span', { className: 'scd-asof' }, tr('pricing.asOf', { date: data.asOf })),
            !hasBudget && h('button', {
              type: 'button',
              className: 'scd-refresh',
              disabled: refreshing,
              onClick: () => { void loadBalance(true) },
            }, refreshing ? tr('balance.refreshing') : tr('balance.refresh')),
          ),
        )

        panel = h(Portal, null,
          h('div', {
            ref: panelRef,
            id: panelId,
            className: 'scd-panel',
            role: 'dialog',
            'aria-modal': 'false',
            'aria-label': tr('panel.title'),
            tabIndex: -1,
            style: coords === null ? { visibility: 'hidden', right: 12, bottom: 12, width: 352 } : {
              right: coords.right,
              bottom: coords.bottom,
              width: coords.width,
              maxHeight: coords.maxHeight,
            },
          },
            h('div', { className: 'scd-head' },
              h('div', { className: 'scd-title' },
                brandIcon({ className: 'scd-icon scd-brand' }, 'scd-brand-' + iconKey + '-header'),
                h('span', null, tr('panel.title')),
                h('span', { className: 'scd-live', 'data-warn': partialPricing ? 'true' : 'false' },
                  h('span', { className: 'scd-dot', 'data-busy': running && !partialPricing ? 'true' : 'false', 'aria-hidden': true }),
                  tr(partialPricing ? 'panel.partial' : 'panel.live'),
                ),
              ),
              h('button', { type: 'button', className: 'scd-close', 'aria-label': tr('panel.close'), onClick: () => close(true) },
                h(closeIcon, { className: 'scd-icon' }),
              ),
            ),
            primary,
            h('div', { className: 'scd-divider', 'aria-hidden': true }),
            breakdown,
            pricing,
            footer,
          ),
        )
      }

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('span', { ref: rootRef, className: 'scd-root' }, trigger),
        panel,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const stopEn = ctx.locale.register('sessionCost', 'en', STRINGS.en)
        const stopZh = ctx.locale.register('sessionCost', 'zh', STRINGS.zh)
        ctx.effect(() => () => {
          stopEn()
          stopZh()
        }, 'session-cost-dock: dictionaries')
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'session-cost',
          order: 2,
          locale: 'sessionCost',
        }, SessionCostDock))
      },
    }
  },
})
