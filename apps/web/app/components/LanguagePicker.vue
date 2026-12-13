<template>
  <!-- For pages people reach by a link, signed out: the page opens in their
       browser's language, and this changes it (kept in the same cookie). -->
  <USelect
    :model-value="locale"
    :items="items"
    :aria-label="$t('settings.language')"
    icon="i-tabler-language"
    color="neutral"
    variant="ghost"
    size="sm"
    class="w-fit"
    @update:model-value="setLocale"
  />
</template>

<script setup>
const { locale, locales, setLocale } = useI18n()
const items = computed(() => locales.value.map(({ code, label }) => ({ label, value: code })))
</script>
