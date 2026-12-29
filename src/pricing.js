/**
 * Price book, provider/model resolution and peak/off-peak classification.
 *
 * - DeepSeek direct routes use the official CNY/USD time-of-day table below.
 * - All other models use the generated per-provider USD snapshot in
 *   catalog.generated.js, including context-length tiers where declared.
 * - Rates are per one million tokens. Input/cache/output counts are disjoint.
 */

import { CATALOG_META, MODEL_CATALOG } from './catalog.generated.js'

export const PRICING_AS_OF = '2026-12-29'
export const TOKENS_PER_UNIT = 1_000_000
export const CHINA_OFFSET_MS = 8 * 60 * 60 * 1000
export { CATALOG_META, MODEL_CATALOG }

const FLASH_OFFPEAK = Object.freeze({ cacheRead: 0.02, input: 1, cacheWrite: 1, output: 4 })
const FLASH_PEAK = Object.freeze({ cacheRead: 0.04, input: 2, cacheWrite: 2, output: 8 })
const PRO_OFFPEAK = Object.freeze({ cacheRead: 0.15, input: 4.5, cacheWrite: 4.5, output: 13.5 })
const PRO_PEAK = Object.freeze({ cacheRead: 0.3, input: 9, cacheWrite: 9, output: 27 })

/** DeepSeek direct routes: official CNY table and its half-rate USD table. */
export const BASE_RATES = Object.freeze({
  CNY: Object.freeze({
    'deepseek-flash': Object.freeze({
      aliases: Object.freeze(['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp']),
      offpeak: FLASH_OFFPEAK,
      peak: FLASH_PEAK,
    }),
    'deepseek-v4-pro': Object.freeze({
      aliases: Object.freeze([]),
      offpeak: PRO_OFFPEAK,
      peak: PRO_PEAK,
    }),
  }),
  USD: Object.freeze({
    'deepseek-flash': Object.freeze({
      aliases: Object.freeze(['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp']),
      offpeak: Object.freeze({ cacheRead: 0.003, input: 0.15, cacheWrite: 0.15, output: 0.6 }),
      peak: Object.freeze({ cacheRead: 0.006, input: 0.3, cacheWrite: 0.3, output: 1.2 }),
    }),
    'deepseek-v4-pro': Object.freeze({
      aliases: Object.freeze([]),
      offpeak: Object.freeze({ cacheRead: 0.022, input: 0.66, cacheWrite: 0.66, output: 1.98 }),
      peak: Object.freeze({ cacheRead: 0.044, input: 1.32, cacheWrite: 1.32, output: 3.96 }),
    }),
  }),
})

/** China State Council full-day holiday ranges (2026 and 2027 announcements). */
export const DEFAULT_HOLIDAYS = Object.freeze([
  '2026-01-01..2026-01-03',
  '2026-02-15..2026-02-23',
  '2026-04-04..2026-04-06',
  '2026-05-01..2026-05-05',
  '2026-06-19..2026-06-21',
  '2026-09-25..2026-09-27',
  '2026-10-01..2026-10-07',
  '2027-01-01..2027-01-03',
  '2027-02-05..2027-02-13',
  '2027-04-03..2027-04-05',
  '2027-05-01..2027-05-05',
  '2027-06-09..2027-06-09',
  '2027-09-15..2027-09-15',
  '2027-10-01..2027-10-07',
])

/** Beijing-time half-open peak intervals [start, end) in minutes after midnight. */
export const PEAK_WINDOWS = Object.freeze([
  Object.freeze([9 * 60, 12 * 60]),
  Object.freeze([14 * 60, 18 * 60]),
])

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Aliases for common route keys used by other adapters or custom gateways.
 * Exact provider routes in the catalog always win over an alias.
 */
const PROVIDER_ALIASES = new Map(Object.entries({
  'deepseek-account': 'deepseek',
  'deepseek-official': 'deepseek',
  'deepseek-api-key': 'deepseek',
  'fireworks-ai': 'fireworks',
  'fireworks_ai': 'fireworks',
  'vercel': 'vercel-ai-gateway',
  'vercel_ai_gateway': 'vercel-ai-gateway',
  'together_ai': 'together',
  'novita': 'novita-ai',
  'novita_ai': 'novita-ai',
  'qwen_ai_platform': 'alibaba',
  'qwencloud': 'alibaba',
  'dashscope': 'alibaba',
  'vertex_ai': 'google-vertex',
  'vertex': 'google-vertex',
  'gemini': 'google',
  'bedrock': 'amazon-bedrock',
  'bedrock_converse': 'amazon-bedrock',
  'github_copilot': 'github-copilot',
  'opencode_go': 'opencode-go',
  'nvidia_nim': 'nvidia',
  'azure_ai': 'azure',
}))

