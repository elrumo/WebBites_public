<template>
  <BubbleMenu
    :editor="editor"
    :plugin-key="PLUGIN_KEY"
    :should-show="shouldShow"
    :update-delay="80"
    :options="menuOptions"
  >
    <!-- Everything inside keeps the editor's focus on a click (mousedown is
         prevented), except the link field, which has to take it to be typed in. -->
    <div
      ref="root"
      class="wb-bubble"
      :class="{ 'is-suppressed': suppressed }"
      role="toolbar"
      :style="{ '--wb-bubble-origin': coarsePointer ? 'center top' : 'center bottom' }"
      :aria-label="$t('tiptap_editor.toolbar.label')"
      @mousedown="onMenuMouseDown"
      @keydown.esc.stop.prevent="closeToEditor"
    >
      <!-- ── Link field ─────────────────────────────────────────────── -->
      <form v-if="mode === 'link'" class="wb-bubble__link-form" @submit.prevent="applyLink">
        <UIcon name="i-lucide-link" class="wb-bubble__link-icon" />
        <input
          ref="linkInput"
          v-model="linkDraft"
          type="text"
          inputmode="url"
          autocomplete="off"
          spellcheck="false"
          class="wb-bubble__link-input"
          :placeholder="$t('tiptap_editor.toolbar.link_placeholder')"
          :aria-label="$t('tiptap_editor.url_to_link')"
        >
        <button
          type="submit"
          class="wb-bubble__btn"
          :data-tip="$t('tiptap_editor.toolbar.apply_link')"
          :aria-label="$t('tiptap_editor.toolbar.apply_link')"
          :disabled="!linkDraft.trim()"
        >
          <UIcon name="i-lucide-corner-down-left" />
        </button>
        <button
          v-if="hasLink"
          type="button"
          class="wb-bubble__btn wb-bubble__btn--danger"
          :data-tip="$t('tiptap_editor.toolbar.remove_link')"
          :aria-label="$t('tiptap_editor.toolbar.remove_link')"
          @click="removeLink"
        >
          <UIcon name="i-lucide-unlink" />
        </button>
      </form>

      <!-- ── Turn into… ─────────────────────────────────────────────── -->
      <div v-else-if="mode === 'blocks'" class="wb-bubble__blocks" role="menu">
        <button
          v-for="command in blockCommands"
          :key="command.id"
          type="button"
          role="menuitemradio"
          :aria-checked="command.id === currentBlock.id"
          class="wb-bubble__block-row"
          :class="{ 'is-on': command.id === currentBlock.id }"
          @click="turnInto(command)"
        >
          <UIcon :name="command.icon" class="wb-bubble__block-icon" />
          <span>{{ command.title }}</span>
          <UIcon v-if="command.id === currentBlock.id" name="i-lucide-check" class="wb-bubble__block-check" />
        </button>
      </div>

      <!-- ── Linked note ────────────────────────────────────────────── -->
      <template v-else-if="state.noteLink">
        <button
          type="button"
          class="wb-bubble__btn wb-bubble__btn--text wb-bubble__note-open"
          :aria-label="$t('note_links.open')"
          :data-tip="$t('note_links.open')"
          @click="openLinkedNote"
        >
          <UIcon name="i-lucide-file-symlink" />
          <span class="truncate">{{ noteLinkTitle }}</span>
        </button>
        <span class="wb-bubble__sep" />
        <div class="wb-bubble__segmented" role="radiogroup" :aria-label="$t('note_links.show_as')">
          <button
            v-for="style in NOTE_LINK_STYLES"
            :key="style"
            type="button"
            role="radio"
            class="wb-bubble__btn"
            :class="{ 'is-on': state.noteLink.style === style }"
            :aria-checked="state.noteLink.style === style"
            :aria-label="$t(`note_links.styles.${style}`)"
            :data-tip="$t(`note_links.styles.${style}`)"
            @click="setNoteStyle(style)"
          >
            <UIcon :name="STYLE_ICONS[style]" />
          </button>
        </div>
        <span class="wb-bubble__sep" />
        <button
          type="button"
          class="wb-bubble__btn wb-bubble__btn--danger"
          :aria-label="$t('tiptap_editor.toolbar.remove_link')"
          :data-tip="$t('tiptap_editor.toolbar.remove_link')"
          @click="unlinkNote"
        >
          <UIcon name="i-lucide-unlink" />
        </button>
      </template>

      <!-- ── Image ──────────────────────────────────────────────────── -->
      <template v-else-if="state.image">
        <div class="wb-bubble__segmented" role="radiogroup" :aria-label="$t('tiptap_editor.toolbar.image_size')">
          <button
            v-for="size in IMAGE_SIZES"
            :key="size"
            type="button"
            role="radio"
            :aria-checked="state.imageSize === size"
            class="wb-bubble__btn wb-bubble__btn--text"
            :class="{ 'is-on': state.imageSize === size }"
            @click="setImageSize(size)"
          >
            {{ $t(`tiptap_editor.image_size.${size}`) }}
          </button>
        </div>
        <span class="wb-bubble__sep" />
        <button
          type="button"
          class="wb-bubble__btn wb-bubble__btn--danger"
          :data-tip="$t('common.delete')"
          :aria-label="$t('common.delete')"
          @click="deleteSelection"
        >
          <UIcon name="i-lucide-trash-2" />
        </button>
      </template>

      <!-- ── Caret inside a link ────────────────────────────────────── -->
      <template v-else-if="state.caretInLink">
        <a
          :href="state.href"
          target="_blank"
          rel="noopener noreferrer nofollow"
          class="wb-bubble__href"
          :title="state.href"
        >
          <UIcon name="i-lucide-external-link" class="shrink-0" />
          <span class="truncate">{{ prettyHref }}</span>
        </a>
        <span class="wb-bubble__sep" />
        <button
          type="button"
          class="wb-bubble__btn"
          :data-tip="$t('tiptap_editor.toolbar.edit_link')"
          :aria-label="$t('tiptap_editor.toolbar.edit_link')"
          @click="openLinkEditor"
        >
          <UIcon name="i-lucide-pencil" />
        </button>
        <button
          type="button"
          class="wb-bubble__btn"
          :data-tip="$t('tiptap_editor.toolbar.copy_link')"
          :aria-label="$t('tiptap_editor.toolbar.copy_link')"
          @click="copyLink"
        >
          <UIcon :name="copied ? 'i-lucide-check' : 'i-lucide-copy'" />
        </button>
        <button
          type="button"
          class="wb-bubble__btn wb-bubble__btn--danger"
          :data-tip="$t('tiptap_editor.toolbar.remove_link')"
          :aria-label="$t('tiptap_editor.toolbar.remove_link')"
          @click="removeLink"
        >
          <UIcon name="i-lucide-unlink" />
        </button>
      </template>

      <!-- ── Text selection ─────────────────────────────────────────── -->
      <template v-else>
        <template v-if="aiEnabled">
          <button
            type="button"
            class="wb-bubble__btn wb-bubble__btn--text wb-bubble__ai"
            :aria-label="$t('editor.ai.ask_ai')"
            :data-tip="tip('editor.ai.ask_ai', ['mod', 'J'])"
            @click="emit('ai')"
          >
            <UIcon name="i-lucide-sparkles" />
            <span>{{ $t('editor.ai.ask_ai') }}</span>
          </button>
          <span class="wb-bubble__sep" />
        </template>

        <button
          type="button"
          class="wb-bubble__btn wb-bubble__btn--text wb-bubble__block-trigger"
          aria-haspopup="menu"
          :aria-label="$t('tiptap_editor.toolbar.turn_into', { block: currentBlock.title })"
          :data-tip="$t('editor.block_menu.turn_into')"
          @click="setMode('blocks')"
        >
          <UIcon :name="currentBlock.icon" />
          <span class="wb-bubble__block-label">{{ currentBlock.title }}</span>
          <UIcon name="i-lucide-chevron-down" class="wb-bubble__chevron" />
        </button>

        <template v-if="!state.codeBlock">
          <span class="wb-bubble__sep" />

          <button
            v-for="mark in MARKS"
            :key="mark.name"
            type="button"
            class="wb-bubble__btn"
            :class="{ 'is-on': state.marks[mark.name] }"
            :aria-pressed="!!state.marks[mark.name]"
            :aria-label="$t(`tiptap_editor.toolbar.${mark.name}`)"
            :data-tip="tip(`tiptap_editor.toolbar.${mark.name}`, mark.keys)"
            @click="toggleMark(mark.name)"
          >
            <UIcon :name="mark.icon" />
          </button>

          <span class="wb-bubble__sep" />

          <button
            type="button"
            class="wb-bubble__btn"
            :class="{ 'is-on': state.marks.link }"
            :aria-pressed="!!state.marks.link"
            :aria-label="$t('tiptap_editor.toolbar.link')"
            :data-tip="tip('tiptap_editor.toolbar.link', ['mod', 'K'])"
            @click="openLinkEditor"
          >
            <UIcon name="i-lucide-link" />
          </button>
          <button
            type="button"
            class="wb-bubble__btn"
            :aria-label="$t('tiptap_editor.toolbar.clear')"
            :data-tip="$t('tiptap_editor.toolbar.clear')"
            @click="clearFormatting"
          >
            <UIcon name="i-lucide-remove-formatting" />
          </button>
        </template>
      </template>
    </div>
  </BubbleMenu>
