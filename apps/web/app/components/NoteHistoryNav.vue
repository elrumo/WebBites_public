<template>
  <Transition name="wb-history">
    <nav v-if="canGoBack || canGoForward" class="wb-history" :aria-label="$t('note_links.history')">
      <button
        type="button"
        class="wb-history__btn wb-history__btn--back"
        :disabled="!canGoBack"
        :title="`${$t('note_links.back')} (${modKey}[)`"
        :aria-label="canGoBack ? $t('note_links.back_to', { title: backTitle || $t('note_links.untitled') }) : $t('note_links.back')"
        @click="goBack"
      >
        <UIcon name="i-lucide-arrow-left" />
        <span v-if="canGoBack" class="wb-history__title">{{ backTitle || $t('note_links.untitled') }}</span>
      </button>
      <span class="wb-history__sep" />
      <button
        type="button"
        class="wb-history__btn"
        :disabled="!canGoForward"
        :title="forwardTitle ? `${forwardTitle} (${modKey}])` : `${$t('note_links.forward')} (${modKey}])`"
        :aria-label="$t('note_links.forward')"
        @click="goForward"
      >
        <UIcon name="i-lucide-arrow-right" />
      </button>
    </nav>
  </Transition>
</template>

<script setup>
  import { useNoteLinks } from '~/composables/useNoteLinks'

  /**
   * Back and forward through linked notes, Craft-style: appears once a link
   * has been followed, and says where Back goes.
   */
  const { canGoBack, canGoForward, backTitle, forwardTitle, goBack, goForward } = useNoteLinks()
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
  const modKey = isMac ? '⌘' : 'Ctrl+'
</script>

<style>
@reference "../assets/css/tailwind.css";

.wb-history {
  @apply sticky top-3 z-20 mx-auto mb-[-2.75rem] flex w-fit max-w-[min(32rem,90%)] items-center gap-0.5 rounded-full p-1
         bg-white/70 dark:bg-neutral-900/70 text-neutral-700 dark:text-neutral-200;
  -webkit-backdrop-filter: blur(40px);
  backdrop-filter: blur(40px);
  box-shadow:
    0 0 0 0.5px rgb(0 0 0 / 0.08),
    0 1px 2px rgb(0 0 0 / 0.06),
    0 8px 24px -4px rgb(0 0 0 / 0.14);
}

.dark .wb-history {
  box-shadow: 0 0 0 0.5px rgb(255 255 255 / 0.12), 0 10px 30px -4px rgb(0 0 0 / 0.55);
}

.wb-history__btn {
  @apply flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-full px-2 text-sm
         hover:bg-neutral-900/[0.06] dark:hover:bg-white/10
         disabled:opacity-30 disabled:pointer-events-none;
  transition: background-color 150ms ease, transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1);

  &:active { transform: scale(0.9); }
}

.wb-history__btn--back {
  @apply min-w-0 pr-3;
}

.wb-history__title {
  @apply truncate font-medium;
}

.wb-history__sep {
  @apply h-5 w-px shrink-0 bg-neutral-900/10 dark:bg-white/15;
}

.wb-history-enter-active,
.wb-history-leave-active {
  transition: opacity 180ms ease, transform 260ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.wb-history-enter-from,
.wb-history-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.95);
}
</style>
