import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { postShare, listPostShare, formatPostCount } from '../src/features/community/sharing'
import type { CommunityPost, PostInteractionState } from '../src/features/community/api'

const state: PostInteractionState = { id: 'post', school_id: 'school', audit_status: 'approved', visibility: 'visible', like_count: 0, comment_count: 0, liked: false, collected: false, author_followed: false, can_interact: true, can_share: true }
it('shares only the permitted route with neutral copy and a bundled static cover', () => {
  expect(postShare(state, 'school', 'post', true)).toEqual({ title: '在 Linjian 查看帖子', path: '/pages/index/detail?school=school&id=post', imageUrl: '/static/images/share-cover.png' })
  const png = readFileSync(new URL('../src/static/images/share-cover.png', import.meta.url))
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  expect(png.readUInt32BE(16)).toBe(500)
  expect(png.readUInt32BE(20)).toBe(400)
})
it('never reuses stale or unauthorized post data in a callback', () => {
  for (const target of [undefined, { ...state, can_share: false }, { ...state, id: 'other' }, { ...state, school_id: 'other' }, { ...state, audit_status: 'pending' as const }, { ...state, visibility: 'hidden' as const }])
    expect(postShare(target, 'school', 'post', true)).toMatchObject({ title: 'Linjian', path: '/pages/index/index' })
  expect(postShare(state, 'school', 'post', false)).toMatchObject({ path: '/pages/index/index' })
})
it('selects only a loaded, permitted post in the active school and never reuses a menu target', () => {
  const posts = [{ ...state, id: 'first' }, { ...state, id: 'second' }] as CommunityPost[]
  const event = (postId: string, school = 'school') => ({ from: 'button', target: { dataset: { postId, school } } })
  expect(listPostShare(event('first'), posts, 'school', true).path).toContain('id=first')
  expect(listPostShare(event('second'), posts, 'school', true).path).toContain('id=second')
  for (const input of [undefined, { from: 'menu' }, event('missing'), event('first', 'other')])
    expect(listPostShare(input, posts, 'school', true).path).toBe('/pages/index/index')
  expect(listPostShare(event('first'), posts, 'school', false).path).toBe('/pages/index/index')
  posts[0].can_share = false
  expect(listPostShare(event('first'), posts, 'school', true).path).toBe('/pages/index/index')
})
it.each([[0, '0'], [9999, '9999'], [10000, '1万'], [12000, '1.2万'], [100000, '10万']])('formats %i without changing the stored count', (value, expected) => {
  expect(formatPostCount(value as number)).toBe(expected)
})
