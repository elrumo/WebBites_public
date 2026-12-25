import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'
import { useNoteLinks } from '~/composables/useNoteLinks'
import { useOffline } from '~/composables/useOffline'
import { bookmarkIcon, bookmarkSubtitle, bookmarkTitle } from '~/utils/noteLinks'
import { backlinksTo, cleanTag, writtenReferences } from '~/utils/noteReferences'

/**
 * What a reference (`{ kind: 'note' | 'board' | 'tag', id }`) looks like and
 * where it leads. Read from the copy of the library on this device, so it is
 * there at once and without a connection.
 */
export function useReferences() {
  const store = useStore()
  const { showWebsiteModal, boards } = storeToRefs(store)
  const { library, version } = useOffline()
  const { openNote, summaryOf } = useNoteLinks()
  const t = (key) => useNuxtApp().$i18n.t(key)

  /** The library as it is now. Reading `version` has the caller run again when it changes. */
  const current = () => (version.value, library.value)
  const rowOf = (id) => current()?.rows.get(library.value.realId(id)) ?? null
  const boardOf = (id) => boards.value.find((board) => board.id === id) ?? current()?.boards.get(id) ?? null

  function describe({ kind, id, label }) {
    if (kind === 'tag') return { title: `#${id}`, icon: 'i-lucide-hash' }
    if (kind === 'board') {
      const board = boardOf(id)
      return {
        title: board?.name || label || t('references.board'), subtitle: t('references.board'),
        icon: 'i-tabler-folder', emoji: board?.icon, color: board?.color, missing: !board && store.boardsLoaded,
      }
    }
    const row = rowOf(id)
    const summary = row ? null : summaryOf(id)
    if (summary?.missing) return { title: label || t('note_links.not_found'), icon: 'i-lucide-file-x', missing: true }
    return {
      title: (row ? bookmarkTitle(row) : summary?.title) || label || t('note_links.untitled'),
      subtitle: row ? bookmarkSubtitle(row) : summary?.subtitle,
      icon: row ? bookmarkIcon(row.type) : summary?.icon ?? bookmarkIcon('textNote'),
    }
  }

  /** A tag under the name the library already has for it: "design" when that is "Design". */
  function knownTag(typed) {
    const wanted = cleanTag(typed)
    const lower = wanted.toLowerCase()
    let found = null
    for (const { tags } of current()?.visibleRows ?? []) {
      for (const tag of Array.isArray(tags) ? tags : []) {
        const name = String(tag?.label ?? tag)
        if (name === wanted) return name
        if (!found && name.replace(/^#+/, '').trim().toLowerCase() === lower) found = name
      }
    }
    return found ?? wanted
  }

  /** The bookmark on screen is closed first, and its address with it, so that the next one is not written over it. */
  async function leaveBookmark() {
    if (!showWebsiteModal.value) return
    showWebsiteModal.value = false
    for (let frame = 0; frame < 30 && new URLSearchParams(location.search).has('bookmarkId'); frame++) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
  }

  async function open({ kind, id }) {
    if (kind === 'note') return openNote(library.value?.realId(id) ?? id)
    if (kind === 'tag') {
      await leaveBookmark()
      return store.showTag(knownTag(id))
    }
    if (!store.boardsLoaded) await store.fetchBoards()
    const board = boardOf(id)
    if (!board) return store.showAlert({ message: t('references.board_not_found'), type: 'danger' })
    await leaveBookmark()
    if (store.activeBoard?.id !== id) await store.selectBoard(board)
  }

  /** What this bookmark refers to. Its own text, so a reference is listed as it is typed. */
  const referencesFrom = (bookmark) => writtenReferences(bookmark ?? {})
    .filter(({ kind, id }) => kind !== 'note' || id !== bookmark.objectId)

  /** The bookmarks that refer to this one. */
  const referencesTo = (id) => (current() && id
    ? backlinksTo({ kind: 'note', id: library.value.realId(id) }, library.value.libraryRows).filter((row) => row.objectId !== id)
    : [])

  return { describe, open, knownTag, boardOf, referencesFrom, referencesTo }
}
