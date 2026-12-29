<template>
  <article class="digest-magazine text-neutral-900 dark:text-neutral-50 bg-[#f6f1e9] dark:bg-neutral-950">
    <!-- Cover -->
    <header class="relative isolate overflow-hidden min-h-[78vh] flex items-end">
      <img v-if="cover?.image" :src="cover.image" alt="" class="absolute inset-0 -z-20 w-full h-full object-cover">
      <div
        v-else
        class="absolute inset-0 -z-20"
        :style="{ background: `linear-gradient(135deg, hsl(${hue} 70% 35%), hsl(${(hue + 60) % 360} 70% 18%))` }"
      />
      <div class="absolute inset-0 -z-10 bg-gradient-to-t from-black/85 via-black/35 to-black/10" />

      <div class="w-full max-w-5xl mx-auto px-6 pb-12 sm:pb-16 pt-24 text-white">
        <div class="text-[11px] uppercase tracking-[0.3em] opacity-80">
          {{ digestDate(payload.period.to, locale, { day: 'numeric', month: 'long', year: 'numeric' }) }}
        </div>
        <h1 class="font-serif font-black leading-[0.95] text-5xl sm:text-7xl md:text-8xl mt-4 text-balance">{{ payload.title }}</h1>
        <p v-if="payload.tagline" class="font-serif italic text-xl sm:text-2xl mt-5 max-w-2xl opacity-90 text-balance">{{ payload.tagline }}</p>
        <div class="mt-8 flex flex-wrap gap-x-5 gap-y-1 text-xs uppercase tracking-widest opacity-75">
          <span>{{ $t('digest.articles', { count: payload.stats.items }) }}</span>
          <span>{{ $t('digest.feeds', { count: payload.stats.feeds }) }}</span>
          <span>{{ $t('digest.minutes', { count: payload.stats.readingMinutes }) }}</span>
        </div>
      </div>
    </header>

    <!-- Intro + index -->
    <div class="max-w-5xl mx-auto px-6 py-14 grid gap-10 md:grid-cols-[1.6fr_1fr]">
      <p v-if="payload.intro" class="font-serif text-2xl sm:text-3xl leading-snug text-balance">{{ payload.intro }}</p>
      <nav class="md:border-l md:pl-8 border-neutral-300 dark:border-neutral-800" :aria-label="$t('digest.issue')">
        <div class="text-[11px] uppercase tracking-[0.25em] text-neutral-500 mb-3">{{ $t('digest.issue') }}</div>
        <ol class="space-y-2">
          <li v-for="(section, si) in payload.sections" :key="section.id" class="flex gap-3 items-baseline">
            <span class="font-serif text-sm text-neutral-400 tabular-nums">{{ String(si + 1).padStart(2, '0') }}</span>
            <a :href="`#digest-s-${si}`" class="font-semibold hover:underline underline-offset-4">{{ section.heading }}</a>
          </li>
        </ol>
      </nav>
    </div>

    <!-- Sections -->
    <section
      v-for="(section, si) in payload.sections"
      :id="`digest-s-${si}`"
      :key="section.id"
      class="max-w-5xl mx-auto px-6 pb-16"
    >
      <div class="flex items-end gap-5 border-t-4 border-neutral-900 dark:border-neutral-100 pt-4 mb-8">
        <span class="font-serif font-black text-6xl sm:text-7xl leading-none text-primary-600 dark:text-primary-400 tabular-nums">{{ String(si + 1).padStart(2, '0') }}</span>
        <div class="pb-1">
          <h2 class="text-2xl sm:text-3xl font-extrabold tracking-tight">{{ section.heading }}</h2>
          <p v-if="section.blurb" class="font-serif italic text-neutral-600 dark:text-neutral-400 mt-1">{{ section.blurb }}</p>
        </div>
      </div>

      <div class="grid gap-x-8 gap-y-10 md:grid-cols-2">
        <a
          v-for="(item, ii) in section.items"
          :key="item.id"
          :href="httpUrl(item.link)"
          target="_blank"
          rel="noopener noreferrer"
          :data-story-id="item.id"
          class="group block"
          :class="ii === 0 ? 'md:col-span-2 md:grid md:grid-cols-[1.3fr_1fr] md:gap-8 md:items-center' : ''"
          @click="onStory($event, item)"
        >
          <div
            v-if="item.image"
            class="overflow-hidden bg-neutral-200 dark:bg-neutral-800"
            :class="ii === 0 ? 'aspect-[4/3] md:aspect-[3/2]' : 'aspect-[16/10] mb-4'"
          >
            <img :src="item.image" alt="" loading="lazy" class="w-full h-full object-cover transition duration-500 group-hover:scale-105">
          </div>
          <div :class="item.image && ii === 0 ? 'mt-4 md:mt-0' : ''">
            <div class="text-[11px] uppercase tracking-[0.2em] text-primary-600 dark:text-primary-400 font-bold">{{ item.source || digestHost(item.link) }}</div>
            <h3
              class="font-serif font-bold leading-tight mt-2 group-hover:underline underline-offset-4 decoration-2 text-balance"
              :class="ii === 0 ? 'text-3xl sm:text-4xl' : 'text-2xl'"
            >{{ item.title }}</h3>
            <p v-if="item.blurb" class="mt-3 text-[15px] leading-relaxed text-neutral-700 dark:text-neutral-300">{{ item.blurb }}</p>
          </div>
        </a>
      </div>
    </section>

    <footer class="max-w-5xl mx-auto px-6 pb-14 text-xs uppercase tracking-[0.25em] text-neutral-500">
      {{ $t(`digest.ai_${payload.ai.source}`) }}
    </footer>
  </article>
</template>

<script setup lang="ts">
import type { DigestPayload } from '~/composables/useDigest'

const props = defineProps<{ payload: DigestPayload }>()
const { locale } = useI18n()
const onStory = useDigestStoryClick()

/** The first article with a picture is the cover; an issue without any gets a colour field. */
const cover = computed(() => props.payload.sections.flatMap((s) => s.items).find((i) => i.image) ?? null)
const hue = computed(() => digestHue(props.payload.title))
</script>
