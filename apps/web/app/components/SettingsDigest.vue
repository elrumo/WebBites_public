<template>
  <div class="flex flex-col gap-4">
    <div v-if="loading" class="flex flex-col gap-2">
      <USkeleton v-for="n in 4" :key="n" class="h-14 rounded-xl" />
    </div>

    <template v-else-if="settings">
      <!-- Schedule -->
      <div :class="card">
        <div :class="row">
          <span class="flex flex-col min-w-0">
            <span class="text-sm font-medium text-neutral-800 dark:text-neutral-100">{{ $t('digest.settings.enabled') }}</span>
            <span class="text-xs text-muted">{{ $t('digest.settings.enabled_hint') }}</span>
          </span>
          <USwitch
            :model-value="settings.enabled"
            size="sm"
            :disabled="saving"
            :aria-label="$t('digest.settings.enabled')"
            @update:model-value="save({ enabled: $event })"
          />
        </div>

        <template v-if="settings.enabled">
          <div :class="divider" />
          <div :class="row">
            <span class="text-sm font-medium text-neutral-800 dark:text-neutral-100">{{ $t('digest.settings.frequency') }}</span>
            <USelect
              :model-value="settings.frequency"
              :items="frequencies"
              size="sm"
              class="w-40"
              :disabled="saving"
              @update:model-value="save({ frequency: $event })"
            />
          </div>

          <template v-if="settings.frequency === 'weekly'">
            <div :class="divider" />
            <div :class="row">
              <span class="text-sm font-medium text-neutral-800 dark:text-neutral-100">{{ $t('digest.settings.weekday') }}</span>
              <USelect
                :model-value="settings.weekday"
                :items="weekdays"
                size="sm"
                class="w-40"
                :disabled="saving"
                @update:model-value="save({ weekday: Number($event) })"
              />
            </div>
          </template>

          <div :class="divider" />
          <div :class="row">
            <span class="text-sm font-medium text-neutral-800 dark:text-neutral-100">{{ $t('digest.settings.time') }}</span>
            <UInput
              type="time"
              size="sm"
              class="w-32"
              :model-value="settings.time"
              :disabled="saving"
              @change="onTime"
            />
          </div>

          <div :class="divider" />
          <div :class="rowStack">
            <span class="flex flex-col min-w-0">
              <span class="text-xs text-muted">
                <template v-if="settings.nextRunAt">{{ $t('digest.settings.next', { time: formatDate(settings.nextRunAt) }) }}</template>
              </span>
              <span class="text-xs text-muted">
                {{ settings.lastRunAt ? $t('digest.settings.last', { time: formatDate(settings.lastRunAt) }) : $t('digest.settings.never') }}
              </span>
              <span v-if="settings.lastError" class="text-xs text-red-600 dark:text-red-400">{{ settings.lastError }}</span>
            </span>
          </div>
        </template>
      </div>

      <!-- Delivery and AI -->
      <div v-if="settings.enabled" :class="card">
        <div :class="row">
          <span class="flex flex-col min-w-0">
            <span class="text-sm font-medium text-neutral-800 dark:text-neutral-100">{{ $t('digest.settings.notify') }}</span>
            <span class="text-xs text-muted">{{ $t('digest.settings.notify_hint') }}</span>
          </span>
          <USwitch
            :model-value="settings.delivery.notification"
            size="sm"
            :disabled="saving"
            :aria-label="$t('digest.settings.notify')"
            @update:model-value="save({ delivery: { notification: $event } })"
          />
        </div>
        <div :class="divider" />
        <div :class="row">
          <span class="flex flex-col min-w-0">
            <span class="text-sm font-medium text-neutral-800 dark:text-neutral-100">{{ $t('digest.settings.email') }}</span>
            <span class="text-xs text-muted">{{ $t('digest.settings.email_hint') }}</span>
          </span>
          <USwitch
            :model-value="settings.delivery.email"
            size="sm"
            :disabled="saving"
            :aria-label="$t('digest.settings.email')"
            @update:model-value="save({ delivery: { email: $event } })"
          />
        </div>
        <div :class="divider" />
        <div :class="row">
          <span class="text-sm font-medium text-neutral-800 dark:text-neutral-100">{{ $t('digest.settings.style') }}</span>
          <USelect
            :model-value="settings.style"
            :items="styles"
            size="sm"
            class="w-40"
            :disabled="saving"
            @update:model-value="save({ style: $event })"
          />
        </div>
        <div :class="divider" />
        <div :class="rowStack">
          <span class="text-xs text-muted">
            {{ settings.aiSource === 'device'
              ? $t('digest.settings.ai_device_active')
              : settings.serverAiAllowed === false ? $t('digest.settings.ai_free_note') : $t('digest.settings.ai_note') }}
          </span>
          <UButton v-if="settings.aiSource !== 'device' && settings.serverAiAllowed === false" size="xs" color="primary" variant="soft" class="w-fit" @click="store.showUpgradeModal = true">
            {{ $t('common.upgrade') }}
          </UButton>
          <UButton v-if="settings.aiSource === 'device'" size="xs" color="neutral" variant="soft" class="w-fit" :disabled="saving" @click="save({ aiSource: 'server' })">
            {{ $t('digest.settings.ai_use_cloud') }}
          </UButton>
        </div>
      </div>

      <!-- Feed -->
      <div :class="card" class="p-4 flex flex-col gap-2">
        <span class="text-sm font-medium text-neutral-800 dark:text-neutral-100">{{ $t('digest.settings.feed_title') }}</span>
        <span class="text-xs text-muted">{{ $t('digest.settings.feed_hint') }}</span>
        <div class="flex flex-row gap-2">
          <UInput :model-value="settings.feedUrl" readonly size="sm" class="flex-1 min-w-0" :aria-label="$t('digest.settings.feed_title')" @focus="($event.target as HTMLInputElement).select()" />
          <UButton size="sm" color="neutral" variant="soft" :icon="copied ? 'i-heroicons-check' : 'i-heroicons-clipboard'" :aria-label="$t('digest.settings.copy')" @click="copyFeed" />
        </div>
        <UButton size="xs" color="neutral" variant="ghost" class="w-fit" :loading="busy === 'rotate'" @click="rotate">
          {{ $t('digest.settings.rotate') }}
        </UButton>
      </div>

      <!-- Bookmark stats email -->
      <div :class="card">
        <div :class="rowStack">
          <span class="flex flex-col min-w-0">
            <span class="text-sm font-medium text-neutral-800 dark:text-neutral-100">{{ $t('digest.settings.stats_title') }}</span>
            <span class="text-xs text-muted">{{ $t('digest.settings.stats_hint') }}</span>
          </span>
          <USelect
            :model-value="settings.statsEmail"
            :items="statsOptions"
            size="sm"
            class="w-40 shrink-0"
            :disabled="saving"
            @update:model-value="save({ statsEmail: $event })"
          />
        </div>
        <div :class="divider" />
        <div :class="rowStack">
          <UButton size="xs" color="neutral" variant="soft" icon="i-heroicons-chart-bar" class="w-fit" to="/insights">
            {{ $t('digest.settings.stats_open') }}
          </UButton>
          <UButton size="xs" color="neutral" variant="ghost" icon="i-heroicons-envelope" class="w-fit" :loading="busy === 'stats'" @click="sendStats">
            {{ $t('digest.settings.stats_send') }}
          </UButton>
        </div>
      </div>

      <UButton v-if="!onDigestPage" color="neutral" variant="soft" icon="i-heroicons-newspaper" class="w-fit" to="/app?feed=digest" @click="store.showSettingsModal = false">
        {{ $t('digest.settings.view_all') }}
      </UButton>
    </template>

    <p v-else class="text-sm text-muted">{{ $t('digest.settings.load_failed') }}</p>
  </div>
