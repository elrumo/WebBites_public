import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue'
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'
import { allowItems, forgetItems } from '~/composables/useViewCache'
import { reminderOf, todoStatusOf } from '~/utils/todos'

/**
 * The actions on one bookmark, as Nuxt UI menu items: the card's ⋯ menu and
 * its right-click menu both show these. Every item carries an icon.
 *
 * "Add to board" is a submenu: each board toggles the bookmark in or out, and
 * "New board…" opens the board modal, which files the bookmark into the board
 * it makes. Call `loadMemberships()` when the menu opens so the boards the
 * bookmark is already on show a check.
 *
 * @example
 * const { items, loadMemberships } = useBookmarkMenu(() => props.website, { open: true })
 */
export const useBookmarkMenu = (
  websiteSource: MaybeRefOrGetter<any>,
  options: { open?: boolean } = {}
) => {
  const store = useStore()
  const { t } = useI18n()
  const { showWebsiteModal, webToShow, activeBoard, boards, plainBoards } = storeToRefs(store)
  const { hideMenuItems } = useHideBookmarks()

  /** null until loaded: board rows show a plus until then. */
  const memberBoardIds = ref<Set<string> | null>(null)
  const loadedFor = ref<string | null>(null)

  const website = computed(() => toValue(websiteSource))

  const loadMemberships = async () => {
    const id = website.value?.objectId
    if (!id) return
    if (!store.boardsLoaded && !store.boardsLoading) store.fetchBoards()
    if (loadedFor.value !== id) memberBoardIds.value = null
    try {
      const { getBoardsForBookmark } = useBoards()
      const response = await getBoardsForBookmark(id)
      if (website.value?.objectId !== id) return
      memberBoardIds.value = new Set((response.boards || []).map((b: any) => b.id))
      loadedFor.value = id
    } catch (error) {
      console.error('Error fetching board memberships:', error)
    }
  }

  /** A bookmark joins (+1) or leaves (-1) a board: its count, and the copy kept of its cards. */
  const bumpCount = (boardId: string, by: number, websiteId: string) => {
    const board = boards.value.find((b: any) => b.id === boardId)
    if (board) board.bookmarkCount = Math.max(0, (board.bookmarkCount || 0) + by)
    if (by < 0) forgetItems([websiteId], [`board ${boardId}`])
    else allowItems([websiteId])
  }

  /**
   * Taking it off the board on screen also takes its card away. Returns what
   * puts the card back where it was, for a removal the server then refuses.
   */
  const dropFromActiveBoard = (websiteId: string) => {
    const boardId = activeBoard.value?.id
    if (boardId == null) return () => {}
    const before = store.activeBoardBookmarks
    const index = before.findIndex((b: any) => b.objectId === websiteId)
    store.activeBoardBookmarks = before.filter((b: any) => b.objectId !== websiteId)
    store.filteredSites = store.activeBoardBookmarks
    store.activeBoardTotalBookmarks -= 1
    return () => {
      // Only onto the same board, and only if nothing has put it back since.
      if (index < 0 || activeBoard.value?.id !== boardId) return
      if (store.activeBoardBookmarks.some((b: any) => b.objectId === websiteId)) return
      const cards = [...store.activeBoardBookmarks]
      cards.splice(Math.min(index, cards.length), 0, before[index])
      store.activeBoardBookmarks = cards
      store.filteredSites = cards
      store.activeBoardTotalBookmarks += 1
    }
  }

  /**
   * The tick, the count and the card change at once; the request runs behind
   * them, and a refusal puts all three back.
   */
  const toggleBoard = (board: any) => {
    const websiteId = website.value?.objectId
    if (!websiteId) return
    const removing = !!memberBoardIds.value?.has(board.id)
    const setMember = (on: boolean) => on ? memberBoardIds.value?.add(board.id) : memberBoardIds.value?.delete(board.id)

    setMember(!removing)
    bumpCount(board.id, removing ? -1 : 1, websiteId)
    const putCardBack = removing && activeBoard.value?.id === board.id ? dropFromActiveBoard(websiteId) : () => {}
    store.showAlert({
      message: removing
        ? t('boards.add_to.removed_from', { board: board.name })
        : t('bookmark_options.added_to_board', { board: board.name })
    })

    const { addBookmarksToBoard, removeBookmarkFromBoard } = useBoards()
    const request = removing ? removeBookmarkFromBoard(board.id, websiteId) : addBookmarksToBoard(board.id, [websiteId])
    request.catch((error: unknown) => {
      console.error('Error toggling board membership:', error)
      setMember(removing)
      bumpCount(board.id, removing ? 1 : -1, websiteId)
      putCardBack()
      store.showAlert({ message: t('boards.add_to.update_error'), type: 'danger' })
    })
  }

  const removeFromBoardItem = () => ({
    label: t('bookmark_options.remove_from_board'),
    icon: 'i-tabler-layout-board-split',
    onSelect: () => {
      const websiteId = website.value?.objectId
      const boardId = activeBoard.value?.id
      if (!websiteId || !boardId) return
      bumpCount(boardId, -1, websiteId)
      const putCardBack = dropFromActiveBoard(websiteId)
      store.showAlert({ message: t('bookmark_options.removed_from_board') })
      useBoards().removeBookmarkFromBoard(boardId, websiteId).catch(() => {
        bumpCount(boardId, 1, websiteId)
        putCardBack()
        store.showAlert({ message: t('bookmark_options.remove_error'), type: 'danger' })
      })
    }
  })

  const openItem = () => ({
    label: t('common.open'),
    icon: 'i-tabler-external-link',
    onSelect: () => {
      const url = website.value?.url || ''
      if (!/^https?:\/\//i.test(url)) return
      window.open(url, '_blank', 'noopener')
      if (!store.isForeignBoardItem(website.value)) store.markOpened(website.value)
    }
  })

  const copyUrlItem = () => ({
    label: t('bookmarks.copy_url'),
    icon: 'i-tabler-copy',
    onSelect: () => {
      navigator.clipboard.writeText(website.value?.url || '')
      store.showAlert({ message: t('bookmarks.url_copied') })
    }
  })

  /** To do, done, or neither, and the reminder. */
  const todoItems = (site: any) => {
    const status = todoStatusOf(site)
    const mark = (to: 'todo' | 'done' | null, icon: string) => ({
      label: t(`todos.mark.${to ?? 'none'}`),
      icon,
      onSelect: () => store.setTodoStatus(site, to)
    })
    return [
      ...(status !== 'todo' ? [mark('todo', 'i-tabler-circle')] : []),
      ...(status !== 'done' ? [mark('done', 'i-tabler-circle-check')] : []),
      ...(status ? [mark(null, 'i-tabler-circle-off')] : []),
      {
        label: reminderOf(site) ? t('todos.reminder.change') : t('todos.reminder.set'),
        icon: 'i-tabler-bell',
        onSelect: () => { store.reminderSite = site }
      }
    ]
  }

  /** Boards that take bookmarks (not folders, not archived, not view-only), then "New board…". */
  const boardsSubmenu = () => {
    const addable = (plainBoards.value || []).filter((b: any) => b && !b.archived && b.role !== 'viewer')
    const children: any[] = addable.map((board: any) => {
      const isMember = memberBoardIds.value?.has(board.id)
      return {
        label: board.icon ? `${board.icon} ${board.name}` : board.name,
        icon: isMember ? 'i-tabler-check' : 'i-tabler-plus',
        ui: isMember ? { itemLeadingIcon: 'text-success' } : undefined,
        onSelect: (event: Event) => {
          // Stay open so several boards can be ticked in a row.
          event.preventDefault()
          toggleBoard(board)
        }
      }
    })
    return {
      label: t('bookmark_group.add_to_board'),
      icon: 'i-tabler-layout-board',
      children: [
        ...(children.length ? [children] : []),
        [{
          label: t('bookmarks.compose.new_board'),
          icon: 'i-tabler-square-plus',
          onSelect: () => store.openNewBoardFor([website.value.objectId])
        }]
      ]
    }
  }

  const items = computed(() => {
    const site = website.value
    if (!site?.objectId) return []

    // Someone else's bookmark on a shared board: its row isn't ours to tag,
    // hide or delete, so the menu shrinks to what works on any page.
    if (store.isForeignBoardItem(site)) {
      const board = activeBoard.value
      return [[
        openItem(),
        copyUrlItem(),
        // Only the owner takes out what an editor added.
        ...(board?.role === 'owner' || !board?.role ? [removeFromBoardItem()] : [])
      ]]
    }

    const isReadLater = Array.isArray(site.tags) && site.tags.some((tag: string) => tag.toLowerCase() === 'read-later')

    const openGroup = [
      ...(options.open ? [openItem()] : []),
      {
        label: t('common.view_more'),
        icon: 'i-tabler-eye',
        onSelect: () => {
          showWebsiteModal.value = true
          webToShow.value = site
        }
      },
      copyUrlItem()
    ]

    const organiseGroup = [
      {
        label: isReadLater ? t('bookmark_options.remove_read_later') : t('bookmark_options.read_later'),
        icon: isReadLater ? 'i-tabler-bookmark-off' : 'i-tabler-bookmark',
        onSelect: async () => {
          const tags = Array.isArray(site.tags) ? site.tags : []
          const updatedTags = isReadLater
            ? tags.filter((tag: string) => tag.toLowerCase() !== 'read-later')
            : [...tags, 'read-later']
          site.tags = updatedTags
          await store.saveUpdatedSite(site.objectId, 'tags', updatedTags)
          store.showAlert({ message: isReadLater ? t('bookmark_options.removed_read_later') : t('bookmark_options.saved_read_later') })
        }
      },
      boardsSubmenu(),
      ...hideMenuItems(site)
    ]

    const dangerGroup: any[] = []
    // "Remove from Board" when viewing a board; a viewer can't change one.
    if (activeBoard.value && activeBoard.value.role !== 'viewer') dangerGroup.push(removeFromBoardItem())
    dangerGroup.push({
      label: t('common.delete'),
      icon: 'i-tabler-trash',
      color: 'error',
      onSelect: () => store.deleteItems([site.objectId])
    })

    return [openGroup, todoItems(site), organiseGroup, dangerGroup]
  })

  return { items, loadMemberships }
}
