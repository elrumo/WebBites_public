<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-[200] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3" role="dialog" aria-modal="true" :aria-label="$t('insights.wrapped')" @keydown.esc="$emit('close')">
      <div
        ref="card"
        class="relative w-full max-w-[26rem] aspect-[9/16] max-h-[calc(100dvh-1.5rem)] rounded-[2rem] overflow-hidden text-white shadow-2xl select-none touch-manipulation outline-none"
        tabindex="0"
        @keydown.right.prevent="next"
        @keydown.left.prevent="prev"
        @pointerdown="paused = true"
        @pointerup="paused = false"
        @pointerleave="paused = false"
      >
        <Transition name="wrapped" mode="out-in">
          <div :key="index" class="absolute inset-0 flex flex-col justify-center p-8" :style="{ background: slide.bg }">
            <!-- intro -->
            <template v-if="slide.id === 'intro'">
              <div class="text-xs uppercase tracking-[0.3em] opacity-80">{{ $t('insights.wrapped') }}</div>
              <h2 class="text-5xl font-black leading-[0.98] mt-4 text-balance">{{ $t(`insights.wrapped_title_${stats.period}`) }}</h2>
              <p class="mt-6 text-lg opacity-90">{{ $t('insights.wrapped_intro') }}</p>
            </template>

            <!-- total -->
            <template v-else-if="slide.id === 'total'">
              <p class="text-lg opacity-90">{{ $t('insights.you_saved') }}</p>
              <div class="text-[7.5rem] font-black leading-none tabular-nums my-2">{{ shownTotal }}</div>
              <p class="text-2xl font-bold">{{ $t('insights.bookmarks', { count: stats.total }) }}</p>
              <p v-if="stats.change !== null" class="mt-4 text-lg opacity-90">
                {{ stats.change >= 0 ? '+' : '' }}{{ stats.change }}% {{ $t('insights.vs_before') }}
              </p>
            </template>

            <!-- types -->
            <template v-else-if="slide.id === 'types'">
              <p class="text-lg opacity-90">{{ $t('insights.mostly') }}</p>
              <h2 class="text-5xl font-black leading-tight mt-1">{{ typeLabel(stats.types[0].type) }}</h2>
              <div class="mt-8 flex flex-col gap-3">
                <div v-for="t in stats.types.slice(0, 5)" :key="t.type" class="flex items-center gap-3 text-sm">
                  <span class="w-20 shrink-0 truncate">{{ typeLabel(t.type) }}</span>
                  <span class="flex-1 h-2.5 rounded-full bg-white/20 overflow-hidden"><span class="block h-full bg-white rounded-full wrapped-bar" :style="{ width: `${Math.max(4, t.pct)}%` }" /></span>
                  <span class="w-9 text-right tabular-nums opacity-90">{{ t.pct }}%</span>
                </div>
              </div>
            </template>

            <!-- tags -->
            <template v-else-if="slide.id === 'tags'">
              <p class="text-lg opacity-90">{{ $t('insights.your_tags') }}</p>
              <div class="mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span
                  v-for="(tag, i) in stats.topTags.slice(0, 7)"
                  :key="tag.tag"
                  class="font-black leading-none"
                  :style="{ fontSize: `${Math.max(1.1, 3.2 - i * 0.35)}rem` }"
                >#{{ tag.tag }}</span>
              </div>
            </template>

            <!-- rhythm -->
            <template v-else-if="slide.id === 'rhythm'">
              <p class="text-lg opacity-90">{{ $t('insights.you_save_most') }}</p>
              <h2 class="text-5xl font-black leading-tight mt-1 text-balance">{{ weekdayLabel(stats.rhythm.busiestWeekday as number) }}</h2>
              <p class="text-2xl font-semibold mt-1">{{ $t('insights.around', { hour: hourLabel(stats.rhythm.busiestHour as number) }) }}</p>
              <div class="mt-8 flex items-end gap-[3px] h-24" aria-hidden="true">
                <span v-for="(n, h) in stats.rhythm.hours" :key="h" class="flex-1 rounded-sm bg-white/80 wrapped-rise" :style="{ height: `${Math.max(4, (n / hourMax) * 100)}%`, opacity: h === stats.rhythm.busiestHour ? 1 : 0.45 }" />
              </div>
              <div class="mt-1 flex justify-between text-[10px] opacity-70"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div>
            </template>

            <!-- heatmap -->
            <template v-else-if="slide.id === 'heatmap'">
              <p class="text-lg opacity-90">{{ $t('insights.your_streak') }}</p>
              <div class="text-8xl font-black leading-none tabular-nums my-2">{{ stats.streak.longest }}</div>
              <p class="text-xl font-bold">{{ $t('insights.longest_streak', { count: stats.streak.longest }) }}</p>
              <div class="mt-8 rounded-xl bg-black/25 p-3"><InsightsHeatmap :days="stats.heatmap" /></div>
            </template>

            <!-- type of bookmarker -->
            <template v-else-if="slide.id === 'persona'">
              <p class="text-lg opacity-90">{{ $t('insights.you_are') }}</p>
              <h2 class="text-6xl font-black leading-[0.98] mt-2 text-balance wrapped-pop">{{ personaTitle }}</h2>
              <p class="mt-6 text-lg leading-relaxed opacity-90">{{ personaBlurb }}</p>
            </template>

            <!-- sites -->
            <template v-else-if="slide.id === 'domains'">
              <p class="text-lg opacity-90">{{ $t('insights.top_sites') }}</p>
              <ol class="mt-5 flex flex-col gap-3">
                <li v-for="(d, i) in stats.topDomains.slice(0, 5)" :key="d.domain" class="flex items-baseline gap-3">
                  <span class="text-3xl font-black w-8 tabular-nums opacity-60">{{ i + 1 }}</span>
                  <span class="text-2xl font-bold truncate flex-1">{{ d.domain }}</span>
                  <span class="text-sm opacity-80 tabular-nums">{{ d.count }}</span>
                </li>
              </ol>
            </template>

            <!-- outro -->
            <template v-else>
              <h2 class="text-4xl font-black leading-tight text-balance">{{ stats.summary }}</h2>
              <div class="mt-8 flex gap-3">
                <button type="button" class="rounded-full bg-white text-neutral-900 px-5 py-2.5 text-sm font-semibold" @click.stop="$emit('close')" @pointerdown.stop>{{ $t('insights.see_dashboard') }}</button>
                <button type="button" class="rounded-full border border-white/60 px-5 py-2.5 text-sm font-semibold" @click.stop="restart" @pointerdown.stop>{{ $t('digest.replay') }}</button>
              </div>
            </template>
          </div>
        </Transition>

        <div class="absolute top-3 inset-x-4 flex gap-1 z-10" aria-hidden="true">
          <div v-for="(_, i) in slides" :key="i" class="h-[3px] flex-1 rounded-full bg-white/30 overflow-hidden">
            <div class="h-full bg-white" :style="{ width: i < index ? '100%' : i === index ? `${progress}%` : '0%' }" />
          </div>
        </div>
        <button type="button" class="absolute top-6 right-4 z-20 rounded-full bg-black/30 w-8 h-8 flex items-center justify-center" :aria-label="$t('digest.close')" @click.stop="$emit('close')" @pointerdown.stop>
          <UIcon name="i-heroicons-x-mark" class="w-4 h-4" />
        </button>
        <button type="button" class="absolute inset-y-0 left-0 w-1/3 z-[5] cursor-w-resize" :aria-label="$t('digest.previous')" @click="prev" />
        <button type="button" class="absolute inset-y-0 right-0 w-1/3 z-[5] cursor-e-resize" :aria-label="$t('digest.next')" @click="next" />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import type { BookmarkStats } from '~/composables/useDigest'

