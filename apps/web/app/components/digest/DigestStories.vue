<template>
  <div class="digest-stories flex flex-col items-center py-4 sm:py-8 px-3">
    <div
      class="relative w-full max-w-[26rem] aspect-[9/16] max-h-[calc(100dvh-13rem)] rounded-[2rem] overflow-hidden shadow-2xl text-white select-none touch-manipulation"
      role="group"
      :aria-label="payload.title"
      tabindex="0"
      @keydown.right.prevent="next"
      @keydown.left.prevent="prev"
      @pointerdown="paused = true"
      @pointerup="paused = false"
      @pointerleave="paused = false"
    >
      <!-- Slides cross-fade; the background belongs to the slide so the colour changes with it. -->
      <Transition name="digest-story" mode="out-in">
        <div
          :key="index"
          class="absolute inset-0 flex flex-col justify-end p-7 pb-10"
          :data-story-id="slide.kind === 'item' ? slide.item.id : undefined"
          :style="{ background: slide.background }"
        >
          <img v-if="slide.image" :src="slide.image" alt="" class="absolute inset-0 w-full h-full object-cover -z-10">
          <div v-if="slide.image" class="absolute inset-0 -z-10 bg-gradient-to-t from-black/90 via-black/40 to-black/20" />

          <template v-if="slide.kind === 'cover'">
            <div class="text-[11px] uppercase tracking-[0.3em] opacity-80">{{ digestDate(payload.period.to, locale, { weekday: 'long', day: 'numeric', month: 'long' }) }}</div>
            <h1 class="font-serif font-black text-5xl leading-[0.98] mt-4 text-balance">{{ payload.title }}</h1>
            <p v-if="payload.tagline" class="font-serif italic text-lg mt-4 opacity-90 text-balance">{{ payload.tagline }}</p>
            <div class="mt-8 text-xs uppercase tracking-widest opacity-75">
              {{ $t('digest.articles', { count: payload.stats.items }) }} · {{ $t('digest.minutes', { count: payload.stats.readingMinutes }) }}
            </div>
          </template>

          <template v-else-if="slide.kind === 'intro'">
            <p class="font-serif text-3xl leading-snug text-balance">{{ payload.intro }}</p>
          </template>

          <template v-else-if="slide.kind === 'section'">
            <div class="font-serif font-black text-8xl leading-none opacity-30 tabular-nums">{{ String(slide.number).padStart(2, '0') }}</div>
            <h2 class="text-4xl font-extrabold leading-tight mt-2 text-balance">{{ slide.heading }}</h2>
            <p v-if="slide.blurb" class="font-serif italic text-lg mt-3 opacity-90">{{ slide.blurb }}</p>
          </template>

          <template v-else-if="slide.kind === 'item'">
            <div class="flex items-center gap-2 text-xs uppercase tracking-[0.2em] opacity-85">
              <img v-if="slide.item.sourceIcon" :src="slide.item.sourceIcon" alt="" class="w-4 h-4 rounded-sm">
              <span>{{ slide.item.source || digestHost(slide.item.link) }}</span>
            </div>
            <h2 class="font-serif font-bold text-3xl leading-tight mt-3 text-balance">{{ slide.item.title }}</h2>
            <p v-if="slide.item.blurb" class="text-base leading-relaxed mt-4 opacity-90">{{ slide.item.blurb }}</p>
            <a
              :href="httpUrl(slide.item.link)"
              target="_blank"
              rel="noopener noreferrer"
              class="mt-6 self-start inline-flex items-center gap-2 rounded-full bg-white text-neutral-900 px-5 py-2.5 text-sm font-semibold"
              @click.stop="onStory($event, slide.item)"
              @pointerdown.stop
            >
              {{ $t('digest.open_article') }}
              <UIcon name="i-heroicons-arrow-up-right" class="w-4 h-4" />
            </a>
          </template>

          <template v-else>
            <h2 class="font-serif font-black text-4xl leading-tight text-balance">{{ $t('digest.end_title') }}</h2>
            <p class="mt-3 text-base opacity-90">{{ $t('digest.end_text') }}</p>
            <button
              type="button"
              class="mt-6 self-start rounded-full border border-white/60 px-5 py-2.5 text-sm font-semibold"
              @click.stop="restart"
              @pointerdown.stop
            >
              {{ $t('digest.replay') }}
            </button>
          </template>
        </div>
      </Transition>

      <!-- Progress -->
      <div class="absolute top-3 inset-x-4 flex gap-1 z-10" aria-hidden="true">
        <div v-for="(_, i) in slides" :key="i" class="h-[3px] flex-1 rounded-full bg-white/30 overflow-hidden">
          <div class="h-full bg-white" :style="{ width: i < index ? '100%' : i === index ? `${progress}%` : '0%' }" />
        </div>
      </div>

      <!-- Tap zones -->
      <button type="button" class="absolute inset-y-0 left-0 w-1/3 z-[5] cursor-w-resize" :aria-label="$t('digest.previous')" @click="prev" />
      <button type="button" class="absolute inset-y-0 right-0 w-1/3 z-[5] cursor-e-resize" :aria-label="$t('digest.next')" @click="next" />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { DigestPayload, DigestItem } from '~/composables/useDigest'

