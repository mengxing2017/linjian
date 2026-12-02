<script setup lang="ts">
import { shallowRef, onUnmounted } from 'vue'
import { communityApi, type Follow } from './api'
import { schoolContext, requireSchool, scopeKey } from '../school-context/context'
import { usePage, confirm, navigate } from '../../shared/use-page'
import PageStatus from '../../shared/PageStatus.vue'
import { session } from '../identity/session'
import { invalidateFollow } from './post-invalidations'
const rows = shallowRef<Follow[]>([])
let visible = true, generation = 0
let pending: Promise<void> | undefined
const { busy, error, run } = usePage(() => {
  rows.value = []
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
  return track(run(async current => {
    if (!(await requireSchool())) return
    const key = scopeKey(), account = session.user?.id,
      result = await communityApi.follows(schoolContext.id)
    if (current() && visible && turn === generation && key === scopeKey() && account === session.user?.id) rows.value = result
  }))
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
    <view v-for="item in rows" :key="item.id" class="card row spread">
      <text>{{ item.display_name }}</text>
      <button size="mini" :disabled="busy" @tap="remove(item)">取消关注</button>
    </view>
    <PageStatus :busy="busy" :error="error" :empty="!rows.length" @retry="load" />
  </view>
</template>
