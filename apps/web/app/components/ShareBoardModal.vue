<template>
  <UModal
    v-model:open="showShareBoardModal"
    :title="title"
    :description="description"
    :ui="{
      content: isOwner ? 'max-w-lg md:max-w-4xl divide-y-0' : 'max-w-lg divide-y-0',
      header: 'pe-14',
      wrapper: 'relative ps-14 min-h-11 flex flex-col justify-center',
      body: 'flex flex-col gap-6 pt-2 sm:pt-2',
      footer: 'gap-2'
    }"
  >
    <!-- The board's plate, as in its edit sheet, beside the title. -->
    <template #title>
      <span
        aria-hidden="true"
        class="absolute start-0 top-1/2 -translate-y-1/2 size-11 rounded-xl flex items-center justify-center text-2xl leading-none"
        :style="boardPlateStyle(board?.color)"
      >
        <template v-if="board?.icon">{{ board.icon }}</template>
        <UIcon v-else name="i-tabler-folder-filled" class="size-5 text-white" />
      </span>
      {{ title }}
    </template>

    <template #body>
      <div v-if="loading" class="flex justify-center py-8">
        <UIcon name="i-heroicons-arrow-path" class="w-5 h-5 animate-spin opacity-50" />
      </div>

      <div v-else-if="loadError" class="text-sm text-center text-muted py-6">
        {{ loadError }}
        <UButton class="mt-3" block variant="soft" color="neutral" :label="$t('boards.share.try_again')" @click="load" />
      </div>

      <!-- On a wide screen: people on the left, the shared page's settings on the right. -->
      <div v-else-if="sharing" class="grid gap-6 md:items-start" :class="{ 'md:grid-cols-2 md:gap-x-8': isOwner }">
        <!-- On a phone the columns dissolve into one list, with the wishlist last. -->
        <div class="contents md:flex md:min-w-0 md:flex-col md:gap-6">
        <!-- Invite: addresses and their access in one field, then the button. -->
        <section v-if="isOwner" class="flex flex-col gap-1.5">
          <div class="flex flex-col sm:flex-row sm:items-start gap-2">
            <div
              class="flex flex-1 min-w-0 items-center rounded-xl bg-default ring-1 ring-inset transition-shadow focus-within:ring-2"
              :class="invalidEmails.length ? 'ring-error' : 'ring-accented focus-within:ring-primary'"
            >
              <UInputTags
                v-model="emails"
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
                @keydown.meta.enter="invite"
              />
              <USelect
                v-model="inviteRole"
                :items="roleOptions"
                value-key="value"
                variant="none"
                class="shrink-0 w-auto me-1"
                :ui="{ base: 'text-muted' }"
              />
            </div>
            <UButton
              color="neutral"
              variant="solid"
              size="lg"
              class="justify-center rounded-xl"
              :label="$t('boards.share.invite')"
              :loading="inviting"
              :disabled="!validEmails.length"
              @click="invite"
            />
          </div>
          <div v-if="invalidEmails.length" class="px-1 text-xs text-error">
            {{ $t('boards.share.invalid_emails', { emails: invalidEmails.join(', ') }, invalidEmails.length) }}
          </div>
          <div v-else class="sheet-footnote">
            {{ $t('boards.share.invite_hint') }}
          </div>
        </section>

        <!-- Who has access -->
        <section class="flex flex-col gap-2">
          <h3 class="sheet-label">{{ $t('boards.share.people_with_access') }}</h3>

          <ul class="sheet-card">
            <li class="sheet-row">
              <UAvatar :alt="sharing.owner.name" size="md" />
              <div class="min-w-0 flex-1 text-sm font-medium truncate">
                {{ sharing.owner.name }}<span v-if="isOwner" class="ms-1 text-muted font-normal">{{ $t('boards.share.you') }}</span>
              </div>
              <span class="text-xs text-muted">{{ $t('boards.share.owner') }}</span>
            </li>

            <li
              v-for="member in sharing.members"
              :key="member.id"
              class="sheet-row group !gap-2 last:rounded-b-xl transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-700/40"
            >
              <UAvatar :alt="member.name || member.email" size="md" class="me-1" />
              <div class="min-w-0 flex-1">
                <div class="text-sm font-medium truncate">{{ member.name || member.email }}</div>
                <div v-if="member.email && member.name && member.name !== member.email" class="text-xs text-muted truncate">
                  {{ member.email }}
                </div>
              </div>
              <UBadge v-if="member.status === 'pending'" :label="$t('boards.share.pending')" color="neutral" variant="subtle" size="sm" class="rounded-full" />
              <USelect
                v-if="isOwner"
                :model-value="member.role"
                :items="roleOptions"
                value-key="value"
                variant="ghost"
                size="sm"
                class="w-auto"
                :disabled="busyMember === member.id"
                @update:model-value="changeRole(member, $event)"
              />
              <span v-else class="text-xs text-muted">{{ member.role === 'editor' ? $t('boards.share.can_edit') : $t('boards.share.can_view') }}</span>
              <UButton
                v-if="isOwner"
                icon="i-tabler-x"
                size="xs"
                color="neutral"
                variant="ghost"
                square
                class="sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                :aria-label="$t('boards.share.remove_member', { name: member.name || member.email })"
                :loading="busyMember === member.id"
                @click="removeMember(member)"
              />
            </li>
          </ul>

          <div v-if="!sharing.members.length" class="sheet-footnote">
            {{ isOwner ? $t('boards.share.nobody_else') : $t('boards.share.only_other') }}
          </div>

          <!-- Invites that could not be emailed (no mail server is set up): hand over the links. -->
          <div v-if="unsentInvites.length" class="sheet-card !bg-amber-50 dark:!bg-amber-950/30 !border-amber-200 dark:!border-amber-900/60 p-3 mt-1 gap-2">
            <div class="text-sm">Email is not set up on this server, so these invitations were not sent. Send each person their link yourself:</div>
            <div v-for="item in unsentInvites" :key="item.email" class="flex items-center gap-2">
              <span class="text-xs text-muted truncate w-40 shrink-0">{{ item.email }}</span>
              <UInput :model-value="item.link" readonly size="xs" class="min-w-0 flex-1" :ui="{ base: 'rounded-lg' }" @focus="$event.target.select()" />
              <UButton size="xs" color="neutral" variant="soft" icon="i-tabler-copy" @click="copyInviteLink(item.link)">Copy</UButton>
            </div>
          </div>
        </section>

        <!-- Gift wishlist -->
        <section v-if="isOwner" class="flex flex-col gap-2 max-md:order-last">
          <h3 class="sheet-label">{{ $t('wishlist.settings_title') }}</h3>
          <div class="sheet-card">
            <div class="sheet-row">
              <span class="sheet-tile" :class="{ 'sheet-tile--on': wishlist }">
                <UIcon name="i-tabler-gift" class="size-4" />
              </span>
              <USwitch
                :model-value="wishlist"
                class="flex-1 min-w-0"
                :ui="SWITCH_ROW_UI"
                :label="$t('wishlist.settings_toggle')"
                :description="$t('wishlist.settings_hint')"
                :loading="savingWishlist"
                :disabled="savingWishlist"
                @update:model-value="saveWishlist({ wishlist: $event })"
              />
            </div>

            <template v-if="wishlist">
              <div class="sheet-row sheet-row--stack">
                <UFormField
                  :label="$t('wishlist.settings_reveal_label')"
                  orientation="horizontal"
                  :ui="{ root: 'flex-wrap items-center gap-x-3 gap-y-1.5', label: 'text-sm font-normal' }"
                >
                  <UInput
                    type="date"
                    size="sm"
                    :model-value="revealDay"
                    :disabled="savingWishlist"
                    class="w-40"
                    :ui="{ base: 'rounded-lg' }"
                    @change="setRevealDay($event.target.value)"
                  />
                </UFormField>
                <div class="text-xs text-muted">{{ $t('wishlist.settings_reveal_hint') }}</div>
              </div>

              <div v-if="!isLink" class="sheet-row text-xs text-muted">
                <UIcon name="i-tabler-info-circle" class="size-4 shrink-0" />
                {{ $t('wishlist.settings_needs_link') }}
              </div>
              <div v-else-if="sharing.shareUrl" class="sheet-row !p-1.5">
                <UButton
                  :to="sharing.shareUrl"
                  target="_blank"
                  trailing-icon="i-tabler-external-link"
                  color="neutral"
                  variant="ghost"
                  block
                  class="justify-between rounded-lg px-2.5"
                  :label="$t('wishlist.settings_open')"
                />
              </div>
            </template>
          </div>
        </section>
        </div>

        <div v-if="isOwner" class="contents md:flex md:min-w-0 md:flex-col md:gap-6">
        <!-- General access -->
        <section class="flex flex-col gap-2">
          <h3 class="sheet-label">{{ $t('boards.share.general_access') }}</h3>
          <div class="sheet-card">
            <div class="sheet-row">
              <span class="sheet-tile" :class="{ 'sheet-tile--on': isLink }">
                <UIcon :name="isLink ? 'i-tabler-world' : 'i-tabler-lock'" class="size-4" />
              </span>
              <div class="min-w-0 flex-1">
                <USelect
                  :model-value="sharing.visibility"
                  :items="accessOptions"
                  value-key="value"
                  variant="ghost"
                  size="sm"
                  class="-ms-2.5 w-fit max-w-full"
                  :ui="{ base: 'font-medium' }"
                  :loading="savingAccess"
                  :disabled="savingAccess"
                  @update:model-value="setVisibility"
                />
                <div class="text-xs text-muted">
                  {{ isLink ? $t('boards.share.link_on') : $t('boards.share.link_off') }}
                </div>
              </div>
            </div>

            <div v-if="isLink" class="sheet-row !gap-2">
              <div class="flex flex-1 min-w-0 items-center gap-1.5 h-9 ps-3 rounded-xl bg-neutral-100 dark:bg-neutral-900/60">
                <UIcon name="i-tabler-link" class="size-4 shrink-0 text-muted" />
                <UInput
                  :model-value="sharing.shareUrl ?? ''"
                  readonly
                  variant="none"
                  size="sm"
                  class="flex-1 min-w-0"
                  :ui="{ base: 'px-1 text-muted' }"
                  :aria-label="$t('boards.share.copy_link')"
                  :placeholder="sharing.needsRotate ? $t('boards.share.link_reset_to_show') : $t('boards.share.link_unavailable')"
                  @focus="$event.target.select()"
                />
              </div>
              <UButton
                v-if="sharing.shareUrl && !confirmingReset"
                icon="i-tabler-copy"
                color="neutral"
                variant="solid"
                size="sm"
                class="rounded-xl h-9 px-3"
                :label="$t('boards.share.copy_link')"
                @click="copyLink"
              />
              <UTooltip :text="$t('boards.share.reset_link')" :disabled="!sharing.shareUrl || confirmingReset">
                <UButton
                  :icon="confirmingReset || !sharing.shareUrl ? undefined : 'i-tabler-refresh'"
                  :color="confirmingReset ? 'error' : 'neutral'"
                  :variant="confirmingReset ? 'soft' : 'ghost'"
                  size="sm"
                  class="rounded-xl h-9"
                  :square="!!sharing.shareUrl && !confirmingReset"
                  :label="confirmingReset ? $t('boards.share.click_again') : sharing.shareUrl ? undefined : $t('boards.share.create_link')"
                  :aria-label="$t('boards.share.reset_link')"
                  :loading="rotating"
                  @click="resetLink"
                />
              </UTooltip>
            </div>
          </div>
        </section>

        <!-- How the shared page looks, and what it calls the board -->
        <section class="flex flex-col gap-2">
          <h3 class="sheet-label">{{ $t('boards.share.design') }}</h3>
          <div class="sheet-card">
            <div class="sheet-row sheet-row--stack">
              <URadioGroup
                :model-value="pageStyle"
                :items="pageStyleItems"
                :legend="$t('boards.share.design')"
                :disabled="wishlist"
                variant="card"
                indicator="hidden"
                orientation="horizontal"
                :ui="{
                  legend: 'sr-only',
                  fieldset: 'grid grid-cols-2 gap-2',
                  item: 'p-1.5 rounded-xl has-focus-visible:ring-2 has-focus-visible:ring-primary',
                  wrapper: 'items-stretch gap-1.5 text-start',
                }"
                @update:model-value="saveDesign({ shareStyle: $event })"
              >
                <template #label="{ item }">
                  <!-- A thumbnail of each page: a header over a grid, or a profile beside tiles. -->
                  <span aria-hidden="true" class="flex h-16 gap-1.5 overflow-hidden rounded-lg bg-neutral-100 p-2 dark:bg-neutral-900/60" :class="item.value === 'classic' ? 'flex-col' : 'flex-row'">
                    <template v-if="item.value === 'classic'">
                      <span class="h-1.5 w-10 rounded-full bg-neutral-400/70" />
                      <span class="h-1 w-14 rounded-full bg-neutral-300 dark:bg-neutral-600" />
                      <span class="mt-auto grid grid-cols-4 gap-1">
                        <span v-for="n in 4" :key="n" class="h-5 rounded-sm bg-white dark:bg-neutral-700" />
                      </span>
                    </template>
                    <template v-else>
                      <span class="flex w-7 shrink-0 flex-col gap-1">
                        <span class="size-5 rounded-full" :style="{ background: accentSoft }" />
                        <span class="h-1 w-7 rounded-full bg-neutral-400/70" />
                        <span class="h-1 w-5 rounded-full bg-neutral-300 dark:bg-neutral-600" />
                      </span>
                      <span class="grid flex-1 grid-cols-3 grid-rows-2 gap-1">
                        <span class="col-span-2 row-span-2 rounded-md bg-white dark:bg-neutral-700" />
                        <span class="rounded-md bg-white dark:bg-neutral-700" />
                        <span class="rounded-md bg-white dark:bg-neutral-700" />
                      </span>
                    </template>
                  </span>
                  <span class="mt-1.5 flex items-center justify-between px-1 text-sm font-medium">
                    {{ item.label }}
                    <UIcon v-if="pageStyle === item.value" name="i-tabler-circle-check-filled" class="size-4 text-primary" />
                  </span>
                </template>
              </URadioGroup>
              <div v-if="wishlist" class="text-xs text-muted">{{ $t('boards.share.style_wishlist') }}</div>
            </div>

            <div class="sheet-row sheet-row--stack !gap-3">
              <UFormField :label="$t('boards.share.page_title')">
                <UInput
                  v-model="pageTitle"
                  class="w-full"
                  :placeholder="board?.name"
                  :maxlength="100"
                  :ui="{ base: FIELD_UI }"
                  @change="saveTexts"
                />
              </UFormField>
              <UFormField :label="$t('boards.share.page_description')">
                <UTextarea
                  v-model="pageDescription"
                  class="w-full"
                  :placeholder="board?.description || ''"
                  :maxlength="1000"
                  :rows="2"
                  autoresize
                  :ui="{ base: FIELD_UI }"
                  @change="saveTexts"
                />
              </UFormField>
              <div class="text-xs text-muted">{{ $t('boards.share.page_texts_hint') }}</div>
            </div>

            <!-- Only the classic page's cards carry tags. -->
            <div v-if="pageStyle === 'classic'" class="sheet-row">
              <span class="sheet-tile" :class="{ 'sheet-tile--on': showTags }">
                <UIcon name="i-tabler-tags" class="size-4" />
              </span>
              <USwitch
                :model-value="showTags"
                class="flex-1 min-w-0"
                :ui="SWITCH_ROW_UI"
                :label="$t('boards.share.show_tags')"
                :description="$t('boards.share.show_tags_hint')"
                @update:model-value="saveDesign({ shareShowTags: $event })"
              />
            </div>

            <div v-if="isLink && sharing.shareUrl && !wishlist" class="sheet-row !p-1.5">
              <UButton
                :to="sharing.shareUrl"
                target="_blank"
                trailing-icon="i-tabler-external-link"
                color="neutral"
                variant="ghost"
                block
                class="justify-between rounded-lg px-2.5"
                :label="$t('boards.share.open_page')"
              />
            </div>
          </div>
        </section>

        </div>
      </div>
    </template>

    <template #footer>
      <UButton
        v-if="!isOwner"
        color="error"
        variant="ghost"
        class="mr-auto"
        :label="$t('boards.leave')"
        @click="leave"
      />
      <UButton class="ml-auto" color="neutral" variant="solid" :label="$t('boards.share.done')" @click="showShareBoardModal = false" />
    </template>
  </UModal>
