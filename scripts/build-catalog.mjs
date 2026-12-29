#!/usr/bin/env node
/**
 * Build src/catalog.generated.js from a local pi-ai provider snapshot plus the
 * models.dev and LiteLLM public snapshots. No network access is performed here.
 *
 * Usage:
 *   node scripts/build-catalog.mjs \
 *     --pi-dir PATH --models-dev PATH --litellm PATH
 *
 * Tuple layout, in USD per one million tokens:
 *   [input, output, cacheRead, cacheWrite, tiers?]
 *   tiers: [[inputTokensAbove, input, output, cacheRead, cacheWrite], ...]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = {}
for (let index = 2; index < process.argv.length; index += 2) args[process.argv[index].replace(/^--/, '')] = process.argv[index + 1]
const piDir = args['pi-dir']
const modelsDevFile = args['models-dev']
const litellmFile = args['litellm']
const asOf = args['as-of'] || new Date().toISOString().slice(0, 10)
if (!piDir || !modelsDevFile || !litellmFile) {
  console.error('Usage: node scripts/build-catalog.mjs --pi-dir PATH --models-dev PATH --litellm PATH')
  process.exit(2)
}

const round = value => {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? Number(n.toPrecision(12)) : 0
}
const money = value => Number.isFinite(Number(value)) && Number(value) >= 0

function packCost(cost, thresholdKey = 'inputTokensAbove') {
  if (!cost || typeof cost !== 'object') return undefined
  if (!money(cost.input) || !money(cost.output)) return undefined
  const base = [round(cost.input), round(cost.output), round(cost.cacheRead), round(cost.cacheWrite ?? 0)]
  const tiers = []
  const seen = new Set()
  for (const tier of Array.isArray(cost.tiers) ? cost.tiers : []) {
    const threshold = Number(tier?.[thresholdKey])
    if (!Number.isFinite(threshold) || threshold <= 0 || seen.has(threshold)) continue
    if (!money(tier.input) || !money(tier.output)) continue
    seen.add(threshold)
    tiers.push([threshold, round(tier.input), round(tier.output), round(tier.cacheRead ?? 0), round(tier.cacheWrite ?? 0)])
  }
  tiers.sort((a, b) => a[0] - b[0])
  return tiers.length ? [...base, tiers] : base
}

const catalog = {}
const providerSource = {}

// 1. Exact DSH / pi-ai installed provider IDs take precedence.
for (const file of fs.readdirSync(piDir).filter(name => name.endsWith('.json')).sort()) {
  const provider = file.replace(/\.json$/, '')
  const raw = JSON.parse(fs.readFileSync(path.join(piDir, file), 'utf8'))
  const models = {}
  for (const api of Object.values(raw)) {
    if (!api || typeof api !== 'object') continue
    for (const model of Object.values(api)) {
      if (!model || typeof model !== 'object' || model.type !== 'chat' || typeof model.id !== 'string') continue
      if (models[model.id] !== undefined) continue
      const packed = packCost(model.cost)
      if (packed !== undefined) models[model.id] = packed
    }
  }
  if (Object.keys(models).length > 0) {
    catalog[provider] = models
    providerSource[provider] = 'pi-ai@1.9.0 (DSH bundle)'
  }
}

// 2. First-party and major inference providers missing from pi-ai: models.dev.
const MODELS_DEV_SUPPLEMENT = [
  'cohere',
  'perplexity',
  'alibaba',
  'alibaba-cn',
  'zhipuai',
  'stepfun-ai',
  'deepinfra',
  'novita-ai',
  'siliconflow',
  'siliconflow-cn',
  'upstage',
  'inception',
]
const modelsDev = JSON.parse(fs.readFileSync(modelsDevFile, 'utf8'))
for (const provider of MODELS_DEV_SUPPLEMENT) {
  const source = modelsDev[provider]
  if (!source || catalog[provider] !== undefined) continue
  const models = {}
  for (const [id, model] of Object.entries(source.models || {})) {
    const out = model?.modalities?.output
    const input = model?.modalities?.input
    if (Array.isArray(out) && !out.includes('text')) continue
    if (Array.isArray(input) && !input.includes('text')) continue
    const cost = model?.cost
    if (!cost || !money(cost.input) || !money(cost.output)) continue
    const tiers = []
    for (const tier of Array.isArray(cost.tiers) ? cost.tiers : []) {
      if (tier?.tier?.type !== 'context') continue
      const threshold = Number(tier.tier.size)
      if (!Number.isFinite(threshold) || threshold <= 0) continue
      if (!money(tier.input) || !money(tier.output)) continue
      tiers.push({
        inputTokensAbove: threshold,
        input: tier.input,
        output: tier.output,
        cacheRead: tier.cache_read ?? 0,
        cacheWrite: tier.cache_write ?? 0,
      })
    }
    const packed = packCost({
      input: cost.input,
      output: cost.output,
      cacheRead: cost.cache_read ?? 0,
      cacheWrite: cost.cache_write ?? 0,
      tiers,
    })
    if (packed !== undefined) models[id] = packed
  }
  if (Object.keys(models).length > 0) {
    catalog[provider] = models
    providerSource[provider] = `models.dev snapshot ${asOf}`
  }
}

// 3. Additional inference hosts from LiteLLM (USD per-token fields scaled to /1M).
const LITELLM_SUPPLEMENT = ['sambanova', 'nebius', 'hyperbolic', 'tencent', 'snowflake', 'databricks', 'oci', 'watsonx', 'replicate']
const litellm = JSON.parse(fs.readFileSync(litellmFile, 'utf8'))
for (const provider of LITELLM_SUPPLEMENT) {
  if (catalog[provider] !== undefined) continue
  const models = {}
  for (const key of Object.keys(litellm).sort()) {
    const value = litellm[key]
    if (!value || value.mode !== 'chat' || value.litellm_provider !== provider) continue
    if (typeof value.input_cost_per_token !== 'number' || typeof value.output_cost_per_token !== 'number') continue
    const id = key.startsWith(provider + '/') ? key.slice(provider.length + 1) : key
    if (!id || models[id] !== undefined) continue
    const tiersByThreshold = new Map()
    const tierPattern = /^(input|output|cache_read_input|cache_creation_input)_cost_per_token_above_(\d+)k_tokens$/
    for (const [field, raw] of Object.entries(value)) {
      const match = field.match(tierPattern)
      if (!match || typeof raw !== 'number' || !Number.isFinite(raw)) continue
      const threshold = Number(match[2]) * 1000
      const bucket = tiersByThreshold.get(threshold) || {}
      const target = match[1] === 'input' ? 'input'
        : match[1] === 'output' ? 'output'
          : match[1] === 'cache_read_input' ? 'cacheRead' : 'cacheWrite'
      bucket[target] = raw * 1e6
      tiersByThreshold.set(threshold, bucket)
    }
    const baseInput = round(value.input_cost_per_token * 1e6)
    const baseOutput = round(value.output_cost_per_token * 1e6)
    const baseRead = round((value.cache_read_input_token_cost || 0) * 1e6)
    const baseWrite = round((value.cache_creation_input_token_cost || 0) * 1e6)
    const tiers = [...tiersByThreshold.entries()].sort((a, b) => a[0] - b[0]).map(([threshold, tier]) => ({
      inputTokensAbove: threshold,
      input: tier.input ?? baseInput,
      output: tier.output ?? baseOutput,
      cacheRead: tier.cacheRead ?? baseRead,
      cacheWrite: tier.cacheWrite ?? baseWrite,
    }))
    const packed = packCost({ input: baseInput, output: baseOutput, cacheRead: baseRead, cacheWrite: baseWrite, tiers })
    if (packed !== undefined) models[id] = packed
  }
  if (Object.keys(models).length > 0) {
    catalog[provider] = models
    providerSource[provider] = `LiteLLM main snapshot ${asOf}`
  }
}

// Keep deterministic ordering in the generated file.
const ordered = {}
for (const provider of Object.keys(catalog).sort()) {
  ordered[provider] = {}
  for (const model of Object.keys(catalog[provider]).sort()) ordered[provider][model] = catalog[provider][model]
}
let modelCount = 0
let tieredCount = 0
for (const models of Object.values(ordered)) {
  modelCount += Object.keys(models).length
  tieredCount += Object.values(models).filter(tuple => tuple.length === 5).length
}
const meta = {
  asOf,
  providerCount: Object.keys(ordered).length,
  modelCount,
  tieredCount,
  sources: [
    { id: 'pi-ai', label: 'pi-ai 1.9.0 model catalog bundled with DSH 0.3.0-rc.1', url: 'https://github.com/earendil-works/pi' },
    { id: 'models.dev', label: 'models.dev public pricing snapshot', url: 'https://models.dev/api.json' },
    { id: 'litellm', label: 'LiteLLM public model price map', url: 'https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json' },
  ],
  providerSources: providerSource,
}
const header = [
  '// AUTO-GENERATED by scripts/build-catalog.mjs. Do not edit by hand.',
  '// Tuple = [input, output, cacheRead, cacheWrite, tiers?], USD per 1M tokens.',
  '// tiers = [[inputTokensAbove, input, output, cacheRead, cacheWrite], ...].',
  '// DeepSeek direct routes use the separately maintained time-of-day table in pricing.js.',
  '',
  `export const CATALOG_META = ${JSON.stringify(meta, null, 2)}`,
  '',
  `export const MODEL_CATALOG = ${JSON.stringify(ordered, null, 2)}`,
  '',
].join('\n')
const outputFile = path.join(root, 'src', 'catalog.generated.js')
fs.mkdirSync(path.dirname(outputFile), { recursive: true })
fs.writeFileSync(outputFile, header, 'utf8')
console.log(JSON.stringify({ outputFile, bytes: Buffer.byteLength(header), ...meta }, null, 2))
