<script setup lang="ts">
import { onUnmounted, shallowRef } from 'vue'
import CustomerContacts from '../operations/CustomerContacts.vue'
import LegalLinks from '../legal-documents/LegalLinks.vue'
import MenuItem from '../../shared/MenuItem.vue'
import AppIcon from '../../shared/AppIcon.vue'
import Avatar from '../miniapp-users/Avatar.vue'
import { miniappUserApi, type MiniappUser } from '../miniapp-users/api'
import { session, restoreSession, logout } from '../identity/session'
import { schoolContext, loadSchool, scopeKey, onScopeChange } from '../school-context/context'
import { credentials } from '../../app/credentials'
import { redirectToLogin } from '../../app/auth-navigation'
import { usePage, navigate, confirm, handlePageError } from '../../shared/use-page'
import PageStatus from '../../shared/PageStatus.vue'
import { createContactsPage } from './use-contacts-page'
const contacts = shallowRef<InstanceType<typeof CustomerContacts>>()
const policies = shallowRef<InstanceType<typeof LegalLinks>>()
const profile = shallowRef<MiniappUser>()
const page = createContactsPage({
  contacts: () => contacts.value,
  restore: restoreSession,
  loggedIn: () => !!session.user,
  loadSchool,
  school: () => schoolContext.id,
  revision: () => credentials.revision,
  key: scopeKey,
  profile: async current => {
    const value = await miniappUserApi.profile()
    if (current()) profile.value = value
  },
  failure: handlePageError,
})
const { busy, error } = page
const { busy: signingOut, error: signoutError, run } = usePage()
const stop = onScopeChange(() => { profile.value = undefined; page.resetProfile() })
onUnmounted(() => { stop(); page.dispose() })
function signout() {
  void run(async () => {
    if (!(await confirm('确认退出登录？'))) return
    const operation = logout()
    const revision = credentials.revision
    try {
      await operation
    } catch {
      uni.showToast({ title: '本机已退出，服务端注销未确认', icon: 'none' })
    }
    if (revision === credentials.revision && !credentials.token) await redirectToLogin()
  })
}
defineExpose({
  show: () => { void policies.value?.show(); return page.show() },
  hide: () => { page.hide(); policies.value?.hide() },
})
</script>
<template>
  <view class="page compact-page profile-page">
    <view class="card">
      <view class="profile-summary">
        <Avatar :source="profile?.avatar_url" />
        <view class="profile-copy">
          <view class="profile-name-row">
          <text class="heading">
            {{ profile?.nickname || session.user?.display_name || '校园成员' }}
          </text>
          <button v-if="session.user?.bound_school_id" class="school-change-button lj-button--plain" aria-label="申请更换学校" hover-class="school-change-pressed" @tap="navigate('/pages/user/schoolChange')">
            <AppIcon name="school-change" :size="36" />
          </button>
          </view>
          <text class="muted">
            {{ schoolContext.school?.name || (session.user?.bound_school_id ? '学校资料加载中…' : '尚未绑定学校') }}
          </text>
        </view>
      </view>
      <button v-if="!session.user" class="primary lj-button--plain" @tap="navigate('/pages/user/login')">
        微信登录
      </button>
    </view>
    <view v-if="session.user" class="card menu profile-menu">
      <text class="content-title">我的内容</text>
      <MenuItem title="我的发布" icon="posts" @activate="navigate('/pages/index/search?view=mine')" />
      <MenuItem title="我的收藏" icon="collection" @activate="navigate('/pages/index/search?view=collect')" />
      <MenuItem title="不喜欢的内容" icon="dislike" @activate="navigate('/pages/user/contentPreferences')" />
      <MenuItem title="关注的人" icon="attention" @activate="navigate('/pages/user/attentions')" />
    </view>
    <CustomerContacts ref="contacts" @retry-prepare="page.retryPrepare" />
    <PageStatus :busy="busy" :error="error" @retry="page.reloadProfile" />
    <text v-if="signoutError" class="error">{{ signoutError }}</text>
    <view v-if="session.user" class="card menu profile-menu">
      <MenuItem title="个人信息" icon="person" @activate="navigate('/pages/user/userInfo')" />
      <MenuItem title="账号与安全" icon="privacy" @activate="navigate('/pages/user/accountSecurity')" />
      <MenuItem title="我的学校" icon="school" @activate="navigate('/pages/plugin/index')" />
      <MenuItem title="投诉反馈" icon="posts" @activate="navigate('/pages/user/feedback')" />
      <LegalLinks ref="policies" inline />
      <MenuItem title="退出登录" :arrow="false" danger centered :disabled="signingOut" @activate="signout" />
    </view>
  </view>
</template>
<style scoped>
.content-title { font-weight: 600; font-size: 28rpx; }
.profile-summary { display: flex; align-items: center; gap: 20rpx; }
.profile-copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.profile-name-row { display: flex; align-items: center; gap: 12rpx; }
.school-change-button { display: flex; align-items: center; justify-content: center; flex-shrink: 0; min-width: 44px; min-height: 44px; padding: 0; margin: 0; border: 0; background: transparent; }
.school-change-button::after { border: 0; }
.school-change-pressed { background: #f3f4f6; }
.profile-name-row .heading { flex: 1; min-width: 0; }
.profile-copy .heading { font-size: 32rpx; margin: 0; }
.profile-copy .muted { margin: 4rpx 0 0; line-height: 1.5; }
.profile-menu :deep(.menu-item) { min-height: 44px; padding: 8rpx 4rpx; gap: 16rpx; border: 0; background: transparent; box-shadow: none; }
.profile-menu :deep(.menu-item-icon) { width: 52rpx; height: 52rpx; border-radius: 14rpx; }
</style>
