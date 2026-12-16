import { expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'

it.each(['ready', 'disabled', 'error', 'missing'])('loads platform contact on demand and handles %s', async contactState => {
  const hide = vi.fn()
  const open = vi.fn()
  const show = vi.fn(async () => {})
  const contacts = defineComponent({
    setup(_, { expose, slots }) {
      expose({ show, hide, open, state: contactState === 'missing' ? 'ready' : contactState, serviceAvailable: contactState === 'ready', error: contactState === 'error' ? '加载失败' : '' })
      return () => slots.default?.()
    },
  })
  const screen = component(new URL('../src/pages/user/features/verifications/Verification.vue', import.meta.url), {
    '../../../../features/identity/session': { session: { user: { bound_school_id: 'school' } } },
    '../../../../features/operations/CustomerContactSession.vue': { default: contacts },
    '../../../../features/operations/ImagePreview.vue': { default: {} },
    '../../../../features/school-context/context': { onScopeChange: () => () => {}, scopeKey: () => 'scope' },
    '../../../../shared/AppIcon.vue': { default: { render: () => null } },
    '../../../../shared/local-files': { readLocalFile: vi.fn() },
    './api/client': { verifications: {
      policy: async () => ({ max_student_images: 3, max_image_bytes: 5242880 }),
      own: async () => ({ items: [], qualifications: [] }),
      pending: async () => undefined,
    } },
  })
  const view = mount(screen)
  try {
    view.exposed.value.show()
    await vi.waitFor(() => expect(text(view.root)).toContain('提交学生认证'))
    expect(show).not.toHaveBeenCalled()
    const [contact] = findAll(view.root, node => node.props['aria-label'] === '平台客服')
    expect(contact?.parent?.props.class).toBe('verification-toolbar')
    tap(contact!)
    await vi.waitFor(() => expect(show).toHaveBeenCalledWith({ state: 'ready', school: 'school' }))
    if (contactState === 'ready') {
      expect(open).toHaveBeenCalledWith('service')
    } else {
      expect(open).not.toHaveBeenCalled()
      await vi.waitFor(() => expect(text(view.root)).toContain(contactState === 'error' ? '加载失败' : '平台客服暂未配置联系方式'))
      if (contactState === 'error') {
        const [retry] = findAll(view.root, node => node.type === 'button' && text(node) === '重试')
        tap(retry!)
        expect(show).toHaveBeenCalledTimes(2)
      }
    }
    view.exposed.value.hide()
    expect(hide).toHaveBeenCalledOnce()
  } finally {
    view.unmount()
  }
})
