import { expect, it } from 'vitest'
import { followNotificationTarget, notificationTarget } from '../src/features/community/notification-target'
import type { Notification } from '../src/features/community/api'

const school = '00000000-0000-4000-8000-000000000001'
const post = '00000000-0000-4000-8000-000000000003'
const item: Notification = { id: 'notice', kind: 'comment', object_id: 'comment', target_post_id: post, school_id: school, created_at: '', read_at: null }

it('opens only validated follower targets in the bound school', () => {
  const follow = { ...item, scope: 'school', kind: 'follow', object_id: post, follow_actor: { id: post, nickname: '小林' } }
  expect(followNotificationTarget(follow, school)).toBe(`/pages/user/home?school=${school}&user=${post}`)
  for (const invalid of [
    { follow_actor: null }, { follow_actor: undefined }, { school_id: undefined }, { school_id: post },
    { object_id: school }, { scope: 'account' }, { kind: 'like' },
    { object_id: 'bad', follow_actor: { id: 'bad', nickname: '小林' } },
  ]) expect(followNotificationTarget({ ...follow, ...invalid }, school)).toBeUndefined()
})

it('uses only the explicit post target and preserves comment intent', () => {
  expect(notificationTarget(item, school)).toBe(`/pages/index/detail?school=${school}&id=${post}&intent=comments`)
  expect(notificationTarget({ ...item, kind: 'like', read_at: 'already' }, school)).toBe(`/pages/index/detail?school=${school}&id=${post}`)
})

it('rejects malformed, cross-school, unsupported and legacy targets', () => {
  for (const target of [null, undefined, '', 'undefined', `${post}&school=other`, 'https://example.com']) {
    expect(notificationTarget({ ...item, object_id: post, target_post_id: target }, school)).toBeUndefined()
  }
  for (const kind of ['follow', 'moderation', 'future']) expect(notificationTarget({ ...item, kind }, school)).toBeUndefined()
  expect(notificationTarget({ ...item, school_id: post }, school)).toBeUndefined()
  expect(notificationTarget(item, 'invalid-school')).toBeUndefined()
  expect(notificationTarget({ ...item, school_id: undefined }, school)).toBeDefined()
})


it('routes valid comment targets precisely and never interpolates malformed comment IDs', () => {
  const comment = '00000000-0000-4000-8000-000000000004'
  expect(notificationTarget({ ...item, target_comment_id: comment }, school)).toBe(`/pages/index/detail?school=${school}&id=${post}&intent=comments&comment=${comment}`)
  expect(notificationTarget({ ...item, kind: 'like', target_comment_id: comment }, school)).toBe(`/pages/index/detail?school=${school}&id=${post}`)
  expect(notificationTarget({ ...item, target_post_id: null, target_comment_id: comment }, school)).toBeUndefined()
  expect(notificationTarget({ ...item, school_id: post, target_comment_id: comment }, school)).toBeUndefined()
  for (const invalid of ['../../other', `${comment}&school=other`, 'https://evil.invalid', '', null]) {
    expect(notificationTarget({ ...item, target_comment_id: invalid }, school)).toBe(`/pages/index/detail?school=${school}&id=${post}&intent=comments`)
  }
})
