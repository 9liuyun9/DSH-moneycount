import test from 'node:test'
import assert from 'node:assert/strict'

import {
  CATALOG_META,
  MODEL_CATALOG,
  createPricingPolicy,
  parseHolidayRange,
  periodAt,
  quoteBucket,
} from '../src/pricing.js'

function beijing(year, month, day, hour, minute = 0) {
  return Date.UTC(year, month - 1, day, hour - 8, minute)
}

function bucket(overrides = {}) {
  return {
    provider: 'deepseek-account',
    model: 'deepseek-flash',
    period: 'offpeak',
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    ...overrides,
  }
}

test('peak windows use exact half-open Beijing-time boundaries on weekdays', () => {
  const policy = createPricingPolicy()
  assert.equal(periodAt(beijing(2026, 12, 28, 8, 59), policy), 'offpeak')
  assert.equal(periodAt(beijing(2026, 12, 28, 9, 0), policy), 'peak')
  assert.equal(periodAt(beijing(2026, 12, 28, 11, 59), policy), 'peak')
  assert.equal(periodAt(beijing(2026, 12, 28, 12, 0), policy), 'offpeak')
  assert.equal(periodAt(beijing(2026, 12, 28, 13, 59), policy), 'offpeak')
  assert.equal(periodAt(beijing(2026, 12, 28, 14, 0), policy), 'peak')
  assert.equal(periodAt(beijing(2026, 12, 28, 17, 59), policy), 'peak')
  assert.equal(periodAt(beijing(2026, 12, 28, 18, 0), policy), 'offpeak')
  assert.equal(periodAt(beijing(2026, 12, 28, 23, 59), policy), 'offpeak')
  assert.equal(periodAt(Number.NaN, policy), 'offpeak')
})

test('weekends and announced mainland China holidays are off-peak all day', () => {
  const policy = createPricingPolicy()
  assert.equal(periodAt(beijing(2026, 12, 26, 10), policy), 'offpeak') // Saturday
  assert.equal(periodAt(beijing(2026, 12, 27, 15), policy), 'offpeak') // Sunday
  assert.equal(periodAt(beijing(2026, 10, 1, 10), policy), 'offpeak') // National Day, Thursday
  assert.equal(periodAt(beijing(2026, 10, 8, 10), policy), 'peak') // first ordinary Thursday
  assert.equal(periodAt(beijing(2026, 2, 23, 10), policy), 'offpeak') // last Spring Festival day
  assert.equal(periodAt(beijing(2026, 2, 24, 10), policy), 'peak')
  assert.equal(periodAt(beijing(2027, 6, 9, 10), policy), 'offpeak') // Dragon Boat, Wednesday
  assert.equal(periodAt(beijing(2027, 6, 10, 10), policy), 'peak')
  assert.equal(periodAt(beijing(2027, 9, 15, 10), policy), 'offpeak') // Mid-Autumn, Wednesday
  assert.equal(periodAt(beijing(2027, 9, 16, 10), policy), 'peak')
  assert.equal(periodAt(beijing(2026, 10, 10, 10), policy), 'offpeak') // makeup Saturday stays weekend
})

test('official CNY rates price all four disjoint buckets and ignore duplicate reasoning', () => {
  const policy = createPricingPolicy({ currency: 'CNY' })
  const all = bucket({ inputTokens: 1e6, cacheReadTokens: 1e6, outputTokens: 1e6, reasoningTokens: 9e6 })
  assert.ok(Math.abs(quoteBucket(all, policy).cost - 5.02) < 1e-12)
  assert.ok(Math.abs(quoteBucket(bucket({ ...all, period: 'peak' }), policy).cost - 10.04) < 1e-12)

  const pro = { model: 'deepseek-v4-pro' }
  assert.ok(Math.abs(quoteBucket(bucket({ ...all, ...pro }), policy).cost - 18.15) < 1e-12)
  assert.ok(Math.abs(quoteBucket(bucket({ ...all, ...pro, period: 'peak' }), policy).cost - 36.3) < 1e-12)

  const written = bucket({ ...all, period: 'peak', cacheWriteTokens: 1e6 })
  assert.ok(Math.abs(quoteBucket(written, policy).cost - 12.04) < 1e-12)
})

test('aliases resolve to their billed canonical model and unknown models stay unpriced', () => {
  const policy = createPricingPolicy()
  const alias = quoteBucket(bucket({ model: 'deepseek-v4-flash', inputTokens: 1e6 }), policy)
  assert.equal(alias.modelKey, 'deepseek-flash')
  assert.equal(alias.cost, 1)
  assert.equal(quoteBucket(bucket({ model: 'deepseek-v4-pro', inputTokens: 1e6 }), policy).modelKey, 'deepseek-v4-pro')
  assert.equal(quoteBucket(bucket({ model: 'some-other-model', inputTokens: 1e6 }), policy), null)
})

