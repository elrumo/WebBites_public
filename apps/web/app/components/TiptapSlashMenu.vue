<template>
  <Teleport to="body">
    <div
      v-if="state.active && state.rect"
      ref="panel"
      class="slash-menu"
      :style="position"
      @mousedown.prevent
    >
      <template v-if="matches.length">
        <div v-for="group in groups" :key="group" class="slash-menu__group">
          <p class="slash-menu__heading">{{ $t(`editor.slash.groups.${group}`) }}</p>
          <button
            v-for="entry in entriesFor(group)"
            :key="entry.command.id"
            type="button"
            class="slash-menu__row"
            :class="{ 'slash-menu__row--on': entry.index === selected }"
            @mouseenter="selected = entry.index"
            @click="run(entry.command)"
          >
            <span class="slash-menu__icon" :class="{ 'slash-menu__icon--on': entry.index === selected }">
              <UIcon :name="entry.command.icon" />
            </span>
            <span class="slash-menu__text">
              <span class="slash-menu__title">{{ entry.command.title }}</span>
              <span class="slash-menu__subtitle">{{ entry.command.subtitle }}</span>
            </span>
            <UIcon
              v-if="isCurrent(entry.command)"
              name="i-heroicons-check"
              class="slash-menu__check"
            />
          </button>
        </div>
      </template>

      <p v-else class="slash-menu__empty">
        {{ $t('editor.slash.no_match', { query: state.query }) }}
      </p>
    </div>
  </Teleport>
</template>

<script setup>
  import { computed, nextTick, ref, watch } from 'vue'
  import { matchSlashCommands, SLASH_GROUPS } from './extensions/slashCommands'
  import { dismissSlashCommand } from './extensions/SlashCommand'

  /**
   * The "/" palette.
   *
   * A view only: it filters the catalogue, tracks which row is highlighted and
   * runs the entry that is taken. The trigger itself — where the slash is and
   * what has been typed after it — belongs to the `SlashCommand` extension.
   */
  const props = defineProps({
    editor: { type: Object, default: null },
    /** `{ active, query, from, to, rect }`, straight from the extension. */
    state: { type: Object, required: true },
    /** Called when the Image entry is taken; the picker is the editor's. */
    addImage: { type: Function, default: null },
    /** Called when the AI entry is taken. */
    openAi: { type: Function, default: null },
    /** Whether AI is offered here (not in the new-bookmark composer). */
    aiEnabled: { type: Boolean, default: false },
  })

  const PANEL_WIDTH = 292
  const PANEL_MAX_HEIGHT = 320

  const panel = ref(null)
  const selected = ref(0)

  const matches = computed(() => {
    if (!props.state.active) return []
    const found = matchSlashCommands(props.state.query)
    // AI and note links live in notes, not in the new-bookmark composer.
    return props.aiEnabled ? found : found.filter((command) => command.group !== 'ai' && !['noteLink', 'tag'].includes(command.id))
  })

  const groups = computed(() =>
    SLASH_GROUPS.filter((group) => matches.value.some((command) => command.group === group))
  )

  /** Rows carry their index in the flat list, which is what the keys move. */
  const entriesFor = (group) =>
    matches.value
      .map((command, index) => ({ command, index }))
      .filter((entry) => entry.command.group === group)

  const isCurrent = (command) => {
    try {
      return props.editor ? command.isActive(props.editor) : false
    } catch {
      return false
    }
  }

  // A new query is a new list: keeping the old row highlighted would leave
  // Enter taking whatever happened to land in that position.
  watch(() => props.state.query, () => { selected.value = 0 })
  watch(() => props.state.active, (active) => { if (active) selected.value = 0 })

  const position = computed(() => {
    const rect = props.state.rect
    if (!rect) return {}

    const gap = 8
    const room = window.innerHeight - rect.bottom
    const flip = room < PANEL_MAX_HEIGHT + gap && rect.top > room

    const left = Math.min(
      Math.max(gap, rect.left - gap),
      Math.max(gap, window.innerWidth - PANEL_WIDTH - gap)
    )

    return flip
      ? { left: `${left}px`, bottom: `${window.innerHeight - rect.top + gap}px` }
      : { left: `${left}px`, top: `${rect.bottom + gap}px` }
  })

  function move(delta) {
    if (!matches.value.length) return
    const count = matches.value.length
    selected.value = ((selected.value + delta) % count + count) % count
    nextTick(() => {
      panel.value
        ?.querySelector('.slash-menu__row--on')
        ?.scrollIntoView({ block: 'nearest' })
    })
  }

  function run(command) {
    if (!props.editor || props.state.from === null) return
    const chain = props.editor
      .chain()
      .focus()
      .deleteRange({ from: props.state.from, to: props.state.to })
    command.run(chain, { addImage: props.addImage, openAi: props.openAi })
  }

  /**
   * First refusal on keys while the menu is open. Returns true when the key was
   * taken, in which case the editor must not also act on it.
   */
  function handleKeyDown(event) {
    if (!props.state.active) return false

    switch (event.key) {
      case 'ArrowDown':
        move(1)
        return true
      case 'ArrowUp':
        move(-1)
        return true
      case 'Enter':
        if (event.shiftKey) return false
        if (!matches.value.length) return false
        run(matches.value[selected.value])
        return true
      case 'Escape':
        dismissSlashCommand(props.editor)
        return true
      default:
        return false
    }
  }

  defineExpose({ handleKeyDown })
