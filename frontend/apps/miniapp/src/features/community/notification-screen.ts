import type { InjectionKey } from 'vue'
import type { NotificationTab } from './notification-list'

interface NotificationScreen {
  show: (force?: boolean, category?: NotificationTab) => Promise<void>
  hide: () => void
  refresh: () => Promise<void>
  loadMore: () => Promise<void>
  selectCategory: (category: NotificationTab) => void | Promise<void>
}

export const registerNotificationScreen: InjectionKey<(screen: NotificationScreen) => () => void> = Symbol('notification-screen')