test('policy supports USD, budgets, extra holidays and custom or overridden rates', () => {
  const usd = createPricingPolicy({ currency: 'USD', sessionBudget: 3 })
  assert.ok(Math.abs(quoteBucket(bucket({ inputTokens: 1e6, cacheReadTokens: 1e6, outputTokens: 1e6 }), usd).cost - 0.753) < 1e-12)
  assert.equal(usd.budget, 3)
  assert.equal(createPricingPolicy({ sessionBudget: -1 }).budget, null)

  const custom = createPricingPolicy({
    extraHolidays: ['2028-01-03', 'bad', '2028-02-30', '2028-05-02..2028-05-01'],
    rateOverrides: {
      'my-model': {
        aliases: ['My-Alias'],
        offpeak: { input: 2, cacheRead: 0.1, output: 6 },
        peak: { input: 4, cacheRead: 0.2, output: 12 },
      },
      'deepseek-flash': { offpeak: { input: 10, output: 20, cacheRead: 0.5 } },
    },
  })
  assert.equal(periodAt(beijing(2028, 1, 3, 10), custom), 'offpeak') // Monday
  assert.equal(periodAt(beijing(2028, 1, 4, 10), custom), 'peak')
  assert.equal(quoteBucket(bucket({ model: 'my-alias', inputTokens: 1e6, outputTokens: 1e6 }), custom).cost, 8)
  assert.equal(quoteBucket(bucket({ model: 'deepseek-flash', peak: false, inputTokens: 1e6 }), custom).cost, 10)
  assert.equal(parseHolidayRange('2026-12-29')[0], '2026-12-29')
  assert.equal(parseHolidayRange('nonsense'), undefined)
})

test('bundled catalog covers mainstream providers and is internally consistent', () => {
  assert.equal(CATALOG_META.providerCount, 64)
  assert.equal(CATALOG_META.modelCount, 2551)
  assert.equal(CATALOG_META.tieredCount, 371)
  assert.equal(Object.keys(MODEL_CATALOG).length, CATALOG_META.providerCount)
  assert.equal(Object.keys(CATALOG_META.providerSources).length, CATALOG_META.providerCount)
  let models = 0
  let tiered = 0
  for (const [provider, entries] of Object.entries(MODEL_CATALOG)) {
    for (const [model, tuple] of Object.entries(entries)) {
      assert.ok(model.length > 0 && model.length <= 200, `${provider}:${model}`)
      assert.ok(Array.isArray(tuple) && tuple.length >= 4 && tuple.length <= 5, `${provider}:${model}`)
      assert.ok(tuple.slice(0, 4).every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0), `${provider}:${model}`)
      models++
      if (tuple.length === 5) {
        tiered++
        let prior = 0
        for (const tier of tuple[4]) {
          assert.ok(tier[0] > prior)
          prior = tier[0]
          assert.ok(tier.slice(1).every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0))
        }
      }
    }
  }
  assert.equal(models, CATALOG_META.modelCount)
  assert.equal(tiered, CATALOG_META.tieredCount)
  for (const provider of ['openai', 'anthropic', 'google', 'deepseek', 'xai', 'mistral', 'groq', 'cohere', 'perplexity', 'alibaba', 'alibaba-cn', 'zhipuai', 'deepinfra', 'novita-ai', 'siliconflow', 'nebius', 'sambanova', 'tencent', 'google-vertex', 'amazon-bedrock', 'azure', 'openrouter']) {
    assert.ok(Object.keys(MODEL_CATALOG[provider] || {}).length > 0, provider)
  }
})

test('provider-aware USD pricing covers OpenAI and Anthropic including cache writes', () => {
  const policy = createPricingPolicy({ currency: 'CNY' })
  const openai = quoteBucket(bucket({
    provider: 'openai', model: 'gpt-4o', period: 'flat',
    inputTokens: 1e6, cacheReadTokens: 1e6, outputTokens: 1e6,
  }), policy)
  assert.equal(openai.currency, 'USD')
  assert.equal(openai.modelKey, 'gpt-4o')
  assert.equal(openai.period, 'flat')
  assert.ok(Math.abs(openai.cost - 13.75) < 1e-12) // 2.5 + 1.25 + 10
  assert.deepEqual(openai.rates, { cacheRead: 1.25, input: 2.5, cacheWrite: 0, output: 10 })
  assert.equal(openai.included, false)

  const anthropic = quoteBucket(bucket({
    provider: 'anthropic', model: 'claude-sonnet-4-6', period: 'flat',
    inputTokens: 1e6, cacheWriteTokens: 1e6, outputTokens: 1e6,
  }), policy)
  assert.equal(anthropic.currency, 'USD')
  assert.ok(Math.abs(anthropic.cost - 21.75) < 1e-9) // 3 + 3.75 cache write + 15
  assert.equal(anthropic.rates.cacheWrite, 3.75)
})

