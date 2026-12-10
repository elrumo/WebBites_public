<template>
  <div class="product-view mx-auto w-full max-w-[1000px] px-4 py-8">
    <div class="grid grid-cols-1 gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <!-- Gallery: product shots are cut out on white, so they sit on white -->
      <div v-if="product.images.length" class="flex flex-col gap-3">
        <button
          type="button"
          class="flex aspect-square w-full items-center justify-center overflow-hidden rounded-2xl bg-white p-6"
          :aria-label="$t('website_modal.social.enlarge')"
          @click="enlarge(current)"
        >
          <img
            :src="product.images[current]"
            alt=""
            referrerpolicy="no-referrer"
            draggable="false"
            class="max-h-full max-w-full object-contain"
          >
        </button>
        <div v-if="product.images.length > 1" class="flex gap-2 overflow-x-auto pb-1">
          <button
            v-for="(image, i) in product.images"
            :key="image"
            type="button"
            class="size-16 shrink-0 overflow-hidden rounded-lg bg-white p-1 ring-2 transition"
            :class="i === current ? 'ring-primary-500' : 'ring-transparent hover:ring-neutral-300 dark:hover:ring-neutral-600'"
            :aria-label="`${i + 1} / ${product.images.length}`"
            :aria-pressed="i === current"
            @click="current = i"
          >
            <img :src="thumbnail(image)" alt="" referrerpolicy="no-referrer" loading="lazy" class="size-full object-contain">
          </button>
        </div>
      </div>

      <header class="flex flex-col gap-2">
        <p v-if="product.brand" class="text-sm font-semibold text-neutral-500 dark:text-neutral-400">{{ product.brand }}</p>
        <h2 class="text-2xl font-bold leading-tight">{{ product.name }}</h2>

        <a v-if="product.rating != null" href="#product-reviews" class="flex items-center gap-2 text-sm" @click.prevent="scrollToReviews">
          <span class="product-stars" :aria-label="$t('website_modal.product.stars', { rating: product.rating })">{{ stars(product.rating) }}</span>
          <span class="font-semibold">{{ product.rating.toFixed(1) }}</span>
          <span v-if="product.ratingCount" class="text-neutral-500 dark:text-neutral-400">{{ $t('website_modal.product.ratings', { count: compact(product.ratingCount) }) }}</span>
        </a>

        <p v-if="priceLabel" class="mt-2 text-3xl font-bold">{{ priceLabel }}</p>
        <p v-if="product.availability" class="text-sm text-neutral-600 dark:text-neutral-300">{{ product.availability }}</p>
        <p v-if="priceLabel" class="text-xs text-neutral-500 dark:text-neutral-400">{{ $t('website_modal.product.price_when_saved') }}</p>

        <div v-if="shopUrl" class="mt-3">
          <UButton
            :to="shopUrl"
            target="_blank"
            rel="noopener noreferrer"
            color="primary"
            icon="i-heroicons-shopping-bag"
            :label="$t('website_modal.product.view_on', { shop: shopName })"
          />
        </div>

        <section v-if="product.features.length" class="mt-5">
          <h3 class="text-lg font-bold">{{ $t('website_modal.product.about') }}</h3>
          <ul class="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-[15px] leading-snug">
            <li v-for="(feature, i) in visibleFeatures" :key="i">{{ feature }}</li>
          </ul>
          <button
            v-if="product.features.length > visibleFeatures.length"
            type="button"
            class="mt-1 text-sm font-semibold text-primary-600 hover:underline dark:text-primary-400"
            @click="allFeatures = true"
          >{{ $t('website_modal.product.more') }}</button>
        </section>
      </header>
    </div>

    <section v-if="product.description" class="mt-8">
      <h3 class="text-lg font-bold">{{ $t('website_modal.product.description') }}</h3>
      <p class="mt-2 whitespace-pre-line text-[15px] leading-relaxed" :class="expanded ? '' : 'line-clamp-6'">{{ product.description }}</p>
      <button
        v-if="!expanded && product.description.length > 400"
        type="button"
        class="mt-1 text-sm font-semibold text-primary-600 hover:underline dark:text-primary-400"
        @click="expanded = true"
      >{{ $t('website_modal.product.more') }}</button>
    </section>

    <section v-if="product.details.length" class="mt-8 rounded-2xl bg-white p-4 dark:bg-neutral-900">
      <h3 class="text-lg font-bold">{{ $t('website_modal.product.details') }}</h3>
      <dl class="mt-2 divide-y divide-black/5 dark:divide-white/10">
        <div v-for="row in product.details" :key="row.label" class="flex items-baseline justify-between gap-6 py-3 text-sm">
          <dt class="text-neutral-500 dark:text-neutral-400">{{ row.label }}</dt>
          <dd class="m-0 text-right">{{ row.value }}</dd>
        </div>
      </dl>
    </section>

    <section v-if="product.reviews.length" id="product-reviews" ref="reviewsSection" class="mt-8">
      <h3 class="text-lg font-bold">{{ $t('website_modal.product.reviews') }}</h3>
      <ul class="mt-3 flex flex-col gap-3">
        <li v-for="(review, i) in product.reviews" :key="i" class="rounded-2xl bg-white p-4 dark:bg-neutral-900">
          <div class="flex flex-wrap items-baseline gap-x-2">
            <span v-if="review.rating != null" class="product-stars text-sm" :aria-label="$t('website_modal.product.stars', { rating: review.rating })">{{ stars(review.rating) }}</span>
            <span v-if="review.title" class="font-semibold">{{ review.title }}</span>
          </div>
          <p v-if="review.author || review.date" class="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            {{ [review.author, review.date].filter(Boolean).join(' · ') }}
          </p>
          <p class="mt-2 whitespace-pre-line text-sm leading-relaxed" :class="openReviews[i] ? '' : 'line-clamp-5'">{{ review.body }}</p>
          <button
            v-if="!openReviews[i] && review.body.length > 320"
            type="button"
            class="mt-1 text-sm font-semibold text-primary-600 hover:underline dark:text-primary-400"
            @click="openReviews[i] = true"
          >{{ $t('website_modal.product.more') }}</button>
        </li>
      </ul>
    </section>

    <vue-easy-lightbox
      :visible="lightboxOpen"
      :imgs="product.images"
      :index="lightboxIndex"
      :move-disabled="false"
      @hide="lightboxOpen = false"
    />
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch } from 'vue'
import VueEasyLightbox from 'vue-easy-lightbox'
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'

