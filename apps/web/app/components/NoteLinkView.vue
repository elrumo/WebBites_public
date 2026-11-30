<template>
  <NodeViewWrapper
    :as="isBlock ? 'div' : 'span'"
    class="wb-note-link"
    :class="[`wb-note-link--${look}`, { 'is-selected': selected, 'is-missing': summary?.missing }]"
    contenteditable="false"
    :data-drag-handle="isBlock ? '' : undefined"
  >
    <a
      :href="href"
      class="wb-note-link__body"
      :title="title"
      draggable="false"
      @mousedown="onMouseDown"
      @click="onClick"
    >
      <span class="wb-note-link__icon">
        <UIcon :name="summary?.missing ? 'i-lucide-file-x' : icon" />
      </span>

      <span class="wb-note-link__text">
        <span class="wb-note-link__title">{{ title }}</span>
        <span v-if="isBlock && subtitle" class="wb-note-link__subtitle">{{ subtitle }}</span>
        <span v-if="look === 'preview' && excerpt" class="wb-note-link__excerpt">{{ excerpt }}</span>
      </span>

      <UIcon v-if="isBlock" name="i-lucide-arrow-up-right" class="wb-note-link__go" />
    </a>

    <!-- Selects the link so the bubble can change how it looks. -->
    <button
      v-if="editor.isEditable"
      type="button"
      class="wb-note-link__menu"
      :aria-label="$t('note_links.show_as')"
      :title="$t('note_links.show_as')"
      @mousedown.prevent.stop="selectSelf"
    >
      <UIcon name="i-lucide-chevron-down" />
    </button>
  </NodeViewWrapper>
</template>

<script setup>
  import { computed } from 'vue'
  import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'
  import { useI18n } from 'vue-i18n'
  import { useNoteLinks } from '~/composables/useNoteLinks'
  import { bookmarkIcon, noteLinkHref } from '~/utils/noteLinks'

  /**
   * A linked note drawn as a mention pill (inline) or a card/preview (block).
   *
   * What it shows is fetched live — a note renamed since it was linked shows
   * its new name — and falls back to the title saved in the link while that
   * loads. A click follows the link inside the app; ⌘/Ctrl-click opens it in
   * a new tab, as the href is a real URL.
   */
  const props = defineProps(nodeViewProps)
  const { t } = useI18n()
  const { openNote, summaryOf } = useNoteLinks()

  const isBlock = computed(() => props.node.type.name === 'noteCard')
  const look = computed(() => (isBlock.value ? props.node.attrs.style || 'card' : 'mention'))
  const id = computed(() => props.node.attrs.id)
  const href = computed(() => noteLinkHref(id.value))
  const summary = computed(() => summaryOf(id.value))

  const title = computed(() => {
    if (summary.value?.missing) return t('note_links.not_found')
    return summary.value?.title || props.node.attrs.title || t('note_links.untitled')
  })
  const icon = computed(() => summary.value?.icon || bookmarkIcon('textNote'))
  const subtitle = computed(() => summary.value?.subtitle || '')
  const excerpt = computed(() => summary.value?.excerpt || '')

  function onMouseDown(event) {
    // Keep ProseMirror from selecting or dragging on a plain click: a click
    // here means "go there". Modified clicks are left to the browser.
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey) event.preventDefault()
  }

  function onClick(event) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
    event.preventDefault()
    if (summary.value?.missing) return
    openNote(id.value)
  }

  function selectSelf() {
    const pos = props.getPos()
    if (typeof pos === 'number') props.editor.chain().focus().setNodeSelection(pos).run()
  }
</script>

<style>
@reference "../assets/css/tailwind.css";

/* Neutral, like the rest of the editor's chrome. */
.wb-note-link {
  @apply relative;
}

.wb-note-link__body {
  @apply no-underline! text-inherit cursor-pointer;

  &:hover { @apply bg-transparent! text-inherit!; }
}

.wb-note-link__menu {
  @apply absolute flex items-center justify-center rounded-full opacity-0 transition-opacity
         text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white
         bg-white/90 dark:bg-neutral-800/90 shadow-sm;
}

