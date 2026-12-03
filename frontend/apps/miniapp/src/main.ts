import { createSSRApp } from 'vue'
import App from './App.vue'
import { installPagePerformance } from './shared/page-performance'
export function createApp() {
  installPagePerformance()
  return { app: createSSRApp(App) }
}
