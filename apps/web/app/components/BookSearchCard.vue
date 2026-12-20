<template>
  <button type="button" class="flex w-full items-center gap-3 rounded-xl p-3 text-left hover:bg-neutral-500/10" @click="$emit('select', book)">
    <img v-if="book.coverUrl || book.cover_i > 0" :src="book.coverUrl || `https://covers.openlibrary.org/b/id/${book.cover_i}-M.jpg`" alt="" class="h-20 w-14 rounded object-contain" />
    <UIcon v-else name="i-tabler-book" class="h-20 w-14 shrink-0 text-muted" />
    <span><strong class="line-clamp-2">{{ book.title }}</strong><span class="mt-1 block text-sm text-muted">{{ book.author_name?.join(', ') }}<span v-if="book.first_publish_year"> · {{ book.first_publish_year }}</span></span></span>
  </button>
</template>
<script setup>
defineProps({ book: { type: Object, required: true } })
defineEmits(['select'])
</script>
