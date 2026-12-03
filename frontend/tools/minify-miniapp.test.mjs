import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { minifyWeixinBuild } from '../apps/miniapp/scripts/minify-weixin.mjs'

test('release compression includes copied native components and preserves their lifecycle/actions', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'linjian-minify-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'custom-tab-bar'))
  const source = await readFile(new URL('../apps/miniapp/src/custom-tab-bar/index.js', import.meta.url), 'utf8')
  const config = { compileType: 'miniprogram', setting: { minified: true } }
  await writeFile(path.join(root, 'project.config.json'), JSON.stringify(config))
  await writeFile(path.join(root, 'custom-tab-bar/index.js'), source)
  const asset = '{"component":true}\n'
  await writeFile(path.join(root, 'custom-tab-bar/index.json'), asset)
  await writeFile(path.join(root, 'app.js'), '/*! @license fixture */\nconst result = 1 + 2;\nglobalThis.result = result;\nglobalThis.title = "邻间首页";\n')
  const alreadyMinified = 'globalThis.cached="已压缩";'
  await writeFile(path.join(root, 'vendor.js'), alreadyMinified)

  const stats = await minifyWeixinBuild(root)
  assert.equal(stats.files, 3)
  assert.ok(stats.after < stats.before)
  assert.equal(await readFile(path.join(root, 'vendor.js'), 'utf8'), alreadyMinified)
  const compressed = await readFile(path.join(root, 'custom-tab-bar/index.js'), 'utf8')
  assert.ok(Buffer.byteLength(compressed) < Buffer.byteLength(source))
  assert.equal(compressed.trim().split('\n').length, 1)
  assert.equal(await readFile(path.join(root, 'custom-tab-bar/index.json'), 'utf8'), asset)
  const app = await readFile(path.join(root, 'app.js'), 'utf8')
  assert.match(app, /@license fixture/)
  assert.match(app, /邻间首页/)
  const context = {}
  vm.runInNewContext(app, context)
  assert.equal(context.result, 3)
  assert.equal(context.title, '邻间首页')

  let definition
  const actions = [], attached = [], detached = []
  vm.runInNewContext(compressed, {
    Component: value => { definition = value },
    getApp: () => ({ linjianTabbar: { attach: bar => attached.push(bar), detach: bar => detached.push(bar), activate: id => actions.push(id) } }),
  })
  const bar = {}
  definition.lifetimes.attached.call(bar)
  definition.pageLifetimes.show.call(bar)
  definition.methods.activate({ currentTarget: { dataset: { id: 'mine' } } })
  definition.lifetimes.detached.call(bar)
  assert.deepEqual(attached, [bar, bar])
  assert.deepEqual(detached, [bar])
  assert.deepEqual(actions, ['mine'])
})

test('release compression rejects uncompressed project configuration', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'linjian-minify-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(path.join(root, 'project.config.json'), JSON.stringify({ compileType: 'miniprogram', setting: { minified: false } }))
  await assert.rejects(minifyWeixinBuild(root), /setting.minified/)
})
