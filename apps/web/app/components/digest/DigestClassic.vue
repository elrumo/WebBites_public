<template>
  <article class="digest-classic mx-auto max-w-2xl px-5 py-10 sm:py-14 text-neutral-900 dark:text-neutral-100">
    <header class="text-center">
      <div class="flex items-center gap-4 text-[11px] uppercase tracking-[0.22em] text-neutral-500 dark:text-neutral-400">
        <span class="h-px flex-1 bg-neutral-300 dark:bg-neutral-700" />
        <span>{{ digestDate(payload.period.to, locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) }}</span>
        <span class="h-px flex-1 bg-neutral-300 dark:bg-neutral-700" />
      </div>
      <h1 class="font-serif text-4xl sm:text-5xl font-bold leading-[1.08] mt-6 text-balance">{{ payload.title }}</h1>
      <p v-if="payload.tagline" class="font-serif italic text-lg sm:text-xl text-neutral-600 dark:text-neutral-300 mt-3 text-balance">{{ payload.tagline }}</p>
      <div class="mt-5 border-y border-neutral-300 dark:border-neutral-700 py-2 text-xs text-neutral-500 dark:text-neutral-400 tracking-wide">
        {{ $t('digest.articles', { count: payload.stats.items }) }}
        <span class="mx-1.5">·</span>
        {{ $t('digest.feeds', { count: payload.stats.feeds }) }}
        <span class="mx-1.5">·</span>
        {{ $t('digest.minutes', { count: payload.stats.readingMinutes }) }}
      </div>
    </header>

    <p v-if="payload.intro" class="digest-classic-intro font-serif text-lg leading-relaxed mt-8 text-neutral-800 dark:text-neutral-200">
      {{ payload.intro }}
    </p>

    <section v-for="(section, si) in payload.sections" :key="section.id" class="mt-12">
      <div class="flex items-baseline gap-3 border-b-2 border-neutral-900 dark:border-neutral-100 pb-1.5">
        <h2 class="text-[13px] font-bold uppercase tracking-[0.18em]">{{ section.heading }}</h2>
      </div>
      <p v-if="section.blurb" class="font-serif italic text-neutral-600 dark:text-neutral-400 mt-3">{{ section.blurb }}</p>

      <ol class="mt-5 divide-y divide-neutral-200 dark:divide-neutral-800">
        <li v-for="(item, ii) in section.items" :key="item.id" class="py-5 first:pt-0">
          <a :href="httpUrl(item.link)" target="_blank" rel="noopener noreferrer" :data-story-id="item.id" class="group block" @click="onStory($event, item)">
            <img
              v-if="si === 0 && ii === 0 && item.image"
              :src="item.image"
              alt=""
              loading="lazy"
              class="w-full max-h-80 object-cover rounded-sm mb-4 grayscale-[20%] group-hover:grayscale-0 transition"
            >
            <h3
              class="font-serif font-bold leading-snug group-hover:underline decoration-1 underline-offset-4"
              :class="si === 0 && ii === 0 ? 'text-2xl sm:text-3xl' : 'text-xl'"
            >{{ item.title }}</h3>
            <div class="mt-1 flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
              <img v-if="item.sourceIcon" :src="item.sourceIcon" alt="" class="w-3.5 h-3.5 rounded-sm">
              <span class="font-semibold uppercase tracking-wider">{{ item.source || digestHost(item.link) }}</span>
              <span v-if="item.publishedAt">· {{ digestAgo(item.publishedAt, locale) }}</span>
            </div>
            <p v-if="item.blurb" class="mt-2 text-[15px] leading-relaxed text-neutral-700 dark:text-neutral-300">{{ item.blurb }}</p>
          </a>
        </li>
      </ol>
    </section>

    <footer class="mt-14 border-t border-neutral-300 dark:border-neutral-700 pt-5 text-center text-xs text-neutral-500 dark:text-neutral-400">
      {{ $t(`digest.ai_${payload.ai.source}`) }}
    </footer>
  </article>
</template>

<script setup lang="ts">
import type { DigestPayload } from '~/composables/useDigest'

defineProps<{ payload: DigestPayload }>()
const { locale } = useI18n()
const onStory = useDigestStoryClick()
</script>

<style>
/* Plain CSS: @apply in scoped/scss blocks is dropped (see the project notes). */
.digest-classic-intro::first-letter {
  float: left;
  font-size: 3.6em;
  line-height: 0.85;
  font-weight: 700;
  padding: 0.06em 0.1em 0 0;
}
</style>
