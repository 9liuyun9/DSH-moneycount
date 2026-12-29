import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = name => fs.readFileSync(path.join(root, name), 'utf8')
const manifest = JSON.parse(read('package.json'))

test('bundle manifest declares a complete installable DSH plugin', () => {
  assert.equal(manifest.name, 'dsh-moneycount')
  assert.equal(manifest.version, '1.1.3')
  assert.equal(manifest.private, true)
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.engines.dsh, '^0.3.0-rc.1')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.dsh.client.immediately, true)
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'))
  for (const key of ['.', './client', './locale/*.json', './icon']) assert.equal(typeof manifest.exports[key], 'string')
  for (const entry of ['index.js', 'src/pricing.js', 'src/ledger.js', 'src/catalog.generated.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'scripts/update-pricing.mjs']) {
    assert.equal(fs.existsSync(path.join(root, entry)), true, entry)
  }
  assert.match(read('cordis.patch.yml'), /id: dsh-moneycount/)
  assert.match(read('cordis.patch.yml'), /currency: CNY/)
  const icon = read('icon.svg')
  assert.match(icon, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="36" height="36" viewBox="0 0 36 36">/)
  assert.ok(Buffer.byteLength(icon) < 256 * 1024)
  assert.equal(/<script|<style|<image|<foreignObject/i.test(icon), false)
})

test('exported locale metadata is localized and free of preview declarations', () => {
  for (const locale of ['en', 'zh']) {
    const data = JSON.parse(read(`locale/${locale}.json`))
    assert.equal(typeof data.meta.title, 'string')
    assert.ok(data.meta.title.length > 2)
    assert.equal(typeof data.meta.description, 'string')
    assert.ok(data.meta.description.length > 20)
    assert.equal('detail' in data.meta, false)
    assert.equal('docs/DETAIL.md' in data.meta, false)
  }
  assert.equal(JSON.parse(read('locale/zh.json')).meta.title, 'DSH Moneycount')
  assert.equal(JSON.parse(read('locale/en.json')).meta.title, 'DSH Moneycount')
})

test('client module loads without DOM, registers both locales and the bottom dock without duplicate IDs', () => {
  let captured
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(definition) {
          captured = definition
        },
      },
    },
  }
  vm.runInNewContext(read('client.js'), sandbox, { filename: 'client.js' })
  assert.equal(captured.id, 'dsh-moneycount')
  const fakeReact = {
    createElement() {},
    useState() {},
    useEffect() {},
    useLayoutEffect() {},
    useRef() {},
    useCallback() {},
    useId() {},
    Fragment: Symbol('Fragment'),
  }
  const plugin = captured.factory(name => {
    assert.equal(name, 'react')
    return fakeReact
  })
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale'])
  const dictionaries = {}
  const registrations = []
  const effects = []
  const ctx = {
    locale: {
      register(namespace, locale, dictionary) {
        assert.equal(namespace, 'sessionCost')
        dictionaries[locale] = dictionary
        return () => {}
      },
    },
    slots: {
      inject(name, callback) {
        assert.equal(name, 'conversation.composer.dock')
        return callback()
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
    effect(callback) {
      effects.push(callback())
    },
  }
  plugin.apply(ctx)
  assert.deepEqual(Object.keys(dictionaries).sort(), ['en', 'zh'])
  assert.deepEqual(Object.keys(dictionaries.en).sort(), Object.keys(dictionaries.zh).sort())
  assert.equal(dictionaries.zh['row.token'], 'Token')
  assert.equal(dictionaries.zh['row.cost'], '本次费用')
  assert.equal(dictionaries.zh['row.remaining'], '会话后预计余额')
  assert.equal(dictionaries.zh['panel.partial'], '部分定价')
  assert.equal(dictionaries.zh['pricing.period.flat'], '标准价')
  assert.equal(dictionaries.zh['pricing.period.peak'], '高峰')
  assert.equal(dictionaries.en['pricing.included'], 'Free / included')
  assert.equal(typeof dictionaries.zh['row.otherProvider'], 'string')
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].options.name, 'conversation.composer.dock')
  assert.equal(registrations[0].options.id, 'session-cost')
  assert.equal(registrations[0].options.order, 2)
  assert.equal(registrations[0].options.locale, 'sessionCost')
  assert.equal(typeof registrations[0].component, 'function')
  assert.equal(effects.length, 1)
  assert.equal(typeof effects[0], 'function')
  effects[0]()
})

test('client avoids Harness private module imports and hard-coded theme colors', () => {
  const source = read('client.js')
  assert.equal(/require\(['"]@deepseek-ai\//.test(source), false)
  assert.equal(/document\.body\.appendChild|outerHTML|innerHTML\s*=/.test(source), false)
  assert.equal(source.includes("scd-brand-' + iconKey + '-trigger'"), false)
  const cssMatch = source.match(/const CSS = `([\s\S]*?)`/)
  assert.ok(cssMatch)
  const css = cssMatch[1]
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css), false, 'CSS must not hard-code hex colors')
  assert.equal(/\brgba?\(/.test(css), false, 'CSS must not hard-code rgb colors')
  for (const token of ['--dsw-alias-bg-layer-1', '--dsw-alias-bg-overlay', '--dsw-alias-label-primary', '--dsw-alias-state-warn-primary', '--dsw-alias-brand-primary']) {
    assert.ok(css.includes(`var(${token})`), token)
  }
})
