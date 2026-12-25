<template>
  <div class="flex flex-col gap-4">
    <OfflinePanel />

    <dl v-if="library" class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
      <dt class="text-muted">{{ $t('offline.kept_bookmarks') }}</dt>
      <dd>{{ library.visibleRows.length.toLocaleString(locale) }}</dd>
      <template v-if="syncedAt">
        <dt class="text-muted">{{ $t('offline.updated') }}</dt>
        <dd>{{ new Date(syncedAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) }}</dd>
      </template>
    </dl>

    <UButton class="w-fit" size="sm" variant="soft" color="neutral" icon="i-tabler-refresh" :loading="isCopying" :disabled="isOffline" @click="update">
      {{ $t('offline.update_now') }}
    </UButton>

    <p class="text-xs text-muted text-pretty">{{ $t('offline.not_kept') }}</p>
  </div>
</template>

<script setup>
import { ref } from 'vue'

const { locale } = useI18n()
const { library, syncedAt, isOffline, makeCopy } = useOffline()
const isCopying = ref(false)

async function update() {
  isCopying.value = true
  await makeCopy()
  isCopying.value = false
}
</script>
