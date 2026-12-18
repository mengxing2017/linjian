<script setup lang="ts">
import { onUnmounted, shallowRef } from 'vue'
import CustomerContacts from '../operations/CustomerContacts.vue'
import LegalLinks from '../legal-documents/LegalLinks.vue'
import MenuItem from '../../shared/MenuItem.vue'
import Avatar from '../miniapp-users/Avatar.vue'
import { openUserHome } from './user-home-navigation'
import { cachedProfileDisplay, readProfileDisplay } from '../miniapp-users/profile-display'
import { session, restoreSession, logout } from '../identity/session'
import { schoolContext, loadSchool, scopeKey, onScopeChange } from '../school-context/context'
import { credentials } from '../../app/credentials'
import { redirectToLogin } from '../../app/auth-navigation'
import { usePage, navigate, confirm, handlePageError } from '../../shared/use-page'
import PageStatus from '../../shared/PageStatus.vue'
import { createContactsPage } from './use-contacts-page'
const contacts = shallowRef<InstanceType<typeof CustomerContacts>>()
const policies = shallowRef<InstanceType<typeof LegalLinks>>()
const profile = shallowRef<ReturnType<typeof cachedProfileDisplay>>()
const page = createContactsPage({
  contacts: () => contacts.value,
  restore: restoreSession,
  loggedIn: () => !!session.user,
  loadSchool,
  school: () => schoolContext.id,
  revision: () => credentials.revision,
  key: scopeKey,
  profile: async current => {
    if (current()) profile.value = cachedProfileDisplay()
    try {
      const value = await readProfileDisplay()
      if (current()) profile.value = value
    } catch (cause) {
      if (current()) profile.value = cachedProfileDisplay()
      throw cause
    }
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
        <button class="profile-home-button lj-button--plain" :disabled="!session.user" aria-label="进入我的个人主页" @tap="openUserHome(session.user?.id)"><Avatar :source="profile?.avatar_url" :user="session.user?.id" /></button>
        <view class="profile-copy">
          <button class="heading profile-home-button lj-button--plain" :disabled="!session.user" @tap="openUserHome(session.user?.id)">
            {{ profile?.nickname || session.user?.display_name || '校园成员' }}
          </button>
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
      <MenuItem title="关注的人" icon="attention" @activate="navigate('/pages/user/attentions')" />
    </view>
    <CustomerContacts ref="contacts" @retry-prepare="page.retryPrepare" />
    <PageStatus :busy="busy" :error="error" @retry="page.reloadProfile" />
    <text v-if="signoutError" class="error">{{ signoutError }}</text>
    <view v-if="session.user" class="card menu profile-menu">
      <MenuItem title="个人信息" icon="person" @activate="navigate('/pages/user/userInfo')" />
      <MenuItem title="账号与安全" icon="privacy" @activate="navigate('/pages/user/accountSecurity')" />
      <MenuItem title="认证中心" icon="application" @activate="navigate('/pages/user/verification')" />
      <MenuItem title="我的学校" icon="school" @activate="navigate('/pages/plugin/index')" />
      <MenuItem title="意见反馈" icon="posts" @activate="navigate('/pages/user/feedback')" />
      <LegalLinks ref="policies" inline />
      <MenuItem title="退出登录" :arrow="false" danger centered :disabled="signingOut" @activate="signout" />
    </view>
  </view>
</template>
<style scoped>
.profile-home-button { min-width: 44px; min-height: 44px; display: flex; align-items: center; text-align: left; padding: 0; margin: 0; background: transparent; border: 0; color: inherit; }
.profile-home-button::after { border: 0; }
.content-title { font-weight: 600; font-size: 28rpx; }
.profile-summary { display: flex; align-items: center; gap: 20rpx; }
.profile-summary > .profile-home-button { flex-shrink: 0; }
.profile-copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.profile-copy .heading { width: 100%; justify-content: flex-start; font-size: 32rpx; margin: 0; }
.profile-copy .muted { margin: 4rpx 0 0; line-height: 1.5; }
.profile-menu :deep(.menu-item) { min-height: 44px; padding: 8rpx 4rpx; gap: 16rpx; border: 0; background: transparent; box-shadow: none; }
.profile-menu :deep(.menu-item-icon) { width: 52rpx; height: 52rpx; border-radius: 14rpx; }
</style>
