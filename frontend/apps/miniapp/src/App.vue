<script setup lang="ts">
import { onHide, onLaunch, onShow } from '@dcloudio/uni-app'
import { watch } from 'vue'
import { siteState, showSiteSettings, hideSiteSettings } from './features/site/state'
import { credentials } from './app/credentials'
import { installTabbar } from './app/tabbar'
import { createTabbarBootstrap } from './app/tabbar-bootstrap'
import { telemetryQueue } from './app/telemetry'
import { notificationSummary } from './features/community/notification-state'
import { directMessageSummary, directMessageSummaryPoll } from './features/direct-messages/summary'
import { directMessageAvailability } from './features/direct-messages/availability'
import { restoreSession } from './features/identity/session'
import { performanceSnapshot } from './shared/performance'
import { imageCacheSnapshot } from './features/media/files'
import { pagePerformanceSnapshot } from './shared/page-performance'
import { homeForeground } from './app/home-foreground'
import { discardMaterials, pruneMaterials } from './shared/material-cache'
const resourceSnapshot = () => ({ stages: performanceSnapshot(), images: imageCacheSnapshot(), telemetry: telemetryQueue.snapshot() })
let lastRestore = 0
let visible = false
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
  credentials.subscribe(() => discardMaterials())
  if (!credentials.bundle) discardMaterials()
  siteState.restore()
})
onShow(() => {
  visible = true
  pruneMaterials()
  showSiteSettings()
  notificationSummary.resume()
  directMessageSummary.resume()
  void directMessageAvailability.start()
  tabbarBootstrap.start()
  if (Date.now() - lastRestore >= 30_000) {
    lastRestore = Date.now()
    void restoreSession(true).then(() => {
      if (!visible) return
      void directMessageSummaryPoll.start()
      return notificationSummary.refresh()
    }).catch(() => {})
  } else { void notificationSummary.refresh(); void directMessageSummaryPoll.start() }
})
onHide(() => {
  visible = false
  const pages = getCurrentPages()
  if (pages[pages.length - 1]?.route === 'pages/tabs/home') homeForeground.backgroundCount++
  hideSiteSettings()
  notificationSummary.pause()
  directMessageSummary.pause()
  directMessageSummaryPoll.stop()
  directMessageAvailability.stop()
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
/* Linjian 小程序公共控件；原生能力与交互由各 feature 保留。 */
page {
  background: #f5f7fb;
  color: #111827;
  font-size: 28rpx;
  --primary: #356fe5;
  --secondary: #48c5bd;
}
.page {
  padding: 28rpx;
  padding-bottom: 60rpx;
}
.root-page {
  --linjian-nav-row-height: 64px;
  --linjian-nav-height: var(--linjian-nav-row-height);
  --linjian-nav-total: calc(var(--linjian-nav-height) + env(safe-area-inset-bottom, 0px));
  min-height: 100vh;
  box-sizing: border-box;
  padding-bottom: var(--linjian-nav-total);
}
@media (max-width: 239px) {
  .root-page { --linjian-nav-height: calc(2 * var(--linjian-nav-row-height)); }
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
  gap: 8px;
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
  border: 1px solid var(--linjian-button-border);
  border-radius: var(--linjian-button-radius);
  padding: 10px;
  margin: 12px 0;
  box-sizing: border-box;
  width: 100%;
  font-size: var(--linjian-control-font);
  line-height: var(--linjian-control-line);
}
/* 原生 input 仅承载文字，外壳负责尺寸与垂直居中；textarea 保留多行。 */
.input.lj-field {
  display: flex;
  align-items: center;
  min-height: var(--linjian-button-height);
  padding: 0 var(--linjian-button-padding);
}
.lj-field:focus-within { border-color: var(--primary); }
.lj-field__input {
  flex: 1;
  width: 100%;
  min-width: 0;
  height: var(--linjian-control-line);
  min-height: 0;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  font-size: var(--linjian-control-font);
  line-height: var(--linjian-control-line);
  color: #1f2937;
}
.lj-placeholder { color: #687386; font-size: var(--linjian-control-font); }
.lj-picker-field { display: flex; align-items: center; min-height: var(--linjian-button-height); padding: 0 10px; }
.editor { height: 360rpx; }
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  vertical-align: middle;
  align-self: center;
  min-height: var(--linjian-button-height);
  min-width: 48px;
  max-width: 100%;
  width: auto;
  margin: 0;
  box-sizing: border-box;
  padding: 0 var(--linjian-button-padding);
  border: 1px solid var(--linjian-button-border);
  background: #fff;
  color: #1f2937;
  font-size: var(--linjian-control-font);
  font-weight: 500;
  line-height: var(--linjian-control-line);
  text-align: center;
  white-space: normal;
  overflow-wrap: anywhere;
  border-radius: var(--linjian-button-radius);
}
/* 使用真实边框，移除微信 button 的默认双倍尺寸伪元素边框。 */
button::after { border: 0; }
button .app-icon { margin-right: 0; }
button[size='mini'] {
  display: inline-flex;
  font-size: var(--linjian-control-font);
  line-height: var(--linjian-control-line);
  padding: 0 var(--linjian-button-padding);
  margin: 0;
}
button.primary { background: var(--primary); border-color: var(--primary); color: #fff; }
button.lj-button--block { display: flex; width: 100%; }
button.lj-button--text {
  min-width: 44px;
  min-height: var(--linjian-touch-height);
  padding: 0 8px;
  border: 0;
  background: transparent;
  color: #52637c;
}
button.lj-button--multiline { padding-top: 5px; padding-bottom: 5px; }
button[disabled], button.primary[disabled] { background: #e7ecf3; border-color: #e7ecf3; color: #7a8799; }
/* 论坛互动与更多操作为纯文字/图标，不继承表单按钮外框。 */
button.lj-button--plain,
button.lj-button--plain[disabled] {
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  color: inherit;
}
/* 个人中心与消息入口：包括嵌套菜单和禁用态，均不画按钮外框。 */
.profile-page button,
.profile-page .menu .menu-item,
button.notification-open,
button.notification-open[disabled] {
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.profile-page button::before,
.profile-page button::after,
button.notification-open::before,
button.notification-open::after { border: 0; box-shadow: none; }
.profile-page button.primary { color: var(--primary); }
button.primary.lj-button--plain { color: var(--primary); }
button.lj-button--plain[disabled] { color: #7a8799; }
button.lj-button--plain::before,
button.lj-button--plain::after,
.detail-page button::after {
  border: 0;
  box-shadow: none;
}
.detail-page button { border: 0; box-shadow: none; }
button.button-hover { filter: brightness(.94); }
button.lj-button--plain.button-hover { background: rgba(53, 111, 229, .06); }
.lj-control-stack { display: flex; flex-direction: column; gap: 12px; }
.lj-control-stack > .input { margin: 0; }
.lj-control-stack > button { align-self: flex-start; }
.lj-control-stack > .lj-button--block { align-self: stretch; }
button.lj-choice { justify-content: flex-start; text-align: left; width: 100%; padding-top: 5px; padding-bottom: 5px; }
button.selected { background: #edf3ff; color: var(--primary); border-color: var(--primary); }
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

</style>
