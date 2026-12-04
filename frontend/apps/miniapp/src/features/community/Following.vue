<script setup lang="ts">
import { ref, shallowRef, onUnmounted } from 'vue'
import { communityApi, type Follow } from './api'
import { schoolContext, requireSchool, scopeKey } from '../school-context/context'
import { usePage, confirm, navigate } from '../../shared/use-page'
import PageStatus from '../../shared/PageStatus.vue'
import { session } from '../identity/session'
import { invalidateFollow } from './post-invalidations'
const rows = shallowRef<Follow[]>([])
const search = ref(''), appliedSearch = ref('')
const loaded = ref(false)
let visible = true, generation = 0
let pending: Promise<void> | undefined
const { busy, error, run } = usePage(() => {
  rows.value = []
  search.value = ''
  appliedSearch.value = ''
  loaded.value = false
})
function track(operation: Promise<void>) {
  pending = operation
  void operation.finally(() => { if (pending === operation) pending = undefined }).catch(() => {})
  return operation
}
async function load() {
  visible = true
  const previous = generation
  await pending
  if (!visible || previous !== generation || busy.value) return
  const turn = ++generation
  const query = search.value.trim()
  loaded.value = false
  rows.value = []
  return track(run(async current => {
    if (!(await requireSchool())) return
    const key = scopeKey(), account = session.user?.id,
      result = await communityApi.follows(schoolContext.id, query)
    if (current() && visible && turn === generation && key === scopeKey() && account === session.user?.id) {
      rows.value = result
      appliedSearch.value = query
      loaded.value = true
    }
  }))
}
function editSearch(event: unknown) { search.value = (event as { detail: { value: string } }).detail.value }
function submitSearch() { if (visible && !busy.value) void load() }
function clearSearch() {
  if (!visible || busy.value) return
  search.value = ''
  void load()
}
function remove(item: Follow) {
  void track(run(async (current) => {
    const key = scopeKey(), school = schoolContext.id, account = session.user?.id, turn = generation
    const sameScope = () => key === scopeKey() && account === session.user?.id
    if (!(await confirm(`取消关注 ${item.display_name}？`))) return
    if (!current() || !visible || turn !== generation || !sameScope()) return
    await communityApi.follow(school, item.id, false)
    if (!sameScope()) return
    invalidateFollow(`${key}:${account ?? ''}`, school)
    if (current() && visible && turn === generation) rows.value = rows.value.filter((v) => v.id !== item.id)
  }))
}
function hide() { visible = false; generation++ }
onUnmounted(hide)
defineExpose({ show: load, hide })
</script>
<template>
  <view class="page">
    <text class="heading">关注的人</text>
    <text class="muted">管理在本校关注的作者</text>
    <button size="mini" @tap="navigate('/pages/index/hot')">查看关注内容</button>
    <view class="row search-controls following-search">
      <view class="input grow lj-field"><input class="lj-field__input" placeholder-class="lj-placeholder" :value="search" :disabled="busy" placeholder="搜索关注的人" :maxlength="100" confirm-type="search" @input="editSearch" @confirm="submitSearch" /></view>
      <button size="mini" :disabled="busy" @tap="submitSearch">搜索</button>
      <button v-if="search || appliedSearch" size="mini" :disabled="busy" @tap="clearSearch">清空</button>
    </view>
    <view v-for="item in rows" :key="item.id" class="card row spread">
      <text>{{ item.display_name }}</text>
      <button size="mini" :disabled="busy" @tap="remove(item)">取消关注</button>
    </view>
    <PageStatus :busy="busy" :error="error" @retry="load" />
    <view v-if="loaded && !busy && !error && !rows.length" class="status">
      <text>{{ appliedSearch ? '未找到匹配的关注人' : '还没有关注的人' }}</text>
    </view>
  </view>
</template>
<style scoped>
.following-search { flex-wrap: nowrap; }
.following-search .input { min-width: 0; width: 0; }
.following-search button { flex-shrink: 0; margin: 0; }
</style>