const props = defineProps<{ stats: BookmarkStats }>()
defineEmits<{ close: [] }>()

const { t, te, locale } = useI18n()

const gradients = [
  'linear-gradient(160deg,#6d5ff5,#2b1f8f)',
  'linear-gradient(160deg,#ff5f6d,#7a1fa2)',
  'linear-gradient(160deg,#11998e,#0b3d6b)',
  'linear-gradient(160deg,#f7971e,#b5179e)',
  'linear-gradient(160deg,#2193b0,#3a1c71)',
  'linear-gradient(160deg,#ee0979,#1d2671)',
  'linear-gradient(160deg,#7f00ff,#0f2027)',
  'linear-gradient(160deg,#43cea2,#185a9d)',
  'linear-gradient(160deg,#fc4a1a,#3a0ca3)',
]

// A slide only exists when there is something true to say on it.
const slides = computed(() => {
  const s = props.stats
  const ids = ['intro']
  if (s.total > 0) ids.push('total')
  if (s.types.length) ids.push('types')
  if (s.topTags.length) ids.push('tags')
  if (s.rhythm.busiestWeekday !== null && s.rhythm.busiestHour !== null) ids.push('rhythm')
  ids.push('heatmap', 'persona')
  if (s.topDomains.length) ids.push('domains')
  ids.push('outro')
  return ids.map((id, i) => ({ id, bg: gradients[i % gradients.length] }))
})