</script>

<style scoped>
@reference "../assets/css/tailwind.css";

/* The same frosted, neutral material as the formatting toolbar, the AI panel
   and the "[[" picker: neutral greys rather than Tailwind's blue-leaning
   `gray`, and a neutral highlight rather than an accent tint. */
.slash-menu {
  @apply fixed z-[70] w-[292px] max-h-[320px] overflow-y-auto p-1.5
         rounded-[1.25rem]
         bg-white/90 dark:bg-neutral-900/90;
  -webkit-backdrop-filter: blur(40px);
  backdrop-filter: blur(40px);
  box-shadow:
    0 0 0 0.5px rgb(0 0 0 / 0.08),
    0 2px 4px rgb(0 0 0 / 0.04),
    0 16px 40px -8px rgb(0 0 0 / 0.2);
  animation: slash-menu-in 200ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.dark .slash-menu {
  box-shadow: 0 0 0 0.5px rgb(255 255 255 / 0.12), 0 18px 44px -8px rgb(0 0 0 / 0.6);
}

@keyframes slash-menu-in {
  from { opacity: 0; transform: translateY(-4px) scale(0.96); }
  to { opacity: 1; transform: none; }
}

@media (prefers-reduced-motion: reduce) {
  .slash-menu { animation: none; }
}

.slash-menu__heading {
  @apply px-2.5 pt-2 pb-1 text-[11px] font-medium
         text-neutral-500 dark:text-neutral-400;
}

.slash-menu__row {
  @apply flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left
         transition-colors;
}

.slash-menu__row--on {
  @apply bg-neutral-900/[0.06] dark:bg-white/10;
}

.slash-menu__icon {
  @apply flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg
         bg-neutral-900/[0.05] text-neutral-600 dark:bg-white/[0.08] dark:text-neutral-300
         transition-colors;
}

/* The highlighted row's icon fills, the way a selected control does on the
   toolbar. */
.slash-menu__icon--on {
  @apply bg-neutral-900 text-white;
}

.dark .slash-menu__icon--on {
  @apply bg-white text-neutral-900;
}

.slash-menu__text {
  @apply flex min-w-0 flex-col;
}

.slash-menu__title {
  @apply truncate text-sm font-medium text-neutral-900 dark:text-neutral-50;
}

.slash-menu__subtitle {
  @apply truncate text-xs text-neutral-500 dark:text-neutral-400;
}

.slash-menu__check {
  @apply ml-auto shrink-0 text-neutral-400 dark:text-neutral-500;
}

.slash-menu__empty {
  @apply px-3 py-2 text-xs text-neutral-500 dark:text-neutral-400;
}
</style>
