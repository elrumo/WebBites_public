<template>
  <div class="relative">

    <!-- Main Editor Container -->
    <div
      :class="[
        'transition-[max-width] duration-300 ease-in-out h-full',
        newBookmark ? 'new-bookmark-tiptap' : widePage ? 'max-w-6xl' : 'max-w-prose',
        'mx-auto rounded-lg'
      ]"
    >
      <editor-content
        :class="{ 'outline-when-focused': outlineWhenFocused }"
        :id="id"
        :editor="editor"
      />
    </div>

    <!-- Page Width Toggle -->
    <div
      v-if="!newBookmark && !store.isMobile"
      class="fixed bottom-6 right-6 flex flex-col gap-4"
    >
      <UButton
        color="neutral"
        variant="ghost"
        :icon="widePage ? 'i-heroicons-arrows-pointing-in' : 'i-heroicons-arrows-pointing-out'"
        class="shadow-lg hover:shadow-xl transition-shadow"
        @click="widePage = !widePage"
        >
        {{ widePage ? $t('tiptap_editor.narrow_view') : $t('tiptap_editor.wide_view') }}
      </UButton>
    </div>

    <!-- Floating menu: the one thing an empty line has to offer that "/" does
         not — pasting a URL in as a bookmark card. Every other block now lives
         behind the slash palette, which is why this is a single button. -->
    <FloatingMenu
      v-if="editor"
      :editor="editor"
      :should-show="shouldShowFloatingMenu"
      :options="{ placement: 'top-start' }"
    >
      <div class="wb-floating-menu">
        <UButton
          color="primary"
          variant="ghost"
          size="xs"
          icon="i-heroicons-link"
          @mousedown.prevent
          @click="pasteUrl()"
        >
          {{ $t('tiptap_editor.paste_url') }}
        </UButton>
      </div>
    </FloatingMenu>

    <!-- Formatting bubble over a selection; the link field lives inside it. -->
    <TiptapBubbleMenu
      v-if="editor"
      ref="bubbleMenu"
      :editor="editor"
      :enabled="showFloatingMenu"
      :ai-enabled="aiEnabled"
      :suppressed="aiPanel.open"
      @ai="openAi('edit')"
    />

    <!-- AI mode: rewrites the selection or writes at the caret, through the
         backend's metered LiteLLM route. -->
    <TiptapAiPanel
      v-if="aiEnabled"
      :editor="editor"
      :open="aiPanel.open"
      :mode="aiPanel.mode"
      @close="aiPanel.open = false"
    />

    <!-- The "/" palette, and the menu behind the grip in the margin. Both are
         views over commands this editor already had; neither writes markup of
         its own, so the HTML stays what the native apps expect. -->
    <TiptapSlashMenu
      ref="slashMenu"
      :editor="editor"
      :state="slashState"
      :add-image="addImage"
      :open-ai="openAi"
      :ai-enabled="aiEnabled"
    />

    <!-- "[[": link to another note, a bookmark or a board. "#": a tag. -->
    <template v-if="notesEnabled">
      <TiptapReferenceMenu
        ref="noteLinkMenu"
        :editor="editor"
        :state="noteLinkState"
        :exclude-id="store.webToShow?.objectId || ''"
      />
      <TiptapReferenceMenu ref="tagMenu" kind="tag" :editor="editor" :state="tagState" />
    </template>

    <TiptapBlockMenu
      :editor="editor"
      :open="blockMenu.open"
      :rect="blockMenu.rect"
      :pos="blockMenu.pos"
      @close="blockMenu.open = false"
    />

  </div>
</template>

