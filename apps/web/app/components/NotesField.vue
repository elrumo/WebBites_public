<template>
  <div class="notes-field">
    <EditorContent v-if="editor" :editor="editor" />
    <TiptapReferenceMenu
      ref="linkMenu" :editor="editor" :state="linkState" :styles="false" :exclude-id="bookmarkId"
    />
    <TiptapReferenceMenu ref="tagMenu" kind="tag" :editor="editor" :state="tagState" />
  </div>
</template>

<script setup>
  import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
  import { Extension } from '@tiptap/core'
  import { Fragment, Slice } from '@tiptap/pm/model'
  import { Plugin } from '@tiptap/pm/state'
  import { StarterKit } from '@tiptap/starter-kit'
  import { Placeholder } from '@tiptap/extensions'
  import { Editor, EditorContent } from '@tiptap/vue-3'
  import { NoteLinkCommands, NoteLinkTrigger, NoteMention } from './extensions/NoteLinks'
  import { NoteBoard, NoteTag, References, TagTrigger } from './extensions/References'
  import { useReferences } from '~/composables/useReferences'
  import { useNoteLinks } from '~/composables/useNoteLinks'
  import { referenceFromHref } from '~/utils/noteReferences'
  import { documentToNotes, notesToDocument } from '~/utils/notesDocument'

  /**
   * The notes field of a bookmark: plain text, in which "[[" and "#" refer to
   * other bookmarks, boards and tags. What it reads and writes is the text
   * `siteNotes` holds (utils/notesDocument.js), so nothing else has to know.
   */
  const model = defineModel({ type: String, default: '' })
  const props = defineProps({
    bookmarkId: { type: String, default: '' },
    placeholder: { type: String, default: '' },
  })
  const emit = defineEmits(['save', 'focus', 'blur'])

  const { open, knownTag, describe } = useReferences()
  const { ensureSummary } = useNoteLinks()

  const closed = () => ({ active: false, query: '', from: null, to: null, rect: null })
  const linkMenu = ref(null)
  const linkState = ref(closed())
  const tagMenu = ref(null)
  const tagState = ref(closed())

  // Saved shortly after the last key, for the bookmark it was typed into: the
  // panel may show another one by then. Never halfway through a tag, or each
  // of its beginnings would be saved as a tag of its own.
  let unsaved = null // { id, text }
  let timer = 0

  function flush() {
    clearTimeout(timer)
    if (!unsaved) return
    const { id, text } = unsaved
    unsaved = null
    emit('save', id, text)
  }

  function saveSoon() {
    clearTimeout(timer)
    timer = setTimeout(() => (tagState.value.active && tagState.value.query ? saveSoon() : flush()), 400)
  }

  const Keys = Extension.create({
    name: 'notesFieldKeys',
    addKeyboardShortcuts() {
      return { 'Shift-Enter': ({ editor: current }) => current.commands.splitBlock() }
    },
    addProseMirrorPlugins() {
      const { editor: current } = this
      return [new Plugin({
        props: {
          // Pasted text is read as the field's own: a copied address of a note here becomes the note.
          clipboardTextParser: (text) => {
            const document = current.schema.nodeFromJSON(notesToDocument(text, location.origin))
            return new Slice(Fragment.from(document.content), 1, 1)
          },
          handlePaste: (view, event) => {
            const text = event.clipboardData?.getData('text/plain')?.trim()
            const reference = text && !/\s/.test(text) && referenceFromHref(text, location.origin)
            if (!reference) return false
            insert(reference)
            return true
          },
        },
      })]
    },
  })

  async function insert({ kind, id }) {
    if (kind === 'tag') return editor.value.commands.insertTag(id)
    if (kind === 'board') return editor.value.commands.insertBoardLink({ id, title: describe({ kind, id }).title })
    const summary = await ensureSummary(id)
    if (!editor.value?.isDestroyed) editor.value.commands.insertNoteLink({ id, title: summary?.title || '' }, 'mention')
  }

  const editor = shallowRef(new Editor({
    extensions: [
      StarterKit.configure({
        blockquote: false, bold: false, bulletList: false, code: false, codeBlock: false, dropcursor: false,
        gapcursor: false, hardBreak: false, heading: false, horizontalRule: false, italic: false, link: false,
        listItem: false, listKeymap: false, orderedList: false, strike: false, trailingNode: false, underline: false,
      }),
      Placeholder.configure({ placeholder: () => props.placeholder }),
      NoteMention,
      NoteLinkCommands,
      NoteTag,
      NoteBoard.configure({ onOpen: open }),
      References.configure({ onOpen: open, tagName: knownTag }),
      NoteLinkTrigger.configure({
        onStateChange: (state) => { linkState.value = state },
        onKeyDown: (event) => linkMenu.value?.handleKeyDown(event) === true,
      }),
      TagTrigger.configure({
        onStateChange: (state) => { tagState.value = state },
        onKeyDown: (event) => tagMenu.value?.handleKeyDown(event) === true,
      }),
      Keys,
    ],
    content: notesToDocument(model.value),
    editorProps: { attributes: { class: 'notes-field__input', role: 'textbox', 'aria-multiline': 'true', 'aria-label': props.placeholder } },
    onUpdate: ({ editor: current }) => {
      const text = documentToNotes(current.getJSON())
      model.value = text
      unsaved = { id: props.bookmarkId, text }
      saveSoon()
    },
    onFocus: () => emit('focus'),
    onBlur: () => {
      flush()
      emit('blur')
    },
  }))

  // Before the text of the next bookmark arrives.
  watch(() => props.bookmarkId, flush, { flush: 'sync' })
  watch(() => [props.bookmarkId, model.value], ([id, text], [previousId]) => {
    if (id === previousId && documentToNotes(editor.value.getJSON()) === (text || '')) return
    editor.value.commands.setContent(notesToDocument(text), { emitUpdate: false })
  })

  onBeforeUnmount(() => {
    flush()
    editor.value.destroy()
  })
</script>

<style>
@reference "../assets/css/tailwind.css";

.notes-field__input {
  @apply min-h-[5.5rem] w-full whitespace-pre-wrap break-words rounded-xl px-2.5 py-1.5 text-sm outline-none
         bg-neutral-50 dark:bg-neutral-800/60
         border border-neutral-200 dark:border-neutral-700/60
         transition-[border-color,background-color] duration-200;

  &:focus { @apply bg-white dark:bg-neutral-800 border-neutral-400 dark:border-neutral-500; }

  p { @apply m-0; }

  p.is-editor-empty:first-child::before {
    @apply pointer-events-none float-left h-0 text-neutral-400 dark:text-neutral-500;
    content: attr(data-placeholder);
  }
}
</style>
