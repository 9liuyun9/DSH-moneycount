/**
 * Pure session-log fold for the Session Cost Dock.
 *
 * Only committed `assistant/message` events carrying provider-reported usage
 * contribute. The state is plain JSON and checkpoints independently of rates
 * and balance; the wire view prices it with the policy captured on activation.
 */

import { quoteBucket } from './pricing.js'

export const COST_PROJECTION_KEY = 'sessionCostDock'
export const COST_STATE_VERSION = 2

const COUNT_FIELDS = [
  'requests',
  'inputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
  'outputTokens',
  'reasoningTokens',
  'totalTokens',
]

function emptyLedger(startSeq = 0) {
  return {
    startSeq,
    requests: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    lastAt: 0,
    buckets: [],
  }
}

function nonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0
}

function validateState(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Session cost state must be an object')
  }
  if (!nonNegativeInteger(value.startSeq)) throw new TypeError('Session cost state has an invalid startSeq')
  for (const field of COUNT_FIELDS) {
    if (!nonNegativeInteger(value[field])) throw new TypeError(`Session cost state has an invalid ${field}`)
  }
  if (typeof value.lastAt !== 'number' || !Number.isFinite(value.lastAt) || value.lastAt < 0) {
    throw new TypeError('Session cost state has an invalid lastAt')
  }
  if (!Array.isArray(value.buckets) || value.buckets.length > 1024) {
    throw new TypeError('Session cost state has invalid buckets')
  }
  let input = 0
  let cacheRead = 0
  let cacheWrite = 0
  let output = 0
  let reasoning = 0
  let total = 0
  let requests = 0
  for (const bucket of value.buckets) {
    if (typeof bucket !== 'object' || bucket === null || Array.isArray(bucket)) throw new TypeError('Invalid cost bucket')
    if (typeof bucket.provider !== 'string' || typeof bucket.model !== 'string' || !bucket.provider || !bucket.model) {
      throw new TypeError('Invalid cost bucket identity')
    }
    if (bucket.period !== 'peak' && bucket.period !== 'offpeak' && bucket.period !== 'flat') throw new TypeError('Invalid cost bucket period')
    for (const field of ['requests', 'inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens', 'reasoningTokens', 'inputTier']) {
      if (!nonNegativeInteger(bucket[field])) throw new TypeError(`Invalid cost bucket ${field}`)
    }
    requests += bucket.requests
    input += bucket.inputTokens
    cacheRead += bucket.cacheReadTokens
    cacheWrite += bucket.cacheWriteTokens
    output += bucket.outputTokens
    reasoning += bucket.reasoningTokens
    total += bucket.inputTokens + bucket.cacheReadTokens + bucket.cacheWriteTokens + bucket.outputTokens
  }
  if (
    requests !== value.requests
    || input !== value.inputTokens
    || cacheRead !== value.cacheReadTokens
    || cacheWrite !== value.cacheWriteTokens
    || output !== value.outputTokens
    || reasoning !== value.reasoningTokens
    || total !== value.totalTokens
  ) {
    throw new TypeError('Session cost totals do not match their buckets')
  }
  return value
}

function validateView(value) {
  if (typeof value !== 'object' || value === null || typeof value.tokens !== 'object' || value.tokens === null) {
    throw new TypeError('Session cost view is invalid')
  }
  if (typeof value.cost !== 'object' || value.cost === null || !Array.isArray(value.cost.buckets)) {
    throw new TypeError('Session cost view has invalid cost details')
  }
  return value
}

function schemaOf(parse) {
  return {
    parse,
    safeParse(value) {
      try {
        return { success: true, data: parse(value) }
      } catch (error) {
        return { success: false, error }
      }
    },
  }
}

const stateSchema = schemaOf(validateState)
const viewSchema = schemaOf(validateView)

function tokenCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

function identity(value) {
  if (typeof value !== 'string') return 'unknown'
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, 200) : 'unknown'
}

/**
 * Price a validated ledger state using the captured policy.
 * A missing model yields cost.complete=false and budgetRemaining=null.
 */
