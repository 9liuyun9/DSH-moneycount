/**
 * Host half of Session Cost Dock.
 *
 * 1. Registers a pure session projection for real provider-reported usage.
 * 2. Keeps a sanitized, in-memory cache of DeepSeek wallet balances.
 * 3. Exposes that sanitized cache to the local Web client.
 */

import { createLedgerProjection } from './src/ledger.js'
import { createPricingPolicy } from './src/pricing.js'

export const name = 'session-cost-dock'
export const inject = ['sessionProjections', 'webServer']

const ROUTE_PREFIX = '/session-cost-dock'
const DECIMAL_RE = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
const CLIENT_VERSION = (typeof process !== 'undefined' && process.env.DSH_CLIENT_VERSION) || '0.3.0-rc.1'

function finiteOption(value, fallback, min, max) {
  const candidate = Number(value)
  if (!Number.isFinite(candidate)) return fallback
  return Math.min(max, Math.max(min, Math.round(candidate)))
}

function isLoopback(address) {
  return typeof address === 'string'
    && (address === '::1' || address === '::ffff:127.0.0.1' || address.startsWith('127.'))
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(payload))
}

function cleanWallets(value) {
  if (!Array.isArray(value)) return []
  const result = []
  for (const wallet of value) {
    if (
      wallet
      && (wallet.currency === 'CNY' || wallet.currency === 'USD')
      && typeof wallet.balance === 'string'
      && DECIMAL_RE.test(wallet.balance)
    ) {
      result.push({ currency: wallet.currency, balance: wallet.balance })
    }
  }
  return result
}

function accountClientMetadata() {
  return {
    version: CLIENT_VERSION,
    locale: 'zh',
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  }
}

export async function apply(ctx, config = {}) {
  const policy = createPricingPolicy(config)
  const projection = createLedgerProjection(policy)
  await ctx.sessionProjections.register(projection)

  const backgroundRefreshMs = finiteOption(config.balanceRefreshMs, 60_000, 15_000, 3_600_000)
  let disposed = false
  let inFlight
  let lastAttemptAt = 0
  let snapshot = {
    status: 'loading',
    wallets: [],
    bonusWallets: [],
    refreshedAt: 0,
    stale: false,
    error: null,
  }

  const signedOut = () => ({
    status: 'signed_out',
    wallets: [],
    bonusWallets: [],
    refreshedAt: 0,
    stale: false,
    error: null,
  })

  const publish = next => {
    if (!disposed) snapshot = next
    return next
  }

  async function readBalance() {
    const account = ctx.get('deepseekAccount')
    if (account === undefined) {
      return publish({
        status: 'unavailable',
        wallets: [],
        bonusWallets: [],
        refreshedAt: 0,
        stale: false,
        error: 'account_service_missing',
      })
    }

    let view
    try {
      view = await account.getState()
    } catch {
      return publish(snapshot.status === 'ready'
        ? { ...snapshot, stale: true, error: 'account_state_failed' }
        : {
            status: 'error',
            wallets: [],
            bonusWallets: [],
            refreshedAt: 0,
            stale: false,
            error: 'account_state_failed',
          })
    }
    if (!view || view.status !== 'credential-stored') return publish(signedOut())

    try {
      const result = await account.getBalance(accountClientMetadata())
      if (result === null) return publish(signedOut())
      if (result?.status === 'ready') {
        const wallets = cleanWallets(result.value)
        const bonusWallets = cleanWallets(result.bonusWallets)
        if (result.value?.length > 0 && wallets.length === 0) throw new TypeError('Invalid balance payload')
        return publish({
          status: 'ready',
          wallets,
          bonusWallets,
          refreshedAt: Date.now(),
          stale: false,
          error: null,
        })
      }
      return publish(snapshot.status === 'ready'
        ? { ...snapshot, stale: true, error: 'refresh_failed' }
        : {
            status: 'error',
            wallets: [],
            bonusWallets: [],
            refreshedAt: 0,
            stale: false,
            error: 'refresh_failed',
          })
    } catch {
      return publish(snapshot.status === 'ready'
        ? { ...snapshot, stale: true, error: 'balance_request_failed' }
        : {
            status: 'error',
            wallets: [],
            bonusWallets: [],
            refreshedAt: 0,
            stale: false,
            error: 'balance_request_failed',
          })
    }
  }

  /**
   * Coalesce concurrent reads. `maxAgeMs` lets cached balances serve frequent
   * UI reads while manual refresh and background ticks decide their own age.
   */
  function refreshBalance({ maxAgeMs = 10_000 } = {}) {
    if (disposed) return Promise.resolve(snapshot)
    if (inFlight !== undefined) return inFlight
    if (Date.now() - lastAttemptAt < maxAgeMs) return Promise.resolve(snapshot)
    inFlight = (async () => {
      try {
        return await readBalance()
      } finally {
        lastAttemptAt = Date.now()
        inFlight = undefined
      }
    })()
    return inFlight
  }

  ctx.effect(() => {
    let eventTimer
    const triggerAfterUsage = () => {
      if (eventTimer !== undefined) clearTimeout(eventTimer)
      eventTimer = setTimeout(() => {
        eventTimer = undefined
        void refreshBalance({ maxAgeMs: 5_000 })
      }, 1_200)
    }
    const stopEvents = ctx.on('session/event', (_session, event) => {
      if (event?.type === 'assistant/message' && event.data?.usage) triggerAfterUsage()
    })
    const stopSignedOut = ctx.on('deepseek-account/signed-out', () => publish(signedOut()))
    const stopExpired = ctx.on('deepseek-account/session-expired', () => publish(signedOut()))

    void refreshBalance({ maxAgeMs: 0 })
    const backgroundTimer = setInterval(() => {
      void refreshBalance({ maxAgeMs: Math.max(10_000, backgroundRefreshMs - 10_000) })
    }, backgroundRefreshMs)

    return () => {
      disposed = true
      clearInterval(backgroundTimer)
      if (eventTimer !== undefined) clearTimeout(eventTimer)
      stopEvents()
      stopSignedOut()
      stopExpired()
    }
  }, 'session-cost-dock: background balance refresh')

  const handler = async (request, response) => {
    try {
      const host = request.headers?.host || '127.0.0.1'
      const url = new URL(request.url || '/', `http://${host}`)
      if (url.pathname !== `${ROUTE_PREFIX}/api/balance`) {
        sendJson(response, 404, { status: 'error', error: 'not_found' })
        return
      }
      if (request.method !== 'GET') {
        response.setHeader('allow', 'GET')
        sendJson(response, 405, { status: 'error', error: 'method_not_allowed' })
        return
      }
      if (!isLoopback(request.socket?.remoteAddress)) {
        sendJson(response, 403, { status: 'error', error: 'local_only' })
        return
      }
      const force = url.searchParams.get('refresh') === '1'
      const payload = await refreshBalance({ maxAgeMs: force ? 0 : 10_000 })
      sendJson(response, 200, payload)
    } catch {
      sendJson(response, 500, { status: 'error', error: 'balance_endpoint_failed' })
    }
  }

  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler }),
    'session-cost-dock: local balance route',
  )
}
