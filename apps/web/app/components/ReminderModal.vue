<template>
  <UModal
    v-model:open="open"
    :title="$t('todos.reminder.title')"
    :description="reminderSite?.siteTitle || reminderSite?.url"
    :ui="{ content: 'sm:max-w-md', description: 'truncate' }"
  >
    <template #body>
      <form class="flex flex-col gap-5" novalidate @submit.prevent="save">
        <div class="flex flex-col gap-2">
          <label :for="inputId" class="text-sm font-medium">{{ $t('todos.reminder.when') }}</label>
          <div class="flex flex-wrap gap-1.5">
            <UButton
              v-for="preset in presets"
              :key="preset.key"
              type="button"
              size="sm"
              :variant="when === toLocalInput(preset.at) ? 'solid' : 'soft'"
              :color="when === toLocalInput(preset.at) ? 'primary' : 'neutral'"
              class="rounded-full"
              @click="pick(preset.at)"
            >
              {{ $t(`todos.reminder.presets.${preset.key}`) }}
            </UButton>
          </div>
          <UInput
            :id="inputId"
            ref="whenInput"
            v-model="when"
            type="datetime-local"
            size="lg"
            class="reminder-when"
            required
            :min="toLocalInput(new Date())"
            :aria-invalid="error ? true : undefined"
            :aria-describedby="error ? errorId : undefined"
            @update:model-value="error = ''"
          />
          <p v-if="error" :id="errorId" role="alert" class="text-sm text-error!">{{ error }}</p>
        </div>

        <div class="flex flex-col gap-2">
          <RadioPills
            v-model="via"
            :legend="$t('todos.reminder.how')"
            legend-class="text-sm font-medium"
            :options="[
              { value: 'email', label: $t('todos.reminder.via.email'), icon: 'i-tabler-mail' },
              { value: 'notification', label: $t('todos.reminder.via.notification'), icon: 'i-tabler-device-mobile' }
            ]"
          />
          <p class="text-xs opacity-60">{{ $t(`todos.reminder.hint.${via}`) }}</p>
        </div>

        <div class="flex items-center gap-2">
          <UButton v-if="current" type="button" variant="ghost" color="error" :disabled="saving" @click="remove">
            {{ $t('todos.reminder.remove') }}
          </UButton>
          <UButton type="button" variant="ghost" color="neutral" class="ml-auto" :disabled="saving" @click="open = false">
            {{ $t('common.cancel') }}
          </UButton>
          <UButton type="submit" :loading="saving">{{ $t('todos.reminder.save') }}</UButton>
        </div>
      </form>
    </template>
  </UModal>
</template>

<script setup>
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'
import { reminderOf, reminderPresets, toLocalInput } from '~/utils/todos'

const LAST_VIA = 'webbites:reminderVia'

const { t } = useI18n()
const store = useStore()
const { reminderSite } = storeToRefs(store)
const inputId = useId()
const errorId = useId()

const open = computed({
  get: () => reminderSite.value !== null,
  set: (value) => { if (!value) reminderSite.value = null }
})

const when = ref('')
const via = ref('email')
const error = ref('')
const saving = ref(false)
const whenInput = ref(null)
const presets = ref([])
const current = computed(() => reminderOf(reminderSite.value))

const lastVia = () => {
  try { return localStorage.getItem(LAST_VIA) === 'notification' ? 'notification' : 'email' } catch { return 'email' }
}

watch(open, (isOpen) => {
  if (!isOpen) return
  error.value = ''
  presets.value = reminderPresets()
  // Tomorrow is the one preset there always is.
  when.value = toLocalInput(current.value?.at ?? presets.value.find(preset => preset.key === 'tomorrow').at)
  via.value = current.value?.via ?? lastVia()
}, { immediate: true })

const pick = (at) => {
  when.value = toLocalInput(at)
  error.value = ''
}

const save = async () => {
  const at = new Date(when.value)
  if (!(at > new Date())) {
    error.value = when.value ? t('todos.reminder.error_past') : t('todos.reminder.error_empty')
    whenInput.value?.inputRef?.focus()
    return
  }
  try { localStorage.setItem(LAST_VIA, via.value) } catch { /* storage blocked */ }
  await run(at)
}
const remove = () => run(null)

const run = async (at) => {
  saving.value = true
  const saved = await store.setReminder(reminderSite.value, at, via.value)
  saving.value = false
  if (saved) open.value = false
}
</script>

<style scoped>
/* The browser's own picker follows the theme, not the system. */
.reminder-when :deep(input){ color-scheme: light; }
.dark .reminder-when :deep(input){ color-scheme: dark; }
</style>
