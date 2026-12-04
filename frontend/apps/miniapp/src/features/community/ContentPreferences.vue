<script setup lang="ts">
import { onUnmounted, ref, shallowRef } from 'vue'
import { communityApi, type ContentPreference } from './api'
import { session } from '../identity/session'
import { requireSchool, schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { handlePageError } from '../../shared/use-page'
import { formatContentDate } from '../../shared/content-date'
import PageStatus from '../../shared/PageStatus.vue'
import { preferenceChanged, setPreference } from './content-preferences'
const kind = ref<'post' | 'comment'>('post')
const items = shallowRef<ContentPreference[]>([])
const loading = ref(false), error = ref(''), page = ref(1), more = ref(false)
const pending = ref<string[]>([])
let epoch = 0, visible = false
const key = () => `${scopeKey()}:${session.user?.id ?? ''}`
const stop = onScopeChange(() => { epoch++; items.value = []; loading.value = false; pending.value = []; error.value = ''; page.value = 1; more.value = false })
async function load(next = 1) {
  const turn = ++epoch, scope = key(), school = schoolContext.id, type = kind.value
  loading.value = true; error.value = ''
  try {
    if (!await requireSchool() || turn !== epoch || scope !== key() || !visible) return
    const result = await communityApi.contentPreferences(schoolContext.id, type, next)
    if (turn !== epoch || scope !== key() || school !== schoolContext.id || !visible) return
    items.value = next === 1 ? result.items : [...items.value, ...result.items.filter(item => !items.value.some(existing => existing.id === item.id))]
    page.value = next; more.value = !!result.page?.has_more
  } catch (cause) { if (turn === epoch && scope === key()) error.value = handlePageError(cause) }
  finally { if (turn === epoch) loading.value = false }
}
async function restore(item: ContentPreference) {
  if (!visible || loading.value || pending.value.includes(item.id)) return
  const scope = key(), school = schoolContext.id
  pending.value = [...pending.value, item.id]; error.value = ''
  try {
    await setPreference(communityApi, school, item.target_type, item.target_id, false)
    if (scope !== key()) return
    preferenceChanged(scope, school, item.target_type, item.target_id, false)
    items.value = items.value.filter(candidate => candidate.id !== item.id)
    if (visible) { uni.showToast({ title: '已取消不喜欢', icon: 'none' }); await load() }
  } catch (cause) { if (scope === key() && visible) error.value = handlePageError(cause) }
  finally { if (scope === key()) pending.value = pending.value.filter(id => id !== item.id) }
}
function select(type: 'post' | 'comment') {
  if (kind.value === type) return
  kind.value = type; items.value = []; page.value = 1; more.value = false
  void load()
}
onUnmounted(() => { visible = false; epoch++; stop() })
defineExpose({ show: () => { visible = true; return load() }, hide: () => { visible = false; epoch++; loading.value = false }, refresh: () => load(), loadMore: () => more.value && !loading.value ? load(page.value + 1) : Promise.resolve() })
</script>
<template>
  <view class="page compact-page preferences-page">
    <view class="preference-tabs" role="tablist" aria-label="不喜欢的内容分类">
      <button role="tab" :aria-selected="kind === 'post'" :class="{ selected: kind === 'post' }" @tap="select('post')">帖子</button>
      <button role="tab" :aria-selected="kind === 'comment'" :class="{ selected: kind === 'comment' }" @tap="select('comment')">评论</button>
    </view>
    <text class="muted">这些内容仅对你隐藏，取消后可重新查看仍然可用的内容。</text>
    <view v-for="item in items" :key="item.id" class="card preference-row">
      <view><text>{{ item.available === false ? '内容已不可用' : kind === 'post' ? '已屏蔽的帖子' : '已屏蔽的评论' }}</text><text class="preference-date">{{ formatContentDate(item.created_at) }}</text></view>
      <button :disabled="loading || pending.includes(item.id)" class="restore-button" @tap="restore(item)">取消不喜欢</button>
    </view>
    <PageStatus :busy="loading" :error="error" :empty="!loading && !error && !items.length" @retry="load()" />
    <button v-if="more" :disabled="loading" class="restore-button" @tap="load(page + 1)">加载更多</button>
  </view>
</template>
<style scoped>
.preference-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16rpx; }
.restore-button { min-width: 44px; min-height: 44px; margin: 0; padding: 0 16rpx; background: transparent; border: 0; font-size: 14px; line-height: 20px; color: #737780; }
.preference-tabs button::after, .restore-button::after { border: 0; }
.preference-tabs .selected { color: var(--primary); font-weight: 600; }
.preference-row { display: flex; align-items: center; justify-content: space-between; gap: 16rpx; }
.preference-date { display: block; margin-top: 8rpx; font-size: 24rpx; color: #8b8e97; }
.preference-tabs button { min-height: var(--linjian-button-height); margin: 0; padding: 0 10px; font-size: 14px; line-height: 20px; }
</style>
