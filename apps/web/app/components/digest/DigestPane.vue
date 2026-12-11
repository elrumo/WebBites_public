<template>
  <div ref="pane" class="digest-pane">
    <!-- Kept mounted under an open digest, so coming back finds the same
         pages loaded and the same place in them. -->
    <div v-show="!currentId" ref="overviewEl" class="digest-scroll digest-vt-overview">
      <DigestOverview
        ref="overview"
        :settings="settings"
        :opening="opening"
        @open="openDigest"
        @settings-changed="loadSettings"
      />
    </div>

    <div v-if="currentId" class="digest-open">
      <!-- The issue's stories as a list, once one of them is open. -->
      <aside v-if="storyId && payload" class="digest-list-col digest-vt-list">
        <div class="digest-list-head">
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-tabler-chevron-left"
            class="min-w-0 -ml-1.5"
            :title="$t('digest.close')"
            @click="closeStory"
          >
            <span class="truncate font-semibold">{{ payload.title }}</span>
          </UButton>
        </div>

        <div ref="listEl" class="digest-list-scroll">
          <section v-for="section in payload.sections" :key="section.id">
            <h3 class="digest-list-section">{{ section.heading }}</h3>
            <button
              v-for="item in section.items"
              :key="item.id"
              type="button"
              :data-story-id="item.id"
              class="digest-list-row"
              :class="{ 'digest-list-row--active': item.id === storyId }"
              :aria-current="item.id === storyId ? 'true' : undefined"
              @click="openStory(item)"
            >
              <span class="digest-list-thumb">
                <img v-if="item.image" :src="item.image" alt="" loading="lazy" class="w-full h-full object-cover">
                <span v-else class="block w-full h-full" :style="{ background: tint(item.id) }" />
              </span>
              <span class="flex flex-col gap-0.5 min-w-0 flex-1">
                <span class="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider opacity-60 min-w-0">
                  <img v-if="item.sourceIcon" :src="item.sourceIcon" alt="" class="w-3 h-3 rounded-sm flex-shrink-0">
                  <span class="truncate">{{ item.source || digestHost(item.link) }}</span>
                </span>
                <span class="text-sm font-medium leading-snug line-clamp-2">{{ item.title }}</span>
              </span>
            </button>
          </section>
        </div>
      </aside>

      <div class="digest-main-col">
        <div v-if="!payload" class="digest-scroll">
          <div v-if="failed" class="max-w-md mx-auto px-5 py-24 text-center">
            <p class="text-lg font-semibold m-0">{{ $t('digest.not_found') }}</p>
            <UButton class="mt-5" color="neutral" variant="soft" :label="$t('digest.back')" @click="closeDigest" />
          </div>
          <div v-else class="max-w-2xl mx-auto px-5 py-16 flex flex-col gap-4">
            <USkeleton class="h-10 w-3/4" />
            <USkeleton class="h-5 w-1/2" />
            <USkeleton class="h-40 w-full" />
          </div>
        </div>

        <div v-else v-show="!storyId" ref="viewerEl" class="digest-scroll digest-vt-viewer">
          <DigestViewer v-model="style" :payload="payload" @back="closeDigest">
            <template #actions>
              <div class="flex items-center gap-1">
                <UTooltip :text="$t('digest.email_me')">
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="sm"
                    icon="i-heroicons-envelope"
                    :aria-label="$t('digest.email_me')"
                    :loading="emailing"
                    @click="sendEmail"
                  />
                </UTooltip>
                <UTooltip :text="$t('digest.delete')">
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="sm"
                    icon="i-heroicons-trash"
                    :aria-label="$t('digest.delete')"
                    @click="remove"
                  />
                </UTooltip>
              </div>
            </template>
          </DigestViewer>
        </div>

        <div v-if="storyId && payload" class="digest-reader-col digest-vt-reader">
          <!-- Phone: one column at a time, so the way back sits over the article. -->
          <div class="lg:hidden px-3 py-2 border-b border-neutral-200/60 dark:border-neutral-700/60">
            <UButton size="xs" variant="ghost" icon="i-tabler-chevron-left" :label="payload.title" class="max-w-full" @click="closeStory" />
          </div>
          <RssArticleReader />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useStore } from '~/stores/myStore'
