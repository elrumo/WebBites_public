<template>
  <UModal
    v-model:open="showGraphModal"
    :title="$t('references.graph.title')"
    :description="$t('references.graph.description')"
    :ui="{ content: 'sm:max-w-[min(80rem,94vw)] h-[92dvh] sm:h-[86dvh] bg-white dark:bg-neutral-900' }"
  >
    <template #content>
      <div class="graph-colors flex h-full min-h-0 flex-col">
        <header class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
          <div class="flex min-w-0 flex-1 items-baseline gap-2">
            <h5 class="m-0 font-semibold">{{ $t('references.graph.title') }}</h5>
            <span v-if="graph.nodes.length" class="truncate text-sm tabular-nums opacity-60">{{ summary }}</span>
          </div>

          <div v-if="graphFocus" class="graph-segmented" role="radiogroup" :aria-label="$t('references.graph.reach')">
            <button
              v-for="option in reaches" :key="option.value" type="button" role="radio"
              :aria-checked="reach === option.value" :class="{ 'is-on': reach === option.value }"
              @click="setReach(option.value)"
            >
              {{ option.label }}
            </button>
          </div>

          <UButton
            color="neutral" variant="ghost" size="sm" icon="i-heroicons-x-mark" class="order-first ml-auto sm:order-last sm:ml-0"
            :aria-label="$t('common.close')" @click="showGraphModal = false"
          />
        </header>

        <div class="flex min-h-0 flex-1 flex-col border-t border-neutral-900/[0.06] dark:border-white/10 md:flex-row">
          <div class="relative min-h-0 min-w-0 flex-[3] md:flex-1">
            <GraphCanvas
              v-if="graph.nodes.length"
              ref="canvas"
              :graph="graph" :selected="selected" :found="found"
              :label="`${$t('references.graph.title')}: ${summary}`"
              @select="selected = $event" @open="openNode"
            />
            <div v-else class="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
              <UIcon :name="isReady ? 'i-lucide-waypoints' : 'i-lucide-loader-circle'" class="size-8 opacity-30" :class="{ 'animate-spin': !isReady }" />
              <p class="m-0 text-sm font-medium">{{ $t(isReady ? 'references.graph.empty_title' : 'references.graph.loading') }}</p>
              <p v-if="isReady" class="m-0 max-w-sm text-sm opacity-60">{{ $t('references.graph.empty_text') }}</p>
            </div>

            <!-- What each shape is. Boards and tags can be left out. -->
            <div class="graph-legend">
              <span v-for="kind in ['note', 'bookmark']" :key="kind" class="graph-legend__item">
                <i :class="`graph-swatch graph-swatch--${kind}`" />{{ $t(`references.graph.legend.${kind}`) }}
              </span>
              <button
                v-for="kind in ['board', 'tag']" :key="kind" type="button"
                class="graph-legend__item graph-legend__item--toggle" :aria-pressed="shown[kind]"
                @click="shown = { ...shown, [kind]: !shown[kind] }"
              >
                <i :class="`graph-swatch graph-swatch--${kind}`" />{{ $t(`references.graph.legend.${kind}`) }}
                <UIcon :name="shown[kind] ? 'i-lucide-eye' : 'i-lucide-eye-off'" class="size-3.5 opacity-50" />
              </button>
            </div>
          </div>

          <!-- The same graph as a list, for reading it and for the keyboard. -->
          <aside class="flex min-h-0 flex-[2] flex-col border-t border-neutral-900/[0.06] dark:border-white/10 md:w-72 md:flex-none md:border-l md:border-t-0 lg:w-80">
            <div v-if="node" class="flex flex-col gap-3 p-4">
              <button type="button" class="graph-back" @click="selected = ''">
                <UIcon name="i-lucide-chevron-left" class="size-4" />{{ $t('references.graph.all_items') }}
              </button>
              <div class="flex items-start gap-3">
                <i :class="`graph-swatch graph-swatch--${node.kind} mt-1.5`" />
                <div class="min-w-0">
                  <p class="m-0 line-clamp-3 font-semibold leading-snug">{{ node.label || $t('note_links.untitled') }}</p>
                  <p class="m-0 text-xs opacity-60">{{ $t(`references.graph.kinds.${node.kind}`) }}</p>
                </div>
              </div>
              <div class="flex gap-2">
                <UButton color="neutral" size="sm" icon="i-lucide-arrow-up-right" @click="openNode(node.key)">{{ $t('references.graph.open') }}</UButton>
                <UButton v-if="focusKey !== node.key" color="neutral" variant="soft" size="sm" icon="i-lucide-focus" @click="focusOn(node)">{{ $t('references.graph.focus') }}</UButton>
              </div>
            </div>
            <div v-else class="p-3 pb-1">
              <UInput v-model="query" icon="i-heroicons-magnifying-glass" size="sm" class="w-full" :placeholder="$t('references.graph.search')" :aria-label="$t('references.graph.search')" />
            </div>

            <p v-if="node" class="m-0 px-4 pb-1 text-xs font-medium opacity-60">{{ $t('references.graph.links', { count: listed.length }, listed.length) }}</p>
            <ul class="m-0 min-h-0 flex-1 list-none overflow-y-auto p-2 pt-0">
              <li v-for="item in listed.slice(0, MAX_LISTED)" :key="item.key">
                <button type="button" class="references-row" @click="select(item.key)">
                  <i :class="`graph-swatch graph-swatch--${item.kind}`" />
                  <span class="truncate">{{ item.label || $t('note_links.untitled') }}</span>
                  <span class="ml-auto shrink-0 text-xs tabular-nums opacity-50">{{ item.degree }}</span>
                </button>
              </li>
              <li v-if="!listed.length && graph.nodes.length" class="px-2 py-1 text-sm opacity-60">{{ $t('note_links.picker.empty') }}</li>
            </ul>
          </aside>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup>
  import { computed, nextTick, ref, shallowRef, watch } from 'vue'
  import { storeToRefs } from 'pinia'
  import { useLocalStorage, watchDebounced } from '@vueuse/core'
  import { useI18n } from 'vue-i18n'
  import { useStore } from '~/stores/myStore'
  import { useOffline } from '~/composables/useOffline'
  import { useReferences } from '~/composables/useReferences'
  import { buildGraph } from '~/utils/graph'
  import { referenceKey } from '~/utils/noteReferences'

  /**
   * How the library hangs together: bookmarks, boards and tags as a graph, all of
   * it or what is around one bookmark. Read from the copy on this device, so it
   * needs no connection.
   */
  const MAX_LISTED = 200

  const { t } = useI18n()
  const store = useStore()
  const { showGraphModal, graphFocus } = storeToRefs(store)
  const { library, version, isReady } = useOffline()
  const { open } = useReferences()

  const canvas = ref(null)
  const graph = shallowRef({ nodes: [], links: [], total: 0 })
  const selected = ref('')
  const query = ref('')
  const reach = ref(2) // steps from the focus; 0 for everything
  const shown = useLocalStorage('wb-graph-shown', { board: true, tag: true })

  const focusKey = computed(() => (graphFocus.value ? referenceKey(graphFocus.value) : ''))
  const reaches = computed(() => [
    { value: 1, label: t('references.graph.reach_near') },
    { value: 2, label: t('references.graph.reach_far') },
    { value: 0, label: t('references.graph.reach_all') },
  ])

  function build() {
    const { value: books } = library
    if (!books || !showGraphModal.value) return
    graph.value = buildGraph(
      { rows: books.libraryRows, boards: [...books.boards.values()], members: [...books.members.values()] },
      { tags: shown.value.tag, boards: shown.value.board, focus: reach.value ? focusKey.value || null : null, depth: reach.value }
    )
    if (!graph.value.nodes.some(({ key }) => key === selected.value)) selected.value = ''
  }

  watch(showGraphModal, (isOpen) => {
    if (!isOpen) return
    query.value = ''
    reach.value = 2
    selected.value = focusKey.value
    build()
  }, { immediate: true })
  watch(shown, build)
  watchDebounced(version, build, { debounce: 600 })

  function setReach(value) {
    reach.value = value
    build()
  }

  function focusOn({ kind, id }) {
    graphFocus.value = { kind: kind === 'bookmark' ? 'note' : kind, id }
    setReach(reach.value || 2)
  }

  const summary = computed(() => {
    const { nodes, links, total } = graph.value
    const items = total > nodes.length
      ? t('references.graph.some_items', { count: nodes.length, total })
      : t('references.graph.items', { count: nodes.length }, nodes.length)
    return `${items} · ${t('references.graph.links', { count: links.length }, links.length)}`
  })

  const byDegree = (items) => [...items].sort((a, b) => b.degree - a.degree)
  const node = computed(() => graph.value.nodes.find(({ key }) => key === selected.value))

  const matching = computed(() => {
    const words = query.value.trim().toLowerCase()
    return words ? graph.value.nodes.filter(({ label }) => label?.toLowerCase().includes(words)) : graph.value.nodes
  })
  const found = computed(() => (query.value.trim() ? new Set(matching.value.map(({ key }) => key)) : null))

  /** Everything the search finds or, with a node selected, what it is joined to. */
  const listed = computed(() => {
    if (!node.value) return byDegree(matching.value)
    const { nodes, links } = graph.value
    const at = nodes.indexOf(node.value)
    return byDegree(links.filter(({ source, target }) => source === at || target === at).map(({ source, target }) => nodes[source === at ? target : source]))
  })

  async function select(key) {
    selected.value = key
    await nextTick()
    canvas.value?.show(key)
  }

  function openNode(key) {
    const target = graph.value.nodes.find((item) => item.key === key)
    if (!target) return
    showGraphModal.value = false
    open({ kind: target.kind === 'bookmark' ? 'note' : target.kind, id: target.id })
  }
