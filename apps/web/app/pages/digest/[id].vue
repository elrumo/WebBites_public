<template>
  <div>
    <div v-if="loading" class="max-w-2xl mx-auto px-5 py-16 flex flex-col gap-4">
      <USkeleton class="h-10 w-3/4" />
      <USkeleton class="h-5 w-1/2" />
      <USkeleton class="h-40 w-full" />
    </div>

    <div v-else-if="failed" class="max-w-md mx-auto px-5 py-24 text-center">
      <p class="text-lg font-semibold">{{ $t('digest.not_found') }}</p>
      <UButton class="mt-5" color="neutral" variant="soft" to="/digest" :label="$t('digest.back')" />
    </div>

    <DigestViewer v-else-if="payload" v-model="style" :payload="payload">
      <template #actions>
        <div class="flex items-center gap-1">
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-heroicons-envelope"
            :aria-label="$t('digest.email_me')"
            :loading="emailing"
            @click="sendEmail"
          />
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-heroicons-trash"
            :aria-label="$t('digest.delete')"
            @click="remove"
          />
        </div>
      </template>
    </DigestViewer>
  </div>
</template>

<script setup lang="ts">
import { useStore } from '~/stores/myStore'
import type { DigestPayload } from '~/composables/useDigest'

definePageMeta({ middleware: 'auth' })

const route = useRoute()
const { t } = useI18n()
const store = useStore()
const { fetchDigest, deleteDigest, emailMe, fetchSettings } = useDigest()

const payload = ref<DigestPayload | null>(null)
const loading = ref(true)
const failed = ref(false)
const emailing = ref(false)
const { style, hasPreference } = useDigestStyle()

useHead(() => ({ title: payload.value?.title || t('digest.title') }))

onMounted(async () => {
  try {
    const [{ digest }, settings] = await Promise.all([
      fetchDigest(String(route.params.id)),
      fetchSettings().catch(() => null),
    ])
    payload.value = digest.payload
    // The saved default only applies when the URL and the last pick said nothing.
    if (settings && !hasPreference) style.value = settings.settings.style
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
})

async function sendEmail() {
  emailing.value = true
  try {
    const { sent } = await emailMe({ kind: 'digest', id: String(route.params.id) })
    store.showAlert({ message: t(sent ? 'digest.emailed' : 'digest.email_failed'), type: sent ? 'success' : 'danger' })
  } catch {
    store.showAlert({ message: t('digest.email_failed'), type: 'danger' })
  } finally {
    emailing.value = false
  }
}

async function remove() {
  try {
    await deleteDigest(String(route.params.id))
    await navigateTo('/digest')
  } catch {
    store.showAlert({ message: t('digest.delete_failed'), type: 'danger' })
  }
}
</script>
