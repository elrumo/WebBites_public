<template>
  <!-- One choice out of a few, all of them visible: real radio buttons, so the arrow keys work. -->
  <fieldset class="min-w-0">
    <legend class="mb-2" :class="legendClass">{{ legend }}</legend>
    <div class="flex flex-wrap gap-1.5">
      <label
        v-for="option in options"
        :key="String(option.value)"
        class="radio-pill"
        :class="{ 'radio-pill--on': option.value === modelValue }"
      >
        <input
          type="radio"
          class="sr-only"
          :name="name"
          :checked="option.value === modelValue"
          @change="emit('update:modelValue', option.value)"
        >
        <UIcon v-if="option.icon" :name="option.icon" class="size-4 shrink-0" />
        {{ option.label }}
      </label>
    </div>
  </fieldset>
</template>

<script setup>
defineProps({
  modelValue: { type: [String, null], default: null },
  /** `{ value, label, icon? }` */
  options: { type: Array, required: true },
  legend: { type: String, required: true },
  legendClass: { type: String, default: 'text-xs font-medium uppercase tracking-wide opacity-50' }
})
const emit = defineEmits(['update:modelValue'])

const name = useId()
</script>

<style scoped>
@reference "../assets/css/tailwind.css";

.radio-pill{
  @apply
    relative inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 py-1
    text-sm font-medium leading-none
    bg-neutral-100 text-neutral-700 hover:bg-neutral-200
    dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700
    transition-colors
    has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary
  ;
}

.radio-pill--on{
  @apply bg-primary text-white hover:bg-primary dark:bg-primary dark:text-white dark:hover:bg-primary;
}

@media (pointer: coarse){
  .radio-pill{ @apply min-h-11 px-4; }
}
</style>
