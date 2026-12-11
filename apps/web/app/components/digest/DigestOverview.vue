<template>
  <div class="digest-overview">
    <!-- Large title, the way the Mac app's lists open: today's date above it,
         the schedule under it, and the two things to do on the right. -->
    <header class="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div class="min-w-0">
        <p class="text-[13px] font-semibold uppercase tracking-wide text-neutral-400 dark:text-neutral-500 h-5 m-0">{{ today }}</p>
        <h1 class="text-[2.125rem] leading-tight font-bold tracking-tight text-neutral-900 dark:text-white m-0">{{ $t('digest.title') }}</h1>
        <p v-if="settings" class="mt-1 flex items-center gap-1.5 text-sm text-neutral-500 dark:text-neutral-400 m-0">
          <template v-if="settings.enabled">
            <UIcon name="i-tabler-clock" class="w-4 h-4 flex-shrink-0" />
            <span class="truncate">
              <template v-if="settings.nextRunAt">{{ $t('digest.settings.next', { time: when(settings.nextRunAt) }) }} · </template>{{ $t(`digest.settings.${settings.frequency}`) }}
            </span>
          </template>
          <template v-else>
            <UIcon name="i-tabler-bell-off" class="w-4 h-4 flex-shrink-0" />
            <span>{{ $t('digest.status_off') }}</span>
            <button type="button" class="font-medium text-primary-600 dark:text-primary-400 hover:underline" @click="settingsOpen = true">
              {{ $t('digest.turn_on') }}
            </button>
          </template>
        </p>
      </div>

      <div class="flex items-center gap-1.5">
        <UTooltip :text="$t('insights.nav')">
          <UButton color="neutral" variant="ghost" icon="i-tabler-chart-bar" square to="/insights" :aria-label="$t('insights.nav')" />
        </UTooltip>
        <UTooltip :text="$t('navigation.settings')">
          <UButton color="neutral" variant="ghost" icon="i-tabler-settings" square :aria-label="$t('navigation.settings')" @click="settingsOpen = true" />
        </UTooltip>
        <UButton
          color="neutral"
          icon="i-tabler-sparkles"
          class="rounded-full px-4"
          :loading="generating"
          :label="$t('digest.generate_now')"
          @click="generate"
        />
      </div>
    </header>

    <div v-if="loading" class="flex flex-col gap-8">
      <USkeleton class="h-80 w-full rounded-3xl" />
      <div class="flex flex-col gap-3">
        <USkeleton class="h-6 w-28 rounded" />
        <USkeleton class="h-56 w-full rounded-2xl" />
      </div>
    </div>

    <div v-else-if="!digests.length" class="digest-overview-empty">
      <span class="flex items-center justify-center w-16 h-16 rounded-2xl bg-white dark:bg-neutral-800 shadow-sm ring-1 ring-black/5 dark:ring-white/10">
        <UIcon name="i-tabler-news" class="w-8 h-8 text-neutral-400" />
      </span>
      <p class="mt-5 text-lg font-semibold m-0">{{ $t('digest.empty_title') }}</p>
      <p class="mt-1.5 text-sm text-neutral-500 max-w-sm m-0">{{ $t('digest.empty_text') }}</p>
      <div class="mt-6 flex flex-wrap justify-center gap-2">
        <UButton color="neutral" icon="i-tabler-sparkles" class="rounded-full px-4" :loading="generating" :label="$t('digest.generate_now')" @click="generate" />
        <UButton color="neutral" variant="soft" icon="i-tabler-settings" class="rounded-full px-4" :label="$t('navigation.settings')" @click="settingsOpen = true" />
      </div>
    </div>

    <template v-else>
      <!-- The newest issue is the cover of the page. -->
      <section :aria-label="$t('digest.latest')">
        <h2 class="digest-overview-heading">{{ $t('digest.latest') }}</h2>
        <button type="button" class="digest-hero group" :aria-busy="opening === latest.id" @click="$emit('open', latest.id)">
          <img
            v-if="latest.cover"
            :src="latest.cover"
            alt=""
            class="absolute inset-0 -z-20 w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.03]"
          >
          <div v-else class="absolute inset-0 -z-20" :style="{ background: gradient(latest.id) }" />
          <div class="absolute inset-0 -z-10 bg-gradient-to-t from-black/85 via-black/35 to-black/0" />

          <div class="mt-auto w-full p-6 sm:p-8 text-left text-white">
            <p class="text-xs font-semibold uppercase tracking-[0.2em] text-white/70 m-0">{{ fullDate(latest.createdAt) }}</p>
            <h3 class="font-serif text-3xl sm:text-[2.6rem] font-bold leading-[1.08] mt-2 max-w-3xl text-balance m-0">{{ latest.title }}</h3>
            <p v-if="latest.tagline" class="mt-2 text-[15px] sm:text-base text-white/85 max-w-2xl line-clamp-2 m-0">{{ latest.tagline }}</p>
            <div class="mt-5 flex items-center gap-2">
              <span class="digest-hero-pill">{{ $t('digest.articles', { count: latest.itemCount }) }}</span>
              <span v-if="latest.aiSource === 'device'" class="digest-hero-pill">{{ $t('digest.badge_device') }}</span>
              <span class="digest-hero-pill digest-hero-pill--action ml-auto">
                <UIcon v-if="opening === latest.id" name="i-tabler-loader-2" class="w-4 h-4 animate-spin" />
                <UIcon v-else name="i-tabler-arrow-right" class="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </div>
        </button>
      </section>

      <!-- Older issues as one inset list, the way Settings and Mail group rows. -->
      <section v-if="earlier.length" :aria-label="$t('digest.earlier')">
        <h2 class="digest-overview-heading">{{ $t('digest.earlier') }}</h2>
        <ul class="digest-overview-list">
          <li v-for="(d, n) in earlier" :key="d.id">
            <button type="button" class="digest-row group" :aria-busy="opening === d.id" @click="$emit('open', d.id)">
              <span class="digest-row-thumb">
                <img v-if="d.cover" :src="d.cover" alt="" loading="lazy" class="w-full h-full object-cover">
                <span v-else class="block w-full h-full" :style="{ background: gradient(d.id) }" />
              </span>
              <span class="digest-row-main" :class="{ 'digest-row-main--first': n === 0 }">
                <span class="flex flex-col min-w-0 flex-1">
                  <span class="text-[15px] font-semibold text-neutral-900 dark:text-neutral-100 truncate">{{ d.title }}</span>
                  <span v-if="d.tagline" class="text-sm text-neutral-500 dark:text-neutral-400 truncate">{{ d.tagline }}</span>
                  <span class="mt-0.5 text-xs text-neutral-400 dark:text-neutral-500 truncate">
                    {{ shortDate(d.createdAt) }} · {{ $t('digest.articles', { count: d.itemCount }) }}
                  </span>
                </span>
                <UIcon
                  :name="opening === d.id ? 'i-tabler-loader-2' : 'i-tabler-chevron-right'"
                  class="w-4 h-4 flex-shrink-0 text-neutral-300 dark:text-neutral-600"
                  :class="{ 'animate-spin': opening === d.id }"
                />
              </span>
            </button>
          </li>
        </ul>

        <div v-if="nextBefore" class="mt-4 flex justify-center">
          <UButton color="neutral" variant="ghost" :loading="loadingMore" :label="$t('digest.load_more')" @click="loadMore" />
        </div>
      </section>
    </template>

    <USlideover
      v-model:open="settingsOpen"
      :title="$t('digest.settings.title')"
      :description="$t('digest.settings.description')"
    >
      <template #body>
        <SettingsDigest @changed="$emit('settings-changed')" />
      </template>
    </USlideover>
  </div>
