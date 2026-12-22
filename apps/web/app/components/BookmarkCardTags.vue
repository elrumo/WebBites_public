<template>
  <div v-if="tags?.length" class="tags-wrapper-card pointer-events-none">
    <UBadge
      v-for="(tag, index) in tags.slice(0, 3)"
      :key="index"
      class="rounded-md shadow-sm"
      size="xs"
      variant="blur"
    >
      {{ tag ? index < 2 ? tag.replace(/_/g, ' ') : '+' + (tags.length - 2) : '' }}
    </UBadge>
  </div>
</template>

<script setup>
defineProps({ tags: Array })
</script>
