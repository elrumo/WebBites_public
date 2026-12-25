<template>
  <NodeViewWrapper
    as="span"
    class="wb-note-link wb-note-link--mention"
    :class="{ 'is-selected': selected, 'is-missing': board.missing }"
    contenteditable="false"
  >
    <a
      :href="boardLinkHref(node.attrs.id)"
      class="wb-note-link__body"
      :title="board.title"
      draggable="false"
      @mousedown="onMouseDown"
      @click="onClick"
    >
      <span class="wb-note-link__icon">
        <span v-if="board.emoji">{{ board.emoji }}</span>
        <UIcon v-else :name="board.icon" :style="board.color ? { color: board.color } : undefined" />
      </span>
      <span class="wb-note-link__title">{{ board.title }}</span>
    </a>
  </NodeViewWrapper>
</template>

<script setup>
  import { computed } from 'vue'
  import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'
  import { useReferences } from '~/composables/useReferences'
  import { boardLinkHref } from '~/utils/noteReferences'

  /** A board in a note: the same pill as a mentioned note (NoteLinkView has its look), under the board's name as it is now. */
  const props = defineProps(nodeViewProps)
  const { describe } = useReferences()

  const board = computed(() => describe({ kind: 'board', id: props.node.attrs.id, label: props.node.attrs.name }))

  const isPlain = (event) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey

  function onMouseDown(event) {
    if (isPlain(event)) event.preventDefault()
  }

  function onClick(event) {
    if (!isPlain(event)) return
    event.preventDefault()
    if (!board.value.missing) props.extension.options.onOpen({ kind: 'board', id: props.node.attrs.id })
  }
</script>