import { DIGEST_OPEN_STORY } from '~/composables/useDigest'
import type { DigestItem, DigestPayload, DigestSettings } from '~/composables/useDigest'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const store = useStore()
const { fetchDigest, deleteDigest, emailMe, fetchSettings } = useDigest()
const { style, hasPreference } = useDigestStyle()

const queryId = (key: string) => (typeof route.query[key] === 'string' ? (route.query[key] as string) : null)

// What is on screen. They follow `?digest=` and `?story=`, but only once a
// digest has loaded, so the page never swaps to an empty frame.
const currentId = ref<string | null>(queryId('digest'))
const storyId = ref<string | null>(currentId.value ? queryId('story') : null)
const payload = ref<DigestPayload | null>(null)
const failed = ref(false)
const opening = ref<string | null>(null)
const emailing = ref(false)
const settings = ref<DigestSettings | null>(null)

const pane = ref<HTMLElement | null>(null)
const overviewEl = ref<HTMLElement | null>(null)
const viewerEl = ref<HTMLElement | null>(null)
const listEl = ref<HTMLElement | null>(null)
const overview = ref<{ remove: (id: string) => void } | null>(null)

// Where each scroller was before it was hidden, to put it back on return.
const saved = { overview: 0, viewer: 0 }

const tint = (seed: string) => {
  const h = digestHue(seed)
  return `linear-gradient(145deg, hsl(${h} 70% 88%), hsl(${(h + 40) % 360} 70% 76%))`
}

// ── Navigation ─────────────────────────────────────────────────────────

/**
 * Leaves `key` (and what sits under it) the way Back would, when the page
 * before really is that place; otherwise pushes, so closing never lands
 * somewhere outside the app.
 */
const leave = (keys: string[]) => {
  const query = { ...route.query }
  for (const key of keys) delete query[key]
  const target = router.resolve({ query }).fullPath
  if (import.meta.client && window.history.state?.back === target) router.back()
  else router.push({ query })
}

const openDigest = (id: string) => router.push({ query: { ...route.query, digest: id, story: undefined } })
const closeDigest = () => leave(['digest', 'story'])
const closeStory = () => leave(['story'])
// Story to story is one place, so Back goes to the issue rather than through every story read.
const openStory = (item: DigestItem) => {
  const query = { ...route.query, story: item.id }
  return storyId.value ? router.replace({ query }) : router.push({ query })
}
provide(DIGEST_OPEN_STORY, openStory)

// ── The morph ──────────────────────────────────────────────────────────

/**
 * Names the stories on screen so a view transition carries each one from
 * where it was to where it lands: the issue's cards fly into the list's rows
 * and back. Only stories whose middle is inside their scroller take part;
 * one with no partner on the other side simply fades.
 */
const nameStories = () => {
  const seen = new Set<string>()
  for (const box of [viewerEl.value, listEl.value]) {
    if (!box || !box.offsetParent) continue
    const view = box.getBoundingClientRect()
    for (const el of box.querySelectorAll<HTMLElement>('[data-story-id]')) {
      const r = el.getBoundingClientRect()
      const middle = (r.top + r.bottom) / 2
      if (!r.width || middle < view.top || middle > view.bottom) continue
      const name = `digest-story-${(el.dataset.storyId || '').replace(/[^\w-]/g, '_')}`
      if (seen.has(name)) continue
      seen.add(name)
      el.style.viewTransitionName = name
    }
  }
}

