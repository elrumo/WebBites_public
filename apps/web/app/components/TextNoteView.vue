<template>
  <div class="textEditor-wrapper" @click="setFocusEditor">
    <LazyTiptap
      class="w-full h-full"
      :outlineWhenFocused="false"
      v-model="webToShow.textNote"
      @update:modelValue="noteEdited"
    />
  </div>
</template>

<script setup>
import { onBeforeUnmount, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'

const store = useStore()

const {
    saveUpdatedSite,
} = store

const {
  webToShow,
} = storeToRefs(store)

const props = defineProps({
  widePage: Boolean,
})

/**
 * Autosave, half a second after the last keystroke.
 *
 * The pending save carries the id of the note it was typed into. It used to
 * read `webToShow.objectId` when the timer fired — so typing in one note and
 * moving to another within half a second (a linked note, the arrows) saved
 * the first note's text over the second. Moving to another note now also
 * flushes the pending save at once, instead of dropping it.
 */
let pending = null // { id, html }
let timer = 0

function noteEdited(html) {
  const id = webToShow.value?.objectId
  if (!id) return
  pending = { id, html }
  clearTimeout(timer)
  timer = setTimeout(flush, 500)
}

function flush() {
  clearTimeout(timer)
  if (!pending) return
  const { id, html } = pending
  pending = null
  saveUpdatedSite(id, 'textNote', html)
}

watch(() => webToShow.value?.objectId, (next, previous) => {
  if (previous && next !== previous) flush()
})

onBeforeUnmount(flush)

function setFocusEditor() {
  // document.querySelector('.tiptap-editor').focus()
}
</script>
