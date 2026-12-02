import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue'
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'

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

  const bumpCount = (boardId: string, by: number) => {
    const board = boards.value.find((b: any) => b.id === boardId)
    if (board) board.bookmarkCount = Math.max(0, (board.bookmarkCount || 0) + by)
  }

  /** Taking it off the board on screen also takes its card away. */
  const dropFromActiveBoard = (websiteId: string) => {
    if (activeBoard.value?.id == null) return
    store.activeBoardBookmarks = store.activeBoardBookmarks.filter((b: any) => b.objectId !== websiteId)
    store.filteredSites = store.activeBoardBookmarks
    store.activeBoardTotalBookmarks -= 1
  }

  const toggleBoard = async (board: any) => {
    const websiteId = website.value?.objectId
    if (!websiteId) return
    const isMember = memberBoardIds.value?.has(board.id)
    try {
      const { addBookmarksToBoard, removeBookmarkFromBoard } = useBoards()
      if (isMember) {
        await removeBookmarkFromBoard(board.id, websiteId)
        memberBoardIds.value?.delete(board.id)
        bumpCount(board.id, -1)
        if (activeBoard.value?.id === board.id) dropFromActiveBoard(websiteId)
        store.showAlert({ message: t('boards.add_to.removed_from', { board: board.name }) })
      } else {
        await addBookmarksToBoard(board.id, [websiteId])
        memberBoardIds.value?.add(board.id)
        bumpCount(board.id, 1)
        store.showAlert({ message: t('bookmark_options.added_to_board', { board: board.name }) })
      }
    } catch (error) {
      console.error('Error toggling board membership:', error)
      store.showAlert({ message: t('boards.add_to.update_error'), type: 'danger' })
    }
  }

  const removeFromBoardItem = () => ({
    label: t('bookmark_options.remove_from_board'),
    icon: 'i-tabler-layout-board-split',
    onSelect: async () => {
      const websiteId = website.value?.objectId
      try {
        const { removeBookmarkFromBoard } = useBoards()
        await removeBookmarkFromBoard(activeBoard.value.id, websiteId)
        bumpCount(activeBoard.value.id, -1)
        dropFromActiveBoard(websiteId)
        store.showAlert({ message: t('bookmark_options.removed_from_board') })
      } catch (error) {
        store.showAlert({ message: t('bookmark_options.remove_error'), type: 'danger' })
      }
    }
  })

  const openItem = () => ({
    label: t('common.open'),
    icon: 'i-tabler-external-link',
    onSelect: () => {
      const url = website.value?.url || ''
      if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener')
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

    return [openGroup, organiseGroup, dangerGroup]
  })

  return { items, loadMemberships }
}
