<template>
  <Teleport to="body">
    <div
      v-if="state.active && state.rect"
      ref="panel"
      class="wb-notepick"
      :style="position"
      role="listbox"
      :aria-label="$t('note_links.picker.label')"
      @mousedown.prevent
    >
      <p class="wb-notepick__heading">
        {{ state.query.trim() ? $t('note_links.picker.results') : $t('note_links.picker.recent') }}
        <UIcon v-if="loading" name="i-lucide-loader-circle" class="wb-notepick__spinner" />
      </p>

      <button
        v-for="(row, index) in rows"
        :key="row.key"
        type="button"
        role="option"
        class="wb-notepick__row"
        :class="{ 'is-on': index === selected }"
        :aria-selected="index === selected"
        @mouseenter="selected = index"
        @click="choose(row)"
      >
        <span class="wb-notepick__icon"><UIcon :name="row.icon" /></span>
        <span class="wb-notepick__text">
          <span class="wb-notepick__title">{{ row.title }}</span>
          <span v-if="row.subtitle" class="wb-notepick__subtitle">{{ row.subtitle }}</span>
        </span>
      </button>

      <p v-if="!rows.length && !loading" class="wb-notepick__empty">
        {{ $t('note_links.picker.empty') }}
      </p>

      <!-- How the link will look: Craft's choice of link styles. -->
      <div class="wb-notepick__styles" role="radiogroup" :aria-label="$t('note_links.insert_as')">
        <span class="wb-notepick__styles-label">{{ $t('note_links.insert_as') }}</span>
        <button
          v-for="option in NOTE_LINK_STYLES"
          :key="option"
          type="button"
          role="radio"
          class="wb-notepick__style"
          :class="{ 'is-on': option === style }"
          :aria-checked="option === style"
          @click="setStyle(option)"
        >
          {{ $t(`note_links.styles.${option}`) }}
        </button>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
  import { computed, nextTick, ref, watch } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { useNoteLinks } from '~/composables/useNoteLinks'
  import { NOTE_LINK_STYLES, bookmarkIcon } from '~/utils/noteLinks'
  import { dismissNoteLinkTrigger } from './extensions/NoteLinks'

  /**
   * The "[[" picker: find a note (or any bookmark) to link to, or make a new
   * note from what was typed, and choose how the link should look. The
   * trigger itself — where "[[" is and what follows it — is NoteLinkTrigger's.
   */
  const props = defineProps({
    editor: { type: Object, default: null },
    /** `{ active, query, from, to, rect }` from NoteLinkTrigger. */
    state: { type: Object, required: true },
    /** The bookmark being edited — never offered as a link to itself. */
    excludeId: { type: String, default: '' },
  })

  const { t } = useI18n()
  const { searchNotes, createNote, preferredStyle, rememberStyle } = useNoteLinks()

  const PANEL_WIDTH = 340
  const PANEL_MAX_HEIGHT = 400

  const panel = ref(null)
  const results = ref([])
  const loading = ref(false)
  const selected = ref(0)
  const style = ref(preferredStyle())

  const rows = computed(() => {
    const list = results.value.map((hit) => ({ key: hit.id, kind: 'note', ...hit }))
    const query = props.state.query.trim()
    if (query && !list.some((row) => row.title.toLowerCase() === query.toLowerCase())) {
      list.push({
        key: '__create',
        kind: 'create',
        title: t('note_links.picker.create', { title: query }),
        icon: 'i-lucide-file-plus',
      })
    }
    return list
  })

  let searchTimer = 0
  let searchToken = 0

  watch(() => [props.state.active, props.state.query], ([active, query], previous) => {
    if (!active) return
    if (!previous?.[0]) style.value = preferredStyle()
    selected.value = 0
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => runSearch(query), query ? 160 : 0)
  })

  async function runSearch(query) {
    const token = ++searchToken
    loading.value = true
    try {
      const hits = await searchNotes(query, { excludeId: props.excludeId })
      if (token === searchToken) results.value = hits
    } catch (error) {
      console.error('[noteLinks] search failed', error)
      if (token === searchToken) results.value = []
    } finally {
      if (token === searchToken) loading.value = false
    }
  }

  const position = computed(() => {
    const rect = props.state.rect
    if (!rect) return {}
    const gap = 8
    const room = window.innerHeight - rect.bottom
    const flip = room < PANEL_MAX_HEIGHT + gap && rect.top > room
    const left = Math.min(Math.max(gap, rect.left - gap), Math.max(gap, window.innerWidth - PANEL_WIDTH - gap))
    return flip
      ? { left: `${left}px`, bottom: `${window.innerHeight - rect.top + gap}px` }
      : { left: `${left}px`, top: `${rect.bottom + gap}px` }
  })

  function setStyle(option) {
    style.value = option
    rememberStyle(option)
  }

  async function choose(row) {
    const editor = props.editor
    const { from, to } = props.state
    if (!editor || from === null) return

    let note = row
    if (row.kind === 'create') {
      const title = props.state.query.trim()
      // Take the "[[title" out now, so nothing can be typed into it while
      // the note is being made; the link goes where it was.
      editor.chain().focus().deleteRange({ from, to }).run()
      const id = await createNote(title)
      if (!id) return
      note = { id, title }
      editor.chain().focus().insertNoteLink(note, style.value, { from, to: from }).run()
      return
    }
    editor.chain().focus().insertNoteLink({ id: note.id, title: note.title }, style.value, { from, to }).run()
  }

  function move(delta) {
    const count = rows.value.length
    if (!count) return
    selected.value = ((selected.value + delta) % count + count) % count
    nextTick(() => panel.value?.querySelector('.wb-notepick__row.is-on')?.scrollIntoView({ block: 'nearest' }))
  }

  /** First refusal on keys while open. True when the key was taken. */
  function handleKeyDown(event) {
    if (!props.state.active) return false
    switch (event.key) {
      case 'ArrowDown':
        move(1)
        return true
      case 'ArrowUp':
        move(-1)
        return true
      case 'Enter':
        if (!rows.value.length) return false
        choose(rows.value[selected.value])
        return true
      case 'Tab': {
        // Tab cycles the link style, so the keyboard can choose it too.
        const index = NOTE_LINK_STYLES.indexOf(style.value)
        const step = event.shiftKey ? -1 : 1
        setStyle(NOTE_LINK_STYLES[(index + step + NOTE_LINK_STYLES.length) % NOTE_LINK_STYLES.length])
        return true
      }
      case 'Escape':
        dismissNoteLinkTrigger(props.editor)
        return true
      default:
        return false
    }
  }

  defineExpose({ handleKeyDown })