test('exact provider wins and a non-catalog route falls back to the unique first-party model price', () => {
  const policy = createPricingPolicy()
  assert.equal(policy.resolve('openai', 'gpt-4o').provider, 'openai')
  assert.equal(policy.resolve('azure', 'gpt-4o').provider, 'azure')
  assert.equal(policy.resolve('openrouter', 'openai/gpt-4o')?.provider, 'openrouter')
  assert.equal(policy.resolve('my-openai-compatible', 'gpt-4o').provider, 'openai')
  assert.equal(policy.resolve('custom-gateway', 'claude-sonnet-4-6').provider, 'anthropic')
  assert.equal(policy.resolve('deepseek-account', 'deepseek-flash').provider, 'deepseek')
  assert.equal(policy.resolve('deepseek-official', 'deepseek-flash').currency, 'CNY')
  assert.equal(policy.resolve('openai', 'definitely-not-a-real-model'), null)
})

test('context-length tiers match pi-ai strict greater-than thresholds and prices', () => {
  const policy = createPricingPolicy()
  assert.equal(policy.tierFor('openai', 'gpt-5.4', 272000), 0)
  assert.equal(policy.tierFor('openai', 'gpt-5.4', 272001), 272000)
  assert.equal(policy.tierFor('anthropic', 'claude-haiku-5-5', 100000), 0)
  assert.equal(policy.tierFor('anthropic', 'claude-haiku-5-5', 100001), 100000)
  assert.equal(policy.tierFor('openai', 'gpt-4o', 1e6), 0)
  const low = quoteBucket(bucket({
    provider: 'openai', model: 'gpt-5.4', period: 'flat', inputTier: 0,
    inputTokens: 1e6, cacheReadTokens: 1e6, outputTokens: 1e6,
  }), policy)
  const high = quoteBucket(bucket({
    provider: 'openai', model: 'gpt-5.4', period: 'flat', inputTier: 272000,
    inputTokens: 1e6, cacheReadTokens: 1e6, outputTokens: 1e6,
  }), policy)
  assert.ok(Math.abs(low.cost - 17.75) < 1e-9) // 2.5 + .25 + 15
  assert.ok(Math.abs(high.cost - 28) < 1e-9) // 5 + .5 + 22.5
  assert.equal(high.tierThreshold, 272000)
})

test('free or subscription-included entries price at zero without looking missing', () => {
  const policy = createPricingPolicy()
  let found
  for (const [provider, models] of Object.entries(MODEL_CATALOG)) {
    for (const [model, tuple] of Object.entries(models)) {
      if (provider !== 'deepseek' && tuple[0] === 0 && tuple[1] === 0 && tuple[2] === 0 && tuple[3] === 0) {
        found = { provider, model }
        break
      }
    }
    if (found) break
  }
  assert.ok(found)
  const quote = quoteBucket(bucket({ ...found, period: 'flat', inputTokens: 1e6, outputTokens: 1e6 }), policy)
  assert.equal(quote.cost, 0)
  assert.equal(quote.included, true)
  assert.equal(quote.currency, 'USD')
})

test('provider-qualified override changes one route without touching same-id resellers', () => {
  const base = createPricingPolicy()
  const custom = createPricingPolicy({
    rateOverrides: {
      'openai::gpt-4o': { input: 4, output: 12, cacheRead: 1 },
      'azure::gpt-4o': { input: 3, output: 9, cacheRead: 0.75 },
    },
  })
  const b = bucket({ provider: 'openai', model: 'gpt-4o', period: 'flat', inputTokens: 1e6 })
  assert.equal(quoteBucket(b, base).cost, 2.5)
  assert.equal(quoteBucket(b, custom).cost, 4)
  assert.equal(quoteBucket({ ...b, provider: 'azure' }, custom).cost, 3)
  assert.equal(quoteBucket({ ...b, provider: 'openrouter', model: 'openai/gpt-4o' }, custom).cost, quoteBucket({ ...b, provider: 'openrouter', model: 'openai/gpt-4o' }, base).cost)
})
