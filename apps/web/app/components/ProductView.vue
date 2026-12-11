<template>
  <!-- A shop's product page, laid out the way shops do: the pictures on the
       left, what it is and costs on the right, the reviews under both.
       Container queries, not viewport ones: the pane narrows when the details
       panel opens, whatever the screen is. Below 48rem it is one column. -->
  <div class="product-view @container mx-auto w-full max-w-[1120px] px-5 pt-8 pb-24 @3xl:px-8">
    <div
      class="grid grid-cols-1 gap-8"
      :class="{ '@3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] @3xl:gap-10 @5xl:gap-14': product.images.length }"
    >
      <!-- Gallery. It stays in view while the facts beside it scroll. Product
           shots are cut out on white, so they sit on white in dark mode too.
           Nothing here may be `overflow: hidden`: that makes a scroll
           container, and a wheel over the picture then scrolls it instead of
           the pane. `overflow: clip` clips without one. -->
      <div
        v-if="product.images.length"
        class="mx-auto flex w-full max-w-[22rem] flex-col gap-2.5 @3xl:sticky @3xl:top-6 @3xl:max-w-none @3xl:self-start"
      >
        <button
          type="button"
          class="flex aspect-square w-full cursor-zoom-in items-center justify-center overflow-clip rounded-2xl bg-white p-6 ring-1 ring-black/5 dark:ring-white/10"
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
        <div v-if="product.images.length > 1" class="grid grid-cols-5 gap-2.5">
          <button
            v-for="(image, i) in shownThumbs"
            :key="image"
            type="button"
            class="relative aspect-square overflow-clip rounded-xl bg-white p-1 transition-shadow"
            :class="i === current ? 'ring-2 ring-primary-500' : 'ring-1 ring-black/5 hover:ring-black/25 dark:ring-white/10 dark:hover:ring-white/40'"
            :aria-label="`${i + 1} / ${product.images.length}`"
            :aria-pressed="i === current"
            @click="pick(i)"
          >
            <img :src="thumbnail(image)" alt="" referrerpolicy="no-referrer" loading="lazy" draggable="false" class="size-full object-contain">
            <span
              v-if="i === shownThumbs.length - 1 && hiddenCount"
              class="absolute inset-0 flex items-center justify-center bg-neutral-900/55 text-sm font-semibold text-white"
            >+{{ hiddenCount }}</span>
          </button>
        </div>
      </div>

      <div class="flex min-w-0 flex-col">
        <p v-if="product.brand" class="text-sm font-medium text-neutral-500 dark:text-neutral-400">{{ product.brand }}</p>
        <h2 class="mt-1 text-2xl leading-tight font-semibold text-balance text-neutral-900 @3xl:text-[1.75rem] dark:text-white">{{ product.name }}</h2>

        <a
          v-if="product.rating != null"
          href="#product-reviews"
          class="mt-2.5 flex w-fit items-center gap-1.5 rounded text-sm hover:underline"
          @click.prevent="scrollToReviews"
        >
          <span class="product-stars" :aria-label="$t('website_modal.product.stars', { rating: product.rating })">{{ stars(product.rating) }}</span>
          <span class="font-semibold tabular-nums">{{ product.rating.toFixed(1) }}</span>
          <span v-if="product.ratingCount" class="text-neutral-500 dark:text-neutral-400">{{ $t('website_modal.product.ratings', { count: compact(product.ratingCount) }) }}</span>
        </a>

        <!-- The price as it was on the day it was saved, not a live one. -->
        <div v-if="priceLabel || product.availability" class="mt-6">
          <p v-if="priceLabel" class="text-[2rem] leading-none font-semibold tracking-tight tabular-nums text-neutral-900 dark:text-white">{{ priceLabel }}</p>
          <p v-if="product.availability" class="mt-2.5 text-sm font-medium text-neutral-700 dark:text-neutral-200">{{ product.availability }}</p>
          <p v-if="priceLabel" class="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{{ $t('website_modal.product.price_when_saved') }}</p>
        </div>

        <div v-if="shopUrl" class="mt-6">
          <UButton
            :to="shopUrl"
            target="_blank"
            rel="noopener noreferrer"
            color="primary"
            size="lg"
            icon="i-heroicons-shopping-bag"
            :label="$t('website_modal.product.view_on', { shop: shopName })"
          />
        </div>

        <div v-if="hasFacts" class="mt-8 flex flex-col gap-8 border-t border-black/5 pt-8 dark:border-white/10">
          <section v-if="product.features.length">
            <h3 class="product-section-title">{{ $t('website_modal.product.about') }}</h3>
            <ul class="mt-3 flex flex-col gap-2.5">
              <li v-for="(feature, i) in visibleFeatures" :key="i" class="product-feature text-[15px] leading-relaxed text-neutral-800 dark:text-neutral-200">{{ feature }}</li>
            </ul>
            <button v-if="product.features.length > visibleFeatures.length" type="button" class="product-more" @click="allFeatures = true">
              {{ $t('website_modal.product.more') }}
            </button>
          </section>

          <section v-if="product.description">
            <h3 class="product-section-title">{{ $t('website_modal.product.description') }}</h3>
            <p class="mt-3 whitespace-pre-line text-[15px] leading-relaxed text-neutral-800 dark:text-neutral-200" :class="expanded ? '' : 'line-clamp-5'">{{ product.description }}</p>
            <button v-if="!expanded && product.description.length > 360" type="button" class="product-more" @click="expanded = true">
              {{ $t('website_modal.product.more') }}
            </button>
          </section>

          <!-- The spec sheet: label and value side by side, the way a shop's
               table reads. -->
          <section v-if="product.details.length">
            <h3 class="product-section-title">{{ $t('website_modal.product.details') }}</h3>
            <dl class="mt-2 divide-y divide-black/5 dark:divide-white/10">
              <div
                v-for="row in visibleDetails"
                :key="row.label"
                class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 py-2.5 text-sm"
              >
                <dt class="text-neutral-500 dark:text-neutral-400">{{ row.label }}</dt>
                <dd class="m-0 break-words text-neutral-900 dark:text-neutral-100">{{ row.value }}</dd>
              </div>
            </dl>
            <button v-if="product.details.length > visibleDetails.length" type="button" class="product-more" @click="allDetails = true">
              {{ $t('website_modal.product.more') }}
            </button>
          </section>
        </div>
      </div>
    </div>

    <section
      v-if="product.reviews.length"
      id="product-reviews"
      ref="reviewsSection"
      class="mt-12 scroll-mt-6 border-t border-black/5 pt-10 dark:border-white/10"
    >
      <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 class="text-lg font-semibold text-neutral-900 dark:text-white">{{ $t('website_modal.product.reviews') }}</h3>
        <p v-if="product.rating != null" class="flex items-center gap-1.5 text-sm">
          <span class="product-stars" aria-hidden="true">{{ stars(product.rating) }}</span>
          <span class="font-semibold tabular-nums">{{ product.rating.toFixed(1) }}</span>
          <span v-if="product.ratingCount" class="text-neutral-500 dark:text-neutral-400">{{ $t('website_modal.product.ratings', { count: compact(product.ratingCount) }) }}</span>
        </p>
      </div>
      <ul class="mt-5 gap-4 @3xl:columns-2 @6xl:columns-3">
        <li
          v-for="(review, i) in product.reviews"
          :key="i"
          class="mb-4 break-inside-avoid rounded-2xl bg-white p-5 ring-1 ring-black/5 dark:bg-neutral-900 dark:ring-white/10"
        >
          <span v-if="review.rating != null" class="product-stars text-sm" :aria-label="$t('website_modal.product.stars', { rating: review.rating })">{{ stars(review.rating) }}</span>
          <p v-if="review.title" class="mt-1 font-semibold leading-snug text-neutral-900 dark:text-white">{{ review.title }}</p>
          <p class="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-neutral-700 dark:text-neutral-300" :class="openReviews[i] ? '' : 'line-clamp-6'">{{ review.body }}</p>
          <button v-if="!openReviews[i] && review.body.length > 320" type="button" class="product-more" @click="openReviews[i] = true">
            {{ $t('website_modal.product.more') }}
          </button>
          <p v-if="review.author || review.date" class="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
            {{ [review.author, review.date].filter(Boolean).join(', ') }}
          </p>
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
import { productOf, productPriceLabel, productThumbnail } from '~/composables/useProductPage'