</template>

<script>
import { computed } from 'vue'

// Shared with BoardModal, whose sharing section asks the same before a board exists.

// The server takes 20 per request; a longer paste would be refused wholesale.
export const MAX_PER_INVITE = 20
export const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/

/** A USwitch laid out as a settings row: the words, then the switch at the end. */
export const SWITCH_ROW_UI = {
  root: 'flex-row-reverse items-center gap-3',
  wrapper: 'ms-0 flex-1 min-w-0',
  label: 'text-sm font-medium',
  description: 'text-xs text-muted'
}

/** A board's plate, as on the native sheets: its colour as a soft gradient, with a glow. */
export const boardPlateStyle = (color) => {
  const c = color || '#6366f1'
  return {
    background: `linear-gradient(160deg, color-mix(in srgb, ${c} 70%, white), ${c})`,
    boxShadow: `0 10px 24px -10px ${c}`
  }
}

export function useShareOptions() {
  const { t } = useI18n()
  return {
    roleOptions: computed(() => [
      { label: t('boards.share.can_view'), value: 'viewer' },
      { label: t('boards.share.can_edit'), value: 'editor' }
    ]),
    accessOptions: computed(() => [
      { label: t('boards.share.access_private'), value: 'private' },
      { label: t('boards.share.access_link'), value: 'link' }
    ])
  }
}
</script>

