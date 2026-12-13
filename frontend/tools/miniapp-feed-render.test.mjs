import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { validateFeedRender, validatePostCardRegistration } from './check-miniapp-feed-render.mjs'

async function postCardBuild(t, { registration = './post-presentation/post-card/PostCard', missing = '', wrapper = 'wx.createComponent(PostCard);' } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'linjian-post-card-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = path.join(root, 'features/community')
  const componentDirectory = path.join(directory, 'post-presentation/post-card')
  await mkdir(componentDirectory, { recursive: true })
  await writeFile(path.join(directory, 'Feed.json'), JSON.stringify({ usingComponents: registration ? { 'post-card': registration } : {} }))
  await writeFile(path.join(directory, 'Feed.wxml'), '<post-card wx:for="{{cards}}"/>')
  for (const extension of ['.json', '.js', '.wxml', '.wxss']) {
    if (extension === missing) continue
    const content = extension === '.json' ? JSON.stringify({ component: true }) : extension === '.js' ? wrapper : ''
    await writeFile(path.join(componentDirectory, `PostCard${extension}`), content)
  }
  return root
}

const template = '<post-card wx:for="{{cards}}" u-p="{{post.props}}"/><button>{{label}}</button>'
const script = 'vendor.e({cards: vendor.f(posts, post => ({props: vendor.p({post})})), label: vendor.t("加载更多")})'

test('accepts matching list, component props and button label bindings', () => {
  assert.doesNotThrow(() => validateFeedRender(script, template))
})
test('rejects a stale template displaying an internal props ID as a button label', () => {
  assert.throws(() => validateFeedRender(script, template.replace('{{label}}', '{{props}}')), /组件属性索引/)
})
test('rejects a stale template that no longer renders the post list', () => {
  assert.throws(() => validateFeedRender(script, template.replace('{{cards}}', '{{oldCards}}')), /列表\/属性绑定/)
})
test('accepts nested icon property bindings without treating attributes as button text', () => {
  const withIcon = template.replace('{{label}}', '<text>{{label}}</text><app-icon wx:if="{{props}}" u-p="{{props}}"/>')
  assert.doesNotThrow(() => validateFeedRender(script, withIcon))
})
test('still rejects a component property ID rendered inside nested button text', () => {
  const withIcon = template.replace('{{label}}', '<text>{{props}}</text><app-icon u-p="{{props}}"/>')
  assert.throws(() => validateFeedRender(script, withIcon), /组件属性索引/)
})

test('accepts a registered PostCard with all generated mini-program assets', async t => {
  const root = await postCardBuild(t)
  assert.doesNotThrow(() => validatePostCardRegistration(root, 'Feed'))
})

test('rejects a missing PostCard component registration', async t => {
  const root = await postCardBuild(t, { registration: '' })
  assert.throws(() => validatePostCardRegistration(root, 'Feed'), /未注册 post-card/)
})

test('rejects a PostCard registration path outside the build output', async t => {
  const root = await postCardBuild(t, { registration: '../../../outside/PostCard' })
  assert.throws(() => validatePostCardRegistration(root, 'Feed'), /注册路径无效/)
})

test('rejects incomplete PostCard build output', async t => {
  const root = await postCardBuild(t, { missing: '.wxss' })
  assert.throws(() => validatePostCardRegistration(root, 'Feed'), /组件产物缺失/)
})

test('rejects a wrapper that reads a component from a shared barrel export', async t => {
  const root = await postCardBuild(t, { wrapper: 'const e=require("../index.js");wx.createComponent(e.PostCard);' })
  assert.throws(() => validatePostCardRegistration(root, 'Feed'), /不得依赖共享入口/)
})

test('rejects an unstable positional export from a shared SFC barrel', async t => {
  const root = await postCardBuild(t, { wrapper: 'const e=require("../index.js");wx.createComponent(e.Component$1);' })
  assert.throws(() => validatePostCardRegistration(root, 'Feed'), /不稳定的共享组件序号导出/)
})
