<template>
  <UPopover v-model:open="open" :ui="{ content: 'min-w-[220px] rounded-lg' }">
    <slot />

    <template #content>
      <div class="p-3 max-h-[300px] overflow-auto">
        <p class="text-xs font-semibold opacity-50 mb-2 uppercase tracking-wider">{{ $t('boards.add_to.title') }}</p>

        <div v-if="loadingMemberships" class="flex justify-center py-4">
          <UIcon name="i-heroicons-arrow-path" class="w-5 h-5 animate-spin opacity-50" />
        </div>

        <div v-else-if="addableBoards.length === 0" class="text-sm opacity-50 py-2 text-center">
          {{ $t('boards.empty') }}
        </div>

        <div v-else class="flex flex-col gap-0.5">
          <button
            v-for="board in addableBoards"
            :key="board.id"
            class="flex items-center gap-2 p-1.5 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-700 w-full text-left text-sm transition-colors"
            @click="toggleBoard(board)"
          >
            <UIcon
              :name="isMember(board.id) ? 'i-tabler-check' : 'i-tabler-plus'"
              class="w-4 h-4 flex-shrink-0"
              :class="isMember(board.id) ? 'text-green-500' : 'opacity-40'"
            />
            <span v-if="board.icon" class="flex-shrink-0 text-sm leading-none">{{ board.icon }}</span>
            <span
              v-else-if="board.color"
              class="w-2 h-2 rounded-full flex-shrink-0"
              :style="{ backgroundColor: board.color }"
            />
            <span class="truncate">{{ board.name }}</span>
          </button>
        </div>

        <!-- A board that doesn't exist yet: name it here, and the bookmarks go straight in. -->
        <div class="mt-1.5 pt-1.5 border-t border-default">
          <form v-if="creating" class="flex items-center gap-1.5" @submit.prevent="createAndAdd">
            <UInput
              ref="nameInput"
              v-model="newName"
              size="sm"
              class="flex-1"
              autofocus
              :placeholder="$t('bookmarks.compose.board_name')"
              @keydown.esc.stop="creating = false"
            />
            <UButton type="submit" size="sm" :loading="savingBoard" :disabled="!newName.trim()">
              {{ $t('bookmarks.compose.create_board') }}
            </UButton>
          </form>
          <button
            v-else
            type="button"
            class="flex items-center gap-2 p-1.5 rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-700 w-full text-left text-sm transition-colors"
            @click="startCreating"
          >
            <UIcon name="i-tabler-square-plus" class="w-4 h-4 flex-shrink-0 opacity-60" />
            <span class="truncate">{{ $t('bookmarks.compose.new_board') }}</span>
          </button>
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup>
import { ref, watch, computed, nextTick } from 'vue'
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'

const props = defineProps({
  // Single bookmark mode
  website: {
    type: Object,
    default: null
  },
  // Bulk mode: array of website objectIds
  websiteIds: {
    type: Array,
    default: null
  }
})

const store = useStore()
const { t } = useI18n()
const { boards, plainBoards } = storeToRefs(store)
// A board shared with you for viewing can't be added to.
const addableBoards = computed(() => plainBoards.value.filter(b => b.role !== 'viewer'))

const memberBoardIds = ref(new Set())
const loadingMemberships = ref(false)

// Fetch which boards this bookmark belongs to (single mode only)
const fetchMemberships = async () => {
  if (!props.website?.objectId || props.websiteIds) return

  loadingMemberships.value = true
  try {
    const { getBoardsForBookmark } = useBoards()
    const response = await getBoardsForBookmark(props.website.objectId)
    memberBoardIds.value = new Set((response.boards || []).map(b => b.id))
  } catch (error) {
    console.error('Error fetching board memberships:', error)
  } finally {
    loadingMemberships.value = false
  }
}

// Fetch memberships when component mounts or website changes
watch(() => props.website?.objectId, () => {
  if (props.website?.objectId) fetchMemberships()
}, { immediate: true })

const isMember = (boardId) => memberBoardIds.value.has(boardId)

const open = ref(false)
const creating = ref(false)
const newName = ref('')
const savingBoard = ref(false)
const nameInput = ref(null)

watch(open, (value) => {
  if (value) return
  creating.value = false
  newName.value = ''
})

const startCreating = async () => {
  creating.value = true
  await nextTick()
  nameInput.value?.inputRef?.focus?.()
}

// Make the board, then add the bookmark(s) to it the same way a tick would.
const createAndAdd = async () => {
  const name = newName.value.trim()
  if (!name || savingBoard.value) return
  savingBoard.value = true
  try {
    const { createBoard } = useBoards()
    const response = await createBoard({ name, mode: 'manual' })
    if (!response?.board) throw new Error('createBoard returned no board')
    boards.value.push({ ...response.board, bookmarkCount: response.board.bookmarkCount || 0 })
    creating.value = false
    newName.value = ''
    toggleBoard(response.board)
  } catch (error) {
    console.error('Error creating a board:', error)
    store.showAlert({ message: t('bookmarks.compose.board_create_failed'), type: 'danger' })
  } finally {
    savingBoard.value = false
  }
}

/**
 * The tick and the count change at once; the request runs behind them, and a
 * refusal puts them back.
 */
const toggleBoard = (board) => {
  const { addBookmarksToBoard, removeBookmarkFromBoard } = useBoards()
  const boardInList = boards.value.find(b => b.id === board.id)
  const bump = (by) => { if (boardInList) boardInList.bookmarkCount = Math.max(0, (boardInList.bookmarkCount || 0) + by) }
  const failed = (error) => {
    console.error('Error toggling board membership:', error)
    store.showAlert({ message: t('boards.add_to.update_error'), type: 'danger' })
  }

  if (props.websiteIds) {
    // Bulk mode: always add. Some may be in the board already, so the count
    // is put right from the server once it answers.
    const ids = props.websiteIds
    bump(ids.length)
    store.showAlert({ message: t('boards.added_bookmarks', { count: ids.length, board: mdEscape(board.name) }, ids.length) })
    addBookmarksToBoard(board.id, ids).then(
      () => store.fetchBoards(),
      (error) => { bump(-ids.length); failed(error) }
    )
  } else if (props.website) {
    const websiteId = props.website.objectId
    const removing = isMember(board.id)
    const setMember = (on) => on ? memberBoardIds.value.add(board.id) : memberBoardIds.value.delete(board.id)
    setMember(!removing)
    bump(removing ? -1 : 1)
    store.showAlert({ message: removing ? t('boards.add_to.removed_from', { board: mdEscape(board.name) }) : t('boards.added_to', { board: mdEscape(board.name) }) })
    const request = removing ? removeBookmarkFromBoard(board.id, websiteId) : addBookmarksToBoard(board.id, [websiteId])
    request.catch((error) => { setMember(removing); bump(removing ? 1 : -1); failed(error) })
  }
}
</script>