</template>

<script setup>
  import { computed, nextTick, ref } from 'vue'
  import { BubbleMenu } from '@tiptap/vue-3/menus'
  import { NodeSelection } from '@tiptap/pm/state'
  import { useI18n } from 'vue-i18n'
  import { BLOCK_TYPE_COMMANDS } from './extensions/slashCommands'
  import { noteLinkAt } from './extensions/NoteLinks'
  import { NOTE_LINK_STYLES } from '~/utils/noteLinks'
  import { useNoteLinks } from '~/composables/useNoteLinks'

  /**
   * The formatting bubble over a selection.
   *
   * One floating control with three faces: the formatting row for text, a size
   * picker for a picture, and a link card when the caret is inside a link. The
   * link field and the "turn into" list open *inside* the bubble rather than
   * in a modal or a second popover, so the selection they act on stays visibly
   * selected and nothing has to be re-anchored.
   *
   * Every action is an ordinary editor command on marks and blocks the editor
   * already had — the HTML it produces is what the native apps already parse
   * (`NoteHTMLParser.swift` reads b/i/u/s/code/mark/a).
   */
  const props = defineProps({
    editor: { type: Object, required: true },
    /** False hides the bubble entirely (e.g. the new-bookmark composer). */
    enabled: { type: Boolean, default: true },
    /** Offer "Ask AI" in front of the formatting row. */
    aiEnabled: { type: Boolean, default: false },
    /**
     * Hidden while the AI panel is open. TipTap ignores the first blur after
     * a click inside the bubble, so moving focus to the panel's prompt would
     * otherwise leave the bubble standing next to it.
     */
    suppressed: { type: Boolean, default: false },
  })

  const emit = defineEmits(['ai'])

  const { t } = useI18n()
  const { openNote, summaryOf, rememberStyle } = useNoteLinks()

  const PLUGIN_KEY = 'wbBubbleMenu'
  const IMAGE_SIZES = ['small', 'big', 'biggest']

  const MARKS = [
    { name: 'bold', icon: 'i-lucide-bold', keys: ['mod', 'B'] },
    { name: 'italic', icon: 'i-lucide-italic', keys: ['mod', 'I'] },
    { name: 'underline', icon: 'i-lucide-underline', keys: ['mod', 'U'] },
    { name: 'strike', icon: 'i-lucide-strikethrough', keys: ['mod', 'shift', 'S'] },
    { name: 'code', icon: 'i-lucide-code', keys: ['mod', 'E'] },
    { name: 'highlight', icon: 'i-lucide-highlighter', keys: ['mod', 'shift', 'H'] },
  ]

  // A picture can't become text and a divider has nothing to convert — the
  // same list the block handle's "Turn into" offers.
  const blockCommands = BLOCK_TYPE_COMMANDS
  const paragraphCommand = blockCommands.find((c) => c.id === 'paragraph')

  const root = ref(null)
  const linkInput = ref(null)
  const mode = ref('format') // 'format' | 'link' | 'blocks'
  const linkDraft = ref('')
  const visible = ref(false)
  const copied = ref(false)

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
  const KEY_LABELS = { mod: isMac ? '⌘' : 'Ctrl', shift: isMac ? '⇧' : 'Shift' }
  const tip = (key, keys) => {
    const combo = keys.map((k) => KEY_LABELS[k] || k).join(isMac ? '' : '+')
    return `${t(key)}  ${combo}`
  }

  // Touch screens put their own copy/paste callout above a selection, so the
  // bubble goes below there; with a pointer it sits above, out of the text.
  const coarsePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
  const menuOptions = {
    placement: coarsePointer ? 'bottom' : 'top',
    offset: 12,
    flip: { padding: 8 },
    shift: { padding: 8 },
    onShow: () => { visible.value = true },
    onHide: () => {
      visible.value = false
      mode.value = 'format'
      copied.value = false
    },
  }

  /**
   * Everything the toolbar draws from, in one pass. The editor's state is
   * reactive, so this reruns on each transaction — but only while the bubble
   * is on screen; a hidden bubble costs nothing per keystroke.
   */
  const state = computed(() => {
    const editor = props.editor
    const empty = { image: false, imageSize: null, codeBlock: false, caretInLink: false, href: '', marks: {}, noteLink: null }
    if (!visible.value || !editor) return empty

    const { selection } = editor.state
    const image = selection instanceof NodeSelection && selection.node.type.name === 'image'
    const marks = {}
    for (const mark of MARKS) marks[mark.name] = editor.isActive(mark.name)
    marks.link = editor.isActive('link')

    // A linked note gets its own face: a selected mention or card, the caret
    // in note-link text, or a selection that is exactly one note link.
    const found = noteLinkAt(editor.state)
    const noteLink = found && (selection instanceof NodeSelection || selection.empty
      || (selection.from === found.from && selection.to === found.to)) ? found : null

    return {
      noteLink,
      image,
      imageSize: image ? (selection.node.attrs.size || 'big') : null,
      codeBlock: editor.isActive('codeBlock'),
      caretInLink: selection.empty && marks.link,
      href: marks.link ? editor.getAttributes('link').href || '' : '',
      marks,
    }
  })

  const hasLink = computed(() => !!state.value.marks.link)

  /** The block the selection starts in, as the palette names it. */
  const currentBlock = computed(() => {
    if (!visible.value || !props.editor) return paragraphCommand
    // A paragraph inside a list item is still "a list" to the reader, so the
    // containers win over the paragraph they hold.
    return blockCommands.find((c) => c.id !== 'paragraph' && safeActive(c)) || paragraphCommand
  })

  const prettyHref = computed(() => state.value.href.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))

  function safeActive(command) {
    try {
      return command.isActive(props.editor)
    } catch {
      return false
    }
  }

  /** Whether the bubble belongs on screen for this selection. */
  function shouldShow({ editor, view, state: editorState, oldState }) {
    if (!props.enabled || !editor.isEditable) return false
    // A click inside the bubble (the link field above all) takes focus off the
    // editor; the bubble must not vanish from under the pointer when it does.
    const focusInMenu = !!root.value?.contains(document.activeElement)
    if (!view.hasFocus() && !focusInMenu) return false

    // A new selection made in the text gets the formatting row, not whatever
    // half-finished link field or block list the last one was left on.
    if (mode.value !== 'format' && !focusInMenu && oldState && !oldState.selection.eq(editorState.selection)) {
      mode.value = 'format'
    }

    const { selection } = editorState
    if (selection instanceof NodeSelection) {
      // Galleries and rules are moved and deleted from the block handle; a
      // picture and a linked note have something for the bubble to do.
      return ['image', 'noteMention', 'noteCard'].includes(selection.node.type.name)
    }
    if (selection.empty) return editor.isActive('link')
    // A selection made only of whitespace or across leaf nodes has no text to format.
    return editorState.doc.textBetween(selection.from, selection.to, ' ', ' ').trim().length > 0
  }

  function onMenuMouseDown(event) {
    // Keep the selection: buttons act on it, and a focus change would collapse
    // it on some browsers. The link field is the one thing that needs focus.
    if (event.target.closest('input')) return
    event.preventDefault()
  }

  function refreshPosition() {
    nextTick(() => {
      if (!props.editor || props.editor.isDestroyed) return
      props.editor.view.dispatch(props.editor.state.tr.setMeta(PLUGIN_KEY, 'updatePosition'))
    })
  }

  function setMode(next) {
    mode.value = next
    refreshPosition()
  }

  function closeToEditor() {
    if (mode.value !== 'format') {
      setMode('format')
    }
    props.editor.commands.focus()
  }

  // ── Marks & blocks ──────────────────────────────────────────────────────

  function toggleMark(name) {
    props.editor.chain().focus().toggleMark(name).run()
  }

  function clearFormatting() {
    props.editor.chain().focus().unsetAllMarks().run()
  }

  function turnInto(command) {
    command.run(props.editor.chain().focus(), {})
    setMode('format')
  }

  function setImageSize(size) {
    props.editor.chain().focus().updateAttributes('image', { size }).run()
    refreshPosition()
  }

  function deleteSelection() {
    props.editor.chain().focus().deleteSelection().run()
  }

  // ── Links ───────────────────────────────────────────────────────────────

  /** Opens the link field over the current selection, or the link under the caret. */
  function openLinkEditor() {
    if (!props.editor) return false
    const { selection } = props.editor.state
    const inLink = props.editor.isActive('link')
    // Nothing to link with only a caret, and a picture can't carry a link mark.
    if ((selection.empty && !inLink) || selection instanceof NodeSelection) return false

    if (inLink) props.editor.chain().extendMarkRange('link').run()
    linkDraft.value = inLink ? props.editor.getAttributes('link').href || '' : ''
    setMode('link')
    nextTick(() => {
      linkInput.value?.focus()
      linkInput.value?.select()
    })
    return true
  }

  /** "example.com" is what people type; the link has to be absolute to work. */
  function normaliseUrl(raw) {
    const url = raw.trim()
    if (!url) return ''
    if (/^(https?:|mailto:|tel:|\/|#)/i.test(url)) return url
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url)) return `mailto:${url}`
    return `https://${url}`
  }

  function applyLink() {
    const href = normaliseUrl(linkDraft.value)
    if (!href) return
    props.editor.chain().focus().extendMarkRange('link').setLink({ href }).run()
    setMode('format')
  }

  function removeLink() {
    props.editor.chain().focus().extendMarkRange('link').unsetLink().run()
    setMode('format')
  }

  let copiedTimer = null
  async function copyLink() {
    try {
      await navigator.clipboard?.writeText(state.value.href)
      copied.value = true
      clearTimeout(copiedTimer)
      copiedTimer = setTimeout(() => { copied.value = false }, 1400)
    } catch {
      /* clipboard refused — nothing useful to say */
    }
  }

  // ── Linked notes ────────────────────────────────────────────────────────

  const noteLinkTitle = computed(() => {
    const link = state.value.noteLink
    if (!link) return ''
    return summaryOf(link.id)?.title || link.title || t('note_links.untitled')
  })

  function setNoteStyle(style) {
    rememberStyle(style)
    props.editor.chain().focus().setNoteLinkStyle(style).run()
    refreshPosition()
  }

  function openLinkedNote() {
    if (state.value.noteLink) openNote(state.value.noteLink.id)
  }

  function unlinkNote() {
    props.editor.chain().focus().removeNoteLink().run()
  }

  const STYLE_ICONS = { link: 'i-lucide-link', mention: 'i-lucide-at-sign', card: 'i-lucide-rectangle-horizontal', preview: 'i-lucide-panel-top' }

  /** Escape from the link field or block list back to the text. True when handled. */
  function handleEscape() {
    if (mode.value === 'format') return false
    closeToEditor()
    return true
  }

  defineExpose({ openLinkEditor, handleEscape })