export function buildView(state, policy) {
  const buckets = state.buckets.map(bucket => {
    const quote = quoteBucket(bucket, policy)
    return {
      provider: bucket.provider,
      model: bucket.model,
      pricedModel: quote?.modelKey ?? null,
      period: bucket.period,
      requests: bucket.requests,
      inputTokens: bucket.inputTokens,
      cacheReadTokens: bucket.cacheReadTokens,
      cacheWriteTokens: bucket.cacheWriteTokens,
      outputTokens: bucket.outputTokens,
      reasoningTokens: bucket.reasoningTokens,
      inputTier: bucket.inputTier,
      cost: quote?.cost ?? null,
      currency: quote?.currency ?? null,
      rates: quote === null ? null : { ...quote.rates },
      included: quote?.included ?? false,
      tierThreshold: quote?.tierThreshold ?? 0,
    }
  })
  let totalCost = 0
  const totals = {}
  const unpricedModels = new Set()
  for (const bucket of buckets) {
    if (bucket.cost === null) unpricedModels.add(bucket.model)
    else {
      totals[bucket.currency] = (totals[bucket.currency] || 0) + bucket.cost
      totalCost += bucket.cost
    }
  }
  const complete = unpricedModels.size === 0
  const currencies = [...new Set([policy.currency, ...Object.keys(totals).sort()])].filter(currency => Object.hasOwn(totals, currency))
  const primaryCurrency = currencies.length === 1 ? currencies[0] : policy.currency
  return {
    asOf: policy.asOf,
    currency: primaryCurrency,
    budgetCurrency: policy.currency,
    tokens: {
      input: state.inputTokens,
      cacheRead: state.cacheReadTokens,
      cacheWrite: state.cacheWriteTokens,
      output: state.outputTokens,
      reasoning: state.reasoningTokens,
      total: state.totalTokens,
    },
    requests: state.requests,
    cost: {
      total: totalCost,
      totals,
      currencies,
      complete,
      buckets,
      unpricedModels: [...unpricedModels],
    },
    budget: policy.budget,
    budgetRemaining: policy.budget !== null && complete ? policy.budget - (totals[policy.currency] || 0) : null,
    updatedAt: state.lastAt > 0 ? state.lastAt : null,
  }
}

/**
 * Build the projection definition consumed by ctx.sessionProjections.register.
 * Events inherited from a forked parent are outside this session's own bill.
 */
export function createLedgerProjection(policy) {
  let cachedState
  let cachedView
  return {
    key: COST_PROJECTION_KEY,
    stateVersion: COST_STATE_VERSION,
    stateSchema,
    init(_header, inheritedEventCount) {
      return emptyLedger(nonNegativeInteger(inheritedEventCount) ? inheritedEventCount : 0)
    },
    apply(state, event) {
      if (!nonNegativeInteger(event.seq) || event.seq < state.startSeq || event.type !== 'assistant/message') return state
      const data = event.data
      const usage = data?.usage
      if (typeof usage !== 'object' || usage === null) return state
      const source = data.message?.source
      const provider = identity(source?.provider)
      const model = identity(source?.model)
      const inputTokens = tokenCount(usage.inputTokens)
      const cacheReadTokens = tokenCount(usage.cacheReadTokens)
      const cacheWriteTokens = tokenCount(usage.cacheWriteTokens)
      const outputTokens = tokenCount(usage.outputTokens)
      const reasoningTokens = tokenCount(usage.reasoningTokens)
      const addedTotal = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens
      const priced = policy.resolve(provider, model)
      const inputTier = policy.tierFor(provider, model, inputTokens + cacheReadTokens + cacheWriteTokens)
      const period = priced?.timeTiered ? policy.periodOf(event.time) : 'flat'
      const template = {
        provider,
        model,
        period,
        inputTier,
        requests: 1,
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens,
        reasoningTokens,
      }
      let found = -1
      for (let index = 0; index < state.buckets.length; index += 1) {
        const bucket = state.buckets[index]
        if (bucket.provider === provider && bucket.model === model && bucket.period === period && bucket.inputTier === inputTier) {
          found = index
          break
        }
      }
      const buckets = state.buckets.slice()
      if (found === -1) {
        buckets.push(template)
      } else {
        const previous = buckets[found]
        buckets[found] = {
          provider,
          model,
          period,
          inputTier,
          requests: previous.requests + 1,
          inputTokens: previous.inputTokens + inputTokens,
          cacheReadTokens: previous.cacheReadTokens + cacheReadTokens,
          cacheWriteTokens: previous.cacheWriteTokens + cacheWriteTokens,
          outputTokens: previous.outputTokens + outputTokens,
          reasoningTokens: previous.reasoningTokens + reasoningTokens,
        }
      }
      return {
        ...state,
        requests: state.requests + 1,
        inputTokens: state.inputTokens + inputTokens,
        cacheReadTokens: state.cacheReadTokens + cacheReadTokens,
        cacheWriteTokens: state.cacheWriteTokens + cacheWriteTokens,
        outputTokens: state.outputTokens + outputTokens,
        reasoningTokens: state.reasoningTokens + reasoningTokens,
        totalTokens: state.totalTokens + addedTotal,
        lastAt: typeof event.time === 'number' && Number.isFinite(event.time) ? Math.max(state.lastAt, event.time) : state.lastAt,
        buckets,
      }
    },
    wire: {
      summary: false,
      viewSchema,
      view(state) {
        if (state === cachedState) return cachedView
        cachedState = state
        cachedView = buildView(state, policy)
        return cachedView
      },
    },
  }
}
