import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive } from 'vue'
import * as userInfo from '../src/features/community/use-user-info'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

function setup(boundSchoolId: string | null = 'school') {
  const notify = vi.fn()
  const navigate = vi.fn()
  const uploadAvatar = vi.fn()
  const session = reactive<{ user: { id: string; bound_school_id: string | null } | null }>({ user: { id: 'user', bound_school_id: boundSchoolId } })
  vi.stubGlobal('uni', { showToast: notify })
  const profile = vi.fn().mockResolvedValue({
    id: 'user', nickname: '我的昵称', avatar_url: null, avatar_asset_id: null,
    school_name: '我的学校', post_count: 3, created_at: '2026-11-24T00:00:00Z', status: 'normal', revision: 1,
  })
  const defaultAvatars = vi.fn().mockResolvedValue(Array.from({ length: 30 }, (_, index) => {
    const id = `student-v1-${String(index + 1).padStart(2, '0')}`
    return { id, url: `/api/v1/miniapp/default-avatar-assets/${id}` }
  }))
  const saveProfile = vi.fn().mockResolvedValue({
    id: 'user', nickname: '我的昵称', avatar_url: '/api/v1/miniapp/default-avatar-assets/student-v1-07', avatar_asset_id: null,
    school_name: '我的学校', post_count: 3, status: 'normal', revision: 2,
  })
  const closePhone = vi.fn()
  const phone = defineComponent({ setup: (_, { expose }) => { expose({ close: closePhone }); return () => h('view', '手机号管理') } })
  const blank = defineComponent({ setup: () => () => h('view') })
  const status = defineComponent({ props: ['error'], emits: ['retry'], setup: (props, { emit }) => () => h('button', { onTap: () => emit('retry') }, props.error) })
  const screen = component(new URL('../src/features/community/UserInfo.vue', import.meta.url), {
    '../identity/session': { restoreSession: vi.fn(), refreshUser: vi.fn(), session },
    '../miniapp-users/api': { miniappUserApi: { profile, defaultAvatars, saveProfile } },
    '../miniapp-users/avatar-files': { uploadAvatar },
    '../miniapp-users/Avatar.vue': { default: blank },
    '../miniapp-users/PhoneBindingPanel.vue': { default: phone },
    '../../shared/use-page': { navigate, confirm: vi.fn().mockResolvedValue(true), handlePageError: (cause: Error) => cause.message },
    '../../shared/AppIcon.vue': { default: blank },
    '../../shared/PageStatus.vue': { default: status },
    '../school-context/context': { scopeKey: () => 'scope', onScopeChange: () => vi.fn() },
    './use-user-info': userInfo,
    './post-invalidations': { invalidatePostLists: vi.fn() },
    './author-avatar-files': { clearAuthorAvatars: vi.fn() },
  })
  return { mounted: mount(screen), profile, closePhone, defaultAvatars, saveProfile, notify, navigate, uploadAvatar, session }
}

