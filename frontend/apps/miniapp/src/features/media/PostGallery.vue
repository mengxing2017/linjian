<script setup lang="ts">
import PrivateImage from './PrivateImage.vue'
defineProps<{ school: string; sources: string[]; feed?: boolean }>()
</script>
<template>
  <view v-if="sources.length" class="post-gallery" :class="{ single: sources.length === 1 }">
    <PrivateImage v-for="source in sources" :key="source" :school="school" :source="source" :sources="sources" :variant="feed ? 'feed' : 'detail'" gallery />
  </view>
</template>
<style scoped>
.post-gallery { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12rpx; margin-top: 20rpx; }
.post-gallery.single { grid-template-columns: minmax(0, 360rpx); }
</style>
