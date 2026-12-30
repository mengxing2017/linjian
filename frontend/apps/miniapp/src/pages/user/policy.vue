<script setup lang="ts">
import { ref, watch } from 'vue'
import { onLoad, onShow, onHide, onUnload } from '@dcloudio/uni-app'
import { legalDocuments, legalTitles, type LegalDocumentKind } from '../../features/legal-documents/api'
import { createPolicyPage } from './features/legal-documents/policy-page'
import { credentials } from '../../app/credentials'
import { redirectToLogin } from '../../app/auth-navigation'
import { restoreSession, session } from '../../features/identity/session'
import { identityApi } from '../../features/identity/api'
import { form } from './features/identity/onboarding-form'
import { formatBusinessDateTime } from './features/shared/business-date'
const kind = ref<LegalDocumentKind>()
const page = createPolicyPage({
  read: legalDocuments.read,
  login: redirectToLogin,
  authorize: async () => {
    const revision = credentials.revision
    if (credentials.token) {
      await restoreSession(true)
      if (revision !== credentials.revision || !session.user?.bound_school_id) return
      return {
        expiresAt: Date.parse(credentials.bundle?.access_expires_at ?? ''),
        current: () => revision === credentials.revision && !!credentials.token,
      }
    }
    const progress = form.progress.value
    if (!progress?.ticket || Date.parse(progress.expires_at) <= Date.now()) return
    const value = await identityApi.onboarding('status', { ticket: progress.ticket }).catch(failure => {
      if (failure && typeof failure === 'object' && 'status' in failure && failure.status === 401) return undefined
      throw failure
    })
    if (!value) return
    if (value.state === 'ready' || !value.first_login) return
    return {
      expiresAt: Date.parse(value.expires_at),
      current: () => revision === credentials.revision && form.progress.value?.ticket === progress.ticket,
    }
  },
})
const { document, error, busy } = page
onLoad((query) => {
  const requestedKind: unknown = query?.kind
  if (requestedKind !== 'user_agreement' && requestedKind !== 'privacy_policy') return
  kind.value = requestedKind
  page.setKind(requestedKind)
  uni.setNavigationBarTitle({ title: legalTitles[requestedKind] })
})
onShow(() => { void page.show() })
onHide(page.hide)
const stopCredentials = credentials.subscribe(() => { void page.refresh() })
const stopOnboarding = watch(() => form.progress.value?.ticket, () => { void page.refresh() }, { flush: 'sync' })
onUnload(() => { stopCredentials(); stopOnboarding(); page.dispose() })
</script>

<template>
  <view class="policy-page">
    <view v-if="!kind" class="policy-card policy-status" role="status">
      <text class="policy-status-title">该内容暂不可用</text>
      <text class="policy-status-message">请返回上一页，从有效入口打开。</text>
    </view>
    <view v-else-if="busy" class="policy-card policy-status" role="status">
      <text class="policy-status-title">正在加载正文</text>
      <view class="policy-skeleton" aria-hidden="true">
        <view v-for="line in 3" :key="line" class="policy-skeleton-line" />
      </view>
    </view>
    <view v-else-if="error" class="policy-card policy-status">
      <text class="policy-status-title" role="alert">正文加载失败</text>
      <text class="policy-status-message">请检查网络后重新加载。</text>
      <button class="primary lj-button--block policy-retry" @tap="page.refresh">重新加载</button>
    </view>
    <view v-else-if="document" class="policy-card">
      <text class="policy-updated">更新于 {{ formatBusinessDateTime(document.updated_at) }}（北京时间）</text>
      <text class="policy-body" selectable>{{ document.content }}</text>
      <view class="policy-end">正文结束</view>
    </view>
  </view>
</template>

<style scoped>
.policy-page { padding: 16px 16px calc(24px + env(safe-area-inset-bottom, 0px)); color: #192538; }
.policy-card { min-width: 0; border: 1px solid #e0e6ef; border-radius: 16px; background: #fff; }
.policy-updated { display: block; padding: 16px 18px; border-bottom: 1px solid #eff2f6; color: #58677e; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.policy-body { display: block; padding: 16px 18px 0; color: #344358; font-size: 15px; line-height: 1.8; white-space: pre-wrap; overflow-wrap: anywhere; }
.policy-end { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 20px 18px; color: #58677e; font-size: 12px; line-height: 1.5; }
.policy-end::before, .policy-end::after { content: ''; width: 24px; border-top: 1px solid #cbd5e3; }
.policy-status { padding: 24px 18px; text-align: center; }
.policy-status-title { display: block; font-size: 17px; font-weight: 700; line-height: 1.5; }
.policy-status-message { display: block; margin-top: 8px; color: #58677e; font-size: 14px; line-height: 1.65; }
.policy-skeleton { display: flex; flex-direction: column; gap: 11px; margin-top: 18px; }
.policy-skeleton-line { height: 9px; border-radius: 4px; background: #e8edf5; }
.policy-skeleton-line:last-child { width: 60%; }
button.policy-retry { min-height: 44px; margin-top: 18px; border-color: #2459bc; border-radius: 10px; background: #2459bc; font-size: 14px; font-weight: 650; }
</style>
