<!-- First-run setup: the account that just created a self-hosted install (and so became its
     administrator) lands here before the app, to decide who else may sign up. The same settings
     stay on the admin page (/admin, Settings tab) for later. English only, like the admin page. -->
<template>
  <div class="min-h-screen w-full bg-neutral-50 dark:bg-neutral-900 px-4 py-10 sm:py-16">
    <div v-if="isAdmin" class="mx-auto flex w-full max-w-3xl flex-col gap-8">
      <header class="flex flex-col gap-3">
        <img src="@/assets/images/WebBites-Icon-small.webp" alt="WebBites" class="h-12 w-12">
        <h1 class="text-2xl font-bold">Set up your WebBites server</h1>
        <p class="text-sm opacity-70">
          Your account is the administrator of this server. Choose who else can create an account, and
          optionally how it sends email. You can change all of this later from the admin page.
        </p>
      </header>

      <AdminSettings ref="settings" :only="['signups', 'branding', 'mail']" />

      <footer class="flex flex-wrap items-center justify-end gap-3 pb-8">
        <p v-if="error" class="mr-auto text-sm text-red-600">{{ error }}</p>
        <UButton color="neutral" variant="ghost" :disabled="saving" @click="goToApp">
          Skip for now
        </UButton>
        <UButton color="primary" size="lg" :loading="saving" @click="finish">
          Save and open WebBites
        </UButton>
      </footer>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'
import AdminSettings from '~/components/admin/Settings.vue'

definePageMeta({
  middleware: 'auth'
})

const store = useStore()
const { isAdmin } = storeToRefs(store)
const settings = ref(null)
const saving = ref(false)
const error = ref('')

const goToApp = () => navigateTo('/app', { replace: true })

async function finish() {
  saving.value = true
  error.value = ''
  try {
    if (await settings.value?.saveAll()) return goToApp()
    error.value = 'Some settings could not be saved. Check the messages above.'
  } finally {
    saving.value = false
  }
}

onMounted(async () => {
  // Anyone else has nothing to set up here; the API re-checks every request anyway.
  if (!(await store.checkIfAdmin())) goToApp()
})
</script>
