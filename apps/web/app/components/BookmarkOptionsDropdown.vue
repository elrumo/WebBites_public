<template>
    <UDropdownMenu :items="items" @update:open="onOpen">
        <UButton
            size="xs"
            variant="ghost"
            icon="i-tabler-dots"
            square
            class=""
        />
    </UDropdownMenu>
</template>

<script setup>
const props = defineProps({
    website: {
        type: Object,
        required: true
    }
})

// Shared with the card's right-click menu.
const { items, loadMemberships } = useBookmarkMenu(() => props.website)

const onOpen = (open) => {
    if (open) loadMemberships()
}
</script>
