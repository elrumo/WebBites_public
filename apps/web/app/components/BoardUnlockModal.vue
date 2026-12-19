<template>
  <UModal
    v-model:open="open"
    :title="$t('boards.unlock.title')"
    :description="$t('boards.unlock.description', { name: board?.name || '' })"
    :ui="{ content: 'sm:max-w-md' }"
  >
    <template #body>
      <form class="flex flex-col gap-3" @submit.prevent="submit">
        <!-- Face ID / Touch ID: the board's own way in, unless this device can't do it. -->
        <template v-if="board?.lockType === 'biometric' && !usePassword">
          <UButton
            type="submit"
            size="lg"
            block
            icon="i-tabler-face-id"
            :loading="checking"
            :label="$t('boards.unlock.biometric')"
          />
          <p v-if="error" class="text-sm text-red-500">{{ error }}</p>
          <button
            type="button"
            class="text-left text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-700 dark:hover:text-neutral-300"
            @click="usePassword = true"
          >
            {{ $t('boards.unlock.use_account_password') }}
          </button>
        </template>

        <!-- The board's password, or (as a way out of biometrics) the account's. -->
        <template v-else>
          <UInput
            v-model="password"
            type="password"
            :autocomplete="board?.lockType === 'password' ? 'off' : 'current-password'"
            :placeholder="board?.lockType === 'password' ? $t('boards.unlock.password_placeholder') : $t('bookmarks.hide.unlock_placeholder')"
            size="lg"
            :disabled="checking"
            autofocus
          />
          <p v-if="error" class="text-sm text-red-500">{{ error }}</p>
        </template>

        <div class="flex justify-end gap-2 pt-1">
          <UButton variant="ghost" color="neutral" :disabled="checking" @click="open = false">
            {{ $t('common.cancel') }}
          </UButton>
          <UButton
            v-if="board?.lockType === 'password' || usePassword"
            type="submit"
            :loading="checking"
            :disabled="!password"
          >
            {{ $t('boards.unlock.confirm') }}
          </UButton>
        </div>
      </form>
    </template>
  </UModal>
</template>

<script setup>
import { storeToRefs } from 'pinia'
import Parse from 'parse'
import { useStore } from '~/stores/myStore'

const { t } = useI18n()
const store = useStore()
const { showBoardUnlockModal, boardToUnlock: board } = storeToRefs(store)

const password = ref('')
const error = ref('')
const checking = ref(false)
const usePassword = ref(false)

// Closing the dialog any way at all answers "no" to whoever was waiting.
const open = computed({
  get: () => showBoardUnlockModal.value,
  set: (value) => { if (!value) store.finishBoardUnlock(false); else showBoardUnlockModal.value = true }
})

// Nothing typed here should outlive the dialog.
watch(showBoardUnlockModal, (isOpen) => {
  password.value = ''
  error.value = ''
  usePassword.value = false
})

const submit = async () => {
  if (checking.value || !board.value) return
  checking.value = true
  error.value = ''
  try {
    if (board.value.lockType === 'password') {
      const { unlockBoard } = useBoards()
      const { token, expiresAt } = await unlockBoard(board.value.id, password.value)
      store.markBoardUnlocked(board.value, token, expiresAt)
    } else if (usePassword.value) {
      // verifyPassword checks the password without minting a session, so the
      // one in use survives.
      const user = Parse.User.current()
      await Parse.User.verifyPassword(user.getUsername(), password.value)
      useBoardBiometrics().reset(user.id)
      store.markBoardUnlocked(board.value)
    } else {
      const user = Parse.User.current()
      const result = await useBoardBiometrics().verify(user.id, user.getUsername())
      if (result === 'unavailable') {
        error.value = t('boards.unlock.biometric_unavailable')
        usePassword.value = true
        return
      }
      if (result !== 'ok') {
        error.value = t('boards.unlock.biometric_failed')
        return
      }
      store.markBoardUnlocked(board.value)
    }
    store.finishBoardUnlock(true)
  } catch (err) {
    const status = err?.statusCode || err?.status
    error.value = status === 429 ? t('boards.unlock.too_many') : t('boards.unlock.wrong')
  } finally {
    checking.value = false
  }
}
</script>
