import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import * as pageWindow from '../src/shared/page-window'
import { component, mount } from './support/vue-component'

const windowComponent = component(new URL('../src/shared/PageWindow.vue', import.meta.url), { './page-window': pageWindow })

it.each([undefined, '#list-start'])('preserves default window positioning with anchor %s', async anchor => {
  const pageScrollTo = vi.fn()
  vi.stubGlobal('uni', { pageScrollTo })
  const mounted = mount(windowComponent, { page: 1, anchor })
  try {
    mounted.props.page = 3
    await nextTick()
    expect(pageScrollTo).not.toHaveBeenCalled()
    mounted.props.page = 4
    await nextTick()
    expect(pageScrollTo).toHaveBeenCalledExactlyOnceWith(anchor ? { selector: anchor, duration: 0 } : { scrollTop: 0, duration: 0 })
  } finally {
    mounted.unmount()
    vi.unstubAllGlobals()
  }
})

it('delegates home window positioning once without scrolling to the document top', async () => {
  const pageScrollTo = vi.fn(), position = vi.fn()
  vi.stubGlobal('uni', { pageScrollTo })
  const mounted = mount(windowComponent, { page: 3, customPosition: true, onPosition: position })
  try {
    mounted.props.page = 4
    await nextTick()
    expect(position).toHaveBeenCalledOnce()
    expect(pageScrollTo).not.toHaveBeenCalled()
  } finally {
    mounted.unmount()
    vi.unstubAllGlobals()
  }
})
