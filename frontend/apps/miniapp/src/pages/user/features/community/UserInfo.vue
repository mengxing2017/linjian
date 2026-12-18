<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { restoreSession, refreshUser, session } from '../../../../features/identity/session'
import { miniappUserApi } from '../../../../features/miniapp-users/api'
import { uploadAvatar } from '../../../../features/miniapp-users/avatar-files'
import { updateProfileDisplay } from '../../../../features/miniapp-users/profile-display'
import Avatar from '../../../../features/miniapp-users/Avatar.vue'
import PhoneBindingPanel from '../../../../features/miniapp-users/PhoneBindingPanel.vue'
import { confirm, handlePageError, navigate } from '../../../../shared/use-page'
import AppIcon from '../../../../shared/AppIcon.vue'
import { onScopeChange, scopeKey } from '../../../../features/school-context/context'
import { createUserInfo } from './use-user-info'
import { invalidatePostLists } from '../../../../features/community/post-invalidations'
const phone = ref<InstanceType<typeof PhoneBindingPanel>>()

const info = createUserInfo({
  api: miniappUserApi,
  saved: value => { updateProfileDisplay(value); invalidatePostLists() },
  restore: async () => { await restoreSession(); return !!session.user },
  refreshUser,
  upload: uploadAvatar,
  key: scopeKey,
  failure: handlePageError,
  confirm,
  notify: (title) => uni.showToast({ title }),
})
const { profile, name, avatar, defaultAvatars, avatarPickerOpen, avatarPickerError, selectedDefaultAvatar, canEdit, uploadResult, busy, operation, error, conflict, refreshWarning, writeUncertain, length, canSave } = info
const stop = onScopeChange(() => { info.reset() })
onUnmounted(() => { stop(); info.dispose() })
function choose(event: { detail: { avatarUrl?: string } }) {
  void info.choose(event.detail.avatarUrl ?? '')
}
defineExpose({ show: info.show, hide: () => { info.hide(); phone.value?.close() }, refresh: info.reload })
</script>
<template>
  <view class="page user-info-page">
    <template v-if="!profile">
      <view v-if="busy" class="status" role="status">正在加载个人信息…</view>
      <view v-else-if="error" class="card info-card">
        <text class="error info-message" role="alert">{{ error }}</text>
        <button class="info-recovery" @tap="info.show">重新加载个人信息</button>
      </view>
    </template>
    <view v-if="profile" class="info-content" :aria-hidden="avatarPickerOpen">
      <text class="info-intro">头像与昵称修改后，需要单独保存。</text>
      <view class="info-group">
        <text class="info-group-title">基础资料</text>
        <view class="card info-card">
          <button class="info-action" aria-label="更换头像" aria-haspopup="dialog" :disabled="!canEdit" @tap="info.openAvatarPicker">
            <view class="info-action-copy"><text class="info-action-title">更换头像</text><text class="info-hint">选择系统头像，或上传自己的头像</text></view>
            <view class="info-avatar-preview"><Avatar :source="avatar" :user="session.user?.id" :size="84" /><AppIcon name="next" :size="28" /></view>
          </button>
          <text class="info-hint info-inset" role="status">{{ uploadResult || (operation === 'uploading' ? '头像正在上传，请稍候；成功后仍需保存。' : '头像修改后，保存才能更新展示。') }}</text>
          <view class="info-divider" />
          <label for="info-nickname" class="info-field-label"><text class="lj-required-label">昵称<text v-if="canEdit" class="lj-required-mark" aria-hidden="true">*</text></text></label>
          <view class="input lj-field info-input"><input id="info-nickname" :aria-required="canEdit" class="lj-field__input" placeholder-class="lj-placeholder" v-model="name" type="nickname" :maxlength="-1" :disabled="!canEdit" :aria-invalid="length === 0 || length > 100" aria-describedby="info-nickname-hint info-nickname-error" placeholder="昵称" /></view>
          <text id="info-nickname-hint" class="info-hint info-inset">{{ length }}/100 个字符，昵称允许重名。</text>
          <text v-if="length === 0 || length > 100" id="info-nickname-error" class="error info-message" role="alert">{{ length === 0 ? '请填写昵称，不能仅包含空白。' : '昵称最多 100 个字符，请调整后再保存。' }}</text>
          <view v-if="error || conflict || writeUncertain" class="info-recovery-area">
            <text class="error info-message" role="alert">{{ error || (conflict ? '资料已变化，当前输入已保留，请重新读取后编辑。' : '保存结果待确认，请先重新读取资料，不要重复提交。') }}</text>
            <button v-if="conflict || writeUncertain" class="info-recovery" :disabled="busy" @tap="info.reload">重新读取资料</button>
          </view>
          <view v-if="refreshWarning" class="info-recovery-area">
            <text class="info-message" role="status">{{ refreshWarning }}</text>
            <button class="info-recovery" :disabled="busy" @tap="info.retryRefresh">重试刷新显示信息</button>
          </view>
          <button class="primary info-primary" :disabled="!canSave" :loading="operation === 'saving'" @tap="info.save">{{ operation === 'saving' ? '正在保存头像昵称…' : operation === 'uploading' ? '请等待头像上传完成' : '保存头像昵称' }}</button>
          <text class="info-hint info-inset">仅保存头像与昵称，不更改学校或验证状态。</text>
        </view>
      </view>
      <view class="info-group">
        <text class="info-group-title">学校信息</text>
        <view class="card info-card">
          <view class="info-school info-inset">
            <text class="info-hint">所属学校</text>
            <text>{{ profile.school_name || (session.user?.bound_school_id ? '学校名称暂不可用' : '未绑定学校') }}</text>
          </view>
          <template v-if="session.user?.bound_school_id">
            <view class="info-divider" />
            <button class="info-action" aria-label="申请更换学校" @tap="navigate('/pages/user/schoolChange')">
              <view class="info-action-copy"><text class="info-action-title">申请更换学校</text><text class="info-hint">审核通过后更新学校归属</text></view>
              <AppIcon name="next" :size="28" />
            </button>
          </template>
        </view>
      </view>
      <view class="info-group">
        <text class="info-group-title">账号验证</text>
        <view class="card info-card"><PhoneBindingPanel ref="phone" manage manage-layout="row" /></view>
      </view>
    </view>
    <view v-if="profile && avatarPickerOpen" class="info-avatar-backdrop" @tap="info.closeAvatarPicker">
      <view class="info-avatar-panel" role="dialog" aria-modal="true" aria-label="更换头像" @tap.stop>
        <text class="title info-inset">更换头像</text>
        <text class="info-hint info-inset">选择只更新草稿，保存头像昵称后才更新资料。</text>
        <button class="info-action" open-type="chooseAvatar" :disabled="!canEdit" @chooseavatar="choose">上传自己的头像</button>
        <text class="info-field-label">选择系统头像</text>
        <text v-if="operation === 'avatar-catalog'" class="info-hint info-inset" role="status">正在加载系统头像…</text>
        <text v-if="operation === 'uploading'" class="info-hint info-inset" role="status">头像正在上传，请稍候…</text>
        <text v-if="error" class="error info-message" role="alert">{{ error }}</text>
        <text v-if="avatarPickerError" class="error info-message" role="alert">{{ avatarPickerError }}</text>
        <button v-if="avatarPickerError" class="info-recovery" :disabled="busy" @tap="info.openAvatarPicker">重新加载系统头像</button>
        <scroll-view v-if="defaultAvatars.length" scroll-y class="avatar-picker-scroll">
          <view class="avatar-picker-grid" role="group" aria-label="系统头像选择">
            <button v-for="(item, index) in defaultAvatars" :key="item.id" class="avatar-picker-option" :class="{ 'avatar-picker-selected': selectedDefaultAvatar === item.id }" :disabled="!canEdit" :aria-label="`系统头像 ${index + 1}`" :aria-pressed="selectedDefaultAvatar === item.id" @tap="info.chooseDefaultAvatar(item.id)">
              <Avatar :source="item.url" :size="84" />
              <text>{{ selectedDefaultAvatar === item.id ? '✓ 已选' : `头像 ${index + 1}` }}</text>
            </button>
          </view>
        </scroll-view>
        <button class="info-recovery" @tap="info.closeAvatarPicker">关闭头像选择</button>
      </view>
    </view>
  </view>
