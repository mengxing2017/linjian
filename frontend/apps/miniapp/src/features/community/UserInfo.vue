<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { restoreSession, refreshUser, session } from '../identity/session'
import { miniappUserApi } from '../miniapp-users/api'
import { uploadAvatar } from '../miniapp-users/avatar-files'
import Avatar from '../miniapp-users/Avatar.vue'
import PhoneBindingPanel from '../miniapp-users/PhoneBindingPanel.vue'
import { confirm, handlePageError } from '../../shared/use-page'
import PageStatus from '../../shared/PageStatus.vue'
import { onScopeChange, scopeKey } from '../school-context/context'
import { createUserInfo } from './use-user-info'
const phone = ref<InstanceType<typeof PhoneBindingPanel>>()

const info = createUserInfo({
  api: miniappUserApi,
  restore: async () => { await restoreSession(); return !!session.user },
  refreshUser,
  upload: uploadAvatar,
  key: scopeKey,
  failure: handlePageError,
  confirm,
  notify: (title) => uni.showToast({ title }),
})
const { profile, name, avatar, uploadResult, busy, error, conflict, refreshWarning, writeUncertain, length, canSave } = info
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
    <view v-if="profile" class="card">
      <Avatar :source="avatar" />
      <button open-type="chooseAvatar" :disabled="busy" @chooseavatar="choose">上传头像</button>
      <text class="muted">可选择自己的图片，上传后点击保存生效。</text>
      <text v-if="uploadResult">{{ uploadResult }}</text>
      <text>昵称</text>
      <input v-model="name" type="nickname" :maxlength="-1" :disabled="busy" class="input" placeholder="昵称" />
      <text class="muted">{{ length }}/100 个字符，昵称允许重名。</text>
      <text v-if="error" class="error">{{ error }}</text>
      <button v-if="conflict || writeUncertain" :disabled="busy" @tap="info.reload">重新读取资料</button>
      <button class="primary" :disabled="!canSave" @tap="info.save">保存头像昵称</button>
      <text v-if="refreshWarning" class="error">{{ refreshWarning }}</text>
      <button v-if="refreshWarning" :disabled="busy" @tap="info.retryRefresh">重试刷新显示信息</button>
      <PhoneBindingPanel ref="phone" manage />
      <view class="profile-details">
        <view class="profile-detail-row">
          <text class="profile-detail-label">所属学校：</text>
          <text class="profile-detail-value">{{ profile.school_name || '未绑定学校' }}</text>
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
.profile-details { display: flex; flex-direction: column; gap: 16rpx; margin-top: 24rpx; }
.profile-detail-row { display: flex; align-items: flex-start; gap: 12rpx; min-width: 0; }
.profile-detail-label { flex-shrink: 0; }
.profile-detail-value { flex: 1; min-width: 0; white-space: normal; overflow-wrap: anywhere; word-break: break-all; }
</style>
