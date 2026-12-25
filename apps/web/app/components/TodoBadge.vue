<template>
  <!-- On a card: a to-do's state, and one click to tick it off or put it back. -->
  <button
    v-if="status"
    type="button"
    class="todo-badge"
    :class="{ 'todo-badge--done': status === 'done', 'todo-badge--due': isDue, 'pr-2': when, 'pr-1': !when }"
    :aria-label="label"
    :title="label"
    @click.stop="store.setTodoStatus(website, status === 'done' ? 'todo' : 'done')"
  >
    <UIcon :name="status === 'done' ? 'i-tabler-circle-check-filled' : 'i-tabler-circle'" class="size-4 shrink-0" />
    <span v-if="when" class="inline-flex items-center gap-1">
      <UIcon name="i-tabler-bell" class="size-3 shrink-0" />{{ when }}
    </span>
  </button>
</template>

<script setup>
import { useStore } from '~/stores/myStore'
import { reminderOf, todoStatusOf } from '~/utils/todos'

const props = defineProps({ website: { type: Object, required: true } })

const store = useStore()
const { t, locale } = useI18n()

const status = computed(() => todoStatusOf(props.website))
const reminder = computed(() => status.value === 'todo' ? reminderOf(props.website) : null)
const isDue = computed(() => reminder.value && reminder.value.at <= new Date())
const when = computed(() => reminder.value?.at.toLocaleDateString(locale.value, { month: 'short', day: 'numeric' }))
const label = computed(() => [
  t(`todos.status.${status.value}`),
  reminder.value && t('todos.reminder.at', { when: reminder.value.at.toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' }) }),
  t(status.value === 'done' ? 'todos.mark.todo' : 'todos.mark.done')
].filter(Boolean).join(' · '))
</script>

<style scoped>
@reference "../assets/css/tailwind.css";

.todo-badge{
  /* Top left is the one corner no other badge on a card uses. */
  @apply
    absolute top-2 left-2 z-10
    inline-flex h-6 items-center gap-1 rounded-full pl-1
    text-xs font-medium leading-none tabular-nums
    bg-white/95 text-neutral-700 ring-1 ring-black/5 shadow-sm backdrop-blur-sm
    dark:bg-neutral-900/90 dark:text-neutral-100 dark:ring-white/10
    hover:text-primary cursor-pointer
    focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary
  ;
}
.todo-badge--done{ @apply text-success; }
.todo-badge--due{ @apply text-error; }

/* A finger's worth of target around the small badge. */
.todo-badge::after{ content: ''; position: absolute; inset: -8px; }
</style>