</template>

<script setup lang="ts">
import { useStore } from '~/stores/myStore'
import type { DigestSettings } from '~/composables/useDigest'

const emit = defineEmits<{ changed: [] }>()

const { t, locale } = useI18n()
const store = useStore()
const { fetchSettings, updateSettings, rotateFeed, emailMe } = useDigest()

// The settings modal's card styles are scoped to it, so they are spelled out here.
const card = 'flex flex-col rounded-xl bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700/70'
const row = 'flex flex-row items-center justify-between gap-3 px-4 py-3 text-left'
const rowStack = 'flex flex-col items-stretch gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3'
const divider = 'border-t border-neutral-200 dark:border-neutral-700/70'

const settings = ref<DigestSettings | null>(null)
const loading = ref(true)
const saving = ref(false)
const busy = ref<string | null>(null)
const copied = ref(false)
const onDigestPage = computed(() => store.rssScope === 'digest')

const frequencies = computed(() => [
  { label: t('digest.settings.morning'), value: 'morning' },
  { label: t('digest.settings.daily'), value: 'daily' },
  { label: t('digest.settings.weekly'), value: 'weekly' },
])
// Names from the platform, in the reader's language: nothing to translate or keep in step.
const weekdays = computed(() => {
  const fmt = new Intl.DateTimeFormat(locale.value, { weekday: 'long', timeZone: 'UTC' })
  return Array.from({ length: 7 }, (_, d) => ({ label: fmt.format(new Date(Date.UTC(2023, 0, 1 + d))), value: d }))
})
const styles = computed(() => DIGEST_STYLES.map((s) => ({ label: t(`digest.styles.${s}`), value: s })))
const statsOptions = computed(() => [
  { label: t('digest.settings.stats_weekly'), value: 'weekly' },
  { label: t('digest.settings.stats_monthly'), value: 'monthly' },
  { label: t('digest.settings.stats_off'), value: 'off' },
])

