<template>
  <section class="mx-auto flex w-full max-w-2xl flex-col gap-5 p-6 sm:p-10">
    <img v-if="place?.image" :src="place.image" alt="" class="max-h-80 w-full rounded-2xl object-cover" />
    <UIcon name="i-tabler-map-pin" class="size-10 text-primary" />
    <h1 class="text-3xl font-semibold">{{ place?.name || bookmark.siteTitle || 'Saved place' }}</h1>
    <p v-if="place?.address" class="text-muted">{{ place.address }}</p>
    <p v-if="place?.rating != null">★ {{ place.rating }} / 5</p>
    <p v-if="place?.latitude != null && place?.longitude != null" class="text-sm text-muted">{{ place.latitude }}, {{ place.longitude }}</p>
    <div class="flex flex-wrap gap-3">
      <UButton v-if="mapsUrl" :to="mapsUrl" target="_blank" icon="i-tabler-map-pin">Open in Maps</UButton>
      <UButton v-if="website" :to="website" target="_blank" variant="soft" icon="i-tabler-world">Website</UButton>
      <UButton v-if="place?.phone" :to="`tel:${place.phone.replace(/[^+\d]/g, '')}`" variant="soft" icon="i-tabler-phone">{{ place.phone }}</UButton>
    </div>
    <p v-if="!place || place.name === 'Saved place'" class="text-sm text-muted">Place details are unavailable. Open the saved link in Maps to see more.</p>
  </section>
</template>
<script setup>
const props = defineProps({ bookmark: { type: Object, required: true } })
const place = computed(() => props.bookmark.place)
const http = value => { try { const u = new URL(value); return ['https:', 'http:'].includes(u.protocol) ? u.href : null } catch { return null } }
const mapsUrl = computed(() => http(place.value?.mapsUrl || props.bookmark.url))
const website = computed(() => http(place.value?.website))
</script>
