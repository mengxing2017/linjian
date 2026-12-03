const attachAttempts = new WeakMap()
function attach(component) {
  const state = attachAttempts.get(component)
  if (!state || state.timer !== undefined) return
  const app = getApp()
  if (app && app.linjianTabbar) {
    state.attempts = 0
    app.linjianTabbar.attach(component)
    return
  }
  if (state.attempts++ >= 40) return
  state.timer = setTimeout(() => {
    if (attachAttempts.get(component) !== state) return
    state.timer = undefined
    attach(component)
  }, 50)
}
Component({
  data: {
    items: [],
    selected: '',
    badge: '',
    theme: '',
    ready: false,
    failedSources: {},
  },
  lifetimes: {
    attached() { attachAttempts.set(this, { attempts: 0, timer: undefined }); attach(this) },
    detached() {
      const app = getApp()
      const state = attachAttempts.get(this)
      if (state?.timer !== undefined) clearTimeout(state.timer)
      attachAttempts.delete(this)
      if (app && app.linjianTabbar) app.linjianTabbar.detach(this)
    },
  },
  pageLifetimes: {
    show() { attach(this) },
  },
  methods: {
    iconError(event) {
      const source = event.currentTarget.dataset.source
      if (!this.data.items.some(item => item.icon === source || item.selectedIcon === source)) return
      this.setData({ failedSources: { ...this.data.failedSources, [source]: true } })
    },
    activate(event) {
      const app = getApp()
      if (app && app.linjianTabbar) app.linjianTabbar.activate(event.currentTarget.dataset.id)
    },
  },
})