</script>

<style>
@reference "../assets/css/tailwind.css";

/* Global, not scoped: Floating UI moves the element out of this component's
   subtree, and the tooltips are pseudo-elements on its buttons.

   The look is the app's own floating chrome (the pill buttons over the
   bookmark grid): neutral greys, never Tailwind's blue-leaning `gray`, a
   frosted capsule with a hairline edge and a soft, layered shadow. */
.wb-bubble {
  --wb-bubble-ease: cubic-bezier(0.34, 1.56, 0.64, 1);

  @apply flex items-center gap-0.5 p-1 rounded-full
         bg-white/70 dark:bg-neutral-900/70
         backdrop-blur-2xl
         text-neutral-800 dark:text-neutral-100
         select-none;
  /* Frosted glass: blur without saturation, so whatever sits behind the
     bubble softens into grey instead of tinting it. Safari wants the prefix. */
  -webkit-backdrop-filter: blur(40px);
  backdrop-filter: blur(40px);
  box-shadow:
    0 0 0 0.5px rgb(0 0 0 / 0.08),
    0 1px 2px rgb(0 0 0 / 0.06),
    0 8px 24px -4px rgb(0 0 0 / 0.14),
    inset 0 0.5px 0 rgb(255 255 255 / 0.7);
  transform-origin: var(--wb-bubble-origin, center bottom);
  animation: wb-bubble-in 260ms var(--wb-bubble-ease);
  transition: border-radius 200ms ease;

  &.is-suppressed {
    display: none;
  }

  &:has(.wb-bubble__blocks) {
    @apply rounded-[1.375rem] p-1.5;
  }
}

