import { siteSettingsApi, siteSettingsOrigin } from './api'
import { createSiteState, SITE_STORAGE_KEY } from './state-machine'

export const siteState = createSiteState({
  origin: siteSettingsOrigin,
  read: () => uni.getStorageSync(SITE_STORAGE_KEY),
  write: value => uni.setStorageSync(SITE_STORAGE_KEY, value),
  fetch: () => siteSettingsApi.public(),
})

let timer: ReturnType<typeof setTimeout> | undefined
let foreground = false

function schedule() {
  if (!foreground || timer !== undefined) return
  timer = setTimeout(() => {
    timer = undefined
    void siteState.refresh().finally(schedule)
  }, 60_000 + Math.floor(Math.random() * 10_000))
}

export function showSiteSettings() {
  foreground = true
  void siteState.refresh()
  schedule()
}

export function hideSiteSettings() {
  foreground = false
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
}
