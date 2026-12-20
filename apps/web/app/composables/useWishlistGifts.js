import { computed, reactive, ref } from 'vue'

/** Shared wishlist visibility, including claims made or undone in this tab. */
export function useWishlistGifts(props) {
  const showGifted = ref(false)
  // This browser's undo tokens and changes since the last server refresh.
  const mine = reactive({})
  const changed = reactive({})

  const stateOf = (item) => {
    // The owner's browser may remember a claim made signed out. Keep it secret.
    if (!props.board.wishlist || props.giftsHidden) return 'open'
    const id = item.website.id
    if (mine[id] && !props.isOwner) return 'mine'
    return (changed[id] ?? item.gifted ?? false) ? 'gifted' : 'open'
  }

  // Keep the visitor's own claims accessible so they can still undo them.
  const visibleItems = computed(() => showGifted.value
    ? props.items
    : props.items.filter(item => stateOf(item) !== 'gifted'))

  return { showGifted, mine, changed, stateOf, visibleItems }
}
