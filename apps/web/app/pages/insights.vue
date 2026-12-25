<template>
  <div class="min-h-dvh bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100">
    <header class="sticky top-0 z-20 backdrop-blur bg-neutral-50/80 dark:bg-neutral-950/80 border-b border-neutral-200/70 dark:border-neutral-800/70">
      <div class="max-w-5xl mx-auto px-4 py-3 flex items-center gap-3">
        <UButton color="neutral" variant="ghost" size="sm" icon="i-heroicons-arrow-left" to="/app" :label="$t('digest.back_to_app')" />
        <h1 class="text-lg font-bold flex-1 text-center sm:text-left sm:ml-2">{{ $t('insights.title') }}</h1>
        <div role="radiogroup" :aria-label="$t('insights.period')" class="flex items-center gap-0.5 rounded-full bg-neutral-200/70 dark:bg-neutral-800 p-0.5">
          <button
            v-for="p in periods"
            :key="p"
            type="button"
            role="radio"
            :aria-checked="period === p"
            class="rounded-full px-3 py-1 text-xs sm:text-sm font-medium transition-colors"
            :class="period === p ? 'bg-white dark:bg-neutral-600 shadow-sm' : 'text-neutral-500 dark:text-neutral-400'"
            @click="period = p"
          >{{ $t(`insights.period_${p}`) }}</button>
        </div>
      </div>
    </header>

    <main class="max-w-5xl mx-auto px-4 py-6">
      <div v-if="loading" class="grid gap-4 md:grid-cols-3">
        <USkeleton v-for="n in 6" :key="n" class="h-40 rounded-2xl" :class="n === 1 ? 'md:col-span-2' : ''" />
      </div>

      <p v-else-if="failed" class="text-center py-20 text-neutral-500">{{ $t('insights.load_failed') }}</p>

      <div v-else-if="stats" class="grid gap-4 md:grid-cols-3">
        <!-- Hero -->
        <section class="md:col-span-2 rounded-3xl p-6 sm:p-8 bg-gradient-to-br from-primary-600 to-primary-900 text-white flex flex-col gap-4">
          <div class="flex items-end gap-4">
            <div class="text-7xl sm:text-8xl font-black leading-none tabular-nums">{{ stats.total }}</div>
            <div class="pb-2">
              <div class="font-semibold">{{ $t('insights.bookmarks', { count: stats.total }) }}</div>
              <div v-if="stats.change !== null" class="text-sm opacity-85">{{ stats.change >= 0 ? '+' : '' }}{{ stats.change }}% {{ $t('insights.vs_before') }}</div>
            </div>
          </div>
          <p class="text-lg opacity-95 text-balance">{{ stats.summary }}</p>
          <div class="flex flex-wrap gap-2 mt-auto">
            <UButton color="neutral" variant="solid" class="bg-white text-neutral-900 hover:bg-neutral-100" icon="i-heroicons-play" :label="$t('insights.play_wrapped')" @click="showWrapped = true" />
            <span class="self-center text-sm opacity-80">{{ $t('insights.in_library', { count: stats.allTime }) }}</span>
          </div>
        </section>

        <!-- Persona -->
        <section class="rounded-3xl p-6 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex flex-col">
          <div class="text-xs uppercase tracking-[0.2em] text-neutral-500">{{ $t('insights.you_are') }}</div>
          <h2 class="font-serif text-3xl font-black leading-tight mt-2">{{ personaTitle }}</h2>
          <p class="mt-3 text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">{{ personaBlurb }}</p>
        </section>

        <!-- What was opened, read and done, next to what was saved. An older API does not send it. -->
        <section v-if="stats.activity" class="md:col-span-3 rounded-3xl p-6 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-500 mb-4">{{ $t('insights.activity.got_through') }}</h2>
          <dl class="flex flex-wrap gap-x-10 gap-y-4">
            <div v-for="row in activityRows" :key="row.label" class="flex flex-col-reverse">
              <dt class="text-sm text-neutral-500">{{ row.label }}</dt>
              <dd class="text-4xl font-black leading-none tabular-nums">{{ row.count }}</dd>
            </div>
          </dl>
          <p v-if="stats.activity.unopened" class="mt-4 text-sm text-neutral-500">{{ $t('insights.activity.unopened', { count: stats.activity.unopened }) }}</p>
        </section>

        <!-- Types -->
        <section class="rounded-3xl p-6 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-500 mb-4">{{ $t('insights.types_title') }}</h2>
          <p v-if="!stats.types.length" class="text-sm text-neutral-500">{{ $t('insights.nothing') }}</p>
          <ul v-else class="flex flex-col gap-3">
            <li v-for="row in stats.types.slice(0, 6)" :key="row.type" class="flex items-center gap-3 text-sm">
              <span class="w-20 shrink-0 truncate">{{ typeLabel(row.type) }}</span>
              <span class="flex-1 h-2 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden"><span class="block h-full rounded-full bg-primary-500" :style="{ width: `${Math.max(3, row.pct)}%` }" /></span>
              <span class="w-8 text-right tabular-nums text-neutral-500">{{ row.count }}</span>
            </li>
          </ul>
        </section>

        <!-- Heatmap + streak -->
        <section class="md:col-span-2 rounded-3xl p-6 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <div class="flex items-baseline justify-between gap-3 mb-4">
            <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-500">{{ $t('insights.heatmap') }}</h2>
            <span class="text-xs text-neutral-500">{{ $t('insights.streak_line', { current: stats.streak.current, longest: stats.streak.longest }) }}</span>
          </div>
          <InsightsHeatmap :days="stats.heatmap" />
        </section>

        <!-- Rhythm -->
        <section class="rounded-3xl p-6 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-500 mb-3">{{ $t('insights.rhythm') }}</h2>
          <p v-if="stats.rhythm.busiestWeekday !== null && stats.rhythm.busiestHour !== null" class="text-sm text-neutral-700 dark:text-neutral-300 mb-4">
            {{ $t('insights.rhythm_tip', { day: weekdayLabel(stats.rhythm.busiestWeekday), hour: hourLabel(stats.rhythm.busiestHour) }) }}
          </p>
          <div class="flex items-end gap-1.5 h-20" aria-hidden="true">
            <span v-for="(n, d) in stats.rhythm.weekdays" :key="d" class="flex-1 rounded-sm" :class="d === stats.rhythm.busiestWeekday ? 'bg-primary-500' : 'bg-neutral-300 dark:bg-neutral-700'" :style="{ height: `${Math.max(5, (n / weekdayMax) * 100)}%` }" />
          </div>
          <div class="mt-1 flex gap-1.5 text-[10px] text-neutral-500">
            <span v-for="d in 7" :key="d" class="flex-1 text-center">{{ weekdayLabel(d - 1, 'narrow') }}</span>
          </div>
        </section>

        <!-- Tags -->
        <section class="rounded-3xl p-6 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-500 mb-4">{{ $t('insights.tags_title') }}</h2>
          <p v-if="!stats.topTags.length" class="text-sm text-neutral-500">{{ $t('insights.nothing') }}</p>
          <div v-else class="flex flex-wrap gap-2">
            <span v-for="tag in stats.topTags" :key="tag.tag" class="rounded-full bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300 px-3 py-1 text-sm">
              #{{ tag.tag }} <span class="opacity-60 tabular-nums">{{ tag.count }}</span>
            </span>
          </div>
        </section>

        <!-- Sites -->
        <section class="rounded-3xl p-6 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-500 mb-4">{{ $t('insights.top_sites') }}</h2>
          <p v-if="!stats.topDomains.length" class="text-sm text-neutral-500">{{ $t('insights.nothing') }}</p>
          <ol v-else class="flex flex-col gap-2 text-sm">
            <li v-for="d in stats.topDomains" :key="d.domain" class="flex items-center gap-2">
              <span class="truncate flex-1">{{ d.domain }}</span>
              <span class="tabular-nums text-neutral-500">{{ d.count }}</span>
            </li>
          </ol>
        </section>

        <!-- Highlights -->
        <section v-if="stats.highlights.length" class="md:col-span-3 rounded-3xl p-6 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-500 mb-4">{{ $t('insights.highlights') }}</h2>
          <ul class="grid gap-4 md:grid-cols-3">
            <li v-for="h in stats.highlights" :key="h.title">
              <a :href="h.url || undefined" target="_blank" rel="noopener noreferrer" class="font-serif font-bold leading-snug hover:underline underline-offset-4">{{ h.title }}</a>
              <p v-if="h.summary" class="mt-1 text-sm text-neutral-600 dark:text-neutral-400 line-clamp-3">{{ h.summary }}</p>
            </li>
          </ul>
        </section>
      </div>
    </main>

    <InsightsWrapped v-if="showWrapped && stats" :stats="stats" @close="showWrapped = false" />
  </div>
