import { expect, it } from 'vitest'
import { notificationTarget } from '../src/features/community/notification-target'
import type { Notification } from '../src/features/community/api'

const school = '00000000-0000-4000-8000-000000000001'
const post = '00000000-0000-4000-8000-000000000003'
const item: Notification = { id: 'notice', kind: 'comment', object_id: 'comment', target_post_id: post, school_id: school, created_at: '', read_at: null }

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
