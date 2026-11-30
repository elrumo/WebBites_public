<template>
  <div>
    <!-- One column per week, Sunday on top, the way GitHub draws it. -->
    <div
      class="grid grid-rows-7 grid-flow-col gap-[3px]"
      :style="{ gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` }"
      role="img"
      :aria-label="$t('insights.heatmap')"
    >
      <div v-for="n in lead" :key="`pad-${n}`" />
      <div
        v-for="day in days"
        :key="day.date"
        class="aspect-square rounded-[3px]"
        :class="day.count ? '' : 'bg-neutral-200/70 dark:bg-neutral-800'"
        :style="day.count ? { background: `color-mix(in oklab, var(--ui-primary, #6d5ff5) ${level(day.count)}%, transparent)` } : undefined"
        :title="`${day.date}: ${day.count}`"
      />
    </div>
    <div class="mt-2 flex items-center justify-end gap-1.5 text-[11px] text-neutral-500">
      <span>{{ $t('insights.less') }}</span>
      <span class="w-2.5 h-2.5 rounded-[2px] bg-neutral-200/70 dark:bg-neutral-800" />
      <span v-for="p in [25, 50, 75, 100]" :key="p" class="w-2.5 h-2.5 rounded-[2px]" :style="{ background: `color-mix(in oklab, var(--ui-primary, #6d5ff5) ${p}%, transparent)` }" />
      <span>{{ $t('insights.more') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
const props = defineProps<{ days: Array<{ date: string; count: number }> }>()

const max = computed(() => Math.max(1, ...props.days.map((d) => d.count)))
/** Empty cells before the first day, so each column starts on a Sunday. */
const lead = computed(() => (props.days.length ? new Date(`${props.days[0].date}T00:00:00Z`).getUTCDay() : 0))
const weeks = computed(() => Math.ceil((props.days.length + lead.value) / 7))
const level = (count: number) => 25 + Math.round((count / max.value) * 75)
</script>
