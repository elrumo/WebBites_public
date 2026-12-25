import { Extension, Node, getMarkRange } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import NoteLinkView from '../NoteLinkView.vue'
import {
  BLOCK_NOTE_LINK_STYLES,
  isNoteLinkStyle,
  noteIdFromHref,
  noteLinkHref,
} from '~/utils/noteLinks'

/**
 * Linked notes in the editor — Craft's page links, on WebBites bookmarks.
 *
 * Four looks for the same link (see utils/noteLinks.js for how each is
 * stored, and why every one of them is an `<a href>` underneath):
 *   link     — ordinary link text (the Link mark with a note URL)
 *   mention  — an inline pill with the note's icon and live title
 *   card     — a compact block: icon, title, site
 *   preview  — a larger block that also shows the first lines of the note
 *
 * Typing "[[" opens a picker (NoteLinkTrigger, drawn by
 * TiptapReferenceMenu.vue); the bubble switches an existing link's look.
 */

const currentOrigin = () => (typeof window !== 'undefined' ? window.location.origin : undefined)

// Attribute parsers run on whatever element a rule matched — the `<a>` for a
// mention, but the wrapping `<p>` for a card — so they read the link either way.
const linkIn = (element) => (element.tagName === 'A' ? element : element.querySelector('a[href]'))

const idAttribute = {
  default: null,
  parseHTML: (element) => {
    const link = linkIn(element)
    if (!link) return null
    return link.getAttribute('data-note-id') || noteIdFromHref(link.getAttribute('href'), currentOrigin())
  },
  renderHTML: () => ({}),
}

const titleAttribute = {
  default: '',
  parseHTML: (element) => (linkIn(element)?.textContent || '').trim(),
  renderHTML: () => ({}),
}

function anchor(id, style, title) {
  return ['a', { href: noteLinkHref(id), 'data-note-id': id, 'data-note-style': style }, title || 'Untitled']
}

/** Inline pill. Stored as `<a data-note-style="mention">`. */
export const NoteMention = Node.create({
  name: 'noteMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return { id: idAttribute, title: titleAttribute }
  },

  parseHTML() {
    return [{
      tag: 'a[data-note-style="mention"]',
      // Ahead of the Link mark, which would otherwise take every <a>.
      priority: 60,
      getAttrs: (element) => (idAttribute.parseHTML(element) ? null : false),
    }]
  },

  renderHTML({ node }) {
    return anchor(node.attrs.id, 'mention', node.attrs.title)
  },

  renderText({ node }) {
    return node.attrs.title || ''
  },

  addNodeView() {
    return VueNodeViewRenderer(NoteLinkView)
  },
})

/**
 * Card or preview, on a line of its own. Stored as a paragraph holding only
 * the link, so it reads as a link in every other editor.
 */
export const NoteCard = Node.create({
  name: 'noteCard',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      id: idAttribute,
      title: titleAttribute,
      style: {
        default: 'card',
        parseHTML: (element) => (linkIn(element)?.getAttribute('data-note-style') === 'preview' ? 'preview' : 'card'),
        renderHTML: () => ({}),
      },
    }
  },

  parseHTML() {
    return [{
      tag: 'p',
      priority: 60,
      // Only a paragraph that is nothing but one card-styled note link.
      getAttrs: (element) => {
        const children = Array.from(element.children)
        if (children.length !== 1) return false
        const link = children[0]
        if (link.tagName !== 'A') return false
        const style = link.getAttribute('data-note-style')
        if (!BLOCK_NOTE_LINK_STYLES.includes(style)) return false
        if ((element.textContent || '').trim() !== (link.textContent || '').trim()) return false
        const id = idAttribute.parseHTML(link)
        return id ? { id, title: (link.textContent || '').trim(), style } : false
      },
    }]
  },

  renderHTML({ node }) {
    return ['p', { 'data-note-card': '' }, anchor(node.attrs.id, node.attrs.style, node.attrs.title)]
  },

  renderText({ node }) {
    return node.attrs.title || ''
  },

  addNodeView() {
    return VueNodeViewRenderer(NoteLinkView)
  },
})

// ── Reading and rewriting a link ─────────────────────────────────────────

/**
 * The linked note the selection is on, in whatever look it has: a selected
 * mention or card, or a caret/selection inside note-link text.
 */
