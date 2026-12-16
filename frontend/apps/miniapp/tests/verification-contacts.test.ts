import { expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'

it.each(['ready', 'disabled', 'error'])('keeps verification available when platform contact is %s', async contactState => {
  const state = ref('idle')
  const hide = vi.fn()
  const open = vi.fn()
  const show = vi.fn(() => { state.value = contactState })
  const contacts = defineComponent({
    emits: ['retry-prepare'],
    setup(_, { expose, slots }) {
      expose({ show, hide, open })
      return () => slots.default?.({ state: state.value })
    },
  })
  const screen = component(new URL('../src/pages/user/features/verifications/Verification.vue', import.meta.url), {
    '../../../../features/identity/session': { session: { user: { bound_school_id: 'school' } } },
    '../../../../features/operations/CustomerContactSession.vue': { default: contacts },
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
    const [contact] = findAll(view.root, node => node.props['aria-label'] === '查看平台客服二维码')
    expect(show).toHaveBeenCalledWith({ state: 'ready', school: 'school' })
    if (contactState === 'ready') {
      expect(contact).toBeDefined()
      tap(contact!)
      expect(open).toHaveBeenCalledWith('service')
    } else {
      expect(contact).toBeUndefined()
    }
    view.exposed.value.hide()
    await nextTick()
    expect(hide).toHaveBeenCalledOnce()
  } finally {
    view.unmount()
  }
})
