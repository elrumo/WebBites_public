<template>
  <UModal
    v-model:open="showBoardModal"
    :title="boardToEdit ? $t('boards.modal.edit_title') : $t('boards.modal.new_title')"
    :ui="{ content: 'max-w-lg md:max-w-3xl divide-y-0', body: 'grid gap-5 md:grid-cols-[17rem_minmax(0,1fr)] md:gap-6 sm:pt-2 pt-2', footer: 'gap-2' }"
  >
    <template #body>
      <!-- What the board is, beside how it behaves; stacked on a phone. -->
      <div class="flex flex-col gap-4 md:sticky md:top-0 md:self-start md:rounded-2xl md:bg-neutral-100 md:p-5 md:dark:bg-neutral-800/60">
      <!-- Identity, as on the native board sheet: the plate previews emoji and colour together. -->
      <div class="flex flex-col items-center gap-4">
        <UPopover v-model:open="emojiOpen" :ui="{ content: 'w-[19rem] max-h-[22rem] overflow-y-auto rounded-xl' }">
          <button
            type="button"
            class="group relative size-20 rounded-[1.375rem] flex items-center justify-center transition-transform duration-200 hover:scale-105 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-primary"
            :style="plateStyle"
            :aria-label="$t('boards.modal.choose_emoji')"
          >
            <span v-if="form.icon" class="text-[2.5rem] leading-none">{{ form.icon }}</span>
            <UIcon v-else :name="isSmart ? 'i-tabler-sparkles' : 'i-tabler-folder-filled'" class="size-9 text-white" />
            <span class="absolute -bottom-1.5 -end-1.5 size-7 rounded-full bg-default ring-1 ring-default shadow-sm flex items-center justify-center text-muted transition-colors group-hover:text-highlighted">
              <UIcon name="i-tabler-mood-smile" class="size-4" />
            </span>
          </button>

          <template #content>
            <div class="p-2 flex flex-col gap-2">
              <div class="flex gap-1.5">
                <UInput
                  :model-value="''"
                  size="sm"
                  class="flex-1"
                  :placeholder="$t('boards.modal.emoji_placeholder')"
                  :ui="{ base: 'rounded-lg' }"
                  @update:model-value="pickEmoji"
                />
                <UButton
                  v-if="form.icon"
                  size="sm"
                  color="neutral"
                  variant="ghost"
                  :label="$t('boards.modal.remove_emoji')"
                  @click="pickEmoji('')"
                />
              </div>
              <div v-for="group in emojiGroups" :key="group.label">
                <div class="text-[11px] font-medium uppercase tracking-wider text-muted px-1 mb-1 mt-1">
                  {{ group.label }}
                </div>
                <div class="grid grid-cols-8">
                  <button
                    v-for="emoji in group.emojis"
                    :key="emoji"
                    type="button"
                    class="h-9 rounded-lg text-xl leading-none hover:bg-elevated transition-colors"
                    :class="form.icon === emoji ? 'bg-elevated ring-1 ring-inset ring-primary' : ''"
                    @click="pickEmoji(emoji)"
                  >
                    {{ emoji }}
                  </button>
                </div>
              </div>
            </div>
          </template>
        </UPopover>

        <UInput
          v-model="form.name"
          class="w-full"
          size="xl"
          :placeholder="$t('boards.modal.name_placeholder')"
          :maxlength="100"
          autofocus
          :ui="{ base: 'h-12 rounded-xl text-center text-lg font-semibold' }"
          @keydown.enter="save"
        />

        <URadioGroup
          v-model="form.color"
          :items="presetColors"
          :legend="$t('boards.modal.colour')"
          variant="card"
          indicator="hidden"
          orientation="horizontal"
          :ui="{
            legend: 'sr-only',
            fieldset: 'grid grid-cols-7 gap-2',
            item: 'p-0 border-0 rounded-full has-focus-visible:ring-2 has-focus-visible:ring-primary',
          }"
        >
          <template #label="{ item }">
            <span
              class="block size-6 rounded-full ring-offset-2 ring-offset-neutral-50 dark:ring-offset-neutral-700 transition-transform hover:scale-110"
              :class="{ 'ring-2': form.color === item.value }"
              :style="{ backgroundColor: item.value, color: item.value }"
            />
            <span class="sr-only">{{ item.label }}</span>
          </template>
        </URadioGroup>
      </div>

      <UTextarea
        v-model="form.description"
        class="w-full"
        :placeholder="$t('boards.modal.description_placeholder')"
        :maxlength="1000"
        :rows="2"
        autoresize
        :ui="{ base: 'rounded-xl bg-default dark:bg-default ring-accented dark:ring-accented md:text-sm' }"
      />
      </div>

      <div class="flex min-w-0 flex-col gap-5">

      <!-- With no folders there is nowhere else to put it. -->
      <section v-if="parentOptions.length > 1" class="flex flex-col gap-2">
        <h3 class="sheet-label">{{ $t('boards.modal.inside') }}</h3>
        <USelectMenu
          v-model="form.parentId"
          :items="parentOptions"
          value-key="value"
          label-key="label"
          icon="i-tabler-folder"
          class="w-full"
          :ui="{ base: 'rounded-xl' }"
        />
      </section>

      <section class="flex flex-col gap-2">
        <h3 class="sheet-label">{{ $t('boards.modal.how_added') }}</h3>
        <!-- Segmented, like the native sheet's filing picker (and Settings' pane list). -->
        <UTabs
          v-model="form.mode"
          :items="modeOptions"
          :content="false"
          color="neutral"
          class="w-full"
          :ui="{
            list: 'w-full rounded-xl bg-neutral-200/60 dark:bg-neutral-800',
            indicator: 'rounded-lg bg-white dark:bg-neutral-600 shadow-sm',
            trigger: 'flex-1 justify-center h-8 data-[state=active]:text-highlighted',
          }"
        />
        <div class="sheet-footnote">{{ isSmart ? $t('boards.modal.mode_smart_help') : $t('boards.modal.mode_manual_help') }}</div>
      </section>

      <!-- Smart rules (shown when mode is smart) -->
      <div v-if="isSmart" class="sheet-card gap-4 p-4">
        <UFormField
          :label="$t('boards.modal.ai_topics')"
          :hint="$t('boards.modal.ai_topics_hint')"
          :help="$t('boards.modal.ai_topics_help')"
        >
          <UInput
            v-model="topicsInput"
            :placeholder="$t('boards.modal.topics_placeholder')"
            class="w-full"
            :ui="{ base: 'rounded-xl' }"
          />
        </UFormField>

        <UFormField :label="$t('boards.modal.confidence')">
          <div class="flex items-center gap-3">
            <USlider
              v-model="form.smartRules.confidenceThreshold"
              :min="0"
              :max="1"
              :step="0.1"
              class="flex-1"
            />
            <span class="text-xs tabular-nums text-muted w-9 text-right">
              {{ Math.round(form.smartRules.confidenceThreshold * 100) }}%
            </span>
          </div>
        </UFormField>

        <!-- Exact rules, stored on the board's automation next to the AI topics. -->
        <UFormField :label="$t('boards.modal.conditions')" :help="$t('boards.modal.conditions_help')">
          <template #hint>
            <USelect
              v-if="form.rule.conditions.length + (form.smartRules.topics.length ? 1 : 0) > 1"
              v-model="form.rule.match"
              :items="MATCH_OPTIONS"
              size="xs"
              variant="ghost"
            />
          </template>
          <AutomationConditions
            v-model="form.rule.conditions"
            v-model:match="form.rule.match"
            label=""
            :fields="['url', 'domain', 'title', 'type', 'tag']"
            :extra-count="form.smartRules.topics.length ? 1 : 0"
          />
        </UFormField>

        <USwitch
          size="sm"
          v-model="form.smartRules.autoApply"
          :label="$t('boards.modal.auto_apply')"
          :description="$t('boards.modal.auto_apply_help')"
        />
        <USwitch
          size="sm"
          v-if="!boardToEdit"
          v-model="form.smartRules.includeExisting"
          :label="$t('boards.modal.include_existing')"
          :description="$t('boards.modal.include_existing_help')"
        />
        <!-- A saved smart board is an automation: more conditions and actions live there. -->
        <UButton
          v-if="boardToEdit?.smartRules?.autoApply"
          variant="link"
          color="neutral"
          size="xs"
          class="w-fit px-0"
          :label="$t('boards.modal.automations_link')"
          @click="editAsAutomation"
        />
      </div>

      <!-- Sharing: off until asked for, and applied once the board exists. -->
      <section v-if="!boardToEdit" class="flex flex-col gap-2">
        <h3 class="sheet-label">{{ $t('boards.modal.sharing') }}</h3>
        <div class="sheet-card">
          <div class="sheet-row">
            <span class="sheet-tile" :class="{ 'sheet-tile--on': share.on }">
              <UIcon :name="share.on ? 'i-tabler-users' : 'i-tabler-lock'" class="size-4" />
            </span>
            <USwitch
              v-model="share.on"
              class="flex-1 min-w-0"
              :ui="SWITCH_ROW_UI"
              :label="$t('boards.modal.share_title')"
              :description="share.on ? $t('boards.modal.share_on') : $t('boards.modal.share_off')"
            />
          </div>

          <template v-if="share.on">
            <div class="sheet-row">
              <span class="sheet-tile" :class="{ 'sheet-tile--on': share.visibility === 'link' }">
                <UIcon :name="share.visibility === 'link' ? 'i-tabler-world' : 'i-tabler-lock'" class="size-4" />
              </span>
              <div class="min-w-0 flex-1">
                <USelect
                  v-model="share.visibility"
                  :items="accessOptions"
                  value-key="value"
                  variant="ghost"
                  size="sm"
                  class="-ms-2.5 w-fit max-w-full"
                  :ui="{ base: 'font-medium' }"
                />
                <div class="text-xs text-muted">
                  {{ share.visibility === 'link' ? $t('boards.share.link_on') : $t('boards.share.link_off') }}
                </div>
              </div>
            </div>

            <div class="sheet-row sheet-row--stack">
              <!-- One field for the addresses and their access, as in the share dialog. -->
              <div
                class="flex min-w-0 items-center rounded-xl bg-default ring-1 ring-inset transition-shadow focus-within:ring-2"
                :class="invalidEmails.length ? 'ring-error' : 'ring-accented focus-within:ring-primary'"
              >
                <UInputTags
                  v-model="share.emails"
                  variant="none"
                  size="lg"
                  class="flex-1 min-w-0"
                  icon="i-tabler-mail"
                  :placeholder="$t('boards.share.add_emails')"
                  :delimiter="/[,;\s]/"
                  add-on-paste
                  add-on-blur
                  :max="MAX_PER_INVITE"
                  :aria-label="$t('boards.share.invite_people')"
                />
                <USelect
                  v-model="share.role"
                  :items="roleOptions"
                  value-key="value"
                  variant="none"
                  class="shrink-0 w-auto me-1"
                  :ui="{ base: 'text-muted' }"
                />
              </div>
              <div v-if="invalidEmails.length" class="px-1 text-xs text-error">
                {{ $t('boards.share.invalid_emails', { emails: invalidEmails.join(', ') }, invalidEmails.length) }}
              </div>
              <div v-else class="px-1 text-xs text-muted">{{ $t('boards.share.invite_hint') }}</div>
            </div>

            <template v-if="share.visibility === 'link'">
              <div class="sheet-row">
                <span class="sheet-tile" :class="{ 'sheet-tile--on': share.wishlist }">
                  <UIcon name="i-tabler-gift" class="size-4" />
                </span>
                <USwitch
                  v-model="share.wishlist"
                  class="flex-1 min-w-0"
                  :ui="SWITCH_ROW_UI"
                  :label="$t('wishlist.settings_toggle')"
                  :description="$t('wishlist.settings_hint')"
                />
              </div>
            </template>
          </template>
        </div>
      </section>

      <!-- An existing board is shared from its own dialog, opened over this one. -->
      <section v-else-if="isOwner" class="flex flex-col gap-2">
        <h3 class="sheet-label">{{ $t('boards.modal.sharing') }}</h3>
        <button type="button" class="sheet-card sheet-row text-left transition-colors hover:bg-neutral-100/70 dark:hover:bg-neutral-700/40" @click="store.openShareBoard(liveBoard)">
          <span class="sheet-tile" :class="{ 'sheet-tile--on': liveBoard.shared }">
            <UIcon :name="liveBoard.visibility === 'link' ? 'i-tabler-world' : liveBoard.shared ? 'i-tabler-users' : 'i-tabler-lock'" class="size-4" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-medium text-highlighted">{{ $t('boards.modal.manage_sharing') }}</span>
            <span class="block text-xs text-muted">{{ sharingSummary }}</span>
          </span>
          <UIcon name="i-tabler-chevron-right" class="size-4 text-dimmed" />
        </button>
      </section>

      <!-- Who sees this board's bookmarks, and where they show up. -->
      <section v-if="isOwner" class="flex flex-col gap-2">
        <h3 class="sheet-label">{{ $t('boards.privacy.title') }}</h3>
        <div class="sheet-card">
          <div class="sheet-row">
            <span class="sheet-tile" :class="{ 'sheet-tile--on': everythingModel }">
              <UIcon :name="everythingModel ? 'i-tabler-eye' : 'i-tabler-eye-off'" class="size-4" />
            </span>
            <USwitch
              v-model="everythingModel"
              class="flex-1 min-w-0"
              :ui="SWITCH_ROW_UI"
              :disabled="privacy.lock !== 'none'"
              :label="$t('boards.privacy.everything_title')"
              :description="privacy.lock !== 'none' ? $t('boards.privacy.everything_locked') : everythingModel ? $t('boards.privacy.everything_on') : $t('boards.privacy.everything_off')"
            />
          </div>

          <div class="sheet-row">
            <span class="sheet-tile" :class="{ 'sheet-tile--on': privacy.lock !== 'none' }">
              <UIcon :name="privacy.lock === 'none' ? 'i-tabler-lock-open' : 'i-tabler-lock'" class="size-4" />
            </span>
            <div class="min-w-0 flex-1">
              <USelect
                v-model="privacy.lock"
                :items="lockOptions"
                value-key="value"
                variant="ghost"
                size="sm"
                class="-ms-2.5 w-fit max-w-full"
                :disabled="lockBlocked"
                :ui="{ base: 'font-medium' }"
              />
              <div class="text-xs text-muted">{{ lockHint }}</div>
            </div>
          </div>

          <div v-if="privacy.lock === 'password'" class="sheet-row sheet-row--stack">
            <UInput
              v-model="privacy.password"
              type="password"
              autocomplete="new-password"
              size="lg"
              :placeholder="originalLock === 'password' ? $t('boards.privacy.password_keep') : $t('boards.privacy.password_placeholder')"
            />
            <div v-if="passwordTooShort" class="px-1 text-xs text-error">{{ $t('boards.privacy.password_short') }}</div>
          </div>
        </div>
      </section>
      </div>
    </template>

    <template #footer>
      <!-- The rarer board actions wait behind one button. -->
      <UDropdownMenu v-if="boardToEdit" :items="moreItems" :content="{ align: 'start' }">
        <UButton
          icon="i-tabler-dots"
          color="neutral"
          variant="ghost"
          :loading="deleting || archiving || duplicating"
          :aria-label="$t('boards.modal.more')"
        />
      </UDropdownMenu>
      <UButton color="neutral" variant="ghost" class="ms-auto" :label="$t('common.cancel')" @click="showBoardModal = false" />
      <UButton
        color="neutral"
        variant="solid"
        :loading="saving"
        :disabled="!canSave"
        :label="boardToEdit ? $t('boards.modal.save_changes') : $t('boards.modal.create')"
        @click="save"
      />
    </template>
  </UModal>
