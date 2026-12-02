/// <reference types="vitest/jsdom" />
import { beforeEach, vi } from 'vitest'
// JSDOM cannot complete CSS animations. Disable motion through Ant Design's
// supported theme setting while retaining real components and visibility checks.
vi.mock('@testing-library/react', async importOriginal => {
  const testingLibrary = await importOriginal<typeof import('@testing-library/react')>()
  const { ConfigProvider, App } = await import('antd')
  const { NotifyBridge } = await import('../shared/notify')
  const { createElement } = await import('react')
  return {
    ...testingLibrary,
    render: (ui: Parameters<typeof testingLibrary.render>[0], options?: Parameters<typeof testingLibrary.render>[1]) => {
      const Wrapper = options?.wrapper
      return testingLibrary.render(ui, {
        ...options,
        wrapper: ({ children }) => createElement(ConfigProvider, { theme: { token: { motion: false } } },
          createElement(App, { component: false },
            createElement(NotifyBridge),
            Wrapper ? createElement(Wrapper, null, children) : children)),
      })
    },
  }
})

// JSDOM computes element styles, but does not implement pseudo-element styles.
// Keep real visibility checks while allowing Ant Design scrollbar measurements.
const getComputedStyle = window.getComputedStyle.bind(window)

beforeEach(() => {
  // Node 26 also defines localStorage; browser tests must use JSDOM's store.
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  vi.stubGlobal('getComputedStyle', (element: Element) => getComputedStyle(element))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }))
})