.wb-note-link:hover .wb-note-link__menu,
.wb-note-link.is-selected .wb-note-link__menu {
  @apply opacity-100;
}

/* ── Mention: an inline pill ── */
/* Plain inline boxes rather than inline-flex, so the title sits on the
   line's baseline and the icon is nudged to the middle of the text. */
.wb-note-link--mention {
  @apply inline;

  .wb-note-link__body {
    @apply inline rounded-md px-1.5 py-px mx-px
           bg-neutral-900/[0.05] dark:bg-white/[0.08]
           font-medium text-neutral-900 dark:text-neutral-50
           transition-colors;

    &:hover { @apply bg-neutral-900/[0.1]! dark:bg-white/[0.14]!; }
  }

  .wb-note-link__icon {
    @apply mr-1 inline-block text-[0.9em] text-neutral-500 dark:text-neutral-400;
    vertical-align: -0.12em;
  }

  .wb-note-link__icon .iconify {
    @apply block;
  }

  .wb-note-link__text,
  .wb-note-link__title {
    @apply inline;
  }

  .wb-note-link__menu {
    @apply -right-2 -top-2 size-4 text-[0.6rem];
  }

  &.is-selected .wb-note-link__body {
    @apply ring-2 ring-neutral-900/20 dark:ring-white/30;
  }
}

/* ── Card and preview: a block of their own ── */
.wb-note-link--card,
.wb-note-link--preview {
  @apply my-2 block;

  .wb-note-link__body {
    @apply flex w-full items-center gap-3 rounded-2xl p-3 pr-4
           bg-white dark:bg-neutral-900
           border border-neutral-900/[0.08] dark:border-white/10
           shadow-sm transition-[box-shadow,transform];

    &:hover { @apply shadow-md bg-white! dark:bg-neutral-900!; }
    &:active { transform: scale(0.995); }
  }

  .wb-note-link__icon {
    @apply flex size-10 shrink-0 items-center justify-center rounded-xl text-lg
           bg-neutral-900/[0.05] text-neutral-600 dark:bg-white/[0.08] dark:text-neutral-300;
  }

  .wb-note-link__text {
    @apply flex min-w-0 flex-1 flex-col;
  }

  .wb-note-link__title {
    @apply truncate font-semibold text-neutral-900 dark:text-neutral-50;
  }

  .wb-note-link__subtitle {
    @apply truncate text-xs text-neutral-500 dark:text-neutral-400;
  }

  .wb-note-link__go {
    @apply shrink-0 text-neutral-400 dark:text-neutral-500;
  }

  .wb-note-link__menu {
    @apply right-11 top-1/2 size-7 -translate-y-1/2 text-sm;
  }

  &.is-selected .wb-note-link__body {
    @apply ring-2 ring-neutral-900/20 dark:ring-white/30;
  }
}

.wb-note-link--preview {
  .wb-note-link__body {
    @apply items-start p-4;
  }

  .wb-note-link__icon {
    @apply size-11;
  }

  .wb-note-link__title {
    @apply text-base whitespace-normal line-clamp-2;
  }

  .wb-note-link__excerpt {
    @apply mt-1 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300 line-clamp-3;
  }

  .wb-note-link__menu {
    @apply top-4 translate-y-0;
  }
}

.wb-note-link.is-missing {
  .wb-note-link__body { @apply cursor-default opacity-60; }
  .wb-note-link__title { @apply line-through; }
}

/* The editor's global link styles and block gutter must not reach in here.
   Paragraphs have their gutter reset in main.css; a card lines up with them. */
.ProseMirror > .wb-note-link {
  margin-left: 0;
}

.ProseMirror .wb-note-link a {
  @apply m-0 p-0;
}
.ProseMirror .wb-note-link--mention a.wb-note-link__body {
  @apply px-1.5 py-px;
}
.ProseMirror .wb-note-link--card a.wb-note-link__body,
.ProseMirror .wb-note-link--preview a.wb-note-link__body {
  @apply p-3 pr-4;
}
.ProseMirror .wb-note-link--preview a.wb-note-link__body {
  @apply p-4;
}
</style>
