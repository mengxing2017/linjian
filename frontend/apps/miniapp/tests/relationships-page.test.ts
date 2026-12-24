import { expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { useAvatarDisplay } from '../src/shared/use-avatar-display'
import { component, findAll, mount, tap, text } from './support/vue-component'

it('keeps the follow list avatar and profile link usable when private messages are disabled', async () => {
  const school = '11111111-1111-4111-8111-111111111111'
  const member = '22222222-2222-4222-8222-222222222222'
  const source = `/api/v1/schools/${school}/community-users/${member}/avatar?v=student-v1-07`
  const path = '/tmp/linjian-member-avatar.png'
  const userAvatarFile = vi.fn().mockResolvedValue(path)
  const openUserHome = vi.fn()
  const context = { schoolContext: { id: school }, scopeKey: () => school, onScopeChange: () => () => {} }
  const avatar = component(new URL('../src/features/community/CommunityUserAvatar.vue', import.meta.url), {
    '../../shared/AvatarImage.vue': { default: component(new URL('../src/shared/AvatarImage.vue', import.meta.url)) },
    '../../shared/use-avatar-display': { useAvatarDisplay },
    './user-avatar-files': { userAvatarFile, releaseUserAvatars: vi.fn(), invalidateUserAvatar: vi.fn(), retainUserAvatar: vi.fn() },
    '../school-context/context': context,
  })
  const enabled = ref(true)
  const relationships = vi.fn().mockResolvedValue({
    items: [{ id: member, nickname: '林同学', avatar_url: source, following: true, is_mutual: true, can_message: true }],
    next_cursor: null,
  })
  const screen = component(new URL('../src/pages/user/features/direct-messages/Relationships.vue', import.meta.url), {
    '../../../../features/direct-messages/api': { directMessagesApi: { relationships } },
    '../../../../features/direct-messages/availability': { directMessageAvailability: { enabled, refresh: vi.fn() } },
    '../../../../features/community/api': { communityApi: {} },
    '../../../../features/community/post-invalidations': { invalidateFollow: vi.fn() },
    '../../../../features/community/user-home-navigation': { openUserHome },
    '../../../../features/school-context/context': context,
    '../../../../features/identity/session': { session: {} },
    '../../../../app/credentials': { credentials: { revision: 1 } },
    '../../../../shared/use-page': {},
    '../../../../features/community/CommunityUserAvatar.vue': { default: avatar },
    '../shared/SelectionTabs.vue': { default: component(new URL('../src/pages/user/features/shared/SelectionTabs.vue', import.meta.url)) },
    '../../../../shared/SearchControls.vue': { default: component(new URL('../src/shared/SearchControls.vue', import.meta.url)) },
    '../../../../shared/PageStatus.vue': { default: component(new URL('../src/shared/PageStatus.vue', import.meta.url)) },
  })
  const page = mount(screen)
  try {
    await page.exposed.value.show()
    await nextTick()
    const buttons = (label: string) => findAll(page.root, node => node.type === 'button' && text(node) === label)
    expect(buttons('私信')).toHaveLength(1)

    enabled.value = false
    await nextTick()

    expect(relationships).toHaveBeenCalledExactlyOnceWith(school, 'following', '', undefined)
    expect(buttons('私信')).toHaveLength(0)
    expect(buttons('更多')).toHaveLength(1)
    const [profile] = findAll(page.root, node => node.type === 'button' && node.props['aria-label'] === '进入林同学的个人主页')
    expect(userAvatarFile).toHaveBeenCalledExactlyOnceWith(source, expect.any(Object))
    expect(findAll(profile, node => node.type === 'image' && node.props.src === path)).toHaveLength(1)
    tap(profile)
    expect(openUserHome).toHaveBeenCalledExactlyOnceWith(member)
  } finally {
    page.unmount()
  }
})
