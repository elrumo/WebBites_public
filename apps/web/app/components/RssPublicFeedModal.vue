<template>
  <UModal v-model:open="open">
    <template #content>
      <div class="p-6 flex flex-col gap-4">
        <div class="flex flex-col gap-1">
          <h5 class="m-0 font-semibold">{{ $t('rss.public_feed.title') }}</h5>
          <p class="text-sm opacity-70 m-0">{{ $t('rss.public_feed.description') }}</p>
        </div>

        <div class="flex items-center justify-between gap-4 p-3 rounded-lg bg-neutral-50 dark:bg-neutral-800">
          <label class="text-sm font-medium">{{ $t('rss.public_feed.enable') }}</label>
          <USwitch :model-value="settings?.enabled === true" :disabled="!settings || busy" @update:model-value="setEnabled" />
        </div>

        <template v-if="settings?.enabled">
          <div class="flex flex-col gap-2">
            <div class="flex flex-row gap-2">
              <UInput
                :model-value="settings.feedUrl"
                readonly
                size="sm"
                class="flex-1 min-w-0"
                :aria-label="$t('rss.public_feed.title')"
                @focus="$event.target.select()"
              />
              <UButton
                size="sm"
                color="neutral"
                variant="soft"
                :icon="copied ? 'i-heroicons-check' : 'i-heroicons-clipboard'"
                :aria-label="$t('rss.public_feed.copy')"
                @click="copy"
              />
            </div>
            <p class="text-xs opacity-60 m-0">{{ $t('rss.public_feed.private_note') }}</p>
            <UButton
              size="xs"
              color="neutral"
              variant="ghost"
              class="w-fit"
              :loading="busy === 'rotate'"
              @click="rotate"
            >
              {{ $t('rss.public_feed.rotate') }}
            </UButton>
          </div>
        </template>
      </div>
    </template>
  </UModal>
</template>

<script setup>
import { ref, watch } from 'vue'
import { useStore } from '~/stores/myStore'

const open = defineModel('open', { type: Boolean, default: false })

const { t } = useI18n()
const store = useStore()
const { fetchPublicFeed, updatePublicFeed } = useRssFeeds()

const settings = ref(null)
const busy = ref(null)
const copied = ref(false)

async function load() {
  try {
    settings.value = (await fetchPublicFeed()).settings
  } catch (error) {
    console.error('[RSS] Public feed load failed:', error)
    store.showAlert({ message: t('rss.public_feed.failed'), type: 'danger' })
  }
}

async function apply(patch, key) {
  busy.value = key
  try {
    settings.value = (await updatePublicFeed(patch)).settings
    return true
  } catch (error) {
    console.error('[RSS] Public feed update failed:', error)
    store.showAlert({ message: t('rss.public_feed.failed'), type: 'danger' })
    return false
  } finally {
    busy.value = null
  }
}

const setEnabled = (enabled) => apply({ enabled }, 'enabled')

async function rotate() {
  if (await apply({ rotate: true }, 'rotate')) {
    store.showAlert({ message: t('rss.public_feed.rotated'), type: 'success' })
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText(settings.value.feedUrl)
    copied.value = true
    setTimeout(() => { copied.value = false }, 1800)
  } catch {
    store.showAlert({ message: settings.value.feedUrl, type: 'info' })
  }
}

// Loaded each time it opens, so a rotation on another device is never shown stale.
watch(open, (isOpen) => { if (isOpen) load() }, { immediate: true })
</script>
