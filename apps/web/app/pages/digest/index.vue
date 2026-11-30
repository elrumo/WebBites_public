<template>
  <div class="min-h-dvh bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100">
    <header class="sticky top-0 z-20 backdrop-blur bg-neutral-50/80 dark:bg-neutral-950/80 border-b border-neutral-200/70 dark:border-neutral-800/70">
      <div class="max-w-6xl mx-auto px-4 py-3 flex items-center gap-3">
        <UButton color="neutral" variant="ghost" size="sm" icon="i-heroicons-arrow-left" to="/app" :label="$t('digest.back_to_app')" />
        <h1 class="text-lg font-bold flex-1 text-center sm:text-left sm:ml-2">{{ $t('digest.title') }}</h1>
        <UButton color="neutral" variant="ghost" size="sm" icon="i-heroicons-chart-bar" to="/insights" :label="$t('insights.nav')" class="hidden sm:inline-flex" />
        <UButton size="sm" icon="i-heroicons-sparkles" :loading="generating" :label="$t('digest.generate_now')" @click="generate" />
      </div>
    </header>

    <main class="max-w-6xl mx-auto px-4 py-6 grid gap-8 lg:grid-cols-[1fr_22rem] items-start">
      <section aria-labelledby="past-digests">
        <h2 id="past-digests" class="text-sm font-semibold uppercase tracking-wider text-neutral-500 mb-4">{{ $t('digest.past') }}</h2>

        <div v-if="loading" class="grid gap-4 sm:grid-cols-2">
          <USkeleton v-for="n in 4" :key="n" class="h-56 rounded-2xl" />
        </div>

        <div v-else-if="!digests.length" class="rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700 p-10 text-center">
          <UIcon name="i-heroicons-newspaper" class="w-10 h-10 text-neutral-400" />
          <p class="mt-3 font-semibold">{{ $t('digest.empty_title') }}</p>
          <p class="mt-1 text-sm text-neutral-500 max-w-sm mx-auto">{{ $t('digest.empty_text') }}</p>
        </div>

        <div v-else class="grid gap-4 sm:grid-cols-2">
          <NuxtLink
            v-for="d in digests"
            :key="d.id"
            :to="`/digest/${d.id}`"
            class="group rounded-2xl overflow-hidden bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:shadow-lg transition-shadow flex flex-col"
          >
            <div class="aspect-[16/9] overflow-hidden bg-neutral-200 dark:bg-neutral-800">
              <img v-if="d.cover" :src="d.cover" alt="" loading="lazy" class="w-full h-full object-cover transition duration-500 group-hover:scale-105">
              <div v-else class="w-full h-full" :style="{ background: `linear-gradient(135deg, hsl(${digestHue(d.id)} 70% 45%), hsl(${(digestHue(d.id) + 60) % 360} 70% 22%))` }" />
            </div>
            <div class="p-4 flex flex-col gap-1.5 flex-1">
              <div class="text-xs text-neutral-500">{{ digestDate(d.createdAt, locale, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) }}</div>
              <h3 class="font-serif font-bold text-lg leading-snug line-clamp-2">{{ d.title }}</h3>
              <p v-if="d.tagline" class="text-sm text-neutral-600 dark:text-neutral-400 line-clamp-2">{{ d.tagline }}</p>
              <div class="mt-auto pt-2 flex items-center gap-2 text-xs text-neutral-500">
                <span>{{ $t('digest.articles', { count: d.itemCount }) }}</span>
                <UBadge v-if="d.aiSource === 'device'" color="neutral" variant="subtle" size="sm">{{ $t('digest.badge_device') }}</UBadge>
              </div>
            </div>
          </NuxtLink>
        </div>

        <div v-if="nextBefore" class="mt-6 text-center">
          <UButton color="neutral" variant="soft" :loading="loadingMore" :label="$t('digest.load_more')" @click="loadMore" />
        </div>
      </section>

      <aside class="lg:sticky lg:top-20 rounded-2xl bg-neutral-100/70 dark:bg-neutral-900/60 p-4" aria-labelledby="digest-settings-title">
        <h2 id="digest-settings-title" class="font-bold mb-3">{{ $t('digest.settings.title') }}</h2>
        <SettingsDigest @changed="refresh" />
      </aside>
    </main>
  </div>
</template>

<script setup lang="ts">
import { useStore } from '~/stores/myStore'
import type { DigestSummary } from '~/composables/useDigest'

definePageMeta({ middleware: 'auth' })

const { t, locale } = useI18n()
const store = useStore()
const { listDigests, generateDigest } = useDigest()
useHead(() => ({ title: t('digest.title') }))

const digests = ref<DigestSummary[]>([])
const nextBefore = ref<string | null>(null)
const loading = ref(true)
const loadingMore = ref(false)
const generating = ref(false)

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
    if (digest) await navigateTo(`/digest/${digest.id}`)
    else store.showAlert({ message: t('digest.nothing_new'), type: 'info' })
  } catch (error: any) {
    const cooldown = error?.statusCode === 429 || error?.data?.skipped === 'cooldown'
    store.showAlert({ message: t(cooldown ? 'digest.cooldown' : 'digest.generate_failed'), type: cooldown ? 'info' : 'danger' })
  } finally {
    generating.value = false
  }
}

onMounted(refresh)
</script>
