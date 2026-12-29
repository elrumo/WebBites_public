<template>
  <div class="digest-bento mx-auto max-w-6xl px-4 py-8 sm:py-12 text-neutral-900 dark:text-neutral-50">
    <div class="grid gap-3 sm:gap-4 grid-cols-2 md:grid-cols-4 grid-flow-dense auto-rows-[minmax(9rem,auto)]">
      <!-- Title tile -->
      <div class="col-span-2 md:col-span-2 md:row-span-2 rounded-3xl p-6 sm:p-8 flex flex-col justify-between bg-neutral-900 text-white dark:bg-white dark:text-neutral-900">
        <div class="text-[11px] uppercase tracking-[0.25em] opacity-70">
          {{ digestDate(payload.period.to, locale, { weekday: 'long', day: 'numeric', month: 'long' }) }}
        </div>
        <div>
          <h1 class="text-4xl sm:text-5xl font-black leading-[1.02] tracking-tight text-balance">{{ payload.title }}</h1>
          <p v-if="payload.tagline" class="mt-3 text-lg opacity-80 text-balance">{{ payload.tagline }}</p>
        </div>
      </div>

      <!-- Intro tile -->
      <div v-if="payload.intro" class="col-span-2 md:col-span-2 rounded-3xl p-6 bg-primary-100 text-primary-950 dark:bg-primary-950/60 dark:text-primary-100">
        <p class="text-[15px] sm:text-base leading-relaxed">{{ payload.intro }}</p>
      </div>

      <!-- Stat tiles -->
      <div class="rounded-3xl p-5 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex flex-col justify-between">
        <div class="text-5xl font-black tabular-nums">{{ payload.stats.items }}</div>
        <div class="text-xs uppercase tracking-widest text-neutral-500">{{ $t('digest.articles_label') }}</div>
      </div>
      <div class="rounded-3xl p-5 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex flex-col justify-between">
        <div class="text-5xl font-black tabular-nums">{{ payload.stats.readingMinutes }}</div>
        <div class="text-xs uppercase tracking-widest text-neutral-500">{{ $t('digest.minutes_label') }}</div>
      </div>

      <!-- Article tiles: the first three are big, the rest are small. -->
      <a
        v-for="(entry, n) in flat"
        :key="entry.item.id"
        :href="httpUrl(entry.item.link)"
        target="_blank"
        rel="noopener noreferrer"
        :data-story-id="entry.item.id"
        class="group relative overflow-hidden rounded-3xl p-5 flex flex-col justify-end min-h-[11rem] focus-visible:outline-2 outline-primary-500"
        :class="tileClass(n)"
        :style="entry.item.image ? undefined : { background: `linear-gradient(145deg, hsl(${digestHue(entry.item.id)} 70% 92%), hsl(${(digestHue(entry.item.id) + 40) % 360} 70% 84%))` }"
        @click="onStory($event, entry.item)"
      >
        <img v-if="entry.item.image" :src="entry.item.image" alt="" loading="lazy" class="absolute inset-0 w-full h-full object-cover transition duration-500 group-hover:scale-105">
        <div v-if="entry.item.image" class="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
        <div class="relative" :class="entry.item.image ? 'text-white' : 'text-neutral-900'">
          <div class="text-[10px] uppercase tracking-[0.2em] opacity-80 mb-1.5">{{ entry.section.heading }}</div>
          <h3 class="font-bold leading-snug text-balance" :class="n < 3 ? 'text-xl sm:text-2xl' : 'text-base'">{{ entry.item.title }}</h3>
          <p v-if="n < 3 && entry.item.blurb" class="mt-2 text-sm opacity-90 line-clamp-3">{{ entry.item.blurb }}</p>
          <div class="mt-2 text-[11px] opacity-75">{{ entry.item.source || digestHost(entry.item.link) }}</div>
        </div>
      </a>
    </div>

    <p class="mt-8 text-center text-xs uppercase tracking-[0.25em] text-neutral-500">{{ $t(`digest.ai_${payload.ai.source}`) }}</p>
  </div>
</template>

<script setup lang="ts">
import type { DigestPayload } from '~/composables/useDigest'

const props = defineProps<{ payload: DigestPayload }>()
const { locale } = useI18n()
const onStory = useDigestStoryClick()

const flat = computed(() => digestFlatItems(props.payload))

/** Big tiles span more of the grid; the rest are single cells, so the board has a rhythm. */
const tileClass = (n: number) => {
  if (n === 0) return 'col-span-2 md:col-span-2 md:row-span-2 min-h-[18rem]'
  if (n === 1 || n === 2) return 'col-span-2 md:col-span-2'
  return 'col-span-1'
}
</script>