const clearStoryNames = () => {
  pane.value?.querySelectorAll<HTMLElement>('[data-story-id]').forEach((el) => { el.style.viewTransitionName = '' })
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Runs `update` inside a view transition where the browser has one; at once otherwise. */
const morph = async (update: () => void | Promise<void>) => {
  const start = (document as any).startViewTransition?.bind(document)
  if (!start || reducedMotion()) {
    await update()
    await nextTick()
    return
  }
  const root = document.documentElement
  nameStories()
  root.classList.add('digest-vt')
  const transition = start(async () => {
    clearStoryNames()
    await update()
    await nextTick()
    nameStories()
  })
  transition.finished.finally(() => {
    clearStoryNames()
    root.classList.remove('digest-vt')
  })
  await transition.updateCallbackDone.catch(() => {})
}

// ── Showing a digest and a story ───────────────────────────────────────

const cache = new Map<string, DigestPayload>()
let showSeq = 0

const showDigest = async (id: string | null) => {
  const seq = ++showSeq
  if (!id) {
    if (currentId.value === null) return
    await morph(async () => {
      currentId.value = null
      storyId.value = null
      payload.value = null
      await nextTick()
      if (overviewEl.value) overviewEl.value.scrollTop = saved.overview
    })
    return
  }

  // Fetched before anything moves: the card shows a spinner meanwhile and the
  // page swaps once, to the finished issue.
  let next = cache.get(id) ?? null
  let missing = false
  if (!next) {
    opening.value = id
    try {
      next = (await fetchDigest(id)).digest.payload
      cache.set(id, next)
    } catch {
      missing = true
    }
    if (opening.value === id) opening.value = null
    if (seq !== showSeq) return
  }

  if (overviewEl.value && currentId.value === null) saved.overview = overviewEl.value.scrollTop
  await morph(async () => {
    currentId.value = id
    payload.value = next
    failed.value = missing
    storyId.value = queryId('story')
    await nextTick()
    if (viewerEl.value) viewerEl.value.scrollTop = 0
  })
}

const showStory = async (id: string | null) => {
  if (id === storyId.value) return
  // Between two stories nothing moves but the article.
  if (id && storyId.value) {
    storyId.value = id
    return
  }
  if (id && viewerEl.value) saved.viewer = viewerEl.value.scrollTop
  await morph(async () => {
    storyId.value = id
    await nextTick()
    if (id) revealRow(id)
    else if (viewerEl.value) viewerEl.value.scrollTop = saved.viewer
  })
}

/** Brings the open story's row into the list's view, centred, before the morph lands. */
const revealRow = (id: string) => {
  const box = listEl.value
  const row = box?.querySelector<HTMLElement>(`[data-story-id="${CSS.escape(id)}"]`)
  if (!box || !row) return
  box.scrollTop = row.offsetTop - box.offsetTop - (box.clientHeight - row.offsetHeight) / 2
}

watch(storyId, (id) => {
  if (id) store.openRssItem({ id })
})

watch(() => route.query.digest, () => {
  if (queryId('digest') !== currentId.value) showDigest(queryId('digest'))
})

watch(() => route.query.story, () => {
  // A new digest picks its story up as it lands.
  if (queryId('digest') !== currentId.value || !payload.value) return
  showStory(queryId('story'))
})

// ── Actions ────────────────────────────────────────────────────────────

async function loadSettings() {
  try {
    settings.value = (await fetchSettings()).settings
    // The saved default only applies when the URL and the last pick said nothing.
    if (!hasPreference) style.value = settings.value.style
  } catch {
    settings.value = null
  }
}

async function sendEmail() {
  if (!currentId.value) return
  emailing.value = true
  try {
    const { sent } = await emailMe({ kind: 'digest', id: currentId.value })
    store.showAlert({ message: t(sent ? 'digest.emailed' : 'digest.email_failed'), type: sent ? 'success' : 'danger' })
  } catch {
    store.showAlert({ message: t('digest.email_failed'), type: 'danger' })
  } finally {
    emailing.value = false
  }
}

async function remove() {
  const id = currentId.value
  if (!id) return
  try {
    await deleteDigest(id)
    cache.delete(id)
    overview.value?.remove(id)
    closeDigest()
  } catch {
    store.showAlert({ message: t('digest.delete_failed'), type: 'danger' })
  }
}

// Escape steps back out: the story first, then the issue. Not while a dialog
// or a field has the key.
const onKeydown = (event: KeyboardEvent) => {
  if (event.key !== 'Escape' || event.defaultPrevented || !currentId.value) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, [contenteditable="true"], [role="dialog"]')) return
  if (storyId.value) closeStory()
  else closeDigest()
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  loadSettings()
  // Arriving at a digest (a link, a reload): show it straight away, no morph.
  const id = currentId.value
  if (!id) return
  try {
    const next = (await fetchDigest(id)).digest.payload
    cache.set(id, next)
    if (currentId.value === id) payload.value = next
  } catch {
    if (currentId.value === id) failed.value = true
  }
  if (storyId.value) store.openRssItem({ id: storyId.value })
  await nextTick()
  if (storyId.value) revealRow(storyId.value)
})

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<style scoped>
@reference "../../assets/css/tailwind.css";

/* The same frame as the feed reader: a self-scrolling card under the top bar. */
.digest-pane {
  @apply relative flex w-full min-h-0
    rounded-xl overflow-hidden
    ring-1 ring-neutral-200/60 dark:ring-neutral-700/60
    bg-white/60 dark:bg-neutral-900/40
    shadow-xl;
  height: calc(100vh - 7rem);
  height: calc(100dvh - 7rem);
}

