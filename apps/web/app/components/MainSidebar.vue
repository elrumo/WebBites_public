<template>
  <!-- Phone: the sidebar floats over the grid, so a tap on the grid behind it
       is the way back — the same as swiping the native drawer shut. -->
  <Transition name="fade">
    <div
      v-if="showSideBar"
      class="sidebar-scrim"
      @click="showSideBar = false"
    />
  </Transition>

  <div
    class="bookmark-area-sidebar"
    :class="{ 'sidebar-collapsed': !showSideBar }"
  >
    <!-- The shadows sit over the list and say there is more above or below. -->
    <div
      class="sidebar-scroll-shadow sidebar-scroll-shadow--top"
      :class="{ 'sidebar-scroll-shadow--visible': moreAbove }"
    />
    <div
      class="sidebar-scroll-shadow sidebar-scroll-shadow--bottom"
      :class="{ 'sidebar-scroll-shadow--visible': moreBelow }"
    />
    <div ref="body" class="bookmark-area-body" @scroll.passive="measure">
      <div class="bookmark-sidebar-group">

        <div class="bookmark-sidebar-list pt-1">
          <BookmarkTypes :horizontal="false"/>
        </div>
      </div>

      <div class="bookmark-sidebar-group">
        <BoardsSidebarBoardsList />
      </div>

      <div class="bookmark-sidebar-group">
        <RssSidebarFeedsList />
      </div>

      <!-- Pinned to the bottom of the sidebar. -->
      <div class="bookmark-sidebar-group mt-auto pb-4">
        <!-- Private sits down here with Trash rather than up with the type
             filters: both are places the grid goes rather than filters over
             it, and neither belongs in the everyday browsing row. -->
        <button
          type="button"
          class="sidebar-trash-button"
          :class="{ 'sidebar-trash-button--active': privateScope }"
          @click="openPrivate"
        >
          <UIcon
            :name="privateScope ? 'i-tabler-lock-open' : 'i-tabler-lock'"
            class="w-4 h-4 flex-shrink-0"
          />
          <span class="truncate">{{ $t('bookmarks.hide.private_section') }}</span>
        </button>
        <button
          type="button"
          class="sidebar-trash-button"
          @click="showTagManagerModal = true"
        >
          <UIcon name="i-tabler-tags" class="w-4 h-4 flex-shrink-0" />
          <span class="truncate">{{ $t('tags.manage') }}</span>
        </button>
        <button
          type="button"
          class="sidebar-trash-button"
          @click="store.openGraph()"
        >
          <UIcon name="i-lucide-waypoints" class="w-4 h-4 flex-shrink-0" />
          <span class="truncate">{{ $t('references.graph.title') }}</span>
        </button>
        <button
          type="button"
          class="sidebar-trash-button"
          @click="showTrashModal = true"
        >
          <UIcon name="i-tabler-trash" class="w-4 h-4 flex-shrink-0" />
          <span class="truncate">{{ $t('main_sidebar.trash') }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'

const store = useStore()
const {
  scrolled,
  showSideBar,
  showTrashModal,
  showTagManagerModal,
  privateScope,
  privateUnlocked,
  showPrivateUnlockModal,
} = storeToRefs(store)

const body = ref(null)
const moreAbove = ref(false)
const moreBelow = ref(false)

const measure = () => {
  const el = body.value
  if (!el) return
  moreAbove.value = el.scrollTop > 1
  moreBelow.value = el.scrollTop + el.clientHeight < el.scrollHeight - 1
}

// The list grows and shrinks without scrolling (boards load, folders open),
// so the groups are watched as well as the scroll.
let resizeObserver
onMounted(() => {
  resizeObserver = new ResizeObserver(measure)
  resizeObserver.observe(body.value)
  for (const child of body.value.children) resizeObserver.observe(child)
  measure()
})
onBeforeUnmount(() => resizeObserver?.disconnect())

/**
 * Toggle the Private section, asking for the password the first time.
 *
 * The unlock lasts for this tab and no longer — deliberately not persisted, so
 * closing the browser re-locks. Leaving the section does not re-lock, or
 * stepping into a board and back would ask again every time.
 */
const openPrivate = () => {
  if (privateScope.value) {
    store.exitPrivateScope()
    return
  }
  if (privateUnlocked.value) {
    store.enterPrivateScope()
    return
  }
  showPrivateUnlockModal.value = true
}
</script>

<style>
@reference "../assets/css/tailwind.css";

/* Desktop keeps the sidebar in the row, so there is nothing to dismiss. */
.sidebar-scrim{
  @apply hidden;

  @media screen and (max-width: 768px){
    @apply
      block fixed inset-0
      z-[7]
      bg-neutral-900/20 dark:bg-black/40
      backdrop-blur-[2px]
    ;
  }
}

.bookmark-area-sidebar{
  @apply
    relative
    flex flex-col
    /* The full height of the screen, from the top of the page down, as the
       Mac app's sidebar is: the negative margins take back the wrapper's
       `pt-2` and `pb-4`, so it is the same at rest and once stuck, and never
       makes the page scroll. `py-2` is the inset the panel floats in. */
    sticky top-0
    h-dvh
    -mt-2 -mb-4
    py-2
    gap-2
    rounded-xl
    transition-all
    z-[2]
    /* w-[230px] */
    
    /* !px-4
    ring ring-1 ring-neutral-200/50 dark:ring-neutral-700/50
    bg-white/50
    shadow-lg
    shadow-neutral-500/10 dark:shadow-black/30 */
  ;
}

.bookmark-area-body{
  @apply
    flex flex-col gap-4
    h-full
    min-h-0 overflow-y-auto overscroll-contain
    w-[230px] pl-4
    transition-all
  ;
}

/* Desktop: a panel of its own down the left edge, like the Mac app's
   sidebar, rather than a list floating on the page. */
@media screen and (min-width: 769px){
  .bookmark-area-body{
    @apply
      px-2 pt-3
      rounded-2xl
      bg-neutral-100/80 dark:bg-neutral-800/50
      ring-1 ring-black/[0.05] dark:ring-white/[0.06]
      backdrop-blur-xl
    ;
  }
}

/* Fades in over the list's top or bottom edge while there is more that way. */
.sidebar-scroll-shadow{
  @apply
    absolute left-2 right-2 h-3
    pointer-events-none
    opacity-0 transition-opacity duration-200
    z-[1]
  ;
}

.sidebar-scroll-shadow--visible{
  @apply opacity-100;
}

/* Curved, and fading out at the sides, so it reads as a shadow cast over the
   list rather than a grey band across it. */
.sidebar-scroll-shadow--top{
  @apply top-2;
  background: radial-gradient(farthest-side at 50% 0, rgb(0 0 0 / 0.14), transparent);
}

.sidebar-scroll-shadow--bottom{
  @apply bottom-2;
  background: radial-gradient(farthest-side at 50% 100%, rgb(0 0 0 / 0.14), transparent);
}

.dark .sidebar-scroll-shadow--top{
  background: radial-gradient(farthest-side at 50% 0, rgb(0 0 0 / 0.6), transparent);
}

.dark .sidebar-scroll-shadow--bottom{
  background: radial-gradient(farthest-side at 50% 100%, rgb(0 0 0 / 0.6), transparent);
}

.bookmark-area-sidebar.sidebar-collapsed .sidebar-scroll-shadow{
  @apply hidden;
}

/* Desktop: collapsing takes the column out of the row so the grid reclaims it.
   The column goes to zero width but stays a flex item, so the row's `gap-4`
   would still push the grid 1rem right of where the wrapper's padding ends —
   enough to leave the sidebar trigger further from the left edge than the
   settings island is from the right. The negative margin eats that gap back,
   and rides the same transition. */
.bookmark-area-sidebar.sidebar-collapsed{
  @apply -mr-4;
}

.bookmark-area-sidebar.sidebar-collapsed .bookmark-area-body{
  @apply -translate-x-full opacity-0 w-0 px-0;
}

/* Mobile: the sidebar floats over the grid instead of squeezing it. */
@media screen and (max-width: 768px){
  .bookmark-area-sidebar{
    @apply
      fixed left-0 top-0 bottom-0
      mt-0 mb-0
      py-0
      max-h-none
      z-[8]
      pointer-events-none
    ;
  }

  .bookmark-area-body{
    /* No floating trigger to clear here — the sidebar opens from the mobile
       header — so the list starts just under the status bar. */
    padding-top: calc(env(safe-area-inset-top, 0px) + 1rem);

    @apply
      w-[230px] pl-4 pr-2 pb-8
      overflow-y-auto overscroll-contain
      pointer-events-auto
      rounded-r-2xl
      bg-neutral-50 dark:bg-neutral-800
      shadow-xl shadow-neutral-900/10 dark:shadow-black/40
    ;
  }

  .bookmark-area-sidebar.sidebar-collapsed .bookmark-area-body{
    @apply -translate-x-full opacity-0 w-[230px] pl-4 pointer-events-none;
  }

  /* The list is a floating panel here, edge to edge from the top. */
  .sidebar-scroll-shadow{
    @apply left-0 w-[230px];
  }

  .sidebar-scroll-shadow--top{
    @apply top-0;
  }

  .sidebar-scroll-shadow--bottom{
    @apply bottom-0;
  }
}

.bookmark-sidebar-group{
  @apply flex flex-col gap-1;

  .label{
    @apply m-0 text-xs font-medium opacity-50;
  }
}

.bookmark-sidebar-list{
  @apply flex flex-col gap-1 flex-1;
}

.sidebar-trash-button{
  @apply
    flex flex-row items-center gap-2
    w-full px-2 h-7
    text-sm text-gray-500
    rounded-lg
    transition-colors
    hover:bg-neutral-200 dark:hover:bg-neutral-700/60
  ;
}

.sidebar-trash-button--active{
  @apply bg-neutral-600 dark:bg-neutral-950 text-white;
}
</style>
