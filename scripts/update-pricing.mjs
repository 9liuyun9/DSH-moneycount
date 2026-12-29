#!/usr/bin/env node
/**
 * Refresh the public pricing supplements and rebuild src/catalog.generated.js.
 *
 * `node scripts/update-pricing.mjs` preserves the current pi-ai/DSH snapshot
 * already in the bundle. Pass `--pi-dir PATH` to use a freshly extracted
 * pi-ai provider-data directory instead. Node.js 22+ is required for fetch.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argIndex = process.argv.indexOf('--pi-dir')
const suppliedPiDir = argIndex >= 0 ? process.argv[argIndex + 1] : undefined
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-session-cost-pricing-'))

async function download(url, destination) {
  let lastError
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'dsh-session-cost-dock-price-updater/1.1' },
        signal: AbortSignal.timeout(180_000),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const bytes = Buffer.from(await response.arrayBuffer())
      fs.writeFileSync(destination, bytes)
      console.log(`Downloaded ${bytes.length} bytes from ${url}`)
      return
    } catch (error) {
      lastError = error
      console.error(`Attempt ${attempt}/3 failed for ${url}: ${error.message}`)
    }
  }
  throw lastError
}

try {
  let piDir = suppliedPiDir
  if (piDir === undefined) {
    const existingUrl = pathToFileURL(path.join(root, 'src', 'catalog.generated.js')).href + `?t=${Date.now()}`
    const existing = await import(existingUrl)
    piDir = path.join(temp, 'pi')
    fs.mkdirSync(piDir, { recursive: true })
    for (const [provider, models] of Object.entries(existing.MODEL_CATALOG)) {
      if (!String(existing.CATALOG_META.providerSources[provider] || '').startsWith('pi-ai')) continue
      const api = {}
      for (const [id, tuple] of Object.entries(models)) {
        const cost = {
          input: tuple[0],
          output: tuple[1],
          cacheRead: tuple[2],
          cacheWrite: tuple[3],
          ...(Array.isArray(tuple[4]) ? {
            tiers: tuple[4].map(tier => ({
              inputTokensAbove: tier[0], input: tier[1], output: tier[2], cacheRead: tier[3], cacheWrite: tier[4],
            })),
          } : {}),
        }
        api[`chat:${id}`] = { type: 'chat', id, cost }
      }
      fs.writeFileSync(path.join(piDir, `${provider}.json`), JSON.stringify({ snapshot: api }))
    }
  }

  const modelsDevFile = path.join(temp, 'models-dev.json')
  const litellmFile = path.join(temp, 'litellm.json')
  await Promise.all([
    download('https://models.dev/api.json', modelsDevFile),
    download('https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json', litellmFile),
  ])
  execFileSync(process.execPath, [
    path.join(root, 'scripts', 'build-catalog.mjs'),
    '--pi-dir', piDir,
    '--models-dev', modelsDevFile,
    '--litellm', litellmFile,
    '--as-of', new Date().toISOString().slice(0, 10),
  ], { stdio: 'inherit' })
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}
