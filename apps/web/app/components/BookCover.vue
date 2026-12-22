<template>
  <div class="relative flex shrink-0 items-center justify-center" aria-hidden="true">
    <img
      v-if="backdrop && src"
      :src="src" alt="" loading="lazy" draggable="false"
      class="absolute inset-0 size-full scale-150 object-cover opacity-25 blur-xl"
    />
    <img
      v-if="src"
      :key="src"
      ref="image"
      :src="src"
      alt=""
      :loading="lazy ? 'lazy' : 'eager'"
      decoding="async"
      draggable="false"
      class="relative max-h-full max-w-full rounded-[4%] shadow-lg ring-1 ring-black/10"
      @error="index++"
      @load="checkImage"
    />
    <div v-else class="binding flex h-full aspect-[2/3] items-center justify-center rounded-[4%] bg-teal-900 text-amber-100 shadow-lg">
      <UIcon name="i-lucide-book-open" class="size-1/2" />
    </div>
  </div>
</template>

<script setup>
const props = defineProps({ bookmark: { type: Object, required: true }, lazy: Boolean, backdrop: Boolean })
const image = ref(null)
const index = ref(0)
const sources = computed(() => [...new Set([props.bookmark.book?.cover, props.bookmark.OGImage].filter(Boolean))])
watch(sources, () => { index.value = 0 })
const src = computed(() => sources.value[index.value])

// Open Library can return a one-pixel image for a missing edition.
function checkImage() {
  if (image.value?.complete && image.value.naturalWidth <= 1) index.value++
}
onMounted(checkImage)
</script>

<style scoped>
.binding {
  background-image: linear-gradient(90deg, #0003, transparent 6%, #fff2 8%, #0002 10%, transparent 13%, #fff1);
}
</style>
