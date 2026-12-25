<template>
  <div class="flex flex-col gap-3 text-sm">
    <p class="text-muted text-pretty">{{ description }}</p>

    <UProgress v-if="progress !== null" :model-value="Math.round(progress * 100)" size="sm" :aria-label="$t('offline.copying')" />

    <section v-if="failed.length" class="flex flex-col gap-2">
      <div class="flex items-center justify-between gap-2">
        <h4 class="font-medium">{{ $t('offline.needs_attention') }}</h4>
        <UButton v-if="failed.length > 1" size="xs" variant="ghost" color="neutral" :disabled="isOffline" @click="retry()">
          {{ $t('offline.retry_all') }}
        </UButton>
      </div>
      <ul class="flex flex-col rounded-xl ring ring-default divide-y divide-default overflow-hidden">
        <li v-for="op in failed" :key="op.seq" class="flex items-center gap-2 px-3 py-2">
          <span class="flex-1 min-w-0">
            <span class="block truncate">{{ nameOf(op) }}</span>
            <span class="block text-xs text-error break-words">{{ op.code === 'gone' ? $t('offline.gone') : op.error }}</span>
          </span>
          <UButton size="xs" variant="soft" :disabled="isOffline" @click="retry(op)">{{ $t('offline.retry') }}</UButton>
          <UButton size="xs" variant="ghost" color="neutral" @click="discard(op)">{{ $t('offline.discard') }}</UButton>
        </li>
      </ul>
    </section>

    <section v-if="pending.length" class="flex flex-col gap-2">
      <h4 class="font-medium">{{ $t('offline.pending', { count: pending.length }, pending.length) }}</h4>
      <ul class="flex flex-col gap-1 max-h-40 overflow-y-auto">
        <li v-for="op in pending.slice(-20).reverse()" :key="op.seq" class="flex items-center gap-2 text-muted">
          <UIcon :name="op.kind === 'create' ? 'i-tabler-plus' : op.kind === 'update' ? 'i-tabler-pencil' : 'i-tabler-refresh'" class="shrink-0" />
          <span class="truncate">{{ nameOf(op) }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup>
import { computed } from 'vue'

/** What this device has and has yet to send. In the pill's popover and in Settings. */
const { t } = useI18n()
const { mode, isOffline, pending, failed, progress, isReady, retry, discard } = useOffline()

const description = computed(() => {
  if (mode.value === 'offline') return t(isReady.value ? 'offline.description_offline' : 'offline.description_no_copy')
  if (mode.value === 'syncing') return t('offline.description_syncing')
  return t(isReady.value ? 'offline.description_ready' : 'offline.copying')
})

const nameOf = (op) => op.title || t(`offline.kinds.${op.type === 'board' ? 'board' : op.type === 'settings' ? 'settings' : 'bookmark'}`)
</script>