it('loads only personal information and preserves profile refresh and phone management', async () => {
  const { mounted, profile, closePhone } = setup()
  await mounted.exposed.value.show()
  await nextTick()
  expect(profile).toHaveBeenCalledOnce()
  expect(findAll(mounted.root, target => target.props.class === 'heading')).toHaveLength(0)
  expect(text(mounted.root)).toContain('保存头像昵称')
  expect(text(mounted.root)).toContain('手机号管理')
  expect(text(mounted.root)).toContain('我的学校')
  for (const title of ['平台服务', '用户协议', '隐私政策', '创建时间', '状态：', '2026-11-24']) expect(text(mounted.root)).not.toContain(title)
  const details = findAll(mounted.root, target => target.props.class === 'profile-detail-row')
  expect(details.map(text)).toEqual(['所属学校：我的学校申请更换学校审核通过后更新学校归属', '发帖数：3'])
  await mounted.exposed.value.refresh()
  expect(profile).toHaveBeenCalledTimes(2)
  mounted.exposed.value.hide()
  expect(closePhone).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('retries a failed profile read without school, contacts or policy requests', async () => {
  const { mounted, profile } = setup()
  expect(text(mounted.root)).not.toContain('申请更换学校')
  profile.mockRejectedValueOnce(new Error('个人信息加载失败'))
  await mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).toContain('个人信息加载失败')
  expect(text(mounted.root)).not.toContain('申请更换学校')
  expect(text(mounted.root)).not.toContain('审核通过后更新学校归属')
  tap(findAll(mounted.root, target => target.type === 'button')[0])
  await vi.waitFor(() => expect(text(mounted.root)).toContain('保存头像昵称'))
  expect(profile).toHaveBeenCalledTimes(2)
  expect(text(mounted.root)).toContain('申请更换学校')
  mounted.unmount()
})

it('navigates from the school text action without saving edited personal information', async () => {
  vi.stubGlobal('document', { activeElement: null })
  const { mounted, navigate, saveProfile, uploadAvatar, profile, defaultAvatars } = setup()
  await mounted.exposed.value.show()
  await nextTick()
  const field = findAll(mounted.root, target => target.type === 'input')[0]
  ;(field.props['onUpdate:modelValue'] as (value: string) => void)('')
  await nextTick()
  expect(findAll(mounted.root, target => target.type === 'button' && text(target) === '保存头像昵称')[0].props.disabled).toBe(true)
  const entries = findAll(mounted.root, target => target.type === 'button' && target.props['aria-label'] === '申请更换学校')
  expect(entries).toHaveLength(1)
  expect(text(entries[0])).toBe('申请更换学校')
  expect(text(mounted.root)).toContain('审核通过后更新学校归属')
  tap(findAll(mounted.root, target => target.type === 'text' && text(target) === '我的学校')[0])
  tap(findAll(mounted.root, target => target.type === 'text' && text(target) === '审核通过后更新学校归属')[0])
  expect(navigate).not.toHaveBeenCalled()
  tap(findAll(entries[0], target => target.type === 'text')[0])
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/pages/user/schoolChange')
  expect(saveProfile).not.toHaveBeenCalled()
  expect(uploadAvatar).not.toHaveBeenCalled()
  expect(defaultAvatars).not.toHaveBeenCalled()
  expect(profile).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('hides school changes for unbound users even when the profile has a school name', async () => {
  const { mounted } = setup(null)
  await mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).not.toContain('申请更换学校')
  expect(text(mounted.root)).not.toContain('审核通过后更新学校归属')
  mounted.unmount()
})

it.each(['school', null])('uses the session binding rather than a missing school name (%s)', async boundSchoolId => {
  const { mounted, profile } = setup(boundSchoolId)
  const value = await profile()
  profile.mockResolvedValue({ ...value, school_name: null })
  await mounted.exposed.value.show()
  await nextTick()
  const content = text(mounted.root)
  expect(content).toContain(boundSchoolId ? '学校名称暂不可用' : '未绑定学校')
  expect(content.includes('申请更换学校')).toBe(!!boundSchoolId)
  expect(content.includes('审核通过后更新学校归属')).toBe(!!boundSchoolId)
  mounted.unmount()
})

it('removes school actions when the session is no longer authenticated', async () => {
  const { mounted, session } = setup()
  await mounted.exposed.value.show()
  await nextTick()
  session.user = null
  await nextTick()
  expect(text(mounted.root)).not.toContain('申请更换学校')
  expect(text(mounted.root)).not.toContain('审核通过后更新学校归属')
  mounted.unmount()
})

it('opens all 30 built-in avatars on demand, previews a choice, and saves only after the explicit save button', async () => {
  const { mounted, defaultAvatars, saveProfile, notify } = setup()
  await mounted.exposed.value.show()
  await nextTick()
  expect(defaultAvatars).not.toHaveBeenCalled()
  const open = findAll(mounted.root, node => node.type === 'button' && text(node) === '选择系统头像')[0]
  tap(open)
  await vi.waitFor(() => expect(findAll(mounted.root, node => String(node.props['aria-label']).startsWith('系统头像 '))).toHaveLength(30))
  const choices = findAll(mounted.root, node => String(node.props['aria-label']).startsWith('系统头像 '))
  expect(choices[29].props['aria-label']).toBe('系统头像 30')
  expect(findAll(mounted.root, node => node.type === 'scroll-view')).toHaveLength(1)
  expect(saveProfile).not.toHaveBeenCalled()
  tap(choices[6])
  await nextTick()
  expect(text(mounted.root)).toContain('已选择系统头像，保存后生效')
  expect(findAll(mounted.root, node => node.type === 'scroll-view')).toHaveLength(0)
  expect(saveProfile).not.toHaveBeenCalled()
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '保存头像昵称')[0])
  await vi.waitFor(() => expect(saveProfile).toHaveBeenCalledWith('我的昵称', null, 1, 'student-v1-07'))
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith({ title: '已更新' }))
  mounted.unmount()
})
it('retains an operable catalog retry and cancels the picker without saving', async () => {
  const { mounted, defaultAvatars, saveProfile } = setup()
  defaultAvatars.mockRejectedValueOnce(new Error('系统头像读取失败'))
  await mounted.exposed.value.show(); await nextTick()
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '选择系统头像')[0])
  await vi.waitFor(() => expect(text(mounted.root)).toContain('系统头像读取失败'))
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '重新加载系统头像')[0])
  await vi.waitFor(() => expect(findAll(mounted.root, node => String(node.props['aria-label']).startsWith('系统头像 '))).toHaveLength(30))
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '取消选择')[0])
  await nextTick()
  expect(findAll(mounted.root, node => node.type === 'scroll-view')).toHaveLength(0)
  expect(saveProfile).not.toHaveBeenCalled()
  mounted.unmount()
})
