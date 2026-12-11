<template>
  <div />
</template>

<script setup lang="ts">
// Digests open inside the app now, under Feeds; this keeps old links working.
definePageMeta({
  redirect: to => ({ path: '/app', query: { ...to.query, feed: 'digest' } })
})
</script>
