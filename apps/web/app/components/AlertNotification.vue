<template>
    <!-- Out of #__nuxt, which is its own stacking context (isolation: isolate): from inside it
         no z-index can rise above a modal, which Nuxt UI portals to <body>. -->
    <Teleport to="body">
    <Transition name="slide-down">
        <div
            v-if="alert.show"
            class="fixed z-[99999] pointer-events-auto w-max max-w-[min(22rem,calc(100vw-2rem))]"
            :class="alertPosition"
        >
            <div
                class="alert-card"
                :class="[tone, typeof alert.onClickFunction == 'function' ? 'cursor-pointer' : '']"
                :role="isError ? 'alert' : 'status'"
                @click="handleClick"
            >
                <div class="alert-card__body">
                    <p
                        class="alert-card__message"
                        v-html="markedText(alert.message)"
                    />

                    <div
                        v-if="alert.description"
                        class="alert-card__description"
                        v-html="safeHtml(alert.description)"
                    />

                    <!-- A confirm alert blocks whoever is awaiting `confirmAlert`,
                         so both buttons must settle the promise. -->
                    <div v-if="alert.confirm" class="flex gap-2 mt-2">
                        <UButton size="xs" color="primary" @click.stop="answer(true)">
                            {{ alert.confirm.confirmLabel || $t('common.save') }}
                        </UButton>
                        <UButton size="xs" color="neutral" variant="ghost" @click.stop="answer(false)">
                            {{ alert.confirm.cancelLabel || $t('common.cancel') }}
                        </UButton>
                    </div>
                </div>

                <UButton
                    v-if="alert.showCloseButton"
                    icon="i-tabler-x"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    class="alert-card__close"
                    :aria-label="$t('common.close')"
                    @click.stop="answer(false)"
                />
            </div>
        </div>
    </Transition>
    </Teleport>
</template>

<script setup>
    import { useStore } from '~/stores/myStore'

    const store = useStore()
    const { markedText } = store

    const alert = computed(() => store.alert)

    // `danger` is the older spelling of `error` and is still used by many callers.
    const isError = computed(() => ['error', 'danger'].includes(alert.value.type))

    // The type shows as a thin accent along the card's left edge, nothing more.
    const tone = computed(() => {
        if (alert.value.loader) return ''

        switch (alert.value.type) {
            case 'success': return 'alert-card--success'
            case 'error':
            case 'danger': return 'alert-card--error'
            case 'warning': return 'alert-card--warning'
            default: return ''
        }
    })

    const alertPosition = computed(() => {
        switch (alert.value?.position) {
            case 'top-right':
                return 'top-12 right-1/2 md:right-4 translate-x-1/2 md:translate-x-0'
            case 'top-center':
                return 'top-12 left-1/2 -translate-x-1/2'
            default:
                return 'top-12 left-1/2 -translate-x-1/2'
        }
    })

    watch(() => alert.value, (val) => {
        if (val.show && !val.permanent) {
            setTimeout(() => {
                alert.value.type = 'success'
                alert.value.show = false
                alert.value.onClickFunction = null
            }, val.timeOnScreen)
        }
    }, { deep: true })

    const handleClick = () => {
        if (typeof alert.value.onClickFunction === 'function') {
            alert.value.onClickFunction()
        }
    }

    /** Closes the alert, settling a pending `confirmAlert` with the answer. */
    const answer = (confirmed) => {
        const pending = alert.value.confirm
        alert.value.confirm = null
        alert.value.show = false
        pending?.resolve?.(confirmed)
    }

</script>

<style scoped>
@reference "../assets/css/tailwind.css";

/* A compact translucent pill: the page shows through, blurred, under a
   hairline edge. No icon; the type is a thin accent on the left edge. */
.alert-card {
    @apply relative flex items-center gap-2 overflow-hidden py-1.5 pl-3 pr-1.5
           rounded-xl border border-white/60 dark:border-white/10
           bg-white/75 dark:bg-neutral-800/70
           backdrop-blur-3xl backdrop-saturate-[1.8]
           shadow-md shadow-black/10 dark:shadow-black/40;
}

.alert-card::before {
    content: '';
    @apply absolute inset-y-0 left-0 w-[3px] bg-transparent;
}

.alert-card--error::before {
    @apply bg-red-500;
}

.alert-card--warning::before {
    @apply bg-amber-500;
}

/* The accent lives in Nuxt UI's theme layer, which `@reference` does not
   load, so it is reached through the variable (see TiptapSlashMenu). */
.alert-card--success::before {
    background-color: var(--color-primary-500);
}

.alert-card__body {
    @apply flex min-w-0 flex-1 flex-col py-0.5;
}

.alert-card__message {
    @apply m-0 text-[13px] font-medium leading-[18px] text-neutral-900 dark:text-neutral-100 break-words;
}

.alert-card__description {
    @apply mt-0.5 text-xs leading-4 text-neutral-600 dark:text-neutral-300;
}

.alert-card__close {
    @apply shrink-0 rounded-full text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-100;
}
</style>