</template>
<style scoped>
.user-info-page { padding: 32rpx; padding-bottom: calc(32rpx + env(safe-area-inset-bottom)); }
.info-content { display: flex; flex-direction: column; gap: 24rpx; min-width: 0; }
.info-intro, .info-hint { color: #6b7280; font-size: 24rpx; line-height: 1.8; }
.info-group { min-width: 0; }
.info-group-title { display: block; margin: 0 4rpx 12rpx; color: #596980; font-size: 26rpx; }
.info-card { display: flex; flex-direction: column; gap: 12rpx; margin: 0; padding: 28rpx; min-width: 0; }
.info-inset { display: block; padding: 0 24rpx; }
.info-field-label { display: block; margin: 0; padding: 0 24rpx; font-size: 28rpx; }
.input.info-input { margin: 0; padding-left: 24rpx; padding-right: 24rpx; }
.user-info-page .info-action, .user-info-page .info-primary, .user-info-page .info-recovery { display: flex; align-items: center; justify-content: space-between; align-self: stretch; width: 100%; min-width: 0; min-height: 44px; box-sizing: border-box; margin: 0; padding: 20rpx 24rpx; gap: 24rpx; text-align: left; white-space: normal; overflow-wrap: anywhere; line-height: 1.6; font-size: 28rpx; }
.user-info-page .info-action { border: 0; background: transparent; }
.user-info-page .info-recovery { color: var(--primary); border-color: #dbe5f4; background: #f6f9ff; }
.info-action-copy { display: flex; flex: 1; flex-direction: column; gap: 4rpx; min-width: 0; }
.info-action-title { font-weight: 500; }
.info-avatar-preview { display: flex; align-items: center; gap: 16rpx; flex-shrink: 0; }
.info-divider { height: 1rpx; background: #eef1f5; margin: 12rpx 0; }
.info-school { display: flex; flex-direction: column; gap: 8rpx; overflow-wrap: anywhere; }
.info-message { display: block; padding: 20rpx 24rpx; border-radius: 12rpx; background: #fff6e8; font-size: 26rpx; line-height: 1.8; overflow-wrap: anywhere; }
.info-recovery-area { display: flex; flex-direction: column; gap: 12rpx; }
.info-avatar-backdrop { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: flex-end; background: rgba(0, 0, 0, .45); }
.info-avatar-panel { display: flex; flex-direction: column; gap: 16rpx; box-sizing: border-box; width: 100%; max-height: 90vh; overflow-y: auto; background: #fff; border-radius: 28rpx 28rpx 0 0; padding: 28rpx 28rpx calc(28rpx + env(safe-area-inset-bottom)); }
.avatar-picker-scroll { height: 42vh; flex-shrink: 0; }
.avatar-picker-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16rpx; padding: 4rpx; }
.info-avatar-panel .avatar-picker-option { display: flex; width: 100%; min-width: 0; min-height: 44px; margin: 0; flex-direction: column; align-items: center; gap: 8rpx; padding: 12rpx 4rpx; border: 2rpx solid transparent; border-radius: 16rpx; font-size: 14px; line-height: 20px; }
.info-avatar-panel .avatar-picker-option.avatar-picker-selected { border-color: var(--primary); background: #edf3ff; }
</style>
