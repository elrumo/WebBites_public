<template>
  <!-- There all the time, empty, so a screen reader announces what appears in it. -->
  <div class="offline-status" role="status">
    <UPopover v-if="label" :content="{ side: 'top', align: 'center' }" :ui="{ content: 'w-[min(22rem,calc(100vw-2rem))] p-4' }">
      <button type="button" class="offline-status__pill">
        <UIcon
          :name="failed.length ? 'i-tabler-alert-triangle' : mode === 'syncing' ? 'i-tabler-refresh' : 'i-tabler-cloud-off'"
          class="size-4 shrink-0"
          :class="{ 'text-error': failed.length, 'motion-safe:animate-spin': mode === 'syncing' && !failed.length }"
        />
        <span>{{ label }}</span>
      </button>
      <template #content>
        <OfflinePanel />
      </template>
    </UPopover>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'

const { t } = useI18n()
const { mode, pending, failed } = useOffline()

// The outbox is usually empty again within a second: not worth saying.
const isSyncingLong = ref(false)
let timer = null
watch(mode, (now) => {
  clearTimeout(timer)
  isSyncingLong.value = false
  if (now === 'syncing') timer = setTimeout(() => { isSyncingLong.value = true }, 1000)
})

const label = computed(() => {
  if (failed.value.length) return t('offline.attention', { count: failed.value.length }, failed.value.length)
  if (mode.value === 'offline') {
    const count = pending.value.length
    return count ? `${t('offline.offline')} · ${t('offline.pending', { count }, count)}` : t('offline.offline')
  }
  return isSyncingLong.value ? t('offline.syncing') : ''
})
</script>

<style scoped>
.offline-status {
  position: fixed;
  z-index: 40;
  inset-inline: 0;
  bottom: calc(env(safe-area-inset-bottom) + 1rem);
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.offline-status__pill {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 0.875rem;
  border-radius: 999px;
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--ui-text);
  background: var(--ui-bg);
  border: 1px solid var(--ui-border);
  box-shadow: 0 4px 16px rgb(0 0 0 / 0.12);
  cursor: pointer;
}
</style>
