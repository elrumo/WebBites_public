import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export const AiTargetPluginKey = new PluginKey('aiTarget')

/**
 * The stretch of the note the AI panel is working on.
 *
 * While the panel is open, focus is in its prompt field, so the browser drops
 * the editor's own selection highlight — and with it any sign of what "Make
 * shorter" is about to shorten. This keeps that range painted, and maps it
 * through any change to the document (live sync from another device
 * included), so the answer lands where the text now is rather than where it
 * was when the request went out.
 *
 * An empty range (from === to) is a caret: nothing is painted, but the
 * position is still tracked for inserting at.
 */
export const AiTarget = Extension.create({
  name: 'aiTarget',

  addCommands() {
    return {
      setAiTarget: (range) => ({ tr, dispatch }) => {
        if (dispatch) tr.setMeta(AiTargetPluginKey, { range })
        return true
      },
      clearAiTarget: () => ({ tr, dispatch }) => {
        if (dispatch) tr.setMeta(AiTargetPluginKey, { range: null })
        return true
      },
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: AiTargetPluginKey,
        state: {
          init: () => null,
          apply(tr, range) {
            const meta = tr.getMeta(AiTargetPluginKey)
            if (meta) return meta.range ? { from: meta.range.from, to: meta.range.to } : null
            if (!range || !tr.docChanged) return range
            const from = tr.mapping.map(range.from, -1)
            const to = tr.mapping.map(range.to, 1)
            return { from, to: Math.max(from, to) }
          },
        },
        props: {
          decorations(state) {
            const range = AiTargetPluginKey.getState(state)
            if (!range || range.from >= range.to) return null
            return DecorationSet.create(state.doc, [
              Decoration.inline(range.from, range.to, { class: 'wb-ai-target' }),
            ])
          },
        },
      }),
    ]
  },
})

/** The tracked range, or null. */
export function getAiTarget(state) {
  return AiTargetPluginKey.getState(state)
}
