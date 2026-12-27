<template>
    <div class="view-options-panel">
        <h6 class="view-options-title">
            {{ $t('settings.viewing_options') }}
        </h6>

        <ClientOnly>
            <div class="pt-2 flex flex-col gap-2">
                <!-- View as -->
                <div class="toggle-wrapper">
                    <label>{{ $t('settings.view_as') }}</label>
                    <USelectMenu
                        class="min-w-40"
                        v-model="selectedDisplayMode"
                        :items="viewingOptions"
                        size="sm"
                        color="neutral"
                        :search-input="false"
                        :placeholder="$t('common.choose_something')"
                    />
                </div>

                <!-- Columns (grid only) -->
                <div v-if="userOptions.displayMode?.toLowerCase() === 'grid'" class="toggle-wrapper">
                    <label>{{ $t('settings.grid_columns') }}</label>
                    <USelectMenu
                        class="min-w-40"
                        v-model="selectedColumns"
                        :items="columnOptions"
                        size="sm"
                        color="neutral"
                        :search-input="false"
                    />
                </div>

                <!-- The open board's own card look (grid only), for everyone who opens it -->
                <div v-if="canPickLook" class="toggle-wrapper">
                    <label>{{ $t('settings.card_look') }}</label>
                    <USelectMenu
                        class="min-w-40"
                        v-model="selectedLook"
                        :items="lookOptions"
                        size="sm"
                        color="neutral"
                        :search-input="false"
                    />
                </div>

                <div class="toggle-wrapper">
                    <label>{{ $t('settings.group_by_date') }}</label>
                    <USelectMenu
                        class="min-w-40"
                        v-model="selectedDateGrouping"
                        :items="dateGroupingOptions"
                        size="sm"
                        color="neutral"
                        :search-input="false"
                    />
                </div>

                <div class="toggle-wrapper !mt-3">
                    <label>{{ $t('settings.show_summary_card') }}</label>
                    <USwitch v-model="userOptions.summaryCardOnHover" @update:model-value="saveUserOptions('Show sumary card on hover')" size="lg" />
                </div>

                <div class="toggle-wrapper">
                    <label>{{ $t('settings.preview_screenshots') }}</label>
                    <USwitch v-model="userOptions.screenshotAsThumbnail" @update:model-value="saveUserOptions('Preview page screenshots')" size="lg" />
                </div>

                <div class="toggle-wrapper">
                    <label>{{ $t('settings.preview_tags') }}</label>
                    <USwitch v-model="userOptions.previewTags" @update:model-value="saveUserOptions('Preview tags')" size="lg" />
                </div>

                <div class="toggle-wrapper">
                    <label>{{ $t('settings.show_description') }}</label>
                    <USwitch v-model="userOptions.showDescription" @update:model-value="saveUserOptions('Show description')" size="lg" />
                </div>
            </div>
        </ClientOnly>
    </div>
</template>

<script setup>
/**
 * The viewing options, as one panel.
 *
 * The desktop top bar opens it from its own button; on a phone the same panel
 * is a section of the "…" menu, which is the only place chrome lives there.
 * Two instances of it can be mounted at once — both write straight to the
 * store, so whichever one the user reaches is the same set of switches.
 */
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'
import { dateGroupings } from '~/utils/dateGroups'
import { cardLookName, cardLookPresets } from '~/utils/cardLook'

const store = useStore()

const { saveUserOptions } = store

const {
    userOptions,
    openBoard,
    viewingOptions
} = storeToRefs(store)

const selectedDisplayMode = computed({
    get: () => {
        const option = viewingOptions.value.find(opt =>
            opt.id.toLowerCase() === userOptions.value.displayMode.toLowerCase()
        )
        return option || {
            id: userOptions.value.displayMode.toLowerCase(),
            label: userOptions.value.displayMode
        }
    },
    set: (newValue) => {
        if (newValue && newValue.id) {
            userOptions.value.displayMode = newValue.id.toLowerCase()
            saveUserOptions('selectedDisplayMode')
        }
    }
})

const { t } = useI18n()

const columnOptions = computed(() => [
    { id: 'auto', label: t('settings.grid_columns_auto') },
    ...[2, 3, 4, 5, 6].map(n => ({ id: n, label: String(n) }))
])

// Accounts saved before this option existed have no value: that means auto.
const selectedColumns = computed({
    get: () => columnOptions.value.find(o => o.id === (userOptions.value.gridColumns ?? 'auto')) ?? columnOptions.value[0],
    set: (option) => {
        if (!option) return
        userOptions.value.gridColumns = option.id
        saveUserOptions('gridColumns')
    }
})

const canPickLook = computed(() =>
    Boolean(openBoard.value) && (openBoard.value.role ?? 'owner') === 'owner'
    && userOptions.value.displayMode?.toLowerCase() === 'grid'
)

// "Custom" is a look adjusted in one of the apps. It can be left from here, not made.
const lookOptions = computed(() => [
    { id: null, label: t('settings.card_look_options.same') },
    ...[...Object.keys(cardLookPresets), ...(cardLookName(openBoard.value?.cardLook) === 'custom' ? ['custom'] : [])]
        .map(id => ({ id, label: t(`settings.card_look_options.${id}`) }))
])

const selectedLook = computed({
    get: () => lookOptions.value.find(o => o.id === cardLookName(openBoard.value?.cardLook)),
    set: (option) => {
        if (option && option.id !== 'custom') store.setBoardLook(openBoard.value, cardLookPresets[option.id] ?? null)
    }
})

const dateGroupingOptions = computed(() =>
    dateGroupings.map(id => ({ id, label: t(`settings.group_by_date_options.${id}`) }))
)

const selectedDateGrouping = computed({
    get: () => dateGroupingOptions.value.find(o => o.id === userOptions.value.groupByDate) ?? dateGroupingOptions.value[0],
    set: (option) => {
        if (!option) return
        userOptions.value.groupByDate = option.id
        saveUserOptions('groupByDate')
    }
})

defineOptions({
    name: 'ViewOptionsPanel'
})
</script>

<style scoped>
@reference "../assets/css/tailwind.css";

.view-options-title{
    @apply mb-2 font-bold opacity-80;
}
</style>
