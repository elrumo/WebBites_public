<template>
  <div />
</template>

<script setup lang="ts">
// Digests open inside the app now, under Feeds. Emails and the private digest
// feed still link here, so this sends them to the same digest there.
definePageMeta({
  redirect: to => ({ path: '/app', query: { ...to.query, feed: 'digest', digest: String(to.params.id) } })
})
</script>
