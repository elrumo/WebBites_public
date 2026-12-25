<template>
  <!-- In the details panel: tick a bookmark off, and be reminded of it. -->
  <div class="flex flex-wrap items-center gap-2">
    <UButton
      :icon="icon"
      :color="status === 'done' ? 'success' : status ? 'primary' : 'neutral'"
      variant="soft"
      size="sm"
      class="rounded-full"
      @click="store.setTodoStatus(website, status === 'todo' ? 'done' : 'todo')"
    >
      {{ status === null ? $t('todos.mark.todo') : status === 'todo' ? $t('todos.mark.done') : $t('todos.status.done') }}
    </UButton>
    <UButton
      icon="i-tabler-bell"
      :color="reminder ? 'primary' : 'neutral'"
      variant="soft"
      size="sm"
      class="rounded-full"
      @click="store.reminderSite = website"
    >
      {{ reminder ? reminder.at.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : $t('todos.reminder.set') }}
    </UButton>
    <UButton
      v-if="status"
      icon="i-tabler-x"
      color="neutral"
      variant="ghost"
      size="sm"
      square
      class="rounded-full"
      :aria-label="$t('todos.mark.none')"
      :title="$t('todos.mark.none')"
      @click="store.setTodoStatus(website, null)"
    />
  </div>
</template>

<script setup>
import { useStore } from '~/stores/myStore'
import { reminderOf, todoStatusOf } from '~/utils/todos'

const props = defineProps({ website: { type: Object, required: true } })

const store = useStore()
const { locale } = useI18n()
const status = computed(() => todoStatusOf(props.website))
const reminder = computed(() => reminderOf(props.website))
const icon = computed(() => status.value === 'done' ? 'i-tabler-circle-check-filled' : status.value ? 'i-tabler-circle' : 'i-tabler-circle-plus')
</script>
