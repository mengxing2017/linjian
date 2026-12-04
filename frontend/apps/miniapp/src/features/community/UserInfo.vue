<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { restoreSession, refreshUser, session } from '../identity/session'
import { miniappUserApi } from '../miniapp-users/api'
import { uploadAvatar } from '../miniapp-users/avatar-files'
import Avatar from '../miniapp-users/Avatar.vue'
import PhoneBindingPanel from '../miniapp-users/PhoneBindingPanel.vue'
import { confirm, handlePageError, navigate } from '../../shared/use-page'
import AppIcon from '../../shared/AppIcon.vue'
import PageStatus from '../../shared/PageStatus.vue'
import { onScopeChange, scopeKey } from '../school-context/context'
import { createUserInfo } from './use-user-info'
import { invalidatePostLists } from './post-invalidations'
import { clearAuthorAvatars } from './author-avatar-files'
const phone = ref<InstanceType<typeof PhoneBindingPanel>>()

const info = createUserInfo({
  api: miniappUserApi,
  saved: () => { clearAuthorAvatars(); invalidatePostLists() },
  restore: async () => { await restoreSession(); return !!session.user },
  refreshUser,
  upload: uploadAvatar,
  key: scopeKey,
  failure: handlePageError,
  confirm,
  notify: (title) => uni.showToast({ title }),
})
const { profile, name, avatar, defaultAvatars, avatarPickerOpen, avatarPickerError, selectedDefaultAvatar, canEdit, uploadResult, busy, error, conflict, refreshWarning, writeUncertain, length, canSave } = info
const stop = onScopeChange(() => { info.reset() })
onUnmounted(() => { stop(); info.dispose() })
function choose(event: { detail: { avatarUrl?: string } }) {
  void info.choose(event.detail.avatarUrl ?? '')
}
defineExpose({ show: info.show, hide: () => { info.hide(); phone.value?.close() }, refresh: info.reload })
</script>
<template>
  <view class="page">
    <text class="heading">个人信息</text>
    <PageStatus v-if="!profile" :busy="busy" :error="error" @retry="info.show" />
    <view v-if="profile" class="card lj-control-stack">
      <Avatar :source="avatar" />
      <button :disabled="!canEdit" @tap="info.openAvatarPicker">选择系统头像</button>
      <button open-type="chooseAvatar" :disabled="!canEdit" @chooseavatar="choose">上传头像</button>
      <text class="muted">可选择系统头像或自己的图片，点击保存后生效。</text>
      <view v-if="avatarPickerOpen" class="avatar-picker" role="group" aria-label="系统头像选择">
        <text class="title">选择系统头像</text>
        <text v-if="busy" class="muted">正在加载系统头像…</text>
        <text v-if="avatarPickerError" class="error">{{ avatarPickerError }}</text>
        <button v-if="avatarPickerError" :disabled="busy" @tap="info.openAvatarPicker">重新加载系统头像</button>
        <scroll-view v-if="defaultAvatars.length" scroll-y class="avatar-picker-scroll">
          <view class="avatar-picker-grid">
            <button v-for="(item, index) in defaultAvatars" :key="item.id" class="avatar-picker-option" :class="{ 'avatar-picker-selected': selectedDefaultAvatar === item.id }" :disabled="!canEdit" :aria-label="`系统头像 ${index + 1}`" :aria-pressed="selectedDefaultAvatar === item.id" @tap="info.chooseDefaultAvatar(item.id)">
              <Avatar :source="item.url" />
              <text>{{ selectedDefaultAvatar === item.id ? '✓ 已选' : `头像 ${index + 1}` }}</text>
            </button>
          </view>
        </scroll-view>
        <button @tap="info.closeAvatarPicker">取消选择</button>
      </view>
      <text v-if="uploadResult">{{ uploadResult }}</text>
      <text>昵称</text>
      <view class="input lj-field"><input class="lj-field__input" placeholder-class="lj-placeholder" v-model="name" type="nickname" :maxlength="-1" :disabled="!canEdit" placeholder="昵称" /></view>
      <text class="muted">{{ length }}/100 个字符，昵称允许重名。</text>
      <text v-if="error" class="error">{{ error }}</text>
      <button v-if="conflict || writeUncertain" :disabled="busy" @tap="info.reload">重新读取资料</button>
      <button class="primary lj-button--block" :disabled="!canSave" @tap="info.save">保存头像昵称</button>
      <text v-if="refreshWarning" class="error">{{ refreshWarning }}</text>
      <button v-if="refreshWarning" :disabled="busy" @tap="info.retryRefresh">重试刷新显示信息</button>
      <PhoneBindingPanel ref="phone" manage />
      <view class="profile-details">
        <view class="profile-detail-row">
          <text class="profile-detail-label">所属学校：</text>
          <view class="profile-detail-value profile-school">
            <text>{{ profile.school_name || (session.user?.bound_school_id ? '学校名称暂不可用' : '未绑定学校') }}</text>
            <view v-if="session.user?.bound_school_id" class="school-change">
              <button class="school-change-button lj-button--plain" aria-label="申请更换学校" hover-class="school-change-pressed" @tap="navigate('/pages/user/schoolChange')">
                <text class="school-change-label">申请更换学校</text>
                <AppIcon name="next" :size="28" />
              </button>
              <text class="school-change-hint">审核通过后更新学校归属</text>
            </view>
          </view>
        </view>
        <view class="profile-detail-row">
          <text class="profile-detail-label">发帖数：</text>
          <text class="profile-detail-value">{{ profile.post_count }}</text>
        </view>
      </view>
    </view>
  </view>
</template>
<style scoped>
.avatar-picker { display: flex; flex-direction: column; gap: 20rpx; }
.avatar-picker-scroll { height: 540rpx; }
.avatar-picker-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16rpx; padding: 4rpx; }
.avatar-picker-option { display: flex; flex-direction: column; align-items: center; gap: 8rpx; padding: 12rpx 4rpx; border: 2rpx solid transparent; border-radius: 16rpx; font-size: 14px; line-height: 20px; }
.avatar-picker-selected { border-color: #48a9a6; background: #e7f5f2; }

.profile-details { display: flex; flex-direction: column; gap: 16rpx; margin-top: 24rpx; }
.profile-detail-row { display: flex; align-items: flex-start; gap: 12rpx; min-width: 0; }
.profile-detail-label { flex-shrink: 0; }
.profile-detail-value { flex: 1; min-width: 0; white-space: normal; overflow-wrap: anywhere; word-break: break-all; }
.profile-school { display: flex; flex-direction: column; gap: 8rpx; }
.school-change { display: flex; flex-direction: column; align-items: flex-start; gap: 4rpx; min-width: 0; }
button.school-change-button { display: flex; align-items: center; gap: 8rpx; min-width: 44px; min-height: 44px; max-width: 100%; box-sizing: border-box; margin: 0; padding: 0; color: var(--primary); font-size: 26rpx; line-height: 1.5; text-align: left; white-space: normal; }
.school-change-label { min-width: 0; overflow-wrap: anywhere; }
.school-change-hint { color: #6b7280; font-size: 24rpx; line-height: 1.5; }
button.school-change-pressed { background: rgba(53, 111, 229, .06); }
</style>
