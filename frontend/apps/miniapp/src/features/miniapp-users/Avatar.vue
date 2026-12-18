<script setup lang="ts">
import AvatarImage from '../../shared/AvatarImage.vue'
import { useAvatarDisplay } from '../../shared/use-avatar-display'
import { avatarFile, invalidateAvatar, releaseAvatars, retainAvatar } from './avatar-files'
import { onScopeChange, scopeKey } from '../school-context/context'

const props = withDefaults(defineProps<{ source?: string | null; user?: string | null; size?: number }>(), { size: 120 })
const { layers, loaded, failed } = useAvatarDisplay({
  request: () => ({ source: props.source, identity: props.user }),
  load: ({ source }, owner) => avatarFile(source, owner),
  invalidate: ({ source }, path, owner) => invalidateAvatar(source, path, owner),
  retain: ({ source }, path, owner) => retainAvatar(source, path, owner),
  release: releaseAvatars, onScopeChange, scope: scopeKey,
})
</script>
<template><AvatarImage :layers="layers" :size="size" @loaded="loaded" @failed="failed" /></template>
