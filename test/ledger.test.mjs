import test from 'node:test'
import assert from 'node:assert/strict'

import {
  COST_PROJECTION_KEY,
  COST_STATE_VERSION,
  buildView,
  createLedgerProjection,
} from '../src/ledger.js'
import { createPricingPolicy } from '../src/pricing.js'

function beijing(year, month, day, hour, minute = 0) {
  return Date.UTC(year, month - 1, day, hour - 8, minute)
}

function assistantEvent(seq, time, usage, model = 'deepseek-flash', provider = 'deepseek-account') {
  return {
    type: 'assistant/message',
    seq,
    time,
    data: {
      message: {
        role: 'assistant',
        source: { kind: 'model', provider, model },
      },
      usage,
    },
  }
}

const OFFPEAK = beijing(2026, 12, 29, 22)

test('empty ledger is valid, zero-cost, and pricing-independent state', () => {
  const policy = createPricingPolicy({ sessionBudget: 10 })
  const definition = createLedgerProjection(policy)
  assert.equal(definition.key, COST_PROJECTION_KEY)
  assert.equal(definition.stateVersion, COST_STATE_VERSION)
  const state = definition.init({}, 0)
  assert.equal(definition.stateSchema.parse(state), state)
  const view = definition.wire.view(state)
  assert.equal(view.requests, 0)
  assert.equal(view.tokens.total, 0)
  assert.equal(view.cost.total, 0)
  assert.equal(view.cost.complete, true)
  assert.equal(view.budgetRemaining, 10)
  assert.equal(view.updatedAt, null)
})

test('a real-shaped usage event uses disjoint buckets and does not double-charge reasoning', () => {
  const policy = createPricingPolicy({ sessionBudget: 1 })
  const definition = createLedgerProjection(policy)
  const empty = definition.init({}, 0)
  const event = assistantEvent(4, OFFPEAK, {
    inputTokens: 1000,
    cacheReadTokens: 2000,
    cacheWriteTokens: 0,
    outputTokens: 500,
    reasoningTokens: 100,
    totalTokens: 999999, // provider aggregate is not trusted over disjoint buckets
  })
  const state = definition.apply(empty, event)
  assert.deepEqual(state.buckets[0], {
    provider: 'deepseek-account',
    model: 'deepseek-flash',
    period: 'offpeak',
    inputTier: 0,
    requests: 1,
    inputTokens: 1000,
    cacheReadTokens: 2000,
    cacheWriteTokens: 0,
    outputTokens: 500,
    reasoningTokens: 100,
  })
  const view = definition.wire.view(state)
  assert.deepEqual(view.tokens, { input: 1000, cacheRead: 2000, cacheWrite: 0, output: 500, reasoning: 100, total: 3500 })
  assert.equal(view.requests, 1)
  assert.ok(Math.abs(view.cost.total - 0.00304) < 1e-12)
  assert.ok(Math.abs(view.budgetRemaining - 0.99696) < 1e-12)
  assert.equal(view.updatedAt, OFFPEAK)
  assert.equal(view.cost.buckets[0].rates.input, 1)
  assert.equal(view.cost.buckets[0].rates.cacheRead, 0.02)
})

test('uninteresting events keep the exact state reference; peak and off-peak buckets accumulate', () => {
  const policy = createPricingPolicy()
  const definition = createLedgerProjection(policy)
  const empty = definition.init({}, 0)
  assert.equal(definition.apply(empty, { type: 'turn/start', seq: 0, time: OFFPEAK, data: {} }), empty)
  assert.equal(definition.apply(empty, assistantEvent(1, OFFPEAK, undefined)), empty)

  const peak = assistantEvent(2, beijing(2026, 12, 28, 10), {
    inputTokens: 1000, cacheReadTokens: 3000, cacheWriteTokens: 0, outputTokens: 500,
  })
  const offpeak = assistantEvent(3, beijing(2026, 12, 28, 20), {
    inputTokens: 1000, cacheReadTokens: 3000, cacheWriteTokens: 0, outputTokens: 500,
  })
  const one = definition.apply(empty, peak)
  const two = definition.apply(one, offpeak)
  assert.equal(two.buckets.length, 2)
  assert.equal(two.buckets[0].period, 'peak')
  assert.equal(two.buckets[1].period, 'offpeak')
  const view = definition.wire.view(two)
  // Peak: (1000*2 + 3000*0.04 + 500*8)/1e6 = .00612; off-peak is exactly half.
  assert.ok(Math.abs(view.cost.buckets[0].cost - 0.00612) < 1e-12)
  assert.ok(Math.abs(view.cost.buckets[1].cost - 0.00306) < 1e-12)
  assert.ok(Math.abs(view.cost.total - 0.00918) < 1e-12)
  assert.equal(view.tokens.total, 9000)
  assert.equal(view.requests, 2)
})

test('unknown models are counted but never silently priced as zero; budget remainder becomes unavailable', () => {
  const policy = createPricingPolicy({ sessionBudget: 10 })
  const definition = createLedgerProjection(policy)
  const state = definition.apply(definition.init({}, 0), assistantEvent(1, OFFPEAK, {
    inputTokens: 1e6, outputTokens: 1e6, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0,
  }, 'mystery-model', 'third-party'))
  const view = definition.wire.view(state)
  assert.equal(view.tokens.total, 2e6)
  assert.equal(view.cost.total, 0)
  assert.equal(view.cost.complete, false)
  assert.deepEqual(view.cost.unpricedModels, ['mystery-model'])
  assert.equal(view.cost.buckets[0].cost, null)
  assert.equal(view.cost.buckets[0].rates, null)
  assert.equal(view.budgetRemaining, null)
})

