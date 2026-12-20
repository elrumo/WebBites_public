<template>
  <section class="mx-auto flex w-full max-w-3xl flex-col gap-5 p-6 sm:p-10">
    <div class="flex flex-col gap-6 sm:flex-row">
      <img v-if="book?.cover" :src="book.cover" alt="Book cover" class="max-h-80 w-40 self-start rounded-lg object-contain shadow-lg" />
      <div class="flex flex-col gap-3">
        <UIcon name="i-tabler-book" class="size-8 text-primary" />
        <h1 class="text-3xl font-semibold">{{ bookmark.siteTitle || book?.title || 'Saved book' }}</h1>
        <p v-if="book?.authors?.length" class="text-lg text-muted">{{ book.authors.join(', ') }}</p>
        <p v-if="book?.published || book?.publisher" class="text-sm text-muted">{{ [book.published, book.publisher].filter(Boolean).join(' · ') }}</p>
        <p v-if="book?.pages">{{ book.pages }} pages</p>
        <p v-if="book?.isbn" class="text-sm">ISBN {{ book.isbn }}</p>
        <UButton v-if="sourceUrl" :to="sourceUrl" target="_blank" class="self-start" icon="i-tabler-external-link">Open book source</UButton>
      </div>
    </div>
    <p v-if="book?.description" class="whitespace-pre-line leading-relaxed">{{ book.description }}</p>
    <div v-if="book?.subjects?.length" class="flex flex-wrap gap-2"><UBadge v-for="subject in book.subjects" :key="subject" variant="soft">{{ subject }}</UBadge></div>
    <p v-if="!book" class="text-muted">Book details are unavailable. Open the saved source to see more.</p>
  </section>
</template>
<script setup>
const props = defineProps({ bookmark: { type: Object, required: true } })
const book = computed(() => props.bookmark.book)
const sourceUrl = computed(() => { try { const u = new URL(book.value?.url || props.bookmark.url); return ['https:', 'http:'].includes(u.protocol) ? u.href : null } catch { return null } })
</script>