export function noteLinkAt(state) {
  const { selection } = state
  if (selection instanceof NodeSelection) {
    const node = selection.node
    if (node.type.name === 'noteMention' || node.type.name === 'noteCard') {
      return {
        id: node.attrs.id,
        title: node.attrs.title,
        style: node.type.name === 'noteMention' ? 'mention' : node.attrs.style,
        from: selection.from,
        to: selection.to,
        block: node.isBlock,
      }
    }
    return null
  }

  const linkType = state.schema.marks.link
  if (!linkType) return null
  const $pos = selection.$from
  const mark = $pos.marks().find((candidate) => candidate.type === linkType)
    || (selection.empty ? null : state.doc.resolve(selection.from + 1).marks().find((candidate) => candidate.type === linkType))
  if (!mark) return null
  const id = noteIdFromHref(mark.attrs.href, currentOrigin())
  if (!id) return null
  const range = getMarkRange(selection.empty ? $pos : state.doc.resolve(selection.from + 1), linkType, mark.attrs)
  if (!range) return null
  return { id, title: state.doc.textBetween(range.from, range.to), style: 'link', from: range.from, to: range.to, block: false }
}

/** The inline content for a link in an inline look. */
function inlineNode(schema, { id, title }, style) {
  if (style === 'mention') return schema.nodes.noteMention.create({ id, title })
  return schema.text(title || 'Untitled', [schema.marks.link.create({ href: noteLinkHref(id) })])
}

/**
 * Puts a block (a card) where `from` is. An otherwise empty line is taken
 * over; anything else gets the card on the line below it.
 * Returns the card's position.
 */
function placeBlock(tr, from, node) {
  const $pos = tr.doc.resolve(from)
  if ($pos.depth >= 1 && $pos.parent.isTextblock && $pos.parent.content.size === 0) {
    const start = $pos.before($pos.depth)
    tr.replaceWith(start, $pos.after($pos.depth), node)
    return start
  }
  const after = $pos.depth >= 1 ? $pos.after(1) : from
  tr.insert(after, node)
  return after
}

function selectNode(tr, pos) {
  try {
    tr.setSelection(NodeSelection.create(tr.doc, pos))
  } catch {
    tr.setSelection(Selection.near(tr.doc.resolve(pos)))
  }
}

export const NoteLinkCommands = Extension.create({
  name: 'noteLinkCommands',

  addCommands() {
    return {
      /**
       * Inserts a link to `note` (`{ id, title }`) in `style`, replacing
       * `range` (the "[[query" being typed) or the selection.
       */
      insertNoteLink: (note, style = 'mention', range = null) => ({ state, tr, dispatch }) => {
        if (!note?.id || !isNoteLinkStyle(style)) return false
        const { from, to } = range || state.selection
        if (!dispatch) return true

        if (BLOCK_NOTE_LINK_STYLES.includes(style)) {
          tr.delete(from, to)
          const card = state.schema.nodes.noteCard.create({ id: note.id, title: note.title, style })
          const pos = placeBlock(tr, from, card)
          tr.setSelection(Selection.near(tr.doc.resolve(pos + card.nodeSize)))
        } else {
          const content = [inlineNode(state.schema, note, style), state.schema.text(' ')]
          tr.replaceWith(from, to, content)
          tr.setSelection(TextSelection.create(tr.doc, from + content[0].nodeSize + 1))
          // The space after a link shouldn't carry the link on.
          if (state.schema.marks.link) tr.removeStoredMark(state.schema.marks.link)
        }
        dispatch(tr.scrollIntoView())
        return true
      },

      /** Re-draws the selected linked note in another look, keeping it selected. */
      setNoteLinkStyle: (style) => ({ state, tr, dispatch }) => {
        const target = noteLinkAt(state)
        if (!target || !isNoteLinkStyle(style) || target.style === style) return false
        if (!dispatch) return true
        const note = { id: target.id, title: target.title }
        const toBlock = BLOCK_NOTE_LINK_STYLES.includes(style)
        const { schema } = state

        if (target.block && toBlock) {
          tr.setNodeMarkup(target.from, undefined, { ...state.doc.nodeAt(target.from).attrs, style })
          selectNode(tr, target.from)
        } else if (target.block) {
          // Card → inline: the card's line becomes a paragraph holding the link.
          const inline = inlineNode(schema, note, style)
          tr.replaceWith(target.from, target.to, schema.nodes.paragraph.create(null, inline))
          if (style === 'mention') selectNode(tr, target.from + 1)
          else tr.setSelection(TextSelection.create(tr.doc, target.from + 1, target.from + 1 + inline.nodeSize))
        } else if (toBlock) {
          // Inline → card. A line that held only this link becomes the card.
          const $from = state.doc.resolve(target.from)
          const card = schema.nodes.noteCard.create({ ...note, style })
          const alone = $from.depth >= 1 && $from.parent.content.size === target.to - target.from
          if (alone) {
            const start = $from.before($from.depth)
            tr.replaceWith(start, $from.after($from.depth), card)
            selectNode(tr, start)
          } else {
            tr.delete(target.from, target.to)
            selectNode(tr, placeBlock(tr, tr.mapping.map(target.from), card))
          }
        } else {
          // Inline → inline.
          const inline = inlineNode(schema, note, style)
          tr.replaceWith(target.from, target.to, inline)
          if (style === 'mention') selectNode(tr, target.from)
          else tr.setSelection(TextSelection.create(tr.doc, target.from, target.from + inline.nodeSize))
        }
        dispatch(tr)
        return true
      },

      /** Keeps the title as plain text and drops the link. */
      removeNoteLink: () => ({ state, tr, dispatch }) => {
        const target = noteLinkAt(state)
        if (!target) return false
        if (!dispatch) return true
        const text = state.schema.text(target.title || ' ')
        if (target.block) tr.replaceWith(target.from, target.to, state.schema.nodes.paragraph.create(null, text))
        else if (target.style === 'mention') tr.replaceWith(target.from, target.to, text)
        else tr.removeMark(target.from, target.to, state.schema.marks.link)
        dispatch(tr)
        return true
      },
    }
  },
})

