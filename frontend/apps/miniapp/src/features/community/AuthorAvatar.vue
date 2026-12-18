<script setup lang="ts">
import AvatarImage from '../../shared/AvatarImage.vue'
import { useAvatarDisplay } from '../../shared/use-avatar-display'
import { onScopeChange, scopeKey } from '../school-context/context'
import { authorAvatarFile, releaseAuthorAvatars, invalidateAuthorAvatar, retainAuthorAvatar } from './author-avatar-files'

const props = withDefaults(defineProps<{ source?: string | null; author?: string | null; version?: string | null; size?: number }>(), { size: 72 })
const { layers, loaded, failed } = useAvatarDisplay({
  request: () => ({ source: props.source, identity: props.author, version: props.version }),
  load: ({ source, identity, version }, owner) => authorAvatarFile(source, identity, version, owner),
  invalidate: ({ source, identity, version }, path, owner) => invalidateAuthorAvatar(source, identity, version, path, owner),
  retain: ({ source, identity, version }, path, owner) => retainAuthorAvatar(source, identity, version, path, owner),
  release: releaseAuthorAvatars, onScopeChange, scope: scopeKey,
})
</script>
<template><AvatarImage :layers="layers" :size="size" @loaded="loaded" @failed="failed" /></template>