<script setup>
import { ref, computed, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'

const store = useStore()
const { t } = useI18n()
const { showShareBoardModal, boardToShare: board } = storeToRefs(store)

const { roleOptions, accessOptions } = useShareOptions()

const sharing = ref(null)
const loading = ref(false)
const loadError = ref('')
const emails = ref([])
const inviteRole = ref('viewer')
const inviting = ref(false)
/** Invite links for people the server could not email. */
const unsentInvites = ref([])
const savingAccess = ref(false)
const rotating = ref(false)
const busyMember = ref(null)
const wishlist = ref(false)
const revealAt = ref(null)
const savingWishlist = ref(false)
// The shared page: its look, its own title and description, and whether cards show tags.
const PAGE_STYLES = ['classic', 'modern']
// The app theme gives textareas a tinted surface; these match the inputs.
const FIELD_UI = 'rounded-xl bg-default dark:bg-default ring-accented dark:ring-accented py-2 md:text-sm'
const shareStyle = ref('classic')
const pageTitle = ref('')
const pageDescription = ref('')
const showTags = ref(false)
let savedTexts = { shareTitle: '', shareDescription: '' }

const isOwner = computed(() => (board.value?.role ?? 'owner') === 'owner')
const title = computed(() => isOwner.value
  ? t('boards.share.title', { name: board.value?.name ?? '' })
  : t('boards.share.people_with_access'))
const description = computed(() => isOwner.value
  ? t('boards.share.description_owner')
  : t('boards.share.description_member', { name: board.value?.name ?? t('boards.share.this_board') }))
const isLink = computed(() => sharing.value?.visibility === 'link')
// A wishlist is always drawn the modern way.
const pageStyle = computed(() => (wishlist.value ? 'modern' : shareStyle.value))
const pageStyleItems = computed(() => PAGE_STYLES.map(value => ({
  value,
  label: value === 'modern' ? t('boards.share.style_modern') : t('boards.share.style_classic'),
})))
const accentSoft = computed(() => `color-mix(in srgb, ${board.value?.color || '#6366f1'} 45%, transparent)`)
const validEmails = computed(() => [...new Set(emails.value.map(e => e.trim().toLowerCase()).filter(e => EMAIL.test(e)))])
const invalidEmails = computed(() => emails.value.map(e => e.trim()).filter(e => e && !EMAIL.test(e)))

const errorMessage = (error, fallback) => error?.data?.message || error?.data?.statusMessage || fallback

const load = async () => {
  if (!board.value?.id) return
  loading.value = true
  loadError.value = ''
  try {
    sharing.value = await useBoards().getBoardSharing(board.value.id)
  } catch (error) {
    console.error('Error loading board sharing:', error)
    loadError.value = t('boards.share.load_error')
  } finally {
    loading.value = false
  }
}

watch(showShareBoardModal, (open, wasOpen) => {
  if (!open) {
    // Closing with Escape skips the field's change event: keep what was typed.
    if (wasOpen) saveTexts()
    return
  }
  sharing.value = null
  emails.value = []
  inviteRole.value = 'viewer'
  // A board just made with invitations that could not be emailed brings their links.
  unsentInvites.value = board.value?.unsentInvites ?? []
  wishlist.value = !!board.value?.wishlist
  revealAt.value = board.value?.giftRevealAt ?? null
  shareStyle.value = board.value?.shareStyle === 'modern' ? 'modern' : 'classic'
  showTags.value = !!board.value?.shareShowTags
  savedTexts = { shareTitle: board.value?.shareTitle ?? '', shareDescription: board.value?.shareDescription ?? '' }
  pageTitle.value = savedTexts.shareTitle
  pageDescription.value = savedTexts.shareDescription
  load()
}, { immediate: true })

// ─── Gift wishlist ───────────────────────────────────────────────────
// The date input speaks YYYY-MM-DD in the owner's own day; the server keeps the instant.
const revealDay = computed(() => {
  if (!revealAt.value) return ''
  const d = new Date(revealAt.value)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
})
const setRevealDay = (day) => {
  // Midnight at the start of that day, where the owner is.
  saveWishlist({ giftRevealAt: day ? new Date(`${day}T00:00`).toISOString() : null })
}
const saveWishlist = async (updates) => {
  savingWishlist.value = true
  try {
    const { board: updated } = await useBoards().updateBoard(board.value.id, updates)
    wishlist.value = !!updated.wishlist
    revealAt.value = updated.giftRevealAt ?? null
    store.replaceBoard({ id: updated.id, wishlist: updated.wishlist, giftRevealAt: updated.giftRevealAt })
  } catch (error) {
    console.error('Error updating the wishlist:', error)
    store.showAlert({ message: errorMessage(error, t('wishlist.settings_error')), type: 'danger' })
  } finally {
    savingWishlist.value = false
  }
}

// ─── Page design ─────────────────────────────────────────────────────
// The look and the tags switch answer at once and step back if the save fails.
const saveDesign = async (updates) => {
  const before = { style: shareStyle.value, tags: showTags.value }
  if ('shareStyle' in updates) shareStyle.value = updates.shareStyle
  if ('shareShowTags' in updates) showTags.value = updates.shareShowTags
  try {
    const { board: updated } = await useBoards().updateBoard(board.value.id, updates)
    if ('shareTitle' in updates) savedTexts = { shareTitle: updated.shareTitle ?? '', shareDescription: updated.shareDescription ?? '' }
    store.replaceBoard({
      id: updated.id,
      shareStyle: updated.shareStyle,
      shareTitle: updated.shareTitle,
      shareDescription: updated.shareDescription,
      shareShowTags: updated.shareShowTags
    })
  } catch (error) {
    console.error('Error saving the page design:', error)
    shareStyle.value = before.style
    showTags.value = before.tags
    store.showAlert({ message: errorMessage(error, t('boards.share.design_error')), type: 'danger' })
  }
}
const saveTexts = () => {
  const texts = { shareTitle: pageTitle.value.trim(), shareDescription: pageDescription.value.trim() }
  if (!board.value?.id || !isOwner.value) return
  if (texts.shareTitle === savedTexts.shareTitle && texts.shareDescription === savedTexts.shareDescription) return
  saveDesign(texts)
}

/** Keep the sidebar's "shared" marker in step with what this dialog just changed. */
const syncShared = () => {
  store.replaceBoard({
    id: board.value.id,
    visibility: sharing.value.visibility,
    shared: sharing.value.visibility === 'link' || sharing.value.members.length > 0
  })
}

const invite = async () => {
  if (!validEmails.value.length || inviting.value) return
  inviting.value = true
  try {
    const { members, inviteLinks } = await useBoards().inviteToBoard(
      board.value.id,
      validEmails.value.map(email => ({ email, role: inviteRole.value }))
    )
    sharing.value.members = members
    unsentInvites.value = Array.isArray(inviteLinks) ? inviteLinks : []
    syncShared()
    store.showAlert({ message: t('boards.share.invited', validEmails.value.length) })
    // What was sent is cleared; a typo stays in the box for the user to fix.
    emails.value = emails.value.filter(e => !EMAIL.test(e.trim()))
  } catch (error) {
    console.error('Error inviting to board:', error)
    store.showAlert({ message: errorMessage(error, t('boards.share.invite_error')), type: 'danger' })
  } finally {
    inviting.value = false
  }
}

const copyInviteLink = async (link) => {
  try {
    await navigator.clipboard.writeText(link)
    store.showAlert({ message: t('boards.share.link_copied') })
  } catch (error) {
    console.error('Could not copy the invite link:', error)
  }
}

const changeRole = async (member, role) => {
  if (role === member.role) return
  busyMember.value = member.id
  try {
    await useBoards().updateBoardMember(board.value.id, member.id, role)
    member.role = role
  } catch (error) {
    console.error('Error changing member role:', error)
    store.showAlert({ message: errorMessage(error, t('boards.share.role_error')), type: 'danger' })
  } finally {
    busyMember.value = null
  }
}

const removeMember = async (member) => {
  busyMember.value = member.id
  try {
    await useBoards().removeBoardMember(board.value.id, member.id)
    sharing.value.members = sharing.value.members.filter(m => m.id !== member.id)
    syncShared()
  } catch (error) {
    console.error('Error removing member:', error)
    store.showAlert({ message: errorMessage(error, t('boards.share.remove_error')), type: 'danger' })
  } finally {
    busyMember.value = null
  }
}

const setVisibility = async (visibility) => {
  if (visibility === sharing.value.visibility) return
  savingAccess.value = true
  try {
    const response = await useBoards().updateBoardSharing(board.value.id, visibility)
    sharing.value.visibility = visibility
    sharing.value.shareUrl = response.shareUrl ?? null
    // A link switched on again after an old one was reset needs no reset.
    if (visibility === 'link' && response.shareUrl) sharing.value.needsRotate = false
    store.replaceBoard(response.board)
    syncShared()
  } catch (error) {
    console.error('Error updating board access:', error)
    store.showAlert({ message: errorMessage(error, t('boards.share.access_error')), type: 'danger' })
  } finally {
    savingAccess.value = false
  }
}

const copyLink = async () => {
  try {
    await navigator.clipboard.writeText(sharing.value.shareUrl)
    store.showAlert({ message: t('boards.share.link_copied') })
  } catch (error) {
    console.error('Error copying link:', error)
    store.showAlert({ message: t('boards.share.link_copy_error'), type: 'danger' })
  }
}

// Confirmed in place: an alert raised from here would sit under the modal's overlay.
const confirmingReset = ref(false)
const resetLink = async () => {
  // Creating the first re-showable link breaks nothing; resetting a working one does.
  if (sharing.value.shareUrl && !confirmingReset.value) {
    confirmingReset.value = true
    setTimeout(() => { confirmingReset.value = false }, 4000)
    return
  }
  confirmingReset.value = false
  rotating.value = true
  try {
    const { shareUrl } = await useBoards().rotateShareLink(board.value.id)
    sharing.value.shareUrl = shareUrl
    sharing.value.needsRotate = false
    store.showAlert({ message: t('boards.share.new_link') })
  } catch (error) {
    console.error('Error resetting link:', error)
    store.showAlert({ message: errorMessage(error, t('boards.share.reset_error')), type: 'danger' })
  } finally {
    rotating.value = false
  }
}

// The confirmation is an alert, which would sit under this modal's overlay:
// step aside for it, and come back if the answer was no.
const leave = async () => {
  showShareBoardModal.value = false
  if (!await store.leaveBoardAction(board.value)) showShareBoardModal.value = true
}
</script>

<style>
@reference "../assets/css/tailwind.css";

/* Grouped rows, as in Settings and the native sheets. Not scoped: BoardModal
   uses them too, and it imports this file. */
.sheet-label {
  @apply px-1 text-xs font-medium text-neutral-500 dark:text-neutral-400;
}

.sheet-footnote {
  @apply px-1 text-xs text-neutral-500 dark:text-neutral-400;
}

.sheet-card {
  @apply flex flex-col rounded-xl bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700/70;
}

.sheet-row {
  @apply relative flex flex-row items-center gap-3 px-4 py-3;
}

.sheet-row--stack {
  @apply flex-col items-stretch gap-1.5;
}

/* An inset hairline between rows */
.sheet-row + .sheet-row::before {
  content: '';
  position: absolute;
  top: 0;
  inset-inline: 1rem;
  height: 1px;
  background: var(--color-neutral-200);
}

.dark .sheet-row + .sheet-row::before {
  background: color-mix(in srgb, var(--color-neutral-700) 70%, transparent);
}

.sheet-tile {
  @apply flex items-center justify-center size-8 shrink-0 rounded-lg bg-neutral-100 text-neutral-500 dark:bg-neutral-700 dark:text-neutral-300 transition-colors;
}

.sheet-tile--on {
  background-color: var(--ui-primary);
  color: white;
}
</style>