.dark .wb-bubble {
  box-shadow:
    0 0 0 0.5px rgb(255 255 255 / 0.12),
    0 1px 2px rgb(0 0 0 / 0.3),
    0 10px 30px -4px rgb(0 0 0 / 0.55),
    inset 0 0.5px 0 rgb(255 255 255 / 0.08);
}

@keyframes wb-bubble-in {
  from { opacity: 0; transform: translateY(4px) scale(0.9); }
  to { opacity: 1; transform: none; }
}

@media (prefers-reduced-motion: reduce) {
  .wb-bubble { animation: none; }
  .wb-bubble__btn { transition: none; }
}

/* ── Buttons: round pills that give a little under the finger ── */
.wb-bubble__btn {
  @apply relative inline-flex h-9 min-w-9 items-center justify-center gap-1 rounded-full px-2
         text-[1.05rem] leading-none
         text-neutral-600 dark:text-neutral-300
         hover:bg-neutral-900/[0.06] hover:text-neutral-900
         dark:hover:bg-white/10 dark:hover:text-white
         focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-neutral-400
         disabled:opacity-35 disabled:pointer-events-none;
  transition: background-color 150ms ease, color 150ms ease, transform 220ms var(--wb-bubble-ease);

  &:active {
    transform: scale(0.88);
    transition-duration: 80ms;
  }

  /* On: a filled neutral pill, the way a selected control looks on Apple's
     toolbars — no accent colour, so nothing tints the text it sits over. */
  &.is-on {
    @apply bg-neutral-900/[0.09] text-neutral-950
           dark:bg-white/[0.16] dark:text-white;
  }

  /* Tooltip: a pseudo-element, so there is no portal to leave behind when the
     bubble is torn down mid-hover, and nothing to mount per button. */
  &[data-tip]::after {
    content: attr(data-tip);
    @apply pointer-events-none absolute left-1/2 top-full z-10 mt-2.5
           whitespace-pre rounded-full px-2.5 py-1 text-[11px] font-medium tracking-wide
           bg-neutral-900/90 text-white dark:bg-neutral-100/95 dark:text-neutral-900
           shadow-md backdrop-blur;
    opacity: 0;
    transform: translate(-50%, -3px) scale(0.94);
    transition: opacity 140ms ease, transform 180ms var(--wb-bubble-ease);
  }

  &[data-tip]:hover::after {
    opacity: 1;
    transform: translate(-50%, 0) scale(1);
    transition-delay: 450ms;
  }

  @media (hover: none) {
    &[data-tip]::after { display: none; }
  }
}