const props = defineProps<{ payload: DigestPayload }>()
const { locale } = useI18n()
const onStory = useDigestStoryClick()

type Slide =
  | { kind: 'cover'; background: string; image: string | null }
  | { kind: 'intro'; background: string; image: null }
  | { kind: 'section'; background: string; image: null; number: number; heading: string; blurb: string }
  | { kind: 'item'; background: string; image: string | null; item: DigestItem }
  | { kind: 'end'; background: string; image: null }

const gradient = (seed: string) => {
  const h = digestHue(seed)
  return `linear-gradient(160deg, hsl(${h} 65% 38%), hsl(${(h + 50) % 360} 70% 16%))`
}

const ITEMS_PER_SECTION = 3

const slides = computed<Slide[]>(() => {
  const p = props.payload
  const out: Slide[] = [{ kind: 'cover', background: gradient(p.title), image: p.sections[0]?.items[0]?.image ?? null }]
  if (p.intro) out.push({ kind: 'intro', background: gradient(`${p.title}-intro`), image: null })
  p.sections.forEach((section, si) => {
    out.push({ kind: 'section', background: gradient(section.heading), image: null, number: si + 1, heading: section.heading, blurb: section.blurb })
    for (const item of section.items.slice(0, ITEMS_PER_SECTION)) {
      out.push({ kind: 'item', background: gradient(item.id), image: item.image, item })
    }
  })
  out.push({ kind: 'end', background: gradient(`${p.title}-end`), image: null })
  return out
})

const index = ref(0)
const progress = ref(0)
const paused = ref(false)
const slide = computed(() => slides.value[Math.min(index.value, slides.value.length - 1)])

const SLIDE_MS = 9000
const TICK_MS = 100

const next = () => {
  if (index.value < slides.value.length - 1) { index.value++; progress.value = 0 }
}
const prev = () => {
  if (progress.value > 15 || index.value === 0) progress.value = 0
  else { index.value--; progress.value = 0 }
}
const restart = () => { index.value = 0; progress.value = 0 }

let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  // No auto-advance for people who asked the system to cut motion.
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  timer = setInterval(() => {
    if (paused.value || slide.value.kind === 'end') return
    progress.value += (TICK_MS / SLIDE_MS) * 100
    if (progress.value >= 100) next()
  }, TICK_MS)
})
onBeforeUnmount(() => { if (timer) clearInterval(timer) })
</script>

<style>
.digest-story-enter-active,
.digest-story-leave-active { transition: opacity 0.25s ease, transform 0.25s ease; }
.digest-story-enter-from { opacity: 0; transform: scale(1.03); }
.digest-story-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .digest-story-enter-active,
  .digest-story-leave-active { transition: none; }
}
</style>