const { locale } = useI18n()
const { webToShow } = storeToRefs(useStore())

// The modal keeps one instance while you page between bites, so everything is
// derived from `webToShow` and the local state resets on a new bite.
const product = computed(() => productOf(webToShow.value) ?? { images: [], features: [], details: [], reviews: [] })

const current = ref(0)
const expanded = ref(false)
const allFeatures = ref(false)
const allDetails = ref(false)
const openReviews = reactive({})
const lightboxOpen = ref(false)
const lightboxIndex = ref(0)
const reviewsSection = ref(null)
watch(() => webToShow.value?.objectId, () => {
  current.value = 0
  expanded.value = false
  allFeatures.value = false
  allDetails.value = false
  for (const key of Object.keys(openReviews)) delete openReviews[key]
})

// Five thumbnails at most; the last says how many more there are and opens them.
const THUMBS = 5
const shownThumbs = computed(() => product.value.images.slice(0, THUMBS))
const hiddenCount = computed(() => Math.max(0, product.value.images.length - THUMBS))
const pick = (i) => {
  if (i === THUMBS - 1 && hiddenCount.value) enlarge(i)
  else current.value = i
}

const enlarge = (i) => { lightboxIndex.value = i; lightboxOpen.value = true }
const scrollToReviews = () => reviewsSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })

const visibleFeatures = computed(() => (allFeatures.value ? product.value.features : product.value.features.slice(0, 5)))
const visibleDetails = computed(() => (allDetails.value ? product.value.details : product.value.details.slice(0, 8)))
const hasFacts = computed(() => product.value.features.length || product.value.description || product.value.details.length)

const shopUrl = computed(() => (/^https?:\/\//i.test(webToShow.value?.url || '') ? webToShow.value.url : null))
const shopName = computed(() => {
  try { return new URL(shopUrl.value).hostname.replace(/^www\./, '') } catch { return '' }
})

const priceLabel = computed(() => productPriceLabel(product.value, locale.value))
const thumbnail = (url) => productThumbnail(url, 160)

const compact = (n) => new Intl.NumberFormat(locale.value, { notation: 'compact', maximumFractionDigits: 1 }).format(n)
const stars = (rating) => {
  const full = Math.round(Math.min(5, Math.max(0, rating)))
  return '★'.repeat(full) + '☆'.repeat(5 - full)
}
</script>

<style scoped>
/* Every class here carries the product- prefix: a bare name like .feature
   also matches the site's global rules of that name. */
.product-stars {
  color: #e8950f;
  letter-spacing: 0.05em;
}

.product-section-title {
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.4;
}

.product-more {
  display: block;
  margin-top: 0.375rem;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--ui-primary);
}
.product-more:hover {
  text-decoration: underline;
}

/* Amazon's bullets lead with a shouted phrase; a hanging bullet keeps the
   wrapped lines on one edge. */
.product-feature {
  position: relative;
  padding-left: 1rem;
}
.product-feature::before {
  content: '';
  position: absolute;
  left: 0.125rem;
  top: 0.68em;
  width: 0.3rem;
  height: 0.3rem;
  border-radius: 9999px;
  background: currentColor;
  opacity: 0.45;
}
</style>