</template>

<script setup>
import { ref, watch, computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'
import { MATCH_OPTIONS } from '~/components/AutomationConditions.vue'
// Also brings the share dialog's sheet-* row styles.
import { EMAIL, MAX_PER_INVITE, SWITCH_ROW_UI, boardPlateStyle, useShareOptions } from '~/components/ShareBoardModal.vue'
import { suggestBoardEmoji } from '~/utils/boardEmoji'

const store = useStore()
const { t } = useI18n()
const { showBoardModal, boardToEdit, boards } = storeToRefs(store)
const { roleOptions, accessOptions } = useShareOptions()

const saving = ref(false)
const deleting = ref(false)
const emojiOpen = ref(false)

const modeOptions = computed(() => [
  { value: 'manual', label: t('boards.modal.mode_manual'), icon: 'i-tabler-hand-finger' },
  { value: 'smart', label: t('boards.modal.mode_smart'), icon: 'i-tabler-sparkles' }
])

const presetColors = [
  '#6366f1', '#8b5cf6', '#a855f7', '#d946ef',
  '#ec4899', '#f43f5e', '#ef4444', '#f97316',
  '#eab308', '#22c55e', '#14b8a6', '#06b6d4',
  '#3b82f6', '#6b7280'
]

// ponytail: curated grid instead of a full picker dependency; the text field
// above it accepts any emoji from the OS picker or clipboard.
const emojiGroups = computed(() => [
  { label: t('boards.modal.emoji_work'), emojis: ['💼', '📁', '📌', '📝', '📊', '📈', '🧠', '💡', '🎯', '🚀', '🔧', '⚙️', '🧪', '🔬', '💻', '📱', '🗂️', '📚', '🔖', '✅', '📅', '💬', '🔍', '✨'] },
  { label: t('boards.modal.emoji_creative'), emojis: ['🎨', '🖌️', '✏️', '📷', '🎬', '🎵', '🎸', '🎧', '📺', '🎮', '🕹️', '🎲', '🧩', '🪄', '🖼️', '🎭', '📐', '🧵', '🏗️', '🔮', '🌈', '⭐', '🔥', '❤️'] },
  { label: t('boards.modal.emoji_life'), emojis: ['🏠', '🛒', '🍕', '☕', '🍷', '🥗', '🏋️', '🧘', '🚴', '✈️', '🗺️', '🏖️', '🏔️', '🌍', '🚗', '🎁', '👶', '🐶', '🐱', '🌱', '💊', '💰', '🏦', '📦'] },
  { label: t('boards.modal.emoji_misc'), emojis: ['🌟', '⚡', '🌙', '☀️', '🌊', '🍀', '🦄', '🐙', '🦋', '🍄', '🧲', '🔑', '🔒', '🏆', '🎓', '🧬', '🛰️', '🪐', '🤖', '👾', '🎈', '🧭', '⏳', '❓'] }
])

const defaultForm = () => ({
  name: '',
  description: '',
  mode: 'manual',
  // Every board has a colour; a new one starts on a random swatch.
  color: presetColors[Math.floor(Math.random() * presetColors.length)],
  icon: '',
  parentId: null,
  smartRules: {
    topics: [],
    confidenceThreshold: 0.6,
    autoApply: true,
    includeExisting: false
  },
  // Exact conditions; they live on the board's automation, not the board.
  rule: { match: 'all', conditions: [] }
})

const form = ref(defaultForm())
const topicsInput = ref('')

// Sharing a new board starts off; it is applied once the board exists.
const defaultShare = () => ({ on: false, visibility: 'link', emails: [], role: 'viewer', wishlist: false })
const share = ref(defaultShare())

// Where the board's bookmarks show up, and who may open it. `lock` is
// 'none' | 'password' | 'biometric'; `password` is only ever the new one.
const defaultPrivacy = () => ({ everything: true, lock: 'none', password: '' })
const privacy = ref(defaultPrivacy())
const originalLock = computed(() => boardToEdit.value?.lockType || 'none')
const lockOptions = computed(() => [
  { value: 'none', label: t('boards.privacy.lock_none') },
  { value: 'password', label: t('boards.privacy.lock_password') },
  { value: 'biometric', label: t('boards.privacy.lock_biometric') }
])
// A locked board stays out of Everything whatever the switch says; the switch
// keeps its own value for when the lock comes off.
const everythingModel = computed({
  get: () => privacy.value.lock === 'none' && privacy.value.everything,
  set: (value) => { privacy.value.everything = value }
})
// A shared board is open to everyone it is shared with, and a wishlist exists to be shared.
const lockBlocked = computed(() => share.value.on || share.value.wishlist
  || (!!boardToEdit.value && (!!liveBoard.value?.shared || !!liveBoard.value?.wishlist)))
const lockHint = computed(() => lockBlocked.value && privacy.value.lock === 'none'
  ? t('boards.privacy.lock_shared')
  : t(`boards.privacy.hint_${privacy.value.lock}`))
const passwordTooShort = computed(() => privacy.value.password.length > 0 && privacy.value.password.length < 4)
// A new password lock needs a password; an existing one may keep its own.
const privacyInvalid = computed(() => passwordTooShort.value
  || (privacy.value.lock === 'password' && originalLock.value !== 'password' && privacy.value.password.length < 4))
const lockChanged = computed(() => privacy.value.lock !== originalLock.value
  || (privacy.value.lock === 'password' && privacy.value.password.length > 0))
const validEmails = computed(() => [...new Set(share.value.emails.map(e => e.trim().toLowerCase()).filter(e => EMAIL.test(e)))])
const invalidEmails = computed(() => share.value.emails.map(e => e.trim()).filter(e => e && !EMAIL.test(e)))

const isSmart = computed(() => form.value.mode === 'smart')
const canSave = computed(() => !!form.value.name.trim() && smartRuleValid.value && !(share.value.on && invalidEmails.value.length) && !privacyInvalid.value)

// Until an emoji is picked by hand, a new board's emoji follows its name.
const iconPicked = ref(false)
watch(() => form.value.name, (name) => {
  if (!boardToEdit.value && !iconPicked.value) form.value.icon = suggestBoardEmoji(name)
})

const isOwner = computed(() => (boardToEdit.value?.role ?? 'owner') === 'owner')
// The share dialog updates the sidebar's copy, not boardToEdit.
const liveBoard = computed(() => boards.value.find(b => b.id === boardToEdit.value?.id) ?? boardToEdit.value)
const sharingSummary = computed(() => liveBoard.value?.visibility === 'link'
  ? t('boards.share.link_on')
  : liveBoard.value?.shared ? t('boards.modal.sharing_people') : t('boards.modal.sharing_private'))

const moreItems = computed(() => [
  [
    { label: t('boards.duplicate'), icon: 'i-tabler-copy', onSelect: handleDuplicate },
    { label: t('boards.archive'), icon: 'i-tabler-archive', onSelect: handleArchive }
  ],
  [{ label: t('boards.delete_board'), icon: 'i-tabler-trash', color: 'error', onSelect: handleDelete }]
])

// A smart board needs something to match on, and every condition needs a value.
const smartRuleValid = computed(() => {
  if (!isSmart.value) return true
  const { conditions } = form.value.rule
  return (form.value.smartRules.topics.length > 0 || conditions.length > 0)
    && conditions.every(c => c.value?.trim())
})

const editAsAutomation = () => {
  store.automationToEdit = boardToEdit.value.id
  showBoardModal.value = false
  store.showSettingsModal = true
}

/** Only folders can hold a board. */
const parentOptions = computed(() => {
  const eligible = boards.value.filter(board => board.kind === 'folder' && board.role !== 'viewer')
  const label = (board) => '— '.repeat(board.path?.length ?? 0) + board.name
  return [
    { label: t('boards.modal.top_level'), value: null },
    ...eligible.map(board => ({ label: label(board), value: board.id }))
  ]
})

const duplicating = ref(false)
const archiving = ref(false)

const handleDuplicate = async () => {
  if (!boardToEdit.value || duplicating.value) return
  duplicating.value = true
  if (await store.duplicateBoardAction(boardToEdit.value)) showBoardModal.value = false
  duplicating.value = false
}

const handleArchive = async () => {
  if (!boardToEdit.value || archiving.value) return
  archiving.value = true
  if (await store.archiveBoardAction(boardToEdit.value)) showBoardModal.value = false
  archiving.value = false
}

const plateStyle = computed(() => boardPlateStyle(form.value.color))

// Keep only the first grapheme so pasted text or a ZWJ sequence stays one emoji.
const pickEmoji = (val) => {
  const first = typeof Intl?.Segmenter === 'function'
    ? [...new Intl.Segmenter().segment(val)][0]?.segment
    : Array.from(val)[0]
  form.value.icon = (first || '').trim()
  iconPicked.value = true
  emojiOpen.value = false
}

// Sync topics input to/from form.smartRules.topics
watch(topicsInput, (val) => {
  form.value.smartRules.topics = val
    .split(',')
    .map(t => t.trim())
    .filter(Boolean)
})

// Reset form when modal opens. Immediate: the modal is mounted lazily, after
// showBoardModal has already turned true, so the first open would otherwise
// show an empty form.
watch(showBoardModal, (val) => {
  if (!val) {
    store.newBoardParentId = null
    store.newBoardWebsiteIds = []
  }
  if (val) {
    share.value = defaultShare()
    privacy.value = boardToEdit.value
      ? { everything: boardToEdit.value.showInEverything !== false, lock: boardToEdit.value.lockType || 'none', password: '' }
      : defaultPrivacy()
    iconPicked.value = false
    if (boardToEdit.value) {
      // Edit mode: populate from existing board
      form.value = {
        name: boardToEdit.value.name || '',
        description: boardToEdit.value.description || '',
        mode: boardToEdit.value.mode === 'manual' || !boardToEdit.value.mode ? 'manual' : 'smart', // legacy 'mixed' boards are smart now
        color: boardToEdit.value.color || defaultForm().color,
        icon: boardToEdit.value.icon || '',
        parentId: boardToEdit.value.parentId ?? null,
        smartRules: {
          topics: boardToEdit.value.smartRules?.topics || [],
          confidenceThreshold: boardToEdit.value.smartRules?.confidenceThreshold ?? 0.6,
          autoApply: boardToEdit.value.smartRules?.autoApply ?? true,
          includeExisting: boardToEdit.value.smartRules?.includeExisting ?? false
        }
      }
      topicsInput.value = (boardToEdit.value.smartRules?.topics || []).join(', ')
      form.value.rule = { match: 'all', conditions: [] }
      if (boardToEdit.value.mode !== 'manual') loadRule(boardToEdit.value.id)
    } else {
      // Create mode: reset form
      form.value = defaultForm()
      form.value.parentId = store.newBoardParentId
      topicsInput.value = ''
    }
  }
}, { immediate: true })

// The board's exact conditions come from its automation (AI topics are in smartRules).
async function loadRule(boardId) {
  try {
    const { automations } = await useAutomations().fetchAutomations()
    const automation = automations.find(a => a.boardId === boardId)
    // Still the same board open? The fetch can land after a quick switch.
    if (!automation || boardToEdit.value?.id !== boardId) return
    form.value.rule = {
      match: automation.match,
      conditions: automation.conditions.filter(c => c.field !== 'ai_topic')
    }
  } catch (error) {
    console.error('Error loading board conditions:', error)
  }
}

const save = async () => {
  if (!canSave.value || saving.value) return

  saving.value = true
  try {
    const { createBoard, updateBoard } = useBoards()

    const payload = {
      name: form.value.name.trim(),
      description: form.value.description.trim() || undefined,
      mode: form.value.mode,
      color: form.value.color || undefined,
      icon: boardToEdit.value ? form.value.icon : (form.value.icon || undefined),
      // Always sent, including as null: leaving it out on an edit would mean
      // "don't change", and there would be no way to move a board back to the
      // top level.
      parentId: form.value.parentId
    }

    // Include smartRules only for smart mode
    if (isSmart.value) {
      payload.smartRules = {
        topics: form.value.smartRules.topics,
        confidenceThreshold: form.value.smartRules.confidenceThreshold,
        autoApply: form.value.smartRules.autoApply,
        includeExisting: form.value.smartRules.includeExisting
      }
      payload.rule = form.value.rule
    }

    if (boardToEdit.value) {
      // Changing a lock is for whoever can open the board: ask for its password
      // or Face ID first, before anything is saved.
      if (lockChanged.value && originalLock.value !== 'none' && !await store.ensureBoardUnlocked(boardToEdit.value)) return
      // Sent only when it changed: it makes the server sweep every bookmark in the board.
      const everythingChanged = privacy.value.everything !== (boardToEdit.value.showInEverything !== false)
      const response = await updateBoard(boardToEdit.value.id, everythingChanged ? { ...payload, showInEverything: privacy.value.everything } : payload)
      // Merged, not replaced: the response carries no `role` / `shared`.
      store.replaceBoard(response.board)
      if (lockChanged.value) await applyLock(response.board.id)
      store.showAlert({ message: t('boards.modal.updated') })
    } else {
      const response = await createBoard(payload)
      boards.value.push(response.board)
      // Made from a bookmark's "Add to board" menu: file the bookmarks in it.
      const websiteIds = store.newBoardWebsiteIds
      if (websiteIds.length) {
        try {
          const { addBookmarksToBoard } = useBoards()
          await addBookmarksToBoard(response.board.id, websiteIds)
          const created = boards.value.find(b => b.id === response.board.id)
          if (created) created.bookmarkCount = (created.bookmarkCount || 0) + websiteIds.length
          store.showAlert({ message: t('boards.added_bookmarks', { count: websiteIds.length, board: mdEscape(response.board.name) }, websiteIds.length) })
        } catch (error) {
          console.error('Error adding bookmarks to the new board:', error)
          store.showAlert({ message: t('bookmark_options.add_error'), type: 'danger' })
        }
      } else if (!share.value.on) {
        store.showAlert({ message: t('boards.modal.created') })
      }
      if (!privacy.value.everything) {
        const { board: updated } = await updateBoard(response.board.id, { showInEverything: false })
        store.replaceBoard(updated)
      }
      if (privacy.value.lock !== 'none') await applyLock(response.board.id)
      if (share.value.on) {
        const created = { ...response.board }
        showBoardModal.value = false
        await applySharing(created)
        return
      }
    }

    showBoardModal.value = false
  } catch (error) {
    console.error('Error saving board:', error)
    store.showAlert({ message: t('boards.modal.save_error'), type: 'danger' })
  } finally {
    saving.value = false
  }
}

/**
 * Put the chosen lock on a board that exists. The person just proved they may
 * (a new board, or one they unlocked to get here), so a password board stays
 * open for them instead of asking for the password they just typed.
 */
async function applyLock(boardId) {
  const { setBoardLock, unlockBoard } = useBoards()
  const { type, password } = { type: privacy.value.lock, password: privacy.value.password }
  try {
    const { board } = await setBoardLock(boardId, { type, password: type === 'password' ? password : undefined }, store.boardUnlockToken(boardId))
    store.replaceBoard(board)
    if (type === 'password' && password) {
      const { token, expiresAt } = await unlockBoard(boardId, password)
      store.markBoardUnlocked(board, token, expiresAt)
    } else if (type === 'biometric') {
      store.markBoardUnlocked(board)
    }
  } catch (error) {
    console.error('Error locking the board:', error)
    store.showAlert({ message: error?.data?.message || error?.statusMessage || t('boards.privacy.error'), type: 'danger' })
  }
}

/**
 * Share a board that was just made, as the sharing section asked. A link, or
 * invitations the server could not email, are shown in the share dialog.
 */
async function applySharing(board) {
  const { visibility, role, wishlist } = share.value
  const emails = validEmails.value
  const { updateBoardSharing, inviteToBoard, updateBoard } = useBoards()
  let unsentInvites = []
  try {
    if (visibility === 'link') {
      const response = await updateBoardSharing(board.id, 'link')
      store.replaceBoard({ ...response.board, visibility: 'link', shared: true })
      if (wishlist) {
        const { board: updated } = await updateBoard(board.id, { wishlist: true })
        store.replaceBoard({ id: updated.id, wishlist: updated.wishlist })
      }
    }
    if (emails.length) {
      const { inviteLinks } = await inviteToBoard(board.id, emails.map(email => ({ email, role })))
      unsentInvites = Array.isArray(inviteLinks) ? inviteLinks : []
      store.replaceBoard({ id: board.id, shared: true })
    }
  } catch (error) {
    console.error('Error sharing the new board:', error)
    store.showAlert({ message: error?.data?.message || t('boards.share.access_error'), type: 'danger' })
  }

  const live = boards.value.find(b => b.id === board.id) ?? board
  if (visibility === 'link' || unsentInvites.length) {
    store.openShareBoard({ ...live, unsentInvites })
  } else if (emails.length) {
    store.showAlert({ message: t('boards.share.invited', emails.length) })
  } else {
    store.showAlert({ message: t('boards.modal.created') })
  }
}

// The confirmation is an alert, which would sit under this modal's overlay:
// step aside for it, and come back if the answer was no.
const handleDelete = async () => {
  const board = boardToEdit.value
  if (!board || deleting.value) return
  deleting.value = true
  showBoardModal.value = false
  if (!await store.deleteBoardAction(board)) {
    boardToEdit.value = board
    showBoardModal.value = true
  }
  deleting.value = false
}
</script>

