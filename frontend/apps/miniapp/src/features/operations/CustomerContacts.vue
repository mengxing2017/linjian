<script setup lang="ts">
import { shallowRef } from 'vue'
import MenuItem from '../../shared/MenuItem.vue'
import { navigate } from '../../shared/use-page'
import CustomerContactSession from './CustomerContactSession.vue'
import { contactEntries, type ContactContext } from './use-customer-contacts'
const emit = defineEmits<{ 'retry-prepare': [] }>()
const session = shallowRef<InstanceType<typeof CustomerContactSession>>()
defineExpose({
  prepare: () => session.value?.prepare(),
  show: async (context: ContactContext) => { await session.value?.show(context) },
  hide: () => session.value?.hide(),
})
</script>
<template>
  <CustomerContactSession ref="session" @retry-prepare="emit('retry-prepare')">
    <template #default="{ state, error }">
      <view v-if="state !== 'idle' && state !== 'disabled'" class="card menu">
        <text class="heading service-title">平台服务</text>
        <text v-if="state === 'preparing' || state === 'loading'" class="muted">平台服务加载中…</text>
        <view v-else-if="state === 'login-required'">
          <text>登录后查看平台联系方式</text>
          <button @tap="navigate('/pages/user/login')">前往登录</button>
        </view>
        <view v-else-if="state === 'school-required'">
          <text>请先完成首次入驻，再查看平台联系方式</text>
          <button @tap="navigate('/pages/user/login')">继续登录与入驻</button>
        </view>
        <view v-else-if="state === 'error'">
          <text class="error">平台服务加载失败：{{ error }}</text>
          <button @tap="session?.retry()">重试平台服务</button>
        </view>
        <view v-else-if="state === 'ready'">
          <MenuItem v-for="entry in contactEntries" :key="entry.kind" :title="entry.title" :icon="entry.kind" @activate="session?.open(entry.kind)" />
        </view>
      </view>
    </template>
  </CustomerContactSession>
</template>
<style scoped>
.service-title{font-size:28rpx}
</style>