const { locale } = useI18n()
const { webToShow } = storeToRefs(useStore())

// The modal keeps one instance while you page between bites, so everything is
// derived from `webToShow` and the local state resets on a new bite.
const product = computed(() => productOf(webToShow.value) ?? { images: [], features: [], details: [], reviews: [] })

const current = ref(0)
const expanded = ref(false)
const allFeatures = ref(false)
const openReviews = reactive({})
const lightboxOpen = ref(false)
const lightboxIndex = ref(0)
const reviewsSection = ref(null)
watch(() => webToShow.value?.objectId, () => {
  current.value = 0
  expanded.value = false
  allFeatures.value = false
  for (const key of Object.keys(openReviews)) delete openReviews[key]
})

const enlarge = (i) => { lightboxIndex.value = i; lightboxOpen.value = true }
const scrollToReviews = () => reviewsSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })

const visibleFeatures = computed(() => (allFeatures.value ? product.value.features : product.value.features.slice(0, 5)))

const shopUrl = computed(() => (/^https?:\/\//i.test(webToShow.value?.url || '') ? webToShow.value.url : null))
const shopName = computed(() => {
  try { return new URL(shopUrl.value).hostname.replace(/^www\./, '') } catch { return '' }
})

// An ISO code is formatted in the reader's locale; a bare symbol ("€") is
// shown the way the shop printed it.
const priceLabel = computed(() => {
  const { price, currency, priceText } = product.value
  if (price != null && /^[A-Z]{3}$/.test(currency || '')) {
    try { return new Intl.NumberFormat(locale.value, { style: 'currency', currency }).format(price) } catch { /* unknown code */ }
  }
  return priceText || null
})

// Amazon resizes on the URL: `…/I/<id>._AC_SL1500_.jpg` → `._AC_US128_.jpg`.
const thumbnail = (url) => (/\.media-amazon\.com\//.test(url) ? url.replace(/\._[A-Z0-9,_]+_\.(jpe?g|png|webp)$/i, '._AC_US128_.$1') : url)

const compact = (n) => new Intl.NumberFormat(locale.value, { notation: 'compact', maximumFractionDigits: 1 }).format(n)
const stars = (rating) => {
  const full = Math.round(Math.min(5, Math.max(0, rating)))
  return '★'.repeat(full) + '☆'.repeat(5 - full)
}
</script>

<style scoped>
.product-stars {
  color: #f5a623;
  letter-spacing: 0.05em;
}
</style>