/** Used only when a non-catalog route names a model that exists in several catalogs. */
const PREFERRED_PROVIDERS = Object.freeze([
  'deepseek',
  'openai',
  'anthropic',
  'google',
  'xai',
  'mistral',
  'meta',
  'cohere',
  'perplexity',
  'moonshotai',
  'minimax',
  'zai',
  'zhipuai',
  'alibaba',
])

function validNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function normalizeRates(value, fallback) {
  if (typeof value !== 'object' || value === null) return fallback
  const input = validNonNegative(value.input) ? value.input : fallback?.input
  const output = validNonNegative(value.output) ? value.output : fallback?.output
  const cacheRead = validNonNegative(value.cacheRead) ? value.cacheRead : fallback?.cacheRead
  const cacheWrite = validNonNegative(value.cacheWrite) ? value.cacheWrite : (input ?? fallback?.cacheWrite)
  if (![input, output, cacheRead, cacheWrite].every(validNonNegative)) return undefined
  return Object.freeze({ cacheRead, input, cacheWrite, output })
}

function normalizeTiers(value, fallback) {
  if (!Array.isArray(value)) return undefined
  const tiers = []
  const seen = new Set()
  for (const tier of value) {
    if (typeof tier !== 'object' || tier === null) continue
    const threshold = Number(tier.inputTokensAbove ?? tier.tier?.size ?? tier.threshold)
    if (!Number.isFinite(threshold) || threshold <= 0 || seen.has(threshold)) continue
    const rates = normalizeRates(tier, fallback)
    if (rates === undefined) continue
    seen.add(threshold)
    tiers.push(Object.freeze({ inputTokensAbove: threshold, ...rates }))
  }
  tiers.sort((a, b) => a.inputTokensAbove - b.inputTokensAbove)
  return Object.freeze(tiers)
}

function allZero(rates) {
  return rates !== undefined && rates.input === 0 && rates.output === 0 && rates.cacheRead === 0 && rates.cacheWrite === 0
}

function includedOf(entry) {
  if (!allZero(entry.timeTiered ? entry.offpeak : entry.rates)) return false
  if (entry.timeTiered && !allZero(entry.peak)) return false
  return (entry.tiers || []).every(allZero)
}

function freezeEntry(entry) {
  const output = {
    provider: entry.provider,
    model: entry.model,
    currency: entry.currency,
    timeTiered: entry.timeTiered,
    rates: entry.rates ?? entry.offpeak,
    tiers: Object.freeze(entry.tiers || []),
    aliases: Object.freeze([...new Set(entry.aliases || [])]),
    source: entry.source || 'catalog',
  }
  if (entry.timeTiered) {
    output.offpeak = entry.offpeak
    output.peak = entry.peak
  }
  output.included = includedOf({ ...entry, ...output })
  return Object.freeze(output)
}

function entryFromTuple(provider, model, tuple) {
  if (!Array.isArray(tuple) || tuple.length < 4) return undefined
  const rates = normalizeRates({ input: tuple[0], output: tuple[1], cacheRead: tuple[2], cacheWrite: tuple[3] })
  if (rates === undefined) return undefined
  const rawTiers = Array.isArray(tuple[4])
    ? tuple[4].map(tier => ({ inputTokensAbove: tier[0], input: tier[1], output: tier[2], cacheRead: tier[3], cacheWrite: tier[4] }))
    : []
  return freezeEntry({
    provider,
    model,
    currency: 'USD',
    timeTiered: false,
    rates,
    tiers: normalizeTiers(rawTiers, rates),
    aliases: [],
    source: 'catalog',
  })
}

function specialEntries(currency) {
  const result = []
  for (const [model, spec] of Object.entries(BASE_RATES[currency])) {
    result.push(freezeEntry({
      provider: 'deepseek',
      model,
      currency,
      timeTiered: true,
      offpeak: normalizeRates(spec.offpeak, spec.offpeak),
      peak: normalizeRates(spec.peak, spec.peak),
      tiers: [],
      aliases: spec.aliases,
      source: 'DeepSeek official pricing',
    }))
  }
  return result
}

function canonicalProvider(provider, policy) {
  const raw = typeof provider === 'string' ? provider.trim().toLowerCase() : ''
  if (!raw) return 'unknown'
  if (policy.providers.has(raw)) return raw
  return PROVIDER_ALIASES.get(raw) || raw
}

function priceFingerprint(entry) {
  return JSON.stringify([entry.currency, entry.timeTiered,
    entry.offpeak || null, entry.peak || null, entry.rates, entry.tiers])
}