</script>

<style>
@reference "../assets/css/tailwind.css";

.graph-legend {
  @apply absolute left-3 top-3 flex max-w-[calc(100%-1.5rem)] flex-wrap gap-x-1 gap-y-1 text-xs text-neutral-700 dark:text-neutral-200;
}

.graph-legend__item {
  @apply flex items-center gap-1.5 rounded-full bg-white/80 px-2 py-1 backdrop-blur-sm dark:bg-neutral-900/80;
}

.graph-legend__item--toggle {
  @apply ring-1 ring-inset ring-neutral-900/10 hover:bg-neutral-100 dark:ring-white/15 dark:hover:bg-neutral-800
         focus-visible:outline-2 focus-visible:outline-neutral-400;

  &[aria-pressed='false'] { @apply text-neutral-400 line-through dark:text-neutral-500; }
}

.graph-swatch {
  @apply inline-block size-2.5 shrink-0 rounded-full;
}

.graph-swatch--note { background: var(--graph-note); }
.graph-swatch--bookmark { background: var(--graph-bookmark); }
.graph-swatch--board { @apply rounded-[3px]; background: var(--graph-board); }
.graph-swatch--tag { @apply size-2 rotate-45 rounded-none; background: var(--graph-tag); }

.graph-back {
  @apply -ml-1 flex items-center gap-1 self-start text-xs text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-100;
}

.graph-segmented {
  @apply flex rounded-lg bg-neutral-900/[0.05] p-0.5 text-xs dark:bg-white/[0.08];

  button { @apply rounded-md px-2.5 py-1 text-neutral-600 dark:text-neutral-300; }
  button.is-on { @apply bg-white font-medium text-neutral-900 shadow-sm dark:bg-neutral-700 dark:text-white; }
}
</style>
