import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { component, findAll, mount } from './support/vue-component'

const fallback = '/static/images/login-cover.jpg'
async function setup(value: unknown, failure = false) {
  const read = failure ? vi.fn().mockRejectedValue(new Error('offline')) : vi.fn().mockResolvedValue(value)
  const mounted = mount(component(new URL('../src/features/identity/LoginShell.vue', import.meta.url), {
    '../site/api': { siteSettingsApi: { public: read }, brandingImageUrl: (path: string) => 'https://api.linjian.test' + path },
  }))
  await Promise.resolve()
  await nextTick()
  const image = findAll(mounted.root, target => target.type === 'image')[0]
  return { ...mounted, image }
}

it('uses the migrated cover when the background is unset or configuration is unavailable', async () => {
  for (const failure of [false, true]) {
    const mounted = await setup({ miniapp_login_background_url: null }, failure)
    expect(mounted.image.props.src).toBe(fallback)
    mounted.unmount()
  }
})

it('loads the configured public background and falls back when the image fails', async () => {
  const path = '/api/v1/site-branding/miniapp-login-background?v=3'
  const mounted = await setup({ miniapp_login_background_url: path })
  expect(mounted.image.props.src).toBe('https://api.linjian.test' + path)
  ;(mounted.image.props.onError as () => void)()
  await nextTick()
  expect(mounted.image.props.src).toBe(fallback)
  mounted.unmount()
})

it('does not load an untrusted image origin from settings', async () => {
  const mounted = await setup({ miniapp_login_background_url: 'https://untrusted.test/image.jpg' })
  expect(mounted.image.props.src).toBe(fallback)
  mounted.unmount()
})