const index = ref(0)
const progress = ref(0)
const paused = ref(false)
const card = ref<HTMLElement | null>(null)
const slide = computed(() => slides.value[index.value])

const next = () => { if (index.value < slides.value.length - 1) { index.value++; progress.value = 0 } }
const prev = () => { if (progress.value > 15 || index.value === 0) progress.value = 0; else { index.value--; progress.value = 0 } }
const restart = () => { index.value = 0; progress.value = 0 }

// The total counts up when its slide appears.
const shownTotal = ref(0)
watch(() => slide.value.id, (id) => {
  if (id !== 'total') return
  shownTotal.value = 0
  const target = props.stats.total
  const started = performance.now()
  const step = (now: number) => {
    const k = Math.min(1, (now - started) / 900)
    shownTotal.value = Math.round(target * (1 - Math.pow(1 - k, 3)))
    if (k < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
})

const hourMax = computed(() => Math.max(1, ...props.stats.rhythm.hours))
const typeLabel = (type: string) => (te(`insights.types.${type}`) ? t(`insights.types.${type}`) : type.charAt(0).toUpperCase() + type.slice(1))
const weekdayLabel = (d: number) => new Intl.DateTimeFormat(locale.value, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + d)))
const hourLabel = (h: number) => new Intl.DateTimeFormat(locale.value, { hour: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1, h)))
// The server sends English; a translation, when we have one, wins.
const personaTitle = computed(() => (te(`insights.persona.${props.stats.bookmarkerType.id}.title`) ? t(`insights.persona.${props.stats.bookmarkerType.id}.title`) : props.stats.bookmarkerType.title))
const personaBlurb = computed(() => (te(`insights.persona.${props.stats.bookmarkerType.id}.blurb`) ? t(`insights.persona.${props.stats.bookmarkerType.id}.blurb`) : props.stats.bookmarkerType.blurb))

const SLIDE_MS = 7000
const TICK_MS = 100
let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  card.value?.focus()
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  timer = setInterval(() => {
    if (paused.value || slide.value.id === 'outro') return
    progress.value += (TICK_MS / SLIDE_MS) * 100
    if (progress.value >= 100) next()
  }, TICK_MS)
})
onBeforeUnmount(() => { if (timer) clearInterval(timer) })
</script>

<style>
.wrapped-enter-active, .wrapped-leave-active { transition: opacity 0.3s ease, transform 0.3s ease; }
.wrapped-enter-from { opacity: 0; transform: translateY(14px) scale(1.02); }
.wrapped-leave-to { opacity: 0; }
.wrapped-bar { transform-origin: left; animation: wrapped-grow 0.9s cubic-bezier(.2,.8,.2,1) both; }
.wrapped-rise { transform-origin: bottom; animation: wrapped-up 0.8s cubic-bezier(.2,.8,.2,1) both; }
.wrapped-pop { animation: wrapped-pop 0.7s cubic-bezier(.2,1.4,.4,1) both; }
@keyframes wrapped-grow { from { transform: scaleX(0); } }
@keyframes wrapped-up { from { transform: scaleY(0); } }
@keyframes wrapped-pop { from { opacity: 0; transform: scale(0.85); } }
@media (prefers-reduced-motion: reduce) {
  .wrapped-enter-active, .wrapped-leave-active, .wrapped-bar, .wrapped-rise, .wrapped-pop { transition: none; animation: none; }
}
</style>