.wb-bubble__btn--text {
  @apply px-3 text-sm font-medium;
}

.wb-bubble__btn--danger {
  @apply hover:bg-red-500/10 hover:text-red-600 dark:hover:bg-red-500/15 dark:hover:text-red-400;
}

/* "Ask AI" leads the row and is the one label in it set in full weight. */
.wb-bubble__ai {
  @apply gap-1.5 pl-2.5 pr-3 font-semibold text-neutral-900 dark:text-white;
}

.wb-bubble__note-open {
  @apply max-w-52 gap-1.5 font-semibold text-neutral-900 dark:text-white;
}

.wb-bubble__block-trigger {
  @apply max-w-44 gap-1.5 pl-2.5 pr-2;
}

.wb-bubble__block-label {
  @apply truncate;
}

.wb-bubble__chevron {
  @apply size-3.5 opacity-50;
}

.wb-bubble__sep {
  @apply mx-1 h-5 w-px shrink-0 bg-neutral-900/10 dark:bg-white/15;
}

.wb-bubble__segmented {
  @apply flex items-center gap-0.5;
}

/* ── Turn into ── */
.wb-bubble__blocks {
  @apply flex w-52 flex-col gap-px;
}

.wb-bubble__block-row {
  @apply flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-sm
         text-neutral-800 dark:text-neutral-100
         hover:bg-neutral-900/[0.06] dark:hover:bg-white/10
         focus-visible:outline-2 focus-visible:outline-neutral-400;
  transition: background-color 120ms ease;

  &.is-on {
    @apply font-semibold;
  }
}

.wb-bubble__block-icon {
  @apply shrink-0 text-neutral-400 dark:text-neutral-500;
}

.wb-bubble__block-check {
  @apply ml-auto shrink-0 text-neutral-900 dark:text-white;
}

/* ── Links ── */
.wb-bubble__link-form {
  @apply flex items-center gap-0.5 pl-3;
}

.wb-bubble__link-icon {
  @apply shrink-0 text-neutral-400;
}

.wb-bubble__link-input {
  @apply h-9 w-64 max-w-[60vw] bg-transparent px-2 text-sm outline-none select-text
         text-neutral-900 placeholder:text-neutral-400
         dark:text-neutral-100 dark:placeholder:text-neutral-500;
}

.wb-bubble__href {
  @apply flex h-9 max-w-64 items-center gap-1.5 rounded-full pl-3 pr-3.5 text-sm font-medium
         text-neutral-800 dark:text-neutral-100
         hover:bg-neutral-900/[0.06] dark:hover:bg-white/10
         no-underline;
  transition: background-color 150ms ease;

  .iconify {
    @apply text-neutral-400;
  }
}
</style>
