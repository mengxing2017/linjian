<script setup lang="ts">
import AvatarImage from '../../shared/AvatarImage.vue'
import { useAvatarDisplay } from '../../shared/use-avatar-display'
import { invalidateUserAvatar, userAvatarFile, releaseUserAvatars, retainUserAvatar } from './user-avatar-files'
import { onScopeChange, scopeKey } from '../school-context/context'

const props = withDefaults(defineProps<{ source?: string | null; user?: string | null; size?: number }>(), { size: 112 })
const { layers, loaded, failed } = useAvatarDisplay({
  request: () => ({ source: props.source, identity: props.user }),
  load: ({ source }, owner) => userAvatarFile(source, owner),
  invalidate: ({ source }, path, owner) => invalidateUserAvatar(source, path, owner),
  retain: ({ source }, path, owner) => retainUserAvatar(source, path, owner),
  release: releaseUserAvatars, onScopeChange, scope: scopeKey,
})
</script>
<template><AvatarImage :layers="layers" :size="size" @loaded="loaded" @failed="failed" /></template>
