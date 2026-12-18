import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { createCommunityClient, isCommunityUserAvatarPath } from '../src/modules/community'

const fixture = () => JSON.parse(readFileSync(new URL('../fixtures/community-user-profile.json', import.meta.url), 'utf8'))
const school = '11111111-1111-4111-8111-111111111111'
const user = '22222222-2222-4222-8222-222222222222'
function setup(body = fixture()) {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  return { transport, api: createCommunityClient(createClient(transport)) }
}
it('reads the safe fixture and writes scoped preferences with an explicit revision', async () => {
  const { api, transport } = setup()
  expect(await api.userProfile(school, user)).toMatchObject({ id: user, stats: { post_count: 128 }, preference_revision: 0 })
  await api.setProfilePreferences(school, 'public', 0)
  expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'PATCH', path: `/api/v1/schools/${school}/community-users/me/preferences`, body: JSON.stringify({ data: { type: 'community-profile-preferences', attributes: { likes_visibility: 'public', revision: 0 } } }) }))
})
it('rejects wrong identity, sensitive fields, negative counts and inconsistent private capabilities', async () => {
  for (const change of [
    (value: ReturnType<typeof fixture>) => { value.data.id = school },
    (value: ReturnType<typeof fixture>) => { value.data.attributes.school_id = user },
    (value: ReturnType<typeof fixture>) => { value.data.attributes.mobile = 'secret' },
    (value: ReturnType<typeof fixture>) => { value.data.attributes.stats.post_count = -1 },
    (value: ReturnType<typeof fixture>) => { value.data.attributes.viewer.can_follow = true },
  ]) {
    const document = fixture(); change(document)
    await expect(setup(document).api.userProfile(school, user)).rejects.toThrow()
  }
})
it('uses paged endpoints and preserves a private list error rather than returning an empty list', async () => {
  const { api, transport } = setup()
  transport.mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: { data: [], meta: { page: { number: 2, size: 20, has_more: false } } } })
  expect(await api.userComments(school, user, 2)).toMatchObject({ items: [], page: { number: 2 } })
  await api.userRelations(school, user, 'followers', 1, '小 周')
  expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({ path: `/api/v1/schools/${school}/community-users/${user}/followers?page[number]=1&page[size]=20&search=${encodeURIComponent('小 周')}` }))
  transport.mockResolvedValue({ status: 403, headers: {}, body: { errors: [{ code: 'profile_likes_private', detail: '赞同列表仅本人可见' }] } })
  await expect(api.userLikedPosts(school, user)).rejects.toMatchObject({ status: 403, code: 'profile_likes_private' })
})
it('only permits scoped, versioned community avatar paths', async () => {
  expect(isCommunityUserAvatarPath(`/api/v1/schools/${school}/community-users/${user}/avatar?v=student-v1-01`)).toBe(true)
  const { api } = setup()
  expect(() => api.userAvatar('/api/v1/miniapp/avatar-assets/private')).toThrow()
  const document = fixture()
  document.data.attributes.avatar_url = `/api/v1/schools/${user}/community-users/${user}/avatar?v=student-v1-01`
  document.data.attributes.avatar_version = 'student-v1-01'
  await expect(setup(document).api.userProfile(school, user)).rejects.toThrow()
})

it('decodes comment and relation fixtures and refuses cross-school or wrong-author rows', async () => {
  const comment = JSON.parse(readFileSync(new URL('../fixtures/community-user-comment.json', import.meta.url), 'utf8'))
  const relation = JSON.parse(readFileSync(new URL('../fixtures/community-user-relation.json', import.meta.url), 'utf8'))
  const { api, transport } = setup()
  const respond = (resource: unknown) => transport.mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: { data: [resource], meta: { page: { number: 1, size: 20, has_more: false } } } })
  respond(comment.data)
  expect((await api.userComments(school, user)).items[0]).toMatchObject({ author_id: user, can_open_post: true, revision: 1 })
  comment.data.attributes.revision = '1'
  await expect(api.userComments(school, user)).rejects.toThrow()
  delete comment.data.attributes.revision
  expect((await api.userComments(school, user)).items[0]).not.toHaveProperty('revision')
  comment.data.attributes.author_id = school
  respond(comment.data)
  await expect(api.userComments(school, user)).rejects.toThrow()
  respond(relation.data)
  expect((await api.userRelations(school, user, 'following')).items[0]).toMatchObject({ following: true, avatar_version: 'student-v1-07' })
  relation.data.attributes.school_id = user
  respond(relation.data)
  await expect(api.userRelations(school, user, 'following')).rejects.toThrow()
})