<script setup>
  import { ref, inject, onMounted, onBeforeUnmount, watch } from 'vue'
  import { storeToRefs } from 'pinia'
  import { useStore } from '~/stores/myStore'
  import Parse from 'parse'
  import { useI18n } from 'vue-i18n';
  const { t } = useI18n();

  import { Extension } from '@tiptap/core'
  import { Plugin, NodeSelection } from '@tiptap/pm/state'
  import { StarterKit } from '@tiptap/starter-kit'
  import { Link } from '@tiptap/extension-link'
  import { TaskItem, TaskList, BulletList, OrderedList, ListItem } from '@tiptap/extension-list'
  import { Highlight } from '@tiptap/extension-highlight'
  import { Image } from '@tiptap/extension-image'
  import { Placeholder } from '@tiptap/extensions'
  import DragHandle from '@tiptap/extension-drag-handle'
  import NodeRange from '@tiptap/extension-node-range'
  import { BookmarkNode } from './extensions/BookmarkNode'
  import { ImageGallery } from './extensions/ImageGallery'
  import { SlashCommand } from './extensions/SlashCommand'
  import { AiTarget } from './extensions/AiTarget'
  import { NoteMention, NoteCard, NoteLinkCommands, NoteLinkTrigger } from './extensions/NoteLinks'
  import { NoteBoard, NoteTag, References, TagTrigger } from './extensions/References'
  import { useNoteLinks } from '~/composables/useNoteLinks'
  import { useReferences } from '~/composables/useReferences'
  import { referenceFromHref } from '~/utils/noteReferences'
  import { matchSlashCommands } from './extensions/slashCommands'
  import { Editor, EditorContent } from '@tiptap/vue-3'
  import { FloatingMenu } from '@tiptap/vue-3/menus'

  // Props
  const {
      modelValue,
      id,
      visible,
      newBookmark,
      showFloatingMenu,
      outlineWhenFocused,
      placeholder
    } = defineProps({
      modelValue: {
        type: String,
        default: '',
      },
      id: {
        type: String,
        default: 'tipTapEditor',
      },
      visible: {
        type: Boolean,
        default: true
      },
      newBookmark: {
        type: Boolean,
        default: false
      },
      showFloatingMenu: {
        type: Boolean,
        default: true
      },
      outlineWhenFocused: {
        type: Boolean,
        default: true
      },
      /** First-line prompt. Empty keeps the editor's own note prompt. */
      placeholder: {
        type: String,
        default: ''
      }
  })

  // Emits
  const emit = defineEmits([
    'update:modelValue',
    'pasteNewUrl'
  ])

  // Store
  const store = useStore()
  const {
    pasteBoard,
    hasFocusTipTap,
    widePage,
  } = storeToRefs(store)
  const { showAlert } = store

  // Refs
  const editor = ref(null)
  const bubbleMenu = ref(null)

  // The "/" palette. `slashState` is published by the SlashCommand extension;
  // `slashMenu` is the component that draws it and owns the highlighted row.
  const slashMenu = ref(null)
  const slashState = ref({ active: false, query: '', from: null, to: null, rect: null })

  // The block the drag handle is currently pointing at, and the menu its grip
  // opens. `pos` is a document position, not a DOM node: the menu acts on the
  // block the pointer is over, which is rarely the one the caret is in.
  const handlePos = ref(null)
  const blockMenu = ref({ open: false, rect: null, pos: null })

  // AI mode. Offered on notes, not in the one-field new-bookmark composer.
  const aiEnabled = !newBookmark
  const aiPanel = ref({ open: false, mode: 'edit' })

  // Linked notes: the "[[" picker's state, and following links in-app.
  // Like AI, offered on notes rather than in the composer's single field.
  const notesEnabled = !newBookmark
  const noteLinkMenu = ref(null)
  const noteLinkState = ref({ active: false, query: '', from: null, to: null, rect: null })
  const { ensureSummary, preferredStyle } = useNoteLinks()

  // Tags: the "#" picker's state.
  const tagMenu = ref(null)
  const tagState = ref({ active: false, query: '', from: null, to: null, rect: null })
  const isPicking = () => slashState.value.active || noteLinkState.value.active || tagState.value.active

  const { open: openReference, knownTag, describe } = useReferences()
  // An editor laid over the app (the expanded composer) is put away before what it links to is shown.
  const leaveEditor = inject('leaveEditor', null)
  async function follow(reference) {
    if (newBookmark) return
    await leaveEditor?.()
    openReference(reference)
  }

  // The HTML this editor last handed out. When it comes straight back through
  // v-model there is nothing to do, and knowing that saves serialising the
  // whole document a second time on every keystroke.
  let lastEmittedHtml = modelValue

  // Watch handlers
  watch(() => modelValue, (value) => {
    if (!editor.value || value === lastEmittedHtml) return
    if (editor.value.getHTML() === value) return
    lastEmittedHtml = value
    // A change from outside (live sync, another device) is not an edit made
    // here: emitting it back would only write the same note again.
    editor.value.commands.setContent(value, { emitUpdate: false })
  })

  watch(() => visible, (value) => {
    if (value) editor.value?.commands.focus()
  })

  // The prompt is read while ProseMirror builds its decorations, and it only
  // rebuilds them on a transaction. An empty one is enough to repaint a prompt
  // that changed while the field sat untouched — which is exactly what happens
  // when the new-bookmark composer switches type.
  watch(() => placeholder, () => {
    if (!editor.value) return
    editor.value.view.dispatch(editor.value.state.tr)
  })

  ////////// Extensions

  const CustomImage = Image.extend({
    addAttributes() {
      return {
        ...this.parent?.() || {},
        size: {
          default: 'big',
          parseHTML: element => element.getAttribute('data-size'),
          renderHTML: attributes => {
            return {
              'data-size': attributes.size,
              'class': `tiptap-image ${attributes.size || 'big'}`
            }
          }
        }
      }
    }
  })

  /**
   * The editor's own keys. These used to be a `keydown` listener on `window`
   * that was never removed: it swallowed Tab everywhere in the app (inputs,
   * buttons, dialogs) and stacked up one more copy every time a note opened.
   * As keyboard shortcuts they only fire while this editor has focus.
   */
  const EditorKeys = Extension.create({
    name: 'wbEditorKeys',

    addKeyboardShortcuts() {
      return {
        'Mod-k': () => bubbleMenu.value?.openLinkEditor() === true,
        'Mod-j': () => openAi(),
        // Notion's shortcut: Space at the start of an empty line asks AI.
        // Anywhere else — or with the composer's single field — it's a space.
        Space: ({ editor }) => {
          if (!aiEnabled || isPicking()) return false
          const { selection } = editor.state
          const { $from, empty } = selection
          if (!empty || $from.parent.type.name !== 'paragraph' || $from.parent.content.size > 0) return false
          // Inside a list item or quote an empty line is still part of it.
          if ($from.depth > 1) return false
          return openAi('write')
        },
        Escape: () => bubbleMenu.value?.handleEscape() === true,
        Tab: ({ editor }) => {
          // Tab belongs to a picker while it is open, not to the lists.
          if (isPicking()) return false
          if (editor.isActive('codeBlock')) return editor.commands.insertContent('  ')
          // Inside a list, Tab never leaves the editor — even when the item
          // can't go any deeper, jumping focus away mid-list is worse.
          if (editor.isActive('taskItem')) return editor.commands.sinkListItem('taskItem') || true
          if (editor.isActive('listItem')) return editor.commands.sinkListItem('listItem') || true
          // The composer is a single field in a form: Tab moves on from it.
          if (newBookmark) return false
          return editor.commands.toggleBulletList()
        },
        'Shift-Tab': ({ editor }) => {
          if (slashState.value.active) return false
          if (editor.isActive('taskItem')) return editor.commands.liftListItem('taskItem') || true
          if (editor.isActive('listItem')) return editor.commands.liftListItem('listItem') || true
          return false
        },
      }
    },

    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            // A plain click on a link puts the caret in it (and brings up its
            // card in the bubble); ⌘/Ctrl-click follows it, as in every editor.
            handleClick: (view, pos, event) => {
              const anchor = event.target?.closest?.('a[href]')
              if (!anchor || !view.dom.contains(anchor)) return false
              if (!(event.metaKey || event.ctrlKey)) return false
              // The References extension follows links within WebBites.
              if (referenceFromHref(anchor.getAttribute('href'), window.location.origin)) return false
              window.open(anchor.href, '_blank', 'noopener,noreferrer')
              return true
            },
            handlePaste: (view, event) => handlePaste(event),
            handleDrop: (view, event, slice, moved) => handleDrop(view, event, moved),
          },
        }),
      ]
    },
  })

  ////////// AI

  /**
   * Opens AI mode. With text selected it works on that text ('edit');
   * otherwise it writes at the caret ('write'). The range is handed to the
   * AiTarget plugin, which keeps it highlighted and up to date while focus
   * is in the panel.
   */
  function openAi(mode) {
    if (!aiEnabled || !editor.value?.isEditable) return false
    const { selection } = editor.value.state
    const caretOnly = selection.empty || selection instanceof NodeSelection
    const resolved = mode || (caretOnly ? 'write' : 'edit')
    const range = resolved === 'edit' && !caretOnly
      ? { from: selection.from, to: selection.to }
      : { from: selection.to, to: selection.to }

    editor.value.commands.setAiTarget(range)
    aiPanel.value = { open: true, mode: resolved }
    return true
  }

  ////////// Pasting a link in as a card

  async function pasteUrl() {
    if (newBookmark) return emit('pasteNewUrl')

    try {
      const text = (await navigator.clipboard.readText())?.trim()
      if (text) await addPreviewNode(text)
    } catch (err) {
      console.error('Failed to read clipboard:', err)
    }
  }

  /** Pasted files become pictures; a bare URL on an empty selection becomes a card. */
  function handlePaste(event) {
    const files = imageFilesFrom(event.clipboardData)
    if (files.length) {
      insertImageFiles(files)
      return true
    }

    // With text selected, the Link extension turns the selection into a link
    // to the pasted URL, which is what pasting over text should do.
    if (newBookmark || !editor.value?.state.selection.empty) return false
    const text = event.clipboardData?.getData('text/plain')?.trim()

    // The address of a note, a board or a tag here becomes a reference, not a website card.
    const reference = text && !/\s/.test(text) && referenceFromHref(text, window.location.origin)
    if (reference) {
      insertPastedReference(reference)
      return true
    }

    if (!text || !store.validateUrl(text)) return false

    addPreviewNode(text)
    return true
  }

  async function insertPastedReference({ kind, id }) {
    if (kind === 'tag') return editor.value.chain().focus().insertTag(id).run()
    if (kind === 'board') return editor.value.chain().focus().insertBoardLink({ id, title: describe({ kind, id }).title }).run()
    const summary = await ensureSummary(id)
    if (!editor.value || editor.value.isDestroyed) return
    editor.value.chain().focus().insertNoteLink({ id, title: summary?.title || '' }, preferredStyle()).run()
  }

  async function addPreviewNode(text) {
    if (!store.validateUrl(text) || newBookmark) return

    try {
      const preview = await store.fetchWebsitePreview(text)
      if (!preview) throw new Error('No preview')
      editor.value?.chain()
        .focus()
        .insertContent({
          type: 'bookmarkPreview',
          attrs: { url: text, preview }
        })
        .run()
    } catch (err) {
      console.error('Error fetching preview:', err)
      // Fall back to an ordinary link rather than dropping what was pasted.
      editor.value?.chain()
        .focus()
        .insertContent({
          type: 'text',
          text,
          marks: [{ type: 'link', attrs: { href: text } }]
        })
        .run()
    }
  }

  ////////// Images

  const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB

  const saveFile = async (file) => {
    const parseFile = new Parse.File(sanitizeFileName(file.name) || 'image', file)
    const Files = Parse.Object.extend("files")
    const fileObject = new Files()
    fileObject.setACL(new Parse.ACL(Parse.User.current()))
    fileObject.set("file", parseFile)
    fileObject.set("user", Parse.User.current())
    await fileObject.save()
    return parseFile
  }

  const sanitizeFileName = (name = '') => {
    // Remove any characters that could cause issues in HTML attributes
    return name.replace(/['"<>]/g, '').trim()
  }

  function imageFilesFrom(dataTransfer) {
    return Array.from(dataTransfer?.files || []).filter((file) => file.type.startsWith('image/'))
  }

  /**
   * Uploads pictures and puts them in the note as one gallery — at `pos` when
   * they were dropped somewhere, otherwise where the caret is (joining the
   * gallery it is in, if any). Paste, drop and the picker all come through
   * here, so they validate, report progress and lay out the same way.
   */
  async function insertImageFiles(files, pos) {
    if (!editor.value || !files.length) return

    const tooLarge = files.find((file) => file.size > MAX_FILE_SIZE)
    if (tooLarge) {
      showAlert({ type: 'error', message: t('tiptap_editor.errors.too_large') })
      return
    }

    showAlert({ type: 'info', message: t('alerts.editor.image_upload_progress'), permanent: true, loader: true })

    try {
      const saved = await Promise.all(files.map(saveFile))
      const images = saved.map((parseFile, index) => ({
        type: 'image',
        attrs: { src: parseFile.url(), alt: sanitizeFileName(files[index].name), size: 'big' }
      }))

      if (!editor.value || editor.value.isDestroyed) return
      const gallery = { type: 'imageGallery', content: images }

      if (typeof pos === 'number') {
        editor.value.chain().focus().insertContentAt(pos, gallery).run()
      } else {
        const { selection, doc } = editor.value.state
        const inGallery = doc.nodeAt(selection.from)?.type.name === 'imageGallery'
        const chain = editor.value.chain().focus()
        if (inGallery) images.forEach((image) => chain.addImageToGallery(image.attrs))
        else chain.insertContent(gallery)
        chain.run()
      }

      showAlert({ type: 'success', message: t('alerts.image_upload.success'), permanent: false, loader: false, timeOnScreen: 3000 })
    } catch (error) {
      console.error('[Tiptap] image upload failed', error)
      showAlert({
        type: 'error',
        permanent: false,
        loader: false,
        message: t('tiptap_editor.errors.upload_failed', { error: error.message })
      })
    }
  }

  /** The picker behind the "/" palette's Image entry. */
  const addImage = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.multiple = true
    input.onchange = () => insertImageFiles(imageFilesFrom(input))
    input.click()
  }

  function handleDrop(view, event, moved) {
    // Dragging a block around is ProseMirror's business.
    if (moved) return false
    const files = imageFilesFrom(event.dataTransfer)
    if (!files.length) return false

    const target = view.posAtCoords({ left: event.clientX, top: event.clientY })
    event.preventDefault()
    insertImageFiles(files, target?.pos)
    return true
  }

  ////////// Floating menu

  /**
   * When the floating menu is allowed to appear.
   *
   * It used to be a `v-if`. The menu moves its own element out of where Vue
   * rendered it — Floating UI reparents it — so mounting and unmounting it
   * mid-update leaves Vue patching a subtree whose parent has gone ("Cannot
   * read properties of null (reading 'insertBefore')"). It stays mounted for
   * the life of the editor and the conditions live in `shouldShow`.
   */
  const shouldShowFloatingMenu = ({ view, state }) => {
    // The one thing it offers is pasting the clipboard in as a bookmark card,
    // so it has nothing to say unless the clipboard holds a link.
    if (!showFloatingMenu || !pasteBoard.value || !store.isUrl(pasteBoard.value)) return false
    if (!editor.value?.isEditable || !view.hasFocus()) return false
    const { $anchor, empty } = state.selection
    return empty && $anchor.depth === 1 && $anchor.parent.isTextblock && $anchor.parent.childCount === 0
  }

  ////////// Block handle

  /**
   * The "+" in the margin: opens an empty paragraph under the block the handle
   * is pointing at and types the "/" into it, so the palette is already up.
   * The same two steps the native apps take, for the same reason — the button
   * is there to start a block, not to leave a blank line.
   */
  function insertBlockBelow() {
    if (!editor.value || handlePos.value === null) return
    const node = editor.value.state.doc.nodeAt(handlePos.value)
    if (!node) return

    const end = handlePos.value + node.nodeSize
    editor.value
      .chain()
      .insertContentAt(end, { type: 'paragraph' })
      .focus(end + 1)
      .insertContent('/')
      .run()
  }

  function openBlockMenu(rect) {
    if (handlePos.value === null) return
    blockMenu.value = { open: true, rect, pos: handlePos.value }
  }

  /**
   * The handle itself: a "+" that starts a block and a grip that both drags the
   * block and opens its menu. Built by hand rather than as a Vue component
   * because TipTap's DragHandle wants a plain element back.
   */
  function renderDragHandle() {
    const element = document.createElement('div')
    element.classList.add('custom-drag-handle')

    const add = document.createElement('button')
    add.type = 'button'
    add.className = 'custom-drag-handle__add'
    add.title = t('tiptap_editor.insert_block_below')
    add.setAttribute('aria-label', t('tiptap_editor.insert_block_below'))
    // Only the grip drags; the "+" would otherwise pick the block up.
    add.draggable = false
    add.addEventListener('mousedown', (event) => event.stopPropagation())
    add.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      insertBlockBelow()
    })

    const grip = document.createElement('button')
    grip.type = 'button'
    grip.className = 'custom-drag-handle__grip'
    grip.title = t('tiptap_editor.block_actions_hint')
    grip.setAttribute('aria-label', t('tiptap_editor.block_actions'))
    grip.addEventListener('click', (event) => {
      // A click that ended a drag has no detail; only a real one opens.
      if (event.detail === 0) return
      event.preventDefault()
      event.stopPropagation()
      openBlockMenu(grip.getBoundingClientRect())
    })

    element.append(add, grip)
    return element
  }

  // Lifecycle hooks
  onMounted(() => {
    try {
      editor.value = new Editor({
        onCreate: ({ editor }) => {
          // The dragged block gets a lift while it is in the air; the class is
          // all the CSS needs, so nothing walks the document on dragstart.
          const dom = editor.view.dom
          dom.addEventListener('dragstart', () => dom.classList.add('ProseMirror-dragging'))
          dom.addEventListener('dragend', () => dom.classList.remove('ProseMirror-dragging'))
          dom.addEventListener('drop', () => dom.classList.remove('ProseMirror-dragging'))
        },
        extensions: [
          // Configure StarterKit to exclude conflicting list extensions
          StarterKit.configure({
            paragraph: {
              HTMLAttributes: {
                class: 'editor-paragraph'
              }
            },
            // Exclude the default list items to avoid conflicts
            bulletList: false,
            orderedList: false,
            listItem: false,
            // Exclude Link since we're using a standalone Link extension
            link: false,
            dropcursor: { color: 'var(--ui-primary, #22c55e)', width: 2 },
          }),
          Link.configure({
            // Clicking a link edits it (the bubble shows its card); ⌘-click
            // opens it — see EditorKeys.
            openOnClick: false,
            defaultProtocol: 'https',
          }),
          Highlight,

          ListItem,
          BulletList,
          OrderedList,
          TaskList.configure({
            itemTypeName: 'taskItem',  // This links TaskList to TaskItem
          }),
          TaskItem.configure({
            nested: true,  // Allow nested task items
          }),

          CustomImage.configure({
            HTMLAttributes: {
              class: 'tiptap-image'
            }
          }),
          ImageGallery,
          BookmarkNode.configure({
            HTMLAttributes: {
              class: 'bookmark-preview-node'
            }
          }),
          EditorKeys,
          AiTarget,
          NoteMention,
          NoteCard,
          NoteLinkCommands,
          NoteTag,
          NoteBoard.configure({ onOpen: follow }),
          References.configure({ onOpen: follow, tagName: knownTag }),
          ...(notesEnabled ? [
            NoteLinkTrigger.configure({
              onStateChange: (state) => { noteLinkState.value = state },
              onKeyDown: (event) => noteLinkMenu.value?.handleKeyDown(event) === true,
            }),
            TagTrigger.configure({
              onStateChange: (state) => { tagState.value = state },
              onKeyDown: (event) => tagMenu.value?.handleKeyDown(event) === true,
            }),
          ] : []),
          // The margin handle is for a document with blocks to rearrange. The
          // new-bookmark composer is one field holding one link or one note,
          // and tippy renders the handle into the body — so hiding it with CSS
          // from inside the popover was never going to reach it. It simply is
          // not installed there.
          ...(newBookmark ? [] : [
          NodeRange.configure({
            key: null,
          }),
          DragHandle.configure({
            render: renderDragHandle,
            tippyOptions: {
              placement: 'left',
              offset: [0, 0],
            },
            onNodeChange: ({ node, pos }) => {
              // Remember which block the handle is on, so the "+" and the grip
              // menu act on it rather than on wherever the caret happens to be.
              handlePos.value = node ? pos : null
              if (!node) blockMenu.value = { open: false, rect: null, pos: null }
            },
          }),
          ]),
          // The note's own prompt on the very first line, and Notion's hint on
          // every other empty one — the whole of the editor's chrome while you
          // are simply writing. Only the line the caret is on shows the hint,
          // so a note with gaps in it isn't littered with them.
          Placeholder.configure({
            placeholder: ({ node, pos }) =>
              pos === 0 && node.type.name === 'paragraph'
                ? (placeholder || t('common.tiptap_placeholder'))
                : (aiEnabled ? t('tiptap_editor.ai_slash_hint') : t('tiptap_editor.slash_hint')),
            showOnlyWhenEditable: true,
            showOnlyCurrent: true,
            includeChildren: false,
          }),
          SlashCommand.configure({
            // Mirrors the native rule: a query with a space in it is someone
            // writing a sentence, unless it still names a block ("/heading 1").
            shouldStay: (query) => !query.includes(' ') || matchSlashCommands(query).length > 0,
            onStateChange: (state) => { slashState.value = state },
            onKeyDown: (event) => slashMenu.value?.handleKeyDown(event) === true,
          }),
        ],
        content: modelValue,
        onFocus: () => hasFocusTipTap.value = true,
        onBlur: () => hasFocusTipTap.value = false,
        onDestroy: () => hasFocusTipTap.value = false,
        onUpdate: ({ editor }) => {
          lastEmittedHtml = editor.getHTML()
          emit('update:modelValue', lastEmittedHtml)
        },
      })
    } catch (err) {
      console.log("error in mounted in tiptap ", err)
    }
  })

  onBeforeUnmount(() => {
    try {
      editor.value?.destroy()
    } catch (error) {
      console.log("error in beforeUnmount in tiptap ", error)
    }
  })