</template>

<script setup lang="ts">
import { useStore } from '~/stores/myStore'
import type { DigestSettings, DigestSummary } from '~/composables/useDigest'

defineProps<{ settings: DigestSettings | null; opening: string | null }>()
const emit = defineEmits<{ open: [id: string]; 'settings-changed': [] }>()

const { t, locale } = useI18n()
const store = useStore()
const { listDigests, generateDigest } = useDigest()

const digests = ref<DigestSummary[]>([])
const nextBefore = ref<string | null>(null)
const loading = ref(true)
const loadingMore = ref(false)
const generating = ref(false)
const settingsOpen = ref(false)
// Set once mounted: the server's clock and time zone are not the reader's.
const today = ref('')

const latest = computed(() => digests.value[0]!)
const earlier = computed(() => digests.value.slice(1))

const gradient = (seed: string) => {
  const h = digestHue(seed)
  return `linear-gradient(135deg, hsl(${h} 70% 45%), hsl(${(h + 60) % 360} 70% 22%))`
}
const fullDate = (iso: string | null) => digestDate(iso, locale.value, { weekday: 'long', day: 'numeric', month: 'long' })
const shortDate = (iso: string | null) => digestDate(iso, locale.value, { weekday: 'short', day: 'numeric', month: 'short' })
const when = (iso: string) => new Date(iso).toLocaleString(locale.value, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

async function refresh() {
  try {
    const page = await listDigests()
    digests.value = page.digests
    nextBefore.value = page.nextBefore
  } catch {
    store.showAlert({ message: t('digest.load_failed'), type: 'danger' })
  } finally {
    loading.value = false
  }
}

async function loadMore() {
  loadingMore.value = true
  try {
    const page = await listDigests(nextBefore.value)
    digests.value.push(...page.digests)
    nextBefore.value = page.nextBefore
  } catch {
    store.showAlert({ message: t('digest.load_failed'), type: 'danger' })
  } finally {
    loadingMore.value = false
  }
}

async function generate() {
  generating.value = true
  try {
    const { digest } = await generateDigest()
    if (digest) {
      const { payload: _payload, ...summary } = digest
      digests.value.unshift(summary)
      emit('open', digest.id)
    } else {
      store.showAlert({ message: t('digest.nothing_new'), type: 'info' })
    }
  } catch (error: any) {
    const cooldown = error?.statusCode === 429 || error?.data?.skipped === 'cooldown'
    store.showAlert({ message: t(cooldown ? 'digest.cooldown' : 'digest.generate_failed'), type: cooldown ? 'info' : 'danger' })
  } finally {
    generating.value = false
  }
}

/** A digest deleted from its own page leaves the list without a refetch. */
const remove = (id: string) => {
  digests.value = digests.value.filter(d => d.id !== id)
}

defineExpose({ remove })

onMounted(() => {
  today.value = new Date().toLocaleDateString(locale.value, { weekday: 'long', day: 'numeric', month: 'long' })
  refresh()
})
</script>

<style scoped>
@reference "../../assets/css/tailwind.css";

.digest-overview {
  @apply flex flex-col gap-8 max-w-4xl mx-auto px-5 sm:px-8 pt-8 pb-12 text-neutral-900 dark:text-neutral-100;
}

.digest-overview-heading {
  @apply text-xl font-bold tracking-tight mb-3 m-0;
}

.digest-overview-empty {
  @apply flex flex-col items-center text-center py-16 px-6;
}

.digest-hero {
  @apply relative isolate flex w-full min-h-[18rem] sm:min-h-[24rem] overflow-hidden
    rounded-3xl text-left
    shadow-lg shadow-neutral-900/10 ring-1 ring-black/5
    transition-[transform,box-shadow] duration-300 ease-out
    hover:shadow-xl hover:shadow-neutral-900/15
    active:scale-[0.99]
    focus-visible:outline-2 focus-visible:outline-offset-4 outline-primary-500;
}

.digest-hero-pill {
  @apply inline-flex items-center h-7 px-3 rounded-full text-xs font-medium text-white bg-white/15 backdrop-blur-md ring-1 ring-white/20;
}

.digest-hero-pill--action {
  @apply w-9 h-9 px-0 justify-center bg-white text-neutral-900 ring-0;
}

.digest-overview-list {
  @apply flex flex-col m-0 p-0 list-none overflow-hidden rounded-2xl
    bg-white dark:bg-neutral-800/60
    ring-1 ring-black/[0.06] dark:ring-white/[0.06]
    shadow-sm shadow-neutral-900/5;
}

.digest-row {
  @apply flex items-center gap-3.5 w-full pl-3.5 text-left
    transition-colors duration-150
    hover:bg-neutral-50 dark:hover:bg-white/[0.04]
    active:bg-neutral-100 dark:active:bg-white/[0.07]
    focus-visible:outline-2 focus-visible:-outline-offset-2 outline-primary-500;
}

.digest-row-thumb {
  @apply block w-14 h-14 my-3 flex-shrink-0 overflow-hidden rounded-xl bg-neutral-200 dark:bg-neutral-700;
}

/* The hairline between rows starts where the text does, as in an inset list. */
.digest-row-main {
  @apply flex items-center gap-3 flex-1 min-w-0 self-stretch py-3 pr-3.5
    border-t border-neutral-200/80 dark:border-white/[0.07];
}

.digest-row-main--first {
  @apply border-transparent;
}
</style>
