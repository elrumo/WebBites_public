<template>
  <Transition name="os-banner">
    <aside v-if="show" class="os-banner" role="status">
      <UIcon name="i-tabler-brand-open-source" class="size-6 shrink-0 text-primary" />
      <div class="min-w-0">
        <p class="font-bold text-sm">{{ $t('open_source_banner.title') }}</p>
        <p class="text-sm opacity-70">{{ $t('open_source_banner.body') }}</p>
        <NuxtLink :to="`/blog/${POST}`" class="text-link text-sm font-semibold" @click="hide">
          {{ $t('open_source_banner.read_more') }}
        </NuxtLink>
      </div>
      <UButton
        icon="i-heroicons-x-mark"
        color="neutral"
        variant="ghost"
        size="xs"
        class="-mt-1 -mr-1"
        :aria-label="$t('open_source_banner.hide')"
        @click="hide"
      />
    </aside>
  </Transition>
</template>

<script setup>
// webbites.io's announcement that the code is open; a self-hosted install already knows.
const POST = 'webbites-is-now-open-source'
const KEY = 'open-source-banner-hidden'

const show = ref(false)
onMounted(() => {
  show.value = !useRuntimeConfig().public.selfHosted && !localStorage.getItem(KEY)
})
const hide = () => {
  show.value = false
  localStorage.setItem(KEY, '1')
}
</script>

<style scoped>
.os-banner {
  position: fixed;
  left: 1rem;
  bottom: 1rem;
  z-index: 40;
  display: flex;
  gap: 0.75rem;
  align-items: flex-start;
  max-width: min(22rem, calc(100vw - 2rem));
  padding: 0.875rem 1rem;
  border-radius: 1rem;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg);
  box-shadow: 0 10px 30px rgb(0 0 0 / 0.15);
}
.os-banner-enter-active,
.os-banner-leave-active { transition: opacity 0.25s ease, transform 0.25s ease; }
.os-banner-enter-from,
.os-banner-leave-to { opacity: 0; transform: translateY(12px); }
</style>
