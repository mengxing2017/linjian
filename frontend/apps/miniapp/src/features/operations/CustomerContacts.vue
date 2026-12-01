<script setup lang="ts">
import { onUnmounted } from 'vue'
import MenuItem from '../../shared/MenuItem.vue'
import { operationsApi } from './api'
import { imagePath, releaseImages } from '../media/files'
import { scopeKey, onScopeChange } from '../school-context/context'
import { handlePageError, navigate } from '../../shared/use-page'
import { contactEntries, createCustomerContacts } from './use-customer-contacts'
const emit = defineEmits<{ 'retry-prepare': [] }>()
const imageOwner = {}
const contacts = createCustomerContacts({
  display: operationsApi.display,
  image: (school, source) => imagePath(school, source, imageOwner),
  key: scopeKey,
  failure: handlePageError,
  notify: title => uni.showToast({ title, icon: 'none' }),
  preview: path => new Promise<void>((resolve, reject) => uni.previewImage({ urls: [path], success: () => resolve(), fail: reject })),
})
const { state, config, error, failureStage, selected, imageState, path, imageError, title, description, sourceNote } = contacts
const stop = onScopeChange(() => { contacts.reset(); releaseImages(imageOwner) })
onUnmounted(() => { stop(); contacts.dispose(); releaseImages(imageOwner) })
function retry() {
  if (failureStage.value === 'prepare') emit('retry-prepare')
  else void contacts.retry()
}
defineExpose({ prepare: contacts.prepare, show: contacts.show, hide: () => { contacts.hide(); releaseImages(imageOwner) } })
</script>
<template>
  <view v-if="state !== 'idle' && state !== 'disabled'" class="card menu">
    <text class="heading">平台服务</text>
    <text v-if="state === 'preparing' || state === 'loading'" class="muted">平台服务加载中…</text>
    <view v-else-if="state === 'login-required'">
      <text>登录后查看平台联系方式</text>
      <button @tap="navigate('/pages/user/login')">前往登录</button>
    </view>
    <view v-else-if="state === 'school-required'">
      <text>请先完成首次入驻，再查看平台联系方式</text>
      <button @tap="navigate('/pages/user/login')">继续登录与入驻</button>
    </view>
    <view v-else-if="state === 'error'">
      <text class="error">平台服务加载失败：{{ error }}</text>
      <button @tap="retry">重试平台服务</button>
    </view>
    <view v-else-if="state === 'ready'">
      <MenuItem v-for="entry in contactEntries" :key="entry.kind" :title="entry.title" :icon="entry.kind" @activate="contacts.open(entry.kind)" />
      <view v-if="selected" class="contact-mask" @tap="contacts.close" @touchmove.stop.prevent>
      <scroll-view scroll-y class="contact-dialog" role="dialog" :aria-label="title" @tap.stop>
        <text class="heading">{{ title }}</text>
        <text class="contact-description">{{ description }}</text>
        <view class="contact-code">
        <text v-if="imageState === 'loading'" class="muted">{{ title }}二维码加载中…</text>
        <image v-if="imageState === 'ready'" :key="selected" :src="path" mode="aspectFit" class="contact-image" @tap="contacts.preview" />
        <view v-if="imageState === 'error'"><text class="error">{{ imageError }}</text><button @tap="contacts.retryImage">重试二维码</button></view>
        </view>
        <text v-if="sourceNote" class="contact-description">{{ sourceNote }}</text>
        <text class="contact-description">{{ config?.note }}</text>
        <button v-if="imageState === 'ready'" @tap="contacts.preview">查看大图</button>
        <button @tap="contacts.close">关闭</button>
      </scroll-view>
      </view>
    </view>
  </view>
</template>
<style scoped>
.contact-mask{position:fixed;inset:0;z-index:200;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;padding:env(safe-area-inset-top) 24rpx env(safe-area-inset-bottom);box-sizing:border-box}
.contact-dialog{width:640rpx;max-width:100%;height:1000rpx;max-height:80vh;background:#fff;border-radius:24rpx;padding:32rpx;box-sizing:border-box;color:#222}
.contact-description{display:block;margin:16rpx 0;line-height:1.6}
.contact-code{width:400rpx;height:400rpx;max-width:100%;margin:24rpx auto;background:#fff;display:flex;align-items:center;justify-content:center}
.contact-image{width:100%;height:100%}
</style>
