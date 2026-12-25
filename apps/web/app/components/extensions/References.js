import { Extension, InputRule, Node } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import NoteBoardView from '../NoteBoardView.vue'
import { NoteLinkTriggerKey, pickerTrigger, textBeforeCaret } from './NoteLinks'
import { boardLinkHref, cleanTag, isBareTag, referenceFromHref, tagLinkHref } from '~/utils/noteReferences'

/**
 * Tags and boards inside a note, next to the linked notes of NoteLinks.js.
 *
 * Both are ordinary links underneath (see utils/noteReferences.js), so any
 * other editor shows them as one. Here each is a single thing: it opens on a
 * click and is deleted in one go.
 */

const currentOrigin = () => (typeof window !== 'undefined' ? window.location.origin : undefined)

const referenceIn = (element, kind) => {
  const reference = referenceFromHref(element.getAttribute('href'), currentOrigin())
  return reference?.kind === kind ? reference : null
}

// Read by each node's own rule, written by its `renderHTML`.
const attribute = (value) => ({ default: value, parseHTML: () => null, renderHTML: () => ({}) })

/** `<a href="…/app?tag=design" data-tag="design">#design</a>` */
export const NoteTag = Node.create({
  name: 'noteTag',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return { tag: attribute('') }
  },

  parseHTML() {
    return [{
      tag: 'a[href]',
      // Ahead of the Link mark, which would otherwise take every <a>.
      priority: 60,
      getAttrs: (element) => {
        const reference = referenceIn(element, 'tag')
        return reference ? { tag: reference.id } : false
      },
    }]
  },

  renderHTML({ node }) {
    return ['a', { href: tagLinkHref(node.attrs.tag), 'data-tag': node.attrs.tag }, `#${node.attrs.tag}`]
  },

  renderText({ node }) {
    return `#${node.attrs.tag}`
  },
})

/** `<a href="…/app?board=ID" data-board-id="ID">Name</a>` */
export const NoteBoard = Node.create({
  name: 'noteBoard',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() {
    return { onOpen: () => {} }
  },

  addAttributes() {
    return { id: attribute(null), name: attribute('') }
  },

  parseHTML() {
    return [{
      tag: 'a[href]',
      priority: 60,
      getAttrs: (element) => {
        const reference = referenceIn(element, 'board')
        return reference ? { id: reference.id, name: (element.textContent || '').trim() } : false
      },
    }]
  },

  renderHTML({ node }) {
    const { id, name } = node.attrs
    return ['a', { href: boardLinkHref(id), 'data-board-id': id }, name || 'Untitled']
  },

  renderText({ node }) {
    return node.attrs.name || ''
  },

  addNodeView() {
    return VueNodeViewRenderer(NoteBoardView)
  },
})

/** Puts `node` in place of `range`, with a space after it unless there is one, and the caret after that. */
function placeInline(tr, { from, to }, node) {
  tr.replaceWith(from, to, node)
  const after = from + node.nodeSize
  const $after = tr.doc.resolve(after)
  if (!/^\s/.test($after.parent.textBetween($after.parentOffset, $after.parent.content.size, null, '\uFFFC'))) tr.insertText(' ', after)
  tr.setSelection(TextSelection.create(tr.doc, after + 1))
}

export const TagTriggerKey = new PluginKey('tagTrigger')

/** "#" at the start of a word, and what is typed after it. */
function findTagTrigger(state) {
  const match = textBeforeCaret(state)?.match(/(?:^|[\s(])#([\p{L}\p{N}_][\p{L}\p{N}\p{M}_/-]*)?$/u)
  if (!match || NoteLinkTriggerKey.getState(state)?.active) return null
  const { $from } = state.selection
  const codeMark = state.schema.marks.code
  if (codeMark && $from.marks().some((mark) => mark.type === codeMark)) return null
  const query = match[1] ?? ''
  return { active: true, query, from: $from.pos - query.length - 1, to: $from.pos }
}

export const TagTrigger = pickerTrigger('tagTrigger', TagTriggerKey, findTagTrigger)

/** Escape said that this is not a tag. */
const isDismissed = (state) => typeof TagTriggerKey.getState(state)?.dismissedAt === 'number'

const tagNode = (state, tag) => state.schema.nodes.noteTag.create({ tag: cleanTag(tag) })

export const References = Extension.create({
  name: 'references',

  addOptions() {
    return {
      /** Follows a clicked reference, `{ kind, id }`. */
      onOpen: () => {},
      /** The name a typed tag goes by in the library. */
      tagName: (typed) => typed,
    }
  },

  addCommands() {
    const place = (type, attrs, range) => ({ state, tr, dispatch }) => {
      if (dispatch) {
        placeInline(tr, range || state.selection, state.schema.nodes[type].create(attrs))
        dispatch(tr.scrollIntoView())
      }
      return true
    }
    return {
      insertTag: (tag, range = null) => (props) => (cleanTag(tag) ? place('noteTag', { tag: cleanTag(tag) }, range)(props) : false),
      insertBoardLink: ({ id, title }, range = null) => (props) => (id ? place('noteBoard', { id, name: title }, range)(props) : false),
    }
  },

  /** "#design " becomes the tag. Backspace right after gives the words back. */
  addInputRules() {
    const { tagName } = this.options
    return [new InputRule({
      find: /(^|[\s(])#([\p{L}\p{N}_][\p{L}\p{N}\p{M}_/-]*)([ \u00A0,;!?)])$/u,
      handler: ({ state, range, match }) => {
        const [, before, word, end] = match
        if (!isBareTag(word) || isDismissed(state)) return null
        state.tr.replaceWith(range.from + before.length, range.to - end.length, tagNode(state, tagName(word)))
      },
    })]
  },

  addProseMirrorPlugins() {
    const { onOpen, tagName } = this.options
    return [new Plugin({
      props: {
        /** Return ends a tag as a space does, and then starts the new line. */
        handleKeyDown: (view, event) => {
          const { state } = view
          if (event.key !== 'Enter' || view.composing || isDismissed(state)) return false
          const trigger = findTagTrigger(state)
          if (trigger && isBareTag(trigger.query)) {
            view.dispatch(state.tr.replaceWith(trigger.from, trigger.to, tagNode(state, tagName(trigger.query))))
          }
          return false
        },
        handleDOMEvents: {
          // On `click`, not `handleClick`: only that stops the browser from following the link itself.
          click: (view, event) => {
            const anchor = event.target?.closest?.('a[href]')
            if (!anchor || !view.dom.contains(anchor) || event.button !== 0) return false
            const reference = referenceFromHref(anchor.getAttribute('href'), currentOrigin())
            if (!reference) return false
            event.preventDefault()
            if (event.metaKey || event.ctrlKey) window.open(anchor.href, '_blank', 'noopener,noreferrer')
            else onOpen(reference)
            return true
          },
        },
      },
    })]
  },
})