// ── "[[" picker trigger ──────────────────────────────────────────────────

/** What is before the caret in its block, one character per leaf. Null in code, or with a selection. */
export function textBeforeCaret(state) {
  const { selection } = state
  const parent = selection.$from.parent
  if (!selection.empty || !parent.isTextblock || parent.type.name === 'codeBlock') return null
  return parent.textBetween(0, selection.$from.parentOffset, null, '\uFFFC')
}

function findNoteTrigger(state) {
  const before = textBeforeCaret(state)
  const index = before?.lastIndexOf('[[') ?? -1
  if (index === -1) return null
  const query = before.slice(index + 2)
  if (/[[\]\n\uFFFC]/.test(query) || query.length > 60) return null
  const { $from } = state.selection
  return { active: true, query, from: $from.start() + index, to: $from.pos }
}

const EMPTY = { active: false, query: '', from: null, to: null }

/**
 * An extension that follows what is typed after a trigger ("[[", "#"), like
 * SlashCommand does for "/". It inserts nothing: `find(state)` says where the
 * trigger is and what follows it, and a menu picks what goes in its place.
 */
export const pickerTrigger = (name, key, find) => Extension.create({
  name,

  addOptions() {
    return {
      onStateChange: () => {},
      onKeyDown: () => false,
    }
  },

  addProseMirrorPlugins() {
    const options = this.options
    return [
      new Plugin({
        key,
        state: {
          init: () => ({ ...EMPTY, dismissedAt: null }),
          apply(tr, previous, oldState, state) {
            if (tr.getMeta(key)?.dismiss) {
              const current = find(state)
              return { ...EMPTY, dismissedAt: current ? current.from : null }
            }
            const match = find(state)
            if (!match) return { ...EMPTY, dismissedAt: null }
            if (previous.dismissedAt !== null && previous.dismissedAt === match.from) {
              return { ...EMPTY, dismissedAt: previous.dismissedAt }
            }
            return { ...match, dismissedAt: null }
          },
        },
        props: {
          handleKeyDown(view, event) {
            if (!key.getState(view.state)?.active) return false
            return options.onKeyDown(event) === true
          },
        },
        view() {
          let previous = { ...EMPTY }
          return {
            update(view) {
              const next = key.getState(view.state)
              if (!next) return
              const unchanged = next.active === previous.active && next.query === previous.query && next.from === previous.from
              if (unchanged && !next.active) return
              previous = { active: next.active, query: next.query, from: next.from }
              options.onStateChange({
                active: next.active,
                query: next.query,
                from: next.from,
                to: next.to,
                rect: next.active ? view.coordsAtPos(next.from) : null,
              })
            },
            destroy() {
              options.onStateChange({ ...EMPTY, rect: null })
            },
          }
        },
      }),
    ]
  },
})

export const NoteLinkTriggerKey = new PluginKey('noteLinkTrigger')
export const NoteLinkTrigger = pickerTrigger('noteLinkTrigger', NoteLinkTriggerKey, findNoteTrigger)

/** Closes a picker without touching what has been typed. */
export function dismissTrigger(editor, key) {
  if (!editor) return
  editor.view.dispatch(editor.state.tr.setMeta(key, { dismiss: true }))
}