function resolveEntry(provider, model, policy) {
  if (typeof model !== 'string' || !model.trim()) return null
  const canonical = canonicalProvider(provider, policy)
  const name = model.trim().toLowerCase()
  const exact = policy.entries.get(`${canonical}::${name}`)
  if (exact !== undefined) return exact
  const candidates = policy.modelLookup.get(name)
  if (!candidates || candidates.length === 0) return null
  for (const preferred of PREFERRED_PROVIDERS) {
    const match = candidates.find(candidate => candidate.provider === preferred)
    if (match !== undefined) return match
  }
  if (candidates.length === 1) return candidates[0]
  const signatures = new Set(candidates.map(priceFingerprint))
  return signatures.size === 1 ? candidates[0] : null
}

/**
 * Parse one inclusive YYYY-MM-DD holiday range.
 */
export function parseHolidayRange(value) {
  if (typeof value !== 'string') return undefined
  const parts = value.trim().split('..').map(part => part.trim())
  const start = parts[0]
  const end = parts[1] ?? start
  if (parts.length > 2 || !DATE_RE.test(start) || !DATE_RE.test(end) || start > end) return undefined
  const startDate = new Date(start + 'T00:00:00.000Z')
  const endDate = new Date(end + 'T00:00:00.000Z')
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return undefined
  if (startDate.toISOString().slice(0, 10) !== start || endDate.toISOString().slice(0, 10) !== end) return undefined
  return Object.freeze([start, end])
}

/**
 * Build the immutable policy captured by the ledger projection.
 *
 * `rateOverrides` accepts either a model ID (applies to every exact catalog
 * entry with that model) or `provider::model` for a single route. A shape with
 * peak/offpeak is time-of-day priced; a flat input/output/cacheRead/cacheWrite
 * shape with optional tiers is standard vendor pricing. Unknown synthetic
 * models default to Config.currency.
 */
export function createPricingPolicy(config = {}) {
  const currency = String(config.currency ?? 'CNY').trim().toUpperCase() === 'USD' ? 'USD' : 'CNY'
  const exact = new Map()
  const register = entry => {
    if (entry === undefined) return
    exact.set(`${entry.provider}::${entry.model.toLowerCase()}`, entry)
  }

  for (const [provider, models] of Object.entries(MODEL_CATALOG)) {
    if (provider === 'deepseek') continue // replaced by the official time-of-day table below
    if (!models || typeof models !== 'object') continue
    for (const [model, tuple] of Object.entries(models)) register(entryFromTuple(provider, model, tuple))
  }
  for (const special of specialEntries(currency)) register(special)

  const overrides = config.rateOverrides
  if (typeof overrides === 'object' && overrides !== null && !Array.isArray(overrides)) {
    for (const [rawKey, override] of Object.entries(overrides)) {
      if (!rawKey.trim() || typeof override !== 'object' || override === null) continue
      const separator = rawKey.indexOf('::')
      const explicitProvider = separator >= 0 ? rawKey.slice(0, separator).trim().toLowerCase() : null
      const model = (separator >= 0 ? rawKey.slice(separator + 2) : rawKey).trim()
      if (!model) continue
      let targets
      if (explicitProvider !== null) {
        if (!explicitProvider) continue
        const canonical = PROVIDER_ALIASES.get(explicitProvider) || explicitProvider
        const existing = exact.get(`${explicitProvider}::${model.toLowerCase()}`)
          ?? exact.get(`${canonical}::${model.toLowerCase()}`)
        targets = existing !== undefined ? [existing] : [freezeEntry({
          provider: canonical,
          model,
          currency,
          timeTiered: false,
          rates: undefined,
          tiers: [],
          aliases: [],
        })]
      } else {
        const lowerModel = model.toLowerCase()
        const existing = [...exact.values()].filter(entry => entry.model.toLowerCase() === lowerModel
          || entry.aliases.includes(lowerModel))
        targets = existing.length > 0 ? existing : [freezeEntry({
          provider: '*',
          model,
          currency,
          timeTiered: false,
          rates: undefined,
          tiers: [],
          aliases: [],
        })]
      }
      for (const target of targets) {
        const timeShape = override.timeTiered === true || override.peak !== undefined || override.offpeak !== undefined
        let next
        if (timeShape) {
          const offpeakBase = target.timeTiered ? target.offpeak : (target.rates ?? target.offpeak)
          const peakBase = target.timeTiered ? target.peak : (target.rates ?? target.peak)
          const offpeak = normalizeRates(override.offpeak, offpeakBase)
          const peak = normalizeRates(override.peak, peakBase ?? offpeak)
          if (offpeak === undefined || peak === undefined) continue
          next = freezeEntry({
            ...target,
            currency: override.currency === 'USD' || override.currency === 'CNY' ? override.currency : target.currency ?? currency,
            timeTiered: true,
            offpeak,
            peak,
            rates: undefined,
            tiers: [],
            aliases: [...(target.aliases || []), ...(Array.isArray(override.aliases) ? override.aliases : [])],
            source: 'override',
          })
        } else {
          const base = normalizeRates(override, target.rates ?? target.offpeak)
          if (base === undefined) continue
          const tiers = override.tiers !== undefined
            ? normalizeTiers(override.tiers, base)
            : (target.timeTiered ? Object.freeze([]) : target.tiers || Object.freeze([]))
          next = freezeEntry({
            ...target,
            currency: override.currency === 'USD' || override.currency === 'CNY' ? override.currency : target.currency ?? currency,
            timeTiered: false,
            rates: base,
            tiers,
            aliases: [...(target.aliases || []), ...(Array.isArray(override.aliases) ? override.aliases : [])],
            source: 'override',
          })
        }
        register(next)
      }
    }
  }

  const entries = new Map([...exact.entries()].sort(([a], [b]) => a.localeCompare(b)))
  const providers = new Set()
  const modelLookup = new Map()
  for (const entry of entries.values()) {
    if (entry.provider !== '*') providers.add(entry.provider)
    const names = new Set([entry.model.toLowerCase(), ...entry.aliases.map(alias => alias.toLowerCase())])
    for (const name of names) {
      const list = modelLookup.get(name) || []
      if (!list.includes(entry)) list.push(entry)
      modelLookup.set(name, list)
    }
  }
  const holidayRanges = []
  for (const source of [...DEFAULT_HOLIDAYS, ...(Array.isArray(config.extraHolidays) ? config.extraHolidays : [])]) {
    const range = parseHolidayRange(source)
    if (range !== undefined) holidayRanges.push(range)
  }
  const budget = validNonNegative(config.sessionBudget) ? config.sessionBudget : null
  const policy = {
    asOf: CATALOG_META.asOf,
    budget,
    currency,
    holidayRanges: Object.freeze(holidayRanges),
    entries,
    modelLookup,
    providers,
    catalogMeta: CATALOG_META,
    periodOf: undefined,
    resolve: undefined,
    tierFor: undefined,
  }
  policy.periodOf = timestamp => periodAt(timestamp, policy)
  policy.resolve = (provider, model) => resolveEntry(provider, model, policy)
  policy.tierFor = (provider, model, inputTokens) => {
    const entry = policy.resolve(provider, model)
    if (!entry || entry.timeTiered || entry.tiers.length === 0 || !Number.isFinite(inputTokens)) return 0
    let matched = 0
    for (const tier of entry.tiers) {
      if (inputTokens > tier.inputTokensAbove && tier.inputTokensAbove > matched) matched = tier.inputTokensAbove
    }
    return matched
  }
  return Object.freeze(policy)
}

