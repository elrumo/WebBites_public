<template>
  <div class="flex min-h-0 w-full flex-1 items-center" :class="grid ? 'flex-col' : 'gap-3 px-3 py-2'">
    <div
      class="relative flex shrink-0 items-center justify-center overflow-hidden"
      :class="grid ? 'min-h-0 w-full flex-1 bg-stone-100 py-2 dark:bg-neutral-800' : compact ? 'h-9 w-6' : 'h-16 w-11'"
    >
      <BookCover :bookmark="bookmark" :backdrop="grid" lazy class="h-full w-full motion-safe:transition-transform motion-safe:group-hover/grid:scale-105" />
      <slot />
    </div>
    <div class="book-card-words @container w-full min-w-0 shrink-0" :class="grid ? 'px-3 py-1.5' : 'flex-1 pr-6'">
      <h4 class="truncate text-sm leading-5 font-semibold">{{ bookmark.siteTitle || book?.title || $t('bookmarks.types.book') }}</h4>
      <p class="flex items-center gap-1 text-xs leading-4 text-muted">
        <UIcon name="i-lucide-book-open" class="size-3.5 shrink-0" />
        <span class="truncate">{{ byline }}</span>
        <span v-if="year" class="hidden shrink-0 @[11rem]:inline">· {{ year }}</span>
      </p>
    </div>
  </div>
</template>

<script setup>
const props = defineProps({ bookmark: { type: Object, required: true }, grid: Boolean, compact: Boolean })
const { t } = useI18n()
const book = computed(() => props.bookmark.book)
const year = computed(() => String(book.value?.published || '').match(/\b\d{4}\b/)?.[0])
const byline = computed(() => [
  book.value?.kind === 'manga' && 'Manga',
  book.value?.authors?.join(', '),
].filter(Boolean).join(' · ') || t('bookmarks.types.book'))
</script>
