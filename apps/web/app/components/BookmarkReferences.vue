<template>
  <hr v-if="lists.length" class="details-divider">
  <section v-if="lists.length" class="details-section">
    <template v-for="list in lists" :key="list.name">
      <div class="flex items-center justify-between">
        <h6 class="details-section-title">
          <UIcon :name="list.icon" class="details-section-icon" />
          {{ $t(`references.${list.name}`) }}
          <span class="tabular-nums">{{ list.items.length }}</span>
        </h6>
        <UButton
          v-if="list.isFirst"
          color="neutral" variant="ghost" size="xs" icon="i-lucide-waypoints" class="-my-1 opacity-70 hover:opacity-100"
          @click="store.openGraph({ kind: 'note', id: bookmark.objectId })"
        >
          {{ $t('references.graph.title') }}
        </UButton>
      </div>

      <ul class="references-list">
        <li v-for="item in list.shown" :key="item.key">
          <button type="button" class="references-row" :disabled="item.missing" @click="open(item.reference)">
            <span class="references-row__icon">
              <span v-if="item.emoji">{{ item.emoji }}</span>
              <UIcon v-else :name="item.icon" :style="item.color ? { color: item.color } : undefined" />
            </span>
            <span class="references-row__text">
              <span class="truncate">{{ item.title }}</span>
              <span v-if="item.subtitle" class="references-row__subtitle">{{ item.subtitle }}</span>
            </span>
          </button>
        </li>
      </ul>
      <UButton
        v-if="list.items.length > list.shown.length"
        color="neutral" variant="ghost" size="xs" class="self-start opacity-70 hover:opacity-100"
        @click="expanded = { ...expanded, [list.name]: true }"
      >
        {{ $t('common.show_more') }}
      </UButton>
    </template>
  </section>
</template>

<script setup>
  import { computed, ref, watch } from 'vue'
  import { useStore } from '~/stores/myStore'
  import { useReferences } from '~/composables/useReferences'
  import { referenceKey } from '~/utils/noteReferences'

  /** In the details of a bookmark: what its notes refer to, and which bookmarks refer to it. */
  const props = defineProps({ bookmark: { type: Object, required: true } })

  const SHOWN = 8

  const store = useStore()
  const { describe, open, referencesFrom, referencesTo } = useReferences()

  const expanded = ref({})
  watch(() => props.bookmark.objectId, () => { expanded.value = {} })

  const KINDS = ['note', 'board', 'tag']
  const outgoing = computed(() => referencesFrom(props.bookmark).sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)))
  const incoming = computed(() => referencesTo(props.bookmark.objectId).map((row) => ({ kind: 'note', id: row.objectId })))

  const draw = (reference) => ({ key: referenceKey(reference), reference, ...describe(reference) })

  const lists = computed(() => [
    { name: 'references', icon: 'i-lucide-link-2', items: outgoing.value },
    { name: 'linked_from', icon: 'i-lucide-corner-down-left', items: incoming.value },
  ].filter(({ items }) => items.length).map((list, index) => ({
    ...list,
    isFirst: index === 0,
    shown: (expanded.value[list.name] ? list.items : list.items.slice(0, SHOWN)).map(draw),
  })))
</script>
