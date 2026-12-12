<script setup lang="ts">
import { shallowRef } from 'vue'
import { homeMenuApi, type HomeMenuTag } from '../../../../features/community/api'
import { requireSchool, schoolContext, scopeKey } from '../../../../features/school-context/context'
import { usePage } from '../../../../shared/use-page'
import PageStatus from '../../../../shared/PageStatus.vue'
const tags = shallowRef<HomeMenuTag[]>([])
const { busy, error, run } = usePage(() => { tags.value = [] })
function load() {
  return run(async () => {
    if (!(await requireSchool())) return
    const key = scopeKey()
    const result = await homeMenuApi.public(schoolContext.id)
    if (key === scopeKey()) tags.value = result.tags
  })
}
defineExpose({ show: load })
</script>
<template>
  <view class="page">
    <view v-for="tag in tags" :key="tag.id" class="card"><text class="title">{{ tag.name }}</text></view>
    <PageStatus :busy="busy" :error="error" :empty="!tags.length" @retry="load" />
  </view>
</template>
