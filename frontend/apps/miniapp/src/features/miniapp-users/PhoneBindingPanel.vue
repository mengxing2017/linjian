<script setup lang="ts">
import { computed, onUnmounted } from 'vue'
import { miniappUserApi } from './api'
import { createPhoneBinding } from './phone-binding'
import { scopeKey, onScopeChange } from '../school-context/context'
import { uuid } from '../operations/policy'
import { confirm, handlePageError } from '../../shared/use-page'
import AppIcon from '../../shared/AppIcon.vue'

withDefaults(defineProps<{ manage?: boolean; manageLayout?: 'card' | 'row' }>(), { manageLayout: 'card' })
const phone = createPhoneBinding({ api: miniappUserApi, key: scopeKey, uuid, confirm, failure: handlePageError, notify: title => uni.showToast({ title, icon: 'none' }) })
const { binding, visible, busy, reading, error, issue } = phone
const messages = {
  status: '暂时无法读取验证状态，请重试。',
  cancelled: '你已取消微信授权，可稍后再验证。',
  incomplete: '未完成微信授权，可稍后再验证。',
  unsupported: '当前微信不支持此项授权，请尝试更新微信。',
  verification: '暂未完成验证，请重试。',
}
const notice = computed(() => issue.value ? messages[issue.value] : '')
const warning = computed(() => issue.value === 'status' || issue.value === 'verification' || issue.value === 'unsupported')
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
    <view v-if="binding?.status === 'verified'" class="card phone-panel lj-control-stack" :class="{ 'phone-panel-row': manageLayout === 'row' }" role="dialog" aria-modal="true" aria-label="微信手机号验证">
      <text class="title phone-panel-text">更换或撤回手机号</text>
      <text class="muted phone-panel-text">发布、评论和点赞前需通过微信验证手机号。号码不会展示给其他用户，不用于营销。暂不验证仍可登录浏览。</text>
      <text class="phone-panel-text">当前号码：{{ binding.masked_phone }}</text>
      <text v-if="error" class="error phone-panel-text">{{ error }}</text>
      <button v-if="issue === 'status'" class="phone-action" :disabled="busy" @tap="phone.open">重新读取状态</button>
      <button v-else class="lj-button--multiline phone-action" open-type="getPhoneNumber" :disabled="busy" :loading="busy" @getphonenumber="phone.authorize">微信授权更换手机号</button>
      <button class="phone-action phone-danger" :disabled="busy" @tap="phone.revoke">撤回绑定并删除当前号码</button>
      <button class="phone-action" @tap="phone.close">暂不验证 / 关闭</button>
      <navigator class="phone-privacy-link" url="/pages/user/phonePrivacy">查看手机号实名认证与隐私规则</navigator>
      <text class="muted phone-panel-text">如微信版本或账号不支持验证，请更新微信或稍后重试。验证后不会自动提交内容，请返回确认。</text>
    </view>
    <view v-else class="phone-verify-sheet" role="dialog" aria-modal="true" aria-labelledby="phone-verify-title" aria-describedby="phone-verify-reason">
      <view class="phone-verify-grip" aria-hidden="true" />
      <view class="phone-verify-header">
        <view class="phone-verify-glyph" aria-hidden="true" />
        <view class="phone-verify-heading">
          <text class="phone-verify-tag">社区身份核验</text>
          <text id="phone-verify-title" class="phone-verify-title">验证手机号</text>
        </view>
        <button class="phone-verify-close lj-button--plain" aria-label="关闭验证弹窗" @tap="phone.close">×</button>
      </view>
      <text id="phone-verify-reason" class="phone-verify-reason">根据相关法规，发帖、评论等互动前需核验真实身份。青遇通过微信手机号完成核验。</text>
      <text class="phone-verify-privacy">号码不向其他用户展示，不用于营销。</text>
      <text v-if="notice" class="phone-verify-notice" :class="{ 'phone-verify-warning': warning }" role="status">{{ notice }}</text>
      <view class="phone-verify-actions">
        <button v-if="reading || issue === 'status' || !binding" class="phone-verify-button phone-verify-primary" :disabled="busy" @tap="phone.open">{{ reading ? '正在读取状态…' : '重试读取状态' }}</button>
        <button v-else class="phone-verify-button phone-verify-primary" open-type="getPhoneNumber" :disabled="busy" @getphonenumber="phone.authorize">{{ busy ? '正在验证…' : '微信授权验证' }}</button>
        <button class="phone-verify-button phone-verify-skip" @tap="phone.close">暂不验证，继续浏览</button>
        <navigator class="phone-verify-rules" url="/pages/user/phonePrivacy">查看核验与隐私说明</navigator>
      </view>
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
.phone-verify-sheet { --phone-green: #176049; --phone-line: #dce7df; box-sizing: border-box; width: 100%; min-width: 0; max-height: 85vh; overflow-y: auto; overscroll-behavior: contain; background: #fff; color: #172620; border-radius: 23px 23px 0 0; padding: 9px 18px calc(12px + env(safe-area-inset-bottom)); }
.phone-verify-grip { width: 34px; height: 4px; margin: 0 auto 10px; border-radius: 8px; background: #dce5df; }
.phone-verify-header { display: flex; align-items: center; gap: 10px; }
.phone-verify-glyph { position: relative; flex: none; width: 43px; height: 43px; border-radius: 13px; background: #e8f4ec; color: var(--phone-green); }
.phone-verify-glyph::before { content: ''; position: absolute; inset: 10px 14px; border: 2px solid currentColor; border-radius: 4px; }
.phone-verify-glyph::after { content: ''; position: absolute; left: 18px; top: 18px; width: 7px; height: 4px; border-left: 1px solid currentColor; border-bottom: 1px solid currentColor; transform: rotate(-45deg); }
.phone-verify-heading { flex: 1; min-width: 0; }
.phone-verify-tag, .phone-verify-title, .phone-verify-reason, .phone-verify-privacy, .phone-verify-notice { display: block; overflow-wrap: anywhere; }
.phone-verify-tag { color: var(--phone-green); font-size: 11px; font-weight: 700; letter-spacing: 1px; }
.phone-verify-title { margin-top: 2px; font-size: 22px; line-height: 1.25; font-weight: 750; }
.phone-verify-sheet .phone-verify-close { flex: none; width: 44px; min-height: 44px; margin: 0; padding: 0; background: transparent; border: 0; box-shadow: none; color: #546660; font-size: 24px; }
.phone-verify-reason { margin: 11px 0; font-size: 14px; line-height: 1.55; }
.phone-verify-privacy { padding: 8px 10px; border-radius: 11px; border: 1px solid #e4eee6; background: #f3f7f4; color: #40564b; font-size: 12px; }
.phone-verify-notice { margin-top: 8px; padding: 7px 9px; border-radius: 8px; background: #f0f6f2; color: #355549; font-size: 13px; }
.phone-verify-warning { background: #fff3eb; color: #813e19; }
.phone-verify-actions { display: flex; flex-direction: column; gap: 4px; margin-top: 12px; }
.phone-verify-sheet .phone-verify-button { width: 100%; min-height: 46px; margin: 0; padding: 7px 9px; border-radius: 10px; box-shadow: none; font-size: 15px; font-weight: 750; white-space: normal; overflow-wrap: anywhere; }
.phone-verify-close::after, .phone-verify-button::after { border: 0; }
.phone-verify-sheet .phone-verify-primary { background: var(--phone-green); border: 1px solid var(--phone-green); color: #fff; }
.phone-verify-sheet .phone-verify-primary[disabled] { background: #e6efea; border-color: #e6efea; color: #496055; opacity: 1; }
.phone-verify-sheet .phone-verify-skip { background: #fff; border: 1px solid var(--phone-line); color: var(--phone-green); }
.phone-verify-rules { display: flex; justify-content: center; align-items: center; min-height: 44px; padding: 5px; color: var(--phone-green); font-size: 12px; text-align: center; text-decoration: underline; }
</style>
