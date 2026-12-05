import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateFeedRender } from './check-miniapp-feed-render.mjs'

const template = '<post-feed-card wx:for="{{cards}}" u-p="{{post.props}}"/><button>{{label}}</button>'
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
