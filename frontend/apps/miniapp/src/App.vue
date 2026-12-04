<script setup lang="ts">
import { onHide, onLaunch, onShow } from '@dcloudio/uni-app'
import { watch } from 'vue'
import { siteState, showSiteSettings, hideSiteSettings } from './features/site/state'
import { credentials } from './app/credentials'
import { installTabbar } from './app/tabbar'
import { createTabbarBootstrap } from './app/tabbar-bootstrap'
import { telemetryQueue } from './app/telemetry'
import { notificationSummary } from './features/community/notification-state'
import { restoreSession } from './features/identity/session'
import { performanceSnapshot } from './shared/performance'
import { imageCacheSnapshot } from './features/media/files'
import { pagePerformanceSnapshot } from './shared/page-performance'
const resourceSnapshot = () => ({ stages: performanceSnapshot(), images: imageCacheSnapshot(), telemetry: telemetryQueue.snapshot() })
let lastRestore = 0
const tabbarBootstrap = createTabbarBootstrap(() => {
  const app = getApp() as unknown as (Parameters<typeof installTabbar>[0] & { linjianPerformanceSnapshot?: typeof pagePerformanceSnapshot; linjianResourceSnapshot?: typeof resourceSnapshot }) | undefined
  if (app) {
    app.linjianPerformanceSnapshot = pagePerformanceSnapshot
    app.linjianResourceSnapshot = resourceSnapshot
    installTabbar(app)
    return true
  }
  return false
})
onLaunch(() => {
  tabbarBootstrap.start()
  credentials.restore()
  siteState.restore()
})
onShow(() => {
  showSiteSettings()
  notificationSummary.resume()
  tabbarBootstrap.start()
  if (Date.now() - lastRestore >= 30_000) {
    lastRestore = Date.now()
    void restoreSession(true).then(() => notificationSummary.refresh()).catch(() => {})
  } else void notificationSummary.refresh()
})
onHide(() => {
  hideSiteSettings()
  notificationSummary.pause()
  tabbarBootstrap.stop()
})
watch(() => siteState.settings.value?.site_name, () => {
  const pages = getCurrentPages()
  const page = pages[pages.length - 1]
  if (page?.route === 'pages/user/login')
    void uni.setNavigationBarTitle({ title: siteState.settings.value?.site_name?.trim() || '登录' })
})
</script>
<style>
@import './shared/styles/tokens.css';
/* Carry forward the old uniapp theme palette and card/feed interaction. */
page {
  background: #f5f7fb;
  color: #111827;
  font-size: 28rpx;
  --primary: #5b8ff9;
  --secondary: #48c5bd;
}
.page {
  padding: 28rpx;
  padding-bottom: 60rpx;
}
.root-page {
  padding-bottom: calc(138rpx + env(safe-area-inset-bottom));
}
.heading {
  display: block;
  font-size: 42rpx;
  font-weight: 700;
  margin: 20rpx 0;
}
.title {
  display: block;
  font-size: 32rpx;
  font-weight: 600;
  margin: 16rpx 0;
}
.brand {
  display: block;
  font-size: 60rpx;
  color: var(--primary);
  font-weight: 800;
  margin-top: 100rpx;
}
.card {
  background: #fff;
  border-radius: 22rpx;
  padding: 26rpx;
  margin: 24rpx 0;
  box-sizing: border-box;
}
.muted {
  display: block;
  color: #6b7280;
  font-size: 24rpx;
  margin: 12rpx 0;
}
.body {
  display: block;
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.8;
  margin: 24rpx 0;
}
.row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  flex-wrap: wrap;
}
.spread {
  justify-content: space-between;
}
.grow {
  flex: 1;
}
.input {
  background: #f3f5f8;
  border-radius: 12rpx;
  padding: 20rpx;
  margin: 18rpx 0;
  box-sizing: border-box;
  min-height: 80rpx;
  width: 100%;
}
.editor {
  height: 360rpx;
}
.primary {
  background: var(--primary);
  color: #fff;
  margin-top: 24rpx;
}
button {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: var(--linjian-button-height);
  min-width: var(--linjian-button-height);
  box-sizing: border-box;
  padding: 12rpx var(--linjian-button-padding);
  font-size: 28rpx;
  line-height: 1.4;
  text-align: center;
  border-radius: var(--linjian-button-radius);
}
/* 微信的外边框按双倍尺寸绘制再缩小，圆角同步翻倍以贴合按钮。 */
button::after {
  border: 1px solid var(--linjian-button-border);
  border-radius: calc(var(--linjian-button-radius) * 2);
}
button[size='mini'] {
  display: inline-flex;
  vertical-align: middle;
  font-size: 24rpx;
  margin: 8rpx 0;
}
.primary::after {
  border: 0;
}
.search-controls {
  flex-wrap: nowrap;
  margin: 18rpx 0;
}
.search-controls .input,
.search-controls button {
  height: var(--linjian-button-height);
  min-height: var(--linjian-button-height);
  margin: 0;
  padding-top: 0;
  padding-bottom: 0;
}
.search-controls .input {
  width: auto;
  min-width: 0;
}
.search-controls button {
  flex-shrink: 0;
}
.selected {
  color: var(--primary);
}
.status {
  text-align: center;
  padding: 28rpx;
  color: #6b7280;
}
.error {
  color: #bd303c;
  display: block;
}
.post-image {
  display: block;
  width: 100%;
  border-radius: 14rpx;
  margin: 12rpx 0;
}
.image-placeholder {
  background: #eef1f5;
  padding: 24rpx;
  text-align: center;
  color: #6b7280;
}
.waterfall {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
}
.post-card {
  width: 48%;
  padding: 16rpx;
  margin: 12rpx 0;
}
.post-card .title {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.summary {
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.6;
}
.image-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14rpx;
}
.tag {
  color: var(--primary);
}
.comment {
  padding: 20rpx 0;
  border-bottom: 1rpx solid #eee;
}
.menu .menu-item {
  background: #fff;
  text-align: left;
  border-bottom: 1rpx solid #eef1f5;
  border-radius: 0;
}
/* 登录/入驻页的按钮规则放在全局样式，组件 wxss 不允许标签与属性选择器。 */
.login button {
  width: 100%;
  box-sizing: border-box;
  border-radius: var(--linjian-button-radius);
  font-size: 28rpx;
}
.login button::after {
  border: none;
}
.login .primary[disabled] {
  opacity: 0.65;
}
</style>
