import type { AutomationCondition } from '~/composables/useAutomations'

/** A board's items as the cards the grid draws: the bookmark, with how it came to be in the board. */
export const boardSites = (items?: any[]) => (items || [])
  .filter(item => item?.website?.id)
  .map(item => ({
    ...item.website,
    objectId: item.website.id,
    _boardMembership: {
      membershipId: item.membershipId,
      source: item.source,
      aiTopic: item.aiTopic,
      aiConfidence: item.aiConfidence,
      addedAt: item.addedAt,
      addedBy: item.addedBy
    }
  }))

/**
 * Composable for board API operations.
 * Thin wrapper around useBackendFetch() — returns raw promises, no store coupling.
 *
 * @example
 * const { fetchBoards, createBoard } = useBoards()
 * const { boards } = await fetchBoards()
 * const { board } = await createBoard({ name: 'My Board', mode: 'manual' })
 */
export const useBoards = () => {
  const { backendFetch } = useBackendFetch()

  const fetchBoards = async (limit = 200) => {
    return await backendFetch<{ success: boolean; boards: any[]; total: number }>('boards', {
      query: { limit }
    })
  }

  /** `unlockToken` is what `unlockBoard` returned, for a board locked with a password. */
  const fetchBoard = async (boardId: string, limit = 50, skip = 0, unlockToken?: string | null) => {
    return await backendFetch<{
      success: boolean
      board: any
      items: any[]
      totalBookmarks: number
      /** With the first page: what is on the whole board. */
      contents?: { types: string[]; subTypes: string[]; hasTodos: boolean }
    }>(`boards/${boardId}`, {
      query: { limit, skip },
      headers: unlockToken ? { 'x-board-unlock': unlockToken } : undefined
    })
  }

  /** Check a locked board's password. The token it returns is good for half an hour. */
  const unlockBoard = async (boardId: string, password: string) => {
    return await backendFetch<{ success: boolean; token: string; expiresAt: number }>(`boards/${boardId}/unlock`, {
      method: 'POST',
      body: { password }
    })
  }

  /**
   * Lock a board (`password` needs `password`; `biometric` is checked by the
   * device) or take the lock off (`none`). Changing or removing a password
   * lock needs the board unlocked first: pass its token.
   */
  const setBoardLock = async (
    boardId: string,
    lock: { type: 'password' | 'biometric' | 'none'; password?: string },
    unlockToken?: string | null
  ) => {
    return await backendFetch<{ success: boolean; board: any }>(`boards/${boardId}/lock`, {
      method: 'POST',
      body: lock,
      headers: unlockToken ? { 'x-board-unlock': unlockToken } : undefined
    })
  }

  const createBoard = async (data: {
    name: string
    mode: 'manual' | 'smart' | 'mixed'
    description?: string
    smartRules?: {
      topics: string[]
      confidenceThreshold?: number
      autoApply?: boolean
      includeExisting?: boolean
    }
    /** A smart board's exact conditions, matched alongside (or instead of) AI topics. */
    rule?: { match: 'all' | 'any'; conditions: AutomationCondition[] }
    color?: string
    icon?: string
  }) => {
    return await backendFetch<{ success: boolean; board: any }>('boards', {
      method: 'POST',
      body: data
    })
  }

  /** A folder groups boards and other folders; it holds no bookmarks. */
  const createFolder = async (data: { name: string; parentId?: string | null; icon?: string; color?: string }) => {
    return await backendFetch<{ success: boolean; board: any }>('boards', {
      method: 'POST',
      body: { ...data, kind: 'folder' }
    })
  }

  /**
   * Put `orderedIds` under `parentId` (null = top level) in that order; any of
   * them sitting elsewhere are moved. Send the destination's full child list.
   */
  const reorderBoards = async (parentId: string | null, orderedIds: string[]) => {
    return await backendFetch<{ success: boolean; boards: any[] }>('boards/order', {
      method: 'PUT',
      body: { parentId, orderedIds }
    })
  }

  const updateBoard = async (boardId: string, updates: Record<string, any>) => {
    return await backendFetch<{ success: boolean; board: any }>(`boards/${boardId}`, {
      method: 'PATCH',
      body: updates
    })
  }

  /** A board locked with a password is deleted only with its token; a folder takes one for each in it, with commas between. */
  const deleteBoard = async (boardId: string, unlockToken?: string | null) => {
    return await backendFetch(`boards/${boardId}`, {
      method: 'DELETE',
      headers: unlockToken ? { 'x-board-unlock': unlockToken } : undefined
    })
  }

  const addBookmarksToBoard = async (
    boardId: string,
    websiteIds: string[],
    source: 'manual' | 'smart' = 'manual'
  ) => {
    return await backendFetch<{
      success: boolean
      results: Array<{ websiteId: string; status: string }>
      created: number
      total: number
    }>(`boards/${boardId}/bookmarks`, {
      method: 'POST',
      body: { websiteIds, source }
    })
  }

  const removeBookmarkFromBoard = async (boardId: string, websiteId: string) => {
    return await backendFetch(`boards/${boardId}/bookmarks/${websiteId}`, {
      method: 'DELETE'
    })
  }

  /**
   * Copy a collection. Its items and their canvas positions come along by
   * default; its sub-collections and its sharing do not.
   */
  const duplicateBoard = async (
    boardId: string,
    options: { name?: string; includeBookmarks?: boolean } = {}
  ) => {
    return await backendFetch<{ success: boolean; board: any; copiedBookmarks: number }>(
      `boards/${boardId}/duplicate`,
      { method: 'POST', body: options }
    )
  }

  /** Archive or restore. An archived collection keeps its contents and leaves the sidebar. */
  const setBoardArchived = async (boardId: string, archived: boolean) => {
    return await updateBoard(boardId, { archived })
  }

  /** Move into a folder, or to the top level with `null`. */
  const moveBoard = async (boardId: string, parentId: string | null) => {
    return await updateBoard(boardId, { parentId })
  }

  const getBoardsForBookmark = async (bookmarkId: string) => {
    return await backendFetch<{ success: boolean; boards: any[] }>(
      `boards/bookmark/${bookmarkId}`
    )
  }

  // ── Sharing ──────────────────────────────────────────────────────

  type BoardMember = {
    id: string
    /** Only the owner is told who the members are by address. */
    email?: string
    name: string
    role: 'viewer' | 'editor'
    status: 'pending' | 'active'
  }

  type BoardSharing = {
    success: boolean
    visibility: 'private' | 'link'
    shareUrl: string | null
    /** A link made before links could be re-shown; resetting it fixes that. */
    needsRotate: boolean
    owner: { id: string; name: string }
    members: BoardMember[]
  }

  const getBoardSharing = async (boardId: string) => {
    return await backendFetch<BoardSharing>(`boards/${boardId}/sharing`)
  }

  const updateBoardSharing = async (boardId: string, visibility: 'private' | 'link') => {
    return await backendFetch<{ success: boolean; board: any; shareUrl: string | null }>(
      `boards/${boardId}/sharing`,
      { method: 'PATCH', body: { visibility } }
    )
  }

  /** New link; the old one stops working. */
  const rotateShareLink = async (boardId: string) => {
    return await backendFetch<{ success: boolean; shareUrl: string }>(
      `boards/${boardId}/sharing/rotate-token`,
      { method: 'POST' }
    )
  }

  const inviteToBoard = async (boardId: string, invites: Array<{ email: string; role: 'viewer' | 'editor' }>) => {
    return await backendFetch<{ success: boolean; members: BoardMember[]; inviteLinks?: Array<{ email: string; link: string }> }>(
      `boards/${boardId}/members`,
      { method: 'POST', body: { invites } }
    )
  }

  const updateBoardMember = async (boardId: string, memberId: string, role: 'viewer' | 'editor') => {
    return await backendFetch<{ success: boolean; member: BoardMember }>(
      `boards/${boardId}/members/${memberId}`,
      { method: 'PATCH', body: { role } }
    )
  }

  /** `memberId` of `'me'` leaves the board. */
  const removeBoardMember = async (boardId: string, memberId: string) => {
    return await backendFetch(`boards/${boardId}/members/${memberId}`, { method: 'DELETE' })
  }

  const acceptBoardInvite = async (token: string) => {
    return await backendFetch<{ success: boolean; board: any }>('boards/invites/accept', {
      method: 'POST',
      body: { token }
    })
  }

  return {
    getBoardSharing,
    updateBoardSharing,
    rotateShareLink,
    inviteToBoard,
    updateBoardMember,
    removeBoardMember,
    acceptBoardInvite,
    fetchBoards,
    fetchBoard,
    unlockBoard,
    setBoardLock,
    createBoard,
    createFolder,
    reorderBoards,
    updateBoard,
    deleteBoard,
    addBookmarksToBoard,
    removeBookmarkFromBoard,
    getBoardsForBookmark,
    duplicateBoard,
    setBoardArchived,
    moveBoard
  }
}
