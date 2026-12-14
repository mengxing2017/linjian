import { existsSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

it.each([
  'features/community/Feed.vue',
  'features/community/HotPosts.vue',
  'pages/index/features/community/Search.vue',
  'pages/user/features/community/UserHome.vue',
])('renders whole post cards via the presentation module in %s', path => {
  const template = source(path)
  expect(template).toMatch(/import PostCard from '[^']*post-presentation\/post-card\/PostCard\.vue'/)
  expect(template).toMatch(/<PostCard\b/)
  expect(template).not.toMatch(/<PostFeedCard\b|<PostActions\b|open-type="share"|hot-post-counts/)
})

it('uses class-only selectors in post actions styles', () => {
  const source = readFileSync(new URL('../src/features/community/post-presentation/post-actions/PostActions.vue', import.meta.url), 'utf8')
  const styles = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
  expect(styles).not.toMatch(/(?:^|[,{\s])(?:button|text|view)(?:[\s.#:\[]|$)/m)
  expect(styles).not.toMatch(/\[disabled\]/)
  expect(styles).toContain('.detail-count-label')
  expect(styles).toContain('.post-counts-compact-item')
  expect(styles).toContain('.detail-count.is-disabled')
  expect(source).toContain("'is-disabled': !canLike || busy")
})

it('keeps detail actions and native share markup on the same presentation path', () => {
  expect(source('pages/index/features/community/Detail.vue')).toMatch(/<PostActions mode="detail"/)
  expect(source('pages/index/features/community/Detail.vue')).not.toContain('open-type="share"')
  expect(source('features/community/post-presentation/post-card/PostCard.vue')).toContain('<PostActions mode="compact"')
  expect(source('features/community/post-presentation/post-actions/PostActions.vue')).toMatch(/open-type="share"[^>]*><AppIcon name="share"/)
  expect(existsSync(new URL('../src/features/community/PostFeedCard.vue', import.meta.url))).toBe(false)
})