const formatDate = (iso: string) => new Date(iso).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' })

async function load() {
  try {
    settings.value = (await fetchSettings()).settings
    // A row that has never seen a browser keeps UTC, which would fire a 07:30 digest at the wrong hour.
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (zone && settings.value.timezone === 'UTC' && zone !== 'UTC') await save({ timezone: zone }, true)
  } catch {
    settings.value = null
  } finally {
    loading.value = false
  }
}

async function save(patch: Parameters<typeof updateSettings>[0], quiet = false) {
  saving.value = true
  try {
    settings.value = (await updateSettings(patch)).settings
    emit('changed')
  } catch {
    if (!quiet) store.showAlert({ message: t('digest.settings.save_failed'), type: 'danger' })
  } finally {
    saving.value = false
  }
}

function onTime(event: Event) {
  const value = (event.target as HTMLInputElement).value
  if (/^\d{2}:\d{2}$/.test(value) && value !== settings.value?.time) save({ time: value })
}

async function copyFeed() {
  if (!settings.value) return
  try {
    await navigator.clipboard.writeText(settings.value.feedUrl)
    copied.value = true
    setTimeout(() => { copied.value = false }, 1800)
  } catch {
    store.showAlert({ message: settings.value.feedUrl, type: 'info' })
  }
}

async function rotate() {
  busy.value = 'rotate'
  try {
    settings.value = (await rotateFeed()).settings
    store.showAlert({ message: t('digest.settings.rotated'), type: 'success' })
  } catch {
    store.showAlert({ message: t('digest.settings.save_failed'), type: 'danger' })
  } finally {
    busy.value = null
  }
}

async function sendStats() {
  busy.value = 'stats'
  try {
    const { sent } = await emailMe({ kind: 'stats' })
    store.showAlert({ message: t(sent ? 'digest.settings.stats_sent' : 'digest.settings.stats_failed'), type: sent ? 'success' : 'danger' })
  } catch {
    store.showAlert({ message: t('digest.settings.stats_failed'), type: 'danger' })
  } finally {
    busy.value = null
  }
}

onMounted(load)
</script>