</template>

<script setup lang="ts">
import type { BookmarkStats } from '~/composables/useDigest'

definePageMeta({ middleware: 'auth' })

type Period = BookmarkStats['period']
const periods: Period[] = ['weekly', 'monthly', 'year']

const { t, te, locale } = useI18n()
const route = useRoute()
const { fetchStats } = useDigest()
useHead(() => ({ title: t('insights.title') }))

const initial = String(route.query.period || '')
const period = ref<Period>((periods as string[]).includes(initial) ? (initial as Period) : 'weekly')
const stats = ref<BookmarkStats | null>(null)
const loading = ref(true)
const failed = ref(false)
const showWrapped = ref(route.query.wrapped === '1')

async function load() {
  loading.value = true
  failed.value = false
  try {
    stats.value = (await fetchStats(period.value, Intl.DateTimeFormat().resolvedOptions().timeZone)).stats
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}

watch(period, load)
onMounted(load)

const activityRows = computed(() => {
  const activity = stats.value?.activity
  if (!activity) return []
  return [
    { label: t('insights.activity.opened'), count: activity.opened },
    { label: t('insights.activity.articles', { count: activity.articlesRead }), count: activity.articlesRead },
    { label: t('insights.activity.todos_done', { count: activity.todosDone }), count: activity.todosDone }
  ]
})
const weekdayMax = computed(() => Math.max(1, ...(stats.value?.rhythm.weekdays ?? [1])))
const typeLabel = (type: string) => (te(`insights.types.${type}`) ? t(`insights.types.${type}`) : type.charAt(0).toUpperCase() + type.slice(1))
const weekdayLabel = (d: number, width: 'long' | 'narrow' = 'long') =>
  new Intl.DateTimeFormat(locale.value, { weekday: width, timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + d)))
const hourLabel = (h: number) => new Intl.DateTimeFormat(locale.value, { hour: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1, h)))
const personaKey = (field: 'title' | 'blurb') => `insights.persona.${stats.value?.bookmarkerType.id}.${field}`
const personaTitle = computed(() => (stats.value && te(personaKey('title')) ? t(personaKey('title')) : stats.value?.bookmarkerType.title))
const personaBlurb = computed(() => (stats.value && te(personaKey('blurb')) ? t(personaKey('blurb')) : stats.value?.bookmarkerType.blurb))
</script>
