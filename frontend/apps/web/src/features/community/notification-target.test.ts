import { expect, it } from 'vitest'
import { notificationTarget } from './notification-target'
const school = '40000000-0000-0000-0000-000000000001'
const post = '40000000-0000-0000-0000-000000000002'
const comment = '40000000-0000-0000-0000-000000000003'
it('uses the post ID for navigation and the comment ID for precise positioning', () => {
  expect(notificationTarget({ id: 'n', kind: 'comment', target_post_id: post, target_comment_id: comment }, school))
    .toBe(`/community/${school}/posts/${post}?comment=${comment}`)
  expect(notificationTarget({ id: 'n', kind: 'like', target_post_id: post, target_comment_id: comment }, school))
    .toBe(`/community/${school}/posts/${post}`)
})
it('does not navigate across schools or to malformed IDs', () => {
  expect(notificationTarget({ id: 'n', school_id: post, kind: 'comment', target_post_id: post }, school)).toBeUndefined()
  expect(notificationTarget({ id: 'n', kind: 'comment', target_post_id: '../private' }, school)).toBeUndefined()
  expect(notificationTarget({ id: 'n', kind: 'moderation', target_post_id: post }, school)).toBeUndefined()
})
