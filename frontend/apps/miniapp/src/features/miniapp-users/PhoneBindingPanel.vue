<script setup lang="ts">
import { onUnmounted } from 'vue'
import { miniappUserApi } from './api'
import { createPhoneBinding } from './phone-binding'
import { scopeKey, onScopeChange } from '../school-context/context'
import { uuid } from '../operations/policy'
import { confirm, handlePageError } from '../../shared/use-page'
import AppIcon from '../../shared/AppIcon.vue'

withDefaults(defineProps<{ manage?: boolean; manageLayout?: 'card' | 'row' }>(), { manageLayout: 'card' })
const phone = createPhoneBinding({ api: miniappUserApi, key: scopeKey, uuid, confirm, failure: handlePageError, notify: title => uni.showToast({ title, icon: 'none' }) })
const { binding, visible, busy, error } = phone
const stop = onScopeChange(phone.reset)
onUnmounted(() => { stop(); phone.dispose() })
defineExpose({ ensure: phone.ensure, open: phone.open, close: phone.close, visible })
</script>
<template>
  <view v-if="manage && manageLayout === 'row'" class="phone-row">
    <button class="phone-entry" aria-label="微信手机号验证" aria-haspopup="dialog" :disabled="busy" @tap="phone.open">
      <view class="phone-entry-copy">
        <text>微信手机号验证</text>
        <text class="phone-entry-hint">{{ busy ? '正在读取验证状态…' : error ? '验证状态暂不可用，点击重试' : !binding ? '点击查看当前验证状态' : binding.status === 'verified' ? `已验证 ${binding.masked_phone}` : '未验证 · 可查看现有验证说明' }}</text>
      </view>
      <AppIcon name="next" :size="28" />
    </button>
    <text class="phone-entry-hint phone-row-note">号码不向其他用户展示。</text>
  </view>
  <view v-else-if="manage" class="card lj-control-stack">
    <text>微信手机号实名认证</text>
    <text class="muted">{{ !binding ? '点击查看当前验证状态' : binding.status === 'verified' ? `已验证 ${binding.masked_phone}` : '发布前需验证，暂不验证仍可登录浏览。' }}</text>
    <button class="lj-button--multiline" :disabled="busy" @tap="phone.open">{{ binding?.status === 'verified' ? '管理或更换手机号' : '验证或查看绑定状态' }}</button>
  </view>
  <view v-if="visible" class="phone-backdrop">
    <view class="card phone-panel lj-control-stack" :class="{ 'phone-panel-row': manageLayout === 'row' }" role="dialog" aria-modal="true" aria-label="微信手机号验证">
      <text class="title phone-panel-text">{{ !binding ? '微信手机号验证' : binding.status === 'verified' ? '更换或撤回手机号' : '发布前，验证一下手机号' }}</text>
      <text class="muted phone-panel-text">发布、评论和点赞前需通过微信验证手机号。号码不会展示给其他用户，不用于营销。暂不验证仍可登录浏览。</text>
      <text v-if="binding?.status === 'verified'" class="phone-panel-text">当前号码：{{ binding.masked_phone }}</text>
      <text v-if="error" class="error phone-panel-text">{{ error }}</text>
      <button class="lj-button--multiline phone-action" open-type="getPhoneNumber" :disabled="busy || !binding" :loading="busy" @getphonenumber="phone.authorize">{{ binding?.status === 'verified' ? '微信授权更换手机号' : '微信授权验证手机号' }}</button>
      <button v-if="binding?.status === 'verified'" class="phone-action phone-danger" :disabled="busy" @tap="phone.revoke">撤回绑定并删除当前号码</button>
      <button v-if="!binding" class="phone-action" :disabled="busy" @tap="phone.open">重新读取状态</button>
      <button class="phone-action" @tap="phone.close">暂不验证 / 关闭</button>
      <navigator class="phone-privacy-link" url="/pages/user/phonePrivacy">查看手机号实名认证与隐私规则</navigator>
      <text class="muted phone-panel-text">如微信版本或账号不支持验证，请更新微信或稍后重试。验证后不会自动提交内容，请返回确认。</text>
    </view>
  </view>
</template>
<style scoped>
.phone-backdrop { position: fixed; inset: 0; z-index: 1000; background: rgba(0, 0, 0, .45); display: flex; align-items: flex-end; }
.phone-panel { width: 100%; max-height: 85vh; overflow-y: auto; margin: 0; padding-bottom: calc(32rpx + env(safe-area-inset-bottom)); }
.phone-privacy-link { display: flex; align-items: center; min-height: 44px; font-size: 14px; line-height: 20px; color: var(--primary); }
.phone-row { min-width: 0; }
.phone-entry, .phone-panel-row .phone-action { display: flex; align-items: center; justify-content: space-between; align-self: stretch; box-sizing: border-box; width: 100%; min-width: 0; min-height: 44px; margin: 0; padding: 20rpx 24rpx; gap: 24rpx; text-align: left; white-space: normal; overflow-wrap: anywhere; line-height: 1.6; font-size: 28rpx; }
.phone-entry { border: 0; background: transparent; }
.phone-entry-copy { display: flex; flex: 1; flex-direction: column; gap: 4rpx; min-width: 0; }
.phone-entry-hint { display: block; color: #6b7280; font-size: 24rpx; line-height: 1.8; }
.phone-row-note { padding: 0 24rpx; }
.phone-panel-row { box-sizing: border-box; padding: 28rpx 28rpx calc(28rpx + env(safe-area-inset-bottom)); border-radius: 28rpx 28rpx 0 0; }
.phone-panel-row > .phone-panel-text, .phone-panel-row > .phone-privacy-link { padding-left: 24rpx; padding-right: 24rpx; }
.phone-panel-row .phone-danger { color: #bd303c; }
</style>
