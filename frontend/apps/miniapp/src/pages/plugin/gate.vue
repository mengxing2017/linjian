<script setup lang="ts">
import { useLoginRedirect } from '../../app/use-login-redirect'
import PageStatus from '../../shared/PageStatus.vue'
const { checking, error, retry } = useLoginRedirect()
</script>
<template>
  <PageStatus :busy="checking" :error="error" @retry="retry" />
</template>
