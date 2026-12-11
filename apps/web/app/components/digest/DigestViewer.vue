<template>
  <div class="digest-viewer min-h-full bg-white dark:bg-neutral-950" :class="{ 'digest-viewer--paper': modelValue === 'classic' }">
    <!-- A plain row of buttons, not UTabs: it has to stay out of the way of the design. -->
    <div class="sticky top-0 z-30 flex items-center justify-between gap-3 px-3 sm:px-5 py-2.5 backdrop-blur bg-white/80 dark:bg-neutral-950/80 border-b border-neutral-200/70 dark:border-neutral-800/70">
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        icon="i-heroicons-arrow-left"
        :label="$t('digest.back')"
        @click="$emit('back')"
      />
      <div role="radiogroup" :aria-label="$t('digest.design')" class="flex items-center gap-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 p-0.5">
        <button
          v-for="s in DIGEST_STYLES"
          :key="s"
          type="button"
          role="radio"
          :aria-checked="modelValue === s"
          class="rounded-full px-3 py-1 text-xs sm:text-sm font-medium transition-colors"
          :class="modelValue === s
            ? 'bg-white dark:bg-neutral-600 shadow-sm text-neutral-900 dark:text-white'
            : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'"
          @click="$emit('update:modelValue', s)"
        >
          {{ $t(`digest.styles.${s}`) }}
        </button>
      </div>
      <slot name="actions"><span class="w-16" /></slot>
    </div>

    <DigestClassic v-if="modelValue === 'classic'" :payload="payload" class="bg-[#fbfaf7] dark:bg-neutral-950" />
    <DigestMagazine v-else-if="modelValue === 'magazine'" :payload="payload" />
    <DigestStories v-else-if="modelValue === 'stories'" :key="payload.title" :payload="payload" />
    <DigestBento v-else :payload="payload" class="bg-neutral-50 dark:bg-neutral-950" />
  </div>
</template>

<script setup lang="ts">
import type { DigestPayload, DigestStyle } from '~/composables/useDigest'
import { DIGEST_STYLES } from '~/composables/useDigest'

defineProps<{ payload: DigestPayload; modelValue: DigestStyle }>()
defineEmits<{ 'update:modelValue': [DigestStyle]; back: [] }>()
</script>