</script>

<style>
@reference "../assets/css/tailwind.css";

/* Same frosted, neutral material as the toolbar and AI panel. */
.wb-notepick {
  @apply fixed z-[70] flex w-[340px] max-h-[400px] flex-col overflow-y-auto rounded-[1.25rem] p-1.5
         bg-white/90 dark:bg-neutral-900/90
         text-neutral-800 dark:text-neutral-100;
  -webkit-backdrop-filter: blur(40px);
  backdrop-filter: blur(40px);
  box-shadow:
    0 0 0 0.5px rgb(0 0 0 / 0.08),
    0 2px 4px rgb(0 0 0 / 0.04),
    0 16px 40px -8px rgb(0 0 0 / 0.2);
  animation: wb-notepick-in 200ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.dark .wb-notepick {
  box-shadow: 0 0 0 0.5px rgb(255 255 255 / 0.12), 0 18px 44px -8px rgb(0 0 0 / 0.6);
}

@keyframes wb-notepick-in {
  from { opacity: 0; transform: translateY(-4px) scale(0.96); }
  to { opacity: 1; transform: none; }
}

@media (prefers-reduced-motion: reduce) {
  .wb-notepick { animation: none; }
}

.wb-notepick__heading {
  @apply flex items-center gap-1.5 px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-neutral-500 dark:text-neutral-400;
}

.wb-notepick__spinner {
  @apply animate-spin;
}

.wb-notepick__row {
  @apply flex w-full shrink-0 items-center gap-2.5 rounded-xl px-2 py-1.5 text-left;

  &.is-on { @apply bg-neutral-900/[0.06] dark:bg-white/10; }
}

.wb-notepick__icon {
  @apply flex size-8 shrink-0 items-center justify-center rounded-lg
         bg-neutral-900/[0.05] text-neutral-600 dark:bg-white/[0.08] dark:text-neutral-300;
}

.wb-notepick__text {
  @apply flex min-w-0 flex-col;
}

.wb-notepick__title {
  @apply truncate text-sm font-medium text-neutral-900 dark:text-neutral-50;
}

.wb-notepick__subtitle {
  @apply truncate text-xs text-neutral-500 dark:text-neutral-400;
}

.wb-notepick__empty {
  @apply px-2.5 py-2 text-sm text-neutral-500 dark:text-neutral-400;
}

.wb-notepick__styles {
  @apply mt-1 flex shrink-0 flex-wrap items-center gap-1 border-t border-neutral-900/[0.06] px-1.5 pt-2 pb-0.5 dark:border-white/10;
}

.wb-notepick__styles-label {
  @apply mr-1 text-[11px] text-neutral-500 dark:text-neutral-400;
}

.wb-notepick__style {
  @apply rounded-full px-2.5 py-0.5 text-xs font-medium text-neutral-600 dark:text-neutral-300
         hover:bg-neutral-900/[0.06] dark:hover:bg-white/10;

  &.is-on { @apply bg-neutral-900 text-white dark:bg-white dark:text-neutral-900; }
}
</style>