test('malformed numeric fields are sanitized instead of poisoning totals', () => {
  const definition = createLedgerProjection(createPricingPolicy())
  const state = definition.apply(definition.init({}, 0), assistantEvent(1, OFFPEAK, {
    inputTokens: -50, outputTokens: 'wrong', cacheReadTokens: 20.9, cacheWriteTokens: Number.NaN,
  }))
  assert.equal(state.inputTokens, 0)
  assert.equal(state.outputTokens, 0)
  assert.equal(state.cacheReadTokens, 20)
  assert.equal(state.cacheWriteTokens, 0)
  assert.equal(state.totalTokens, 20)
})

test('fork-inherited parent events are excluded from the child session bill', () => {
  const definition = createLedgerProjection(createPricingPolicy())
  const child = definition.init({}, 5)
  assert.equal(child.startSeq, 5)
  const oldEvent = assistantEvent(4, OFFPEAK, { inputTokens: 100000, outputTokens: 1000 })
  assert.equal(definition.apply(child, oldEvent), child)
  const own = definition.apply(child, assistantEvent(5, OFFPEAK, { inputTokens: 100, outputTokens: 10 }))
  assert.equal(own.requests, 1)
  assert.equal(own.totalTokens, 110)
})

test('persisted state validation rejects tampered totals and version-independent bad shapes', () => {
  const definition = createLedgerProjection(createPricingPolicy())
  const state = definition.apply(definition.init({}, 0), assistantEvent(1, OFFPEAK, {
    inputTokens: 100, outputTokens: 10,
  }))
  const roundTrip = JSON.parse(JSON.stringify(state))
  assert.equal(definition.stateSchema.safeParse(roundTrip).success, true)
  roundTrip.totalTokens += 1
  assert.equal(definition.stateSchema.safeParse(roundTrip).success, false)
  assert.throws(() => definition.stateSchema.parse({ ...state, buckets: [{}] }))
  assert.throws(() => definition.wire.viewSchema.parse(null))
})

test('wire view reuses its exact reference for the same state and refreshes when rates change', () => {
  const low = createLedgerProjection(createPricingPolicy())
  const high = createLedgerProjection(createPricingPolicy({
    rateOverrides: { 'deepseek-flash': { offpeak: { input: 2, cacheRead: 0.04, output: 8 } } },
  }))
  const state = low.apply(low.init({}, 0), assistantEvent(1, OFFPEAK, {
    inputTokens: 1000, cacheReadTokens: 2000, outputTokens: 500,
  }))
  const first = low.wire.view(state)
  assert.equal(low.wire.view(state), first)
  assert.equal(high.wire.view(state).cost.total, first.cost.total * 2)
  assert.equal(buildView(state, createPricingPolicy()).cost.complete, true)
})

test('OpenAI usage is priced in USD at standard rates and long-context tiers use per-request input', () => {
  const definition = createLedgerProjection(createPricingPolicy())
  const long = assistantEvent(1, OFFPEAK, {
    inputTokens: 272001, cacheReadTokens: 1000, cacheWriteTokens: 0, outputTokens: 1000,
  }, 'gpt-5.4', 'openai')
  const short = assistantEvent(2, OFFPEAK, {
    inputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 1000,
  }, 'gpt-5.4', 'openai')
  const one = definition.apply(definition.init({}, 0), long)
  const two = definition.apply(one, short)
  assert.equal(two.buckets.length, 2)
  assert.equal(two.buckets[0].period, 'flat')
  assert.equal(two.buckets[0].inputTier, 272000)
  assert.equal(two.buckets[1].inputTier, 0)
  const view = definition.wire.view(two)
  assert.equal(view.currency, 'USD')
  assert.deepEqual(view.cost.currencies, ['USD'])
  assert.ok(Math.abs(view.cost.buckets[0].cost - 1.383005) < 1e-9)
  assert.ok(Math.abs(view.cost.buckets[1].cost - 0.0175) < 1e-9)
  assert.ok(Math.abs(view.cost.totals.USD - 1.400505) < 1e-9)
  assert.equal(view.cost.buckets[0].tierThreshold, 272000)
  assert.equal(view.cost.buckets[1].tierThreshold, 0)
  assert.equal(view.cost.buckets[0].rates.input, 5)
  assert.equal(view.cost.buckets[0].rates.cacheRead, 0.5)
})

test('mixed provider currencies stay separate and only the matching budget currency is deducted', () => {
  const policy = createPricingPolicy({ currency: 'CNY', sessionBudget: 2 })
  const definition = createLedgerProjection(policy)
  let state = definition.apply(definition.init({}, 0), assistantEvent(1, OFFPEAK, {
    inputTokens: 1e6, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0,
  }))
  state = definition.apply(state, assistantEvent(2, OFFPEAK, {
    inputTokens: 1e6, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0,
  }, 'gpt-4o', 'openai'))
  const view = definition.wire.view(state)
  assert.deepEqual(view.cost.currencies, ['CNY', 'USD'])
  assert.deepEqual(view.cost.totals, { CNY: 1, USD: 2.5 })
  assert.equal(view.currency, 'CNY')
  assert.equal(view.budgetCurrency, 'CNY')
  assert.ok(Math.abs(view.budgetRemaining - 1) < 1e-12)
  assert.equal(view.cost.complete, true)
  const partial = { ...state, buckets: [...state.buckets, {
    provider: 'openai', model: 'unpriced-test-model', period: 'flat', inputTier: 0, requests: 1,
    inputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, reasoningTokens: 0,
  }], requests: state.requests + 1, inputTokens: state.inputTokens + 1, totalTokens: state.totalTokens + 1 }
  assert.equal(definition.wire.view(partial).budgetRemaining, null)
})
