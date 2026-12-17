import { createSSRApp } from 'vue'
import App from './App.vue'
import { installPagePerformance } from './shared/page-performance'
import { installDevtoolsWarningFilter } from './shared/devtools-console'
export function createApp() {
  installDevtoolsWarningFilter()
  installPagePerformance()
  return { app: createSSRApp(App) }
}
