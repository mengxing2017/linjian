<script setup lang="ts">
import { shallowRef } from 'vue'
import { cachedHomeMenu, readHomeMenu, type MenuDisplay } from '../../../../features/community/home-menu-display'
import { displayDenied } from '../../../../shared/display-snapshots'
import { requireSchool, schoolContext, scopeKey } from '../../../../features/school-context/context'
import { usePage } from '../../../../shared/use-page'
import PageStatus from '../../../../shared/PageStatus.vue'
const tags = shallowRef<MenuDisplay['tags']>([])
const { busy, error, run } = usePage(() => { tags.value = [] })
function load(force = false) {
  return run(async current => {
    if (!(await requireSchool())) return
    const key = scopeKey()
    const cached = cachedHomeMenu(schoolContext.id)
    tags.value = cached?.value.tags ?? []
    if (!force && cached && Date.now() - cached.savedAt < 15 * 60_000) return
    try {
      const result = await readHomeMenu(schoolContext.id)
      if (current() && key === scopeKey()) tags.value = result.tags
    } catch (cause) {
      if (current() && displayDenied(cause)) tags.value = []
      if (!cached || displayDenied(cause)) throw cause
    }
  })
}
defineExpose({ show: load, refresh: () => load(true) })
</script>
<template>
  <view class="page">
    <view v-for="tag in tags" :key="tag.id" class="card"><text class="title">{{ tag.name }}</text></view>
    <PageStatus :busy="busy && !tags.length" :error="error" :empty="!tags.length" @retry="load(true)" />
  </view>
</template>