</script>


<style>
@reference "../assets/css/tailwind.css";
  /* Every empty block says what it is for — the note's own prompt on the first
     line, "Type / for commands" on the rest. The size is inherited, so the
     hint on an empty heading is heading-sized. */
  .tiptap .is-empty::before {
    @apply text-neutral-400 dark:text-neutral-500 font-light;
    content: attr(data-placeholder);
    float: left;
    height: 0;
    pointer-events: none;
  }

  /* The composer's field *is* the card, not a box dropped into one. The global
     `.ProseMirror` surface — white, rounded, its own shadowless panel — is what
     made it read as an input sitting inside the popover, so it is unset here;
     what is left is the equivalent of a Nuxt UI `variant="none"` input.

     The 3rem gutter every block carries is the drag handle's, and the composer
     does not install one (see the `newBookmark` branch of the extension list),
     so it is 3rem of nothing pushing the first line off to the right. */
  .new-bookmark-tiptap{
    @apply w-full relative;

    .tiptap{
      @apply pr-8 pl-0 max-h-[250px] bg-transparent dark:bg-transparent rounded-none;
    }

    .ProseMirror > * {
      margin-left: 0;
    }
  }


  .ProseMirror {
    > * {
      /* The margin is the handle's gutter: it has to hold a "+" and a grip. */
      margin-left: 3rem;
    }
  }

  /* Blocks carry no transitions of their own. They used to animate margin,
     padding, top and left — with `will-change` on all of them — on every
     paragraph, list item and div in the note, which promoted each one to its
     own compositor layer and made long notes sluggish to type in, for motion
     that never happened (blocks don't move until they are dropped). */
  .ProseMirror-selectednode,
  .ProseMirror-selectednoderange {
    position: relative;

    &::before {
      position: absolute;
      pointer-events: none;
      z-index: -1;
      content: '';
      top: -0.25rem;
      left: -0.25rem;
      right: -0.25rem;
      bottom: -0.25rem;
      background-color: rgba(112, 207, 248, 0.31);
      border-radius: 0.2rem;
    }
  }

  /* Dragged node styling with smooth animation */
  .ProseMirror-dragging .ProseMirror-selectednode {
    transform: rotate(2deg);
    opacity: 0.8;
    transition: transform 0.2s cubic-bezier(0.25, 0.46, 0.45, 0.94),
                opacity 0.2s ease;
    z-index: 1000;
  }

  .new-bookmark-wrapper{
    .custom-drag-handle {
      display: none;
    }  
  }

  /* The margin handle: a "+" that starts a block and a grip that drags one or
     opens its menu. Both fade in with the handle itself, which TipTap only
     shows for the block under the pointer. */
  .custom-drag-handle {
    @apply flex items-center gap-px pr-2;

    button {
      @apply flex h-5 w-5 items-center justify-center rounded
             text-sm leading-none
             text-neutral-400 dark:text-neutral-500
             hover:bg-neutral-900/[0.06] hover:text-neutral-700
             dark:hover:bg-white/10 dark:hover:text-neutral-200
             transition-colors;
    }
  }

  .custom-drag-handle__add::after {
    content: '+';
    font-weight: 500;
    font-size: 1rem;
  }

  .custom-drag-handle__grip {
    cursor: grab;

    &::after {
      content: '⠿';
      font-weight: 700;
    }

    &:active {
      cursor: grabbing;
    }
  }

  /* Same capsule as the formatting bubble (TiptapBubbleMenu.vue). */
  .wb-floating-menu {
    @apply flex w-fit gap-1 rounded-full p-1
           bg-white/70 dark:bg-neutral-900/70 backdrop-blur-2xl;
    -webkit-backdrop-filter: blur(40px);
    box-shadow:
      0 0 0 0.5px rgb(0 0 0 / 0.08),
      0 1px 2px rgb(0 0 0 / 0.06),
      0 8px 24px -4px rgb(0 0 0 / 0.14);
  }

</style>
