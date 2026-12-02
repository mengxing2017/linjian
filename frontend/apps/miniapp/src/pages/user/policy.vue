<script setup lang="ts">
import { ref, watch } from 'vue'
import { onLoad, onShow, onHide, onUnload } from '@dcloudio/uni-app'
import { legalDocuments, legalTitles, type LegalDocumentKind } from '../../features/legal-documents/api'
import { createPolicyPage } from '../../features/legal-documents/policy-page'
import { credentials } from '../../app/credentials'
import { redirectToLogin } from '../../app/auth-navigation'
import { restoreSession, session } from '../../features/identity/session'
import { identityApi } from '../../features/identity/api'
import { form } from '../../features/identity/onboarding-form'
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
  if (query?.kind !== 'user_agreement' && query?.kind !== 'privacy_policy') { error.value = '该内容暂未提供'; return }
  kind.value = query.kind
  page.setKind(kind.value)
  uni.setNavigationBarTitle({ title: legalTitles[kind.value!] })
})
onShow(() => { void page.show() })
onHide(page.hide)
const stopCredentials = credentials.subscribe(() => { void page.refresh() })
const stopOnboarding = watch(() => form.progress.value?.ticket, () => { void page.refresh() }, { flush: 'sync' })
onUnload(() => { stopCredentials(); stopOnboarding(); page.dispose() })
function back() { uni.navigateBack() }
</script>
<template>
  <view class="page">
    <text class="heading">{{ kind ? legalTitles[kind] : '协议与政策' }}</text>
    <text v-if="busy" class="muted">正在加载…</text>
    <view v-if="error" class="card"><text class="error">该内容暂未提供或读取失败：{{ error }}</text><button v-if="kind" @tap="page.refresh">重试</button></view>
    <view v-if="document" class="card"><text class="muted">版本 {{ document.revision }} · {{ new Date(document.updated_at).toLocaleString() }}</text><text class="body" selectable>{{ document.content }}</text></view>
    <button @tap="back">返回</button>
  </view>
</template>
