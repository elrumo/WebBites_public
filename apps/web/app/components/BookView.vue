<template>
  <section class="@container mx-auto w-full max-w-2xl text-default">
    <div class="space-y-6 px-4 pt-6 pb-16 @lg:px-8 @lg:pt-10">
      <header class="flex items-center gap-4 @lg:gap-7">
        <BookCover :bookmark="bookmark" class="h-[40cqw] w-[27cqw] @lg:h-52 @lg:w-36" />
        <div class="min-w-0 space-y-2 wrap-anywhere">
          <h1 class="text-xl leading-tight font-bold tracking-tight text-highlighted @lg:text-3xl">
            {{ bookmark.siteTitle || book?.title || $t('bookmarks.types.book') }}
          </h1>
          <p v-if="book?.authors?.length" class="font-medium @lg:text-lg">{{ book.authors.join(', ') }}</p>
          <p v-if="facts" class="text-sm text-muted">{{ facts }}</p>
          <UButton v-if="sourceUrl" :to="sourceUrl" target="_blank" variant="link" color="neutral" class="px-0" trailing-icon="i-lucide-arrow-up-right">
            {{ $t('book_view.source') }}
          </UButton>
        </div>
      </header>

      <form class="space-y-4 rounded-2xl bg-default p-4 shadow-sm ring ring-default @lg:p-5" @submit.prevent="saveReading">
        <div class="flex flex-col gap-2 @[22rem]:flex-row @[22rem]:items-center @[22rem]:justify-between">
          <h2 class="font-semibold">{{ $t('book_view.status') }}</h2>
          <USelect :disabled="saving" v-model="reading.status" :items="statuses" :aria-label="$t('book_view.status')" size="lg" class="w-full @[22rem]:w-auto @[22rem]:min-w-36" />
        </div>
        <div class="grid grid-cols-2 gap-3" :class="{ '@sm:grid-cols-3': manga }">
          <label class="flex flex-col justify-end gap-1.5 text-sm">
            {{ $t(manga ? 'book_view.chapters_read' : 'book_view.pages_read') }}
            <UInput :disabled="saving" v-model.number="reading.progress" size="lg" type="number" min="0" max="100000" inputmode="numeric" />
          </label>
          <label v-if="manga" class="flex flex-col justify-end gap-1.5 text-sm">
            {{ $t('book_view.volumes_read') }}
            <UInput :disabled="saving" v-model.number="reading.volumes" size="lg" type="number" min="0" max="100000" inputmode="numeric" />
          </label>
          <label class="flex flex-col justify-end gap-1.5 text-sm" :class="{ 'col-span-2 @sm:col-span-1': manga }">
            {{ $t('book_view.rating') }} / 10
            <UInput :disabled="saving" v-model.number="reading.score" size="lg" type="number" min="0" max="10" step="0.5" inputmode="decimal" icon="i-lucide-star" />
          </label>
        </div>
        <div v-if="total" class="flex items-center gap-3">
          <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-elevated">
            <div class="h-full rounded-full bg-primary" :style="{ width: percent + '%' }" />
          </div>
          <span class="text-xs tabular-nums text-muted">{{ percent }}%</span>
        </div>
        <UButton type="submit" :loading="saving" size="lg" color="primary" class="bg-green-700 text-white hover:bg-green-800 dark:bg-green-400 dark:text-neutral-950 dark:hover:bg-green-300" block>{{ $t('common.save') }}</UButton>
        <p v-if="feedback" role="status" class="text-center text-sm">{{ feedback }}</p>
      </form>

      <div v-if="book?.description" class="space-y-2">
        <h2 class="font-semibold">{{ $t('book_view.about') }}</h2>
        <p class="leading-relaxed whitespace-pre-line wrap-anywhere">{{ book.description }}</p>
      </div>
      <div v-if="book?.subjects?.length" class="flex flex-wrap gap-2">
        <UBadge v-for="subject in book.subjects" :key="subject" variant="soft" color="neutral" class="max-w-full whitespace-normal wrap-anywhere">{{ subject }}</UBadge>
      </div>
      <p v-if="book?.publisher || book?.isbn" class="text-sm text-muted wrap-anywhere">
        {{ [book.publisher, book.isbn && 'ISBN ' + book.isbn].filter(Boolean).join(' · ') }}
      </p>
      <p v-if="!book" class="text-muted">{{ $t('book_view.unavailable') }}</p>
      <p class="border-t border-default pt-4 text-xs leading-relaxed text-muted">{{ $t('book_view.sync') }}</p>
    </div>
  </section>
</template>

<script setup>
const props = defineProps({ bookmark: { type: Object, required: true } })
const { t } = useI18n()
const book = computed(() => props.bookmark.book)
const manga = computed(() => book.value?.kind === 'manga')
const total = computed(() => manga.value ? book.value?.chapters : book.value?.pages)
const facts = computed(() => [
  manga.value && 'Manga',
  book.value?.published,
  book.value?.pages && t('book_view.pages', book.value.pages),
  book.value?.chapters && t('book_view.chapters', book.value.chapters),
  book.value?.volumes && t('book_view.volumes', book.value.volumes),
].filter(Boolean).join(' · '))
const sourceUrl = computed(() => {
  try {
    const url = new URL(book.value?.url || props.bookmark.url)
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
})

const statuses = computed(() => ['PLANNING', 'CURRENT', 'COMPLETED', 'PAUSED', 'DROPPED', 'REPEATING']
  .map(value => ({ value, label: t('book_view.' + value) })))
const reading = ref({})
const saving = ref(false)
const feedback = ref('')
const percent = computed(() => Math.max(0, Math.min(100, Math.round(100 * reading.value.progress / total.value))))

watch(() => props.bookmark.reading, value => {
  reading.value = { status: 'PLANNING', progress: 0, volumes: 0, score: 0, ...value }
}, { immediate: true })
watch(reading, () => { feedback.value = '' }, { deep: true })

async function saveReading() {
  saving.value = true
  feedback.value = ''
  const { status, progress, volumes, score } = reading.value
  try {
    const result = await $fetch('/api/v1/reading', {
      method: 'POST',
      body: {
        action: 'edit',
        id: props.bookmark.objectId,
        reading: { status, progress: Number(progress), volumes: Number(volumes), score: Number(score) },
      },
    })
    props.bookmark.reading = result.reading
    await nextTick()
    feedback.value = t('book_view.saved')
  } catch (error) {
    feedback.value = error.data?.message || error.data?.statusMessage || t('common.error_try_again')
  } finally {
    saving.value = false
  }
}
</script>