.digest-scroll {
  @apply w-full h-full min-h-0 overflow-y-auto overscroll-contain;
}

.digest-open {
  @apply flex w-full h-full min-h-0;
}

.digest-list-col {
  @apply hidden lg:flex flex-col min-h-0 w-[360px] flex-shrink-0
    border-r border-neutral-200/70 dark:border-neutral-700/60
    bg-white/70 dark:bg-neutral-900/50;
}

.digest-list-head {
  @apply flex items-center h-12 px-3 flex-shrink-0
    border-b border-neutral-200/70 dark:border-neutral-700/60;
}

.digest-list-scroll {
  @apply flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 pb-4;
}

.digest-list-section {
  @apply sticky top-0 z-[1] m-0 px-2 pt-4 pb-1.5
    text-xs font-semibold uppercase tracking-wider
    text-neutral-500 dark:text-neutral-400
    bg-white/90 dark:bg-neutral-900/90 backdrop-blur;
}

.digest-list-row {
  @apply flex items-center gap-3 w-full p-2 rounded-xl text-left
    text-neutral-800 dark:text-neutral-100
    transition-colors duration-150
    hover:bg-neutral-100 dark:hover:bg-white/[0.06];
}

.digest-list-row--active {
  @apply bg-neutral-600 dark:bg-neutral-950 text-white hover:bg-neutral-600 dark:hover:bg-neutral-950
    shadow-md shadow-neutral-600/20;
}

.digest-list-thumb {
  @apply block w-14 h-14 flex-shrink-0 overflow-hidden rounded-lg bg-neutral-200 dark:bg-neutral-700;
}

.digest-main-col {
  @apply flex flex-col flex-1 min-w-0 min-h-0;
}

.digest-reader-col {
  @apply flex flex-col flex-1 min-h-0 w-full;
}
</style>

<style>
/* The morph between the issue and its list. Global: the pseudo-elements hang
   off <html>, and only while `digest-vt` is on it. */
.digest-vt-overview { view-transition-name: digest-overview; }
.digest-vt-viewer { view-transition-name: digest-viewer; }
.digest-vt-list { view-transition-name: digest-list; }
.digest-vt-reader { view-transition-name: digest-reader; }

html.digest-vt::view-transition-group(*) {
  animation-duration: 0.5s;
  animation-timing-function: cubic-bezier(0.32, 0.72, 0, 1);
}

/* A card and the row it becomes differ in shape: fill the moving box rather
   than stretch past it. */
html.digest-vt::view-transition-old(*),
html.digest-vt::view-transition-new(*) {
  height: 100%;
  object-fit: cover;
  object-position: top;
}

html.digest-vt::view-transition-new(digest-reader):only-child { animation: digest-vt-in 0.5s cubic-bezier(0.32, 0.72, 0, 1) both; --digest-vt-x: 40px; }
html.digest-vt::view-transition-old(digest-reader):only-child { animation: digest-vt-out 0.3s ease-in both; --digest-vt-x: 40px; }
html.digest-vt::view-transition-new(digest-list):only-child { animation: digest-vt-in 0.5s cubic-bezier(0.32, 0.72, 0, 1) both; --digest-vt-x: -32px; }
html.digest-vt::view-transition-old(digest-list):only-child { animation: digest-vt-out 0.3s ease-in both; --digest-vt-x: -32px; }
html.digest-vt::view-transition-old(digest-viewer):only-child,
html.digest-vt::view-transition-old(digest-overview):only-child { animation: digest-vt-recede 0.35s ease-in both; }
html.digest-vt::view-transition-new(digest-viewer):only-child,
html.digest-vt::view-transition-new(digest-overview):only-child { animation: digest-vt-emerge 0.5s cubic-bezier(0.32, 0.72, 0, 1) both; }

@keyframes digest-vt-in { from { opacity: 0; transform: translateX(var(--digest-vt-x)); } }
@keyframes digest-vt-out { to { opacity: 0; transform: translateX(var(--digest-vt-x)); } }
@keyframes digest-vt-recede { to { opacity: 0; transform: scale(0.97); filter: blur(4px); } }
@keyframes digest-vt-emerge { from { opacity: 0; transform: scale(0.98); filter: blur(4px); } }
</style>