/**
 * Classify one instant in Beijing time. Weekends and announced Chinese public
 * holidays are off-peak all day; weekdays use the two official peak windows.
 */
export function periodAt(timestamp, policy) {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return 'offpeak'
  const local = new Date(timestamp + CHINA_OFFSET_MS)
  const weekday = local.getUTCDay()
  if (weekday === 0 || weekday === 6) return 'offpeak'
  const date = local.toISOString().slice(0, 10)
  for (const [start, end] of policy.holidayRanges) {
    if (date >= start && date <= end) return 'offpeak'
  }
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes()
  for (const [start, end] of PEAK_WINDOWS) {
    if (minutes >= start && minutes < end) return 'peak'
  }
  return 'offpeak'
}

/**
 * Price one disjoint token bucket. Unknown or ambiguous models return null.
 * `inputTier` is the threshold captured from the per-request prompt size.
 */
export function quoteBucket(bucket, policy) {
  if (typeof bucket !== 'object' || bucket === null) return null
  const entry = policy.resolve(bucket.provider, bucket.model)
  if (!entry) return null
  let rates
  let matchedTier = 0
  if (entry.timeTiered) {
    rates = bucket.period === 'peak' ? entry.peak : entry.offpeak
  } else {
    rates = entry.rates
    const captured = validNonNegative(bucket.inputTier) ? bucket.inputTier : 0
    if (captured > 0 && entry.tiers.length > 0) {
      let chosen = null
      for (const tier of entry.tiers) {
        if (tier.inputTokensAbove === captured) { chosen = tier; break }
        if (tier.inputTokensAbove <= captured) chosen = tier
      }
      if (chosen !== null) {
        rates = chosen
        matchedTier = chosen.inputTokensAbove
      }
    }
  }
  const cost = (
    bucket.inputTokens * rates.input
    + bucket.cacheReadTokens * rates.cacheRead
    + bucket.cacheWriteTokens * rates.cacheWrite
    + bucket.outputTokens * rates.output
  ) / TOKENS_PER_UNIT
  return Object.freeze({
    cost,
    modelKey: entry.model,
    period: entry.timeTiered ? (bucket.period === 'peak' ? 'peak' : 'offpeak') : 'flat',
    rates,
    currency: entry.currency,
    included: entry.included,
    tierThreshold: matchedTier,
    source: entry.source,
  })
}
