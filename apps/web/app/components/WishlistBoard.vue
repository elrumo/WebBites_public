<template>
  <div ref="root" class="wishlist min-h-screen bg-default text-default">
    <div class="mx-auto flex max-w-[1728px] flex-col gap-10 px-6 pb-36 pt-12 xl:flex-row xl:items-start xl:justify-between xl:gap-12 xl:px-12 xl:pt-16">
      <!-- Who and what: Bento's profile column -->
      <aside class="flex flex-col items-start gap-6 xl:sticky xl:top-16 xl:max-w-[440px] xl:flex-1">
        <div
          class="flex size-[120px] items-center justify-center rounded-full text-6xl xl:size-[184px] xl:text-8xl"
          :style="{ background: `color-mix(in srgb, ${accent} 22%, transparent)` }"
          aria-hidden="true"
        >
          <span v-if="board.icon">{{ board.icon }}</span>
          <UIcon v-else :name="gifts ? 'i-tabler-gift' : 'i-tabler-bookmarks'" class="size-14 xl:size-20" :style="{ color: accent }" />
        </div>

        <div class="flex flex-col gap-3">
          <h1 class="break-words text-[32px] font-bold leading-[1.1] tracking-[-0.03em] text-highlighted xl:text-[44px]">
            {{ board.name }}
          </h1>
          <p v-if="board.description" class="max-w-prose text-lg leading-snug text-muted xl:text-xl">{{ board.description }}</p>
          <p class="text-sm text-muted">
            {{ gifts ? $t('wishlist.by', { name: ownerName }) : $t('boards.public.shared_by', { name: ownerName }) }}
            · {{ gifts ? $t('wishlist.item_count', total) : $t('boards.public.bookmark_count', total) }}
          </p>
          <p v-if="gifts && !isOwner && mounted" class="flex items-center gap-1.5 text-sm text-muted">
            <UIcon name="i-tabler-lock" class="size-4 shrink-0" />
            {{ revealDate ? $t('wishlist.reveal_on', { name: ownerName, date: revealDate }) : $t('wishlist.reveal_never', { name: ownerName }) }}
          </p>
        </div>

        <!-- Before reveal day the owner gets no switch at all: there is nothing to show them. -->
        <div v-if="giftsHidden" class="flex max-w-sm items-start gap-3 rounded-2xl bg-elevated p-4 text-sm">
          <UIcon name="i-tabler-eye-off" class="mt-0.5 size-5 shrink-0 text-muted" />
          <p>{{ revealDate ? $t('wishlist.owner_hidden', { date: revealDate }) : $t('wishlist.owner_hidden_no_date') }}</p>
        </div>
        <template v-else-if="gifts">
          <div class="rounded-full bg-default py-2.5 pl-4 pr-5 shadow-sm ring-1 ring-black/10 dark:ring-white/15">
            <USwitch v-model="showGifted" :label="$t('wishlist.show_gifted')" :ui="{ label: 'font-medium cursor-pointer' }" />
          </div>
          <p v-if="isOwner" class="max-w-sm text-sm text-muted">{{ $t('wishlist.owner_revealed') }}</p>
        </template>
      </aside>

      <!-- The wishes: Bento's grid -->
      <main class="bento-wrap w-full xl:w-[820px] xl:shrink-0">
        <p v-if="!items.length" class="py-16 text-muted">{{ gifts ? $t('wishlist.empty') : $t('boards.public.empty') }}</p>

        <div class="bento mx-auto xl:mx-0">
          <article
            v-for="(item, index) in items"
            :key="item.website.id"
            :class="[`tile-${sizeOf(index)}`, sizeOf(index) === 'wide' ? 'flex-row gap-4' : 'flex-col gap-3']"
            class="relative isolate flex overflow-hidden rounded-[28px] bg-default p-4 xl:p-5 shadow-[0_2px_4px_rgba(0,0,0,0.04)] ring-1 ring-black/[0.08] transition-shadow hover:shadow-[0_10px_30px_rgba(0,0,0,0.08)] dark:ring-white/10"
          >
            <div class="flex min-w-0 flex-col gap-2" :class="sizeOf(index) === 'wide' && 'w-1/2 shrink-0'">
              <a
                v-if="hrefOf(item)"
                :href="hrefOf(item)"
                target="_blank"
                rel="noopener noreferrer nofollow ugc"
                class="font-medium leading-snug text-highlighted after:absolute after:inset-0 after:z-[1] after:rounded-[28px] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-primary"
                :class="sizeOf(index) === 'lg' ? 'line-clamp-2 text-lg' : 'line-clamp-3 text-sm'"
              >{{ titleOf(item) }}</a>
              <span v-else class="line-clamp-3 text-sm font-medium text-highlighted">{{ titleOf(item) }}</span>
              <span class="flex min-w-0 items-center gap-1.5 text-xs text-muted">
                <span
                  v-if="productOf(item)?.rating != null"
                  class="flex shrink-0 items-center gap-0.5 font-semibold tabular-nums text-default"
                  :aria-label="$t('website_modal.product.stars', { rating: productOf(item).rating })"
                ><span aria-hidden="true" class="text-amber-500">★</span><span aria-hidden="true">{{ productOf(item).rating.toFixed(1) }}</span><span v-if="productOf(item).ratingCount" aria-hidden="true" class="ms-0.5 font-normal text-muted">({{ ratingCountOf(item) }})</span></span>
                <span class="truncate">{{ domainOf(item) }}</span>
              </span>
            </div>

            <div class="relative min-h-0 flex-1 overflow-hidden rounded-[16px] ring-1 ring-black/[0.06] dark:ring-white/10" :class="productOf(item) ? 'bg-white' : 'bg-elevated'">
              <img
                v-if="imageOf(item)"
                :src="imageOf(item)"
                alt=""
                data-fallback="image"
                :data-id="item.website.id"
                class="size-full transition"
                :class="[productOf(item) ? 'object-contain p-3 xl:p-4' : 'object-cover', stateOf(item) === 'gifted' && 'opacity-40 grayscale']"
                loading="lazy"
                referrerpolicy="no-referrer"
                @error="brokenImages.add(item.website.id)"
              />
              <div
                v-else
                class="flex size-full items-center justify-center"
                :style="{ background: `color-mix(in srgb, ${accent} 14%, transparent)` }"
              >
                <UIcon :name="gifts ? 'i-tabler-gift' : 'i-tabler-photo'" class="size-10 opacity-60" :style="{ color: accent }" />
              </div>

              <!-- A product's price on the day it was saved, stuck on its picture. -->
              <span v-if="priceOf(item)" class="pill absolute left-2 top-2 z-10 bg-white text-sm tabular-nums text-neutral-900 xl:left-3 xl:top-3">{{ priceOf(item) }}</span>

              <div class="absolute inset-x-2 bottom-2 z-10 flex items-end gap-1.5 xl:inset-x-3 xl:bottom-3">
                <div v-if="gifts" class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                <template v-if="stateOf(item) === 'mine'">
                  <span class="pill bg-emerald-600 text-white">
                    <UIcon name="i-tabler-check" class="size-3.5 shrink-0" /><span class="truncate">{{ $t('wishlist.yours') }}</span>
                  </span>
                  <button type="button" class="pill bg-white/95 text-neutral-900 hover:bg-white" :disabled="busy === item.website.id" @click="unclaim(item)">
                    {{ $t('wishlist.undo') }}
                  </button>
                </template>
                <span v-else-if="stateOf(item) === 'gifted'" class="pill bg-neutral-900/85 text-white">
                  <UIcon name="i-tabler-gift-off" class="size-3.5 shrink-0" />
                  <span class="truncate">{{ item.gift?.name ? $t('wishlist.gifted_by', { name: item.gift.name }) : $t('wishlist.gifted') }}</span>
                </span>
                <button
                  v-else-if="!isOwner"
                  type="button"
                  class="pill bg-white/95 text-neutral-900 hover:bg-white"
                  :disabled="busy === item.website.id"
                  @click="openClaim(item)"
                >
                  <UIcon name="i-tabler-gift" class="size-3.5 shrink-0" /><span class="truncate">{{ $t('wishlist.get_this') }}</span>
                </button>
                </div>
                <!-- Which shop it is from, small, in the corner: as on a product card. -->
                <span v-if="logoOf(item)" class="ms-auto grid size-6 shrink-0 place-items-center rounded-full bg-white shadow-sm shadow-black/10 ring-1 ring-black/5" aria-hidden="true">
                  <img :src="logoOf(item)" alt="" data-fallback="logo" :data-id="item.website.id" class="size-4 rounded-[3px] object-contain" loading="lazy" referrerpolicy="no-referrer" @error="brokenLogos.add(item.website.id)" />
                </span>
              </div>
            </div>
          </article>
        </div>

        <div v-if="canLoadMore" class="mt-10 flex justify-center xl:justify-start">
          <UButton color="neutral" variant="outline" class="rounded-full font-semibold" :label="$t('wishlist.show_more')" :loading="loadingMore" @click="$emit('loadMore')" />
        </div>

        <div class="mt-16 flex justify-center xl:justify-start">
          <LanguagePicker />
        </div>
      </main>
    </div>

    <!-- Bento's floating "make your own" bar -->
    <NuxtLink
      v-if="!isOwner"
      :to="loggedIn ? '/app' : '/'"
      class="fixed bottom-6 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2.5 whitespace-nowrap rounded-full bg-default py-2 pl-2 pr-5 text-sm font-semibold shadow-[0_8px_30px_rgba(0,0,0,0.12)] ring-1 ring-black/10 dark:ring-white/15"
    >
      <Logo :is-image="true" :is-text="false" image-size="sm" />
      {{ gifts ? $t('wishlist.make_your_own') : loggedIn ? $t('boards.public.open_webbites') : $t('boards.public.save_your_own') }}
    </NuxtLink>

    <UModal v-model:open="claimOpen" :title="$t('wishlist.claim_title')" :ui="{ content: 'max-w-md' }">
      <template #body>
        <form class="flex flex-col gap-4" @submit.prevent="claim">
          <p class="text-sm font-medium text-highlighted">{{ claiming ? titleOf(claiming) : '' }}</p>
          <p class="text-sm text-muted">
            {{ revealDate ? $t('wishlist.claim_text', { name: ownerName, date: revealDate }) : $t('wishlist.claim_text_no_date', { name: ownerName }) }}
          </p>
          <UFormField :label="$t('wishlist.name_label')" :help="$t('wishlist.name_hint', { name: ownerName })">
            <UInput v-model="giverName" class="w-full" maxlength="60" autocomplete="name" />
          </UFormField>
          <div class="flex justify-end gap-2">
            <UButton color="neutral" variant="ghost" :label="$t('wishlist.cancel')" @click="claimOpen = false" />
            <UButton type="submit" icon="i-tabler-gift" :label="$t('wishlist.confirm')" :loading="busy === claiming?.website.id" />
          </div>
        </form>
      </template>
    </UModal>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, watch } from 'vue'
import { productCardOf, productPriceLabel, productThumbnail } from '~/composables/useProductPage'

const props = defineProps({
  board: { type: Object, required: true },
  ownerName: { type: String, required: true },
  items: { type: Array, required: true },
  total: { type: Number, default: 0 },
  canLoadMore: { type: Boolean, default: false },
  loadingMore: { type: Boolean, default: false },
  /** The signed-in owner is looking (the server said so). */
  isOwner: { type: Boolean, default: false },
  /** The server kept the gifts back: the owner, before reveal day. */
  giftsHidden: { type: Boolean, default: false },
  slug: { type: String, required: true },
  token: { type: String, default: '' }
})
defineEmits(['loadMore'])

const { t, locale } = useI18n()
const toast = useToast()
const loggedIn = computed(() => Boolean(useCookie('parse.session').value))

// Board colors are user content: only a plain hex ever reaches a style.
const accent = computed(() => (/^#[0-9a-f]{6}$/i.test(props.board.color || '') ? props.board.color : '#f472b6'))
// The same page draws a plain shared board's modern look: there are no gifts on it.
const gifts = computed(() => !!props.board.wishlist)

// Bento's sizes, in a run that packs with no holes in both 2 and 4 columns.
const SIZES = ['lg', 'tall', 'tall', 'wide', 'wide']
const sizeOf = index => SIZES[index % SIZES.length]

// Bookmark URLs and images are user content; only web links get through.
const web = url => (/^https?:\/\//i.test(url || '') ? url : '')
const brokenLogos = reactive(new Set())
const brokenImages = reactive(new Set())
const hrefOf = item => web(item.website.url)
// A saved favicon that is missing or fails to load falls back to Google's, as the API does when saving.
const logoOf = item => (!brokenLogos.has(item.website.id) && web(item.website.siteLogo))
  || (domainOf(item) ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domainOf(item))}&sz=64` : '')
// A shop page read into a product: its own photo, name, price and rating.
const products = computed(() => new Map(props.items.map(item => [item.website.id, productCardOf(item.website)])))
const productOf = item => products.value.get(item.website.id)
const priceOf = item => (productOf(item) ? productPriceLabel(productOf(item), locale.value) : null)
// How many rated it, "12K" as a product card in /app prints it.
const ratingCountOf = item => new Intl.NumberFormat(locale.value, { notation: 'compact', maximumFractionDigits: 1 }).format(productOf(item).ratingCount)
const imageOf = (item) => {
  if (brokenImages.has(item.website.id)) return ''
  const photo = productOf(item)?.image
  return web(photo ? productThumbnail(photo, 640) : item.website.OGImage)
}
const domainOf = (item) => {
  try { return new URL(item.website.url).hostname.replace(/^www\./, '') } catch { return '' }
}
const titleOf = item => productOf(item)?.name || item.website.siteTitle || domainOf(item) || item.website.url

// The reveal date reads in the visitor's own time zone, so it is drawn only
// once mounted: the server's zone would not match and fail hydration.
const mounted = ref(false)
const revealDate = computed(() => {
  if (!mounted.value || !props.board.giftRevealAt) return ''
  const date = new Date(props.board.giftRevealAt)
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return date.toLocaleDateString(locale.value, { day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) })
})

// ─── Gifts ──────────────────────────────────────────────────────────────
// Off by default, so nobody (the owner on someone else's device included) has
// the surprise spoiled without asking.
const showGifted = ref(false)
/** What this browser said it will get: bookmark id → the token that undoes it. */
const mine = reactive({})
/** What changed since the page loaded: true = taken, false = free again. */
const changed = reactive({})
/** Taken items the visitor found out about by trying: shown whatever the switch says. */
const learned = reactive(new Set())

const STORE = `wb-wishlist:${props.slug}`
const NAME_STORE = 'wb-wishlist-name'
const save = () => localStorage.setItem(STORE, JSON.stringify(mine))

const root = ref(null)
onMounted(() => {
  mounted.value = true
  // An image that failed before hydration never fires its @error.
  for (const img of root.value?.querySelectorAll('img[data-fallback]') ?? []) {
    if (img.complete && !img.naturalWidth) (img.dataset.fallback === 'logo' ? brokenLogos : brokenImages).add(img.dataset.id)
  }
  try {
    Object.assign(mine, JSON.parse(localStorage.getItem(STORE) || '{}'))
    giverName.value = localStorage.getItem(NAME_STORE) || ''
  } catch { /* nothing saved */ }
  forgetUndone()
})

// A claim this browser remembers but the server no longer has was undone elsewhere.
const forgetUndone = () => {
  for (const item of props.items) {
    if (mine[item.website.id] && item.gifted === false) delete mine[item.website.id]
  }
  save()
}

// A live refresh (the page swaps in a new list) is the server's word on every
// gift: drop what this tab assumed since it loaded.
watch(() => props.items, () => {
  for (const id of Object.keys(changed)) delete changed[id]
  forgetUndone()
})

const isTaken = item => changed[item.website.id] ?? item.gifted ?? false
const stateOf = (item) => {
  const id = item.website.id
  // The owner's own browser may remember a claim made signed out; it stays a secret too.
  if (mine[id] && !props.isOwner) return 'mine'
  if (isTaken(item) && (showGifted.value || learned.has(id))) return 'gifted'
  return 'open'
}

const claimOpen = ref(false)
const claiming = ref(null)
const giverName = ref('')
const busy = ref(null)
const api = path => `/api/v1/public/boards/${encodeURIComponent(props.slug)}/gifts${path}`

const openClaim = (item) => {
  claiming.value = item
  claimOpen.value = true
}

const claim = async () => {
  const item = claiming.value
  if (!item || busy.value) return
  const id = item.website.id
  busy.value = id
  try {
    const { claimToken } = await $fetch(api(''), {
      method: 'POST',
      body: { token: props.token, websiteId: id, name: giverName.value.trim() }
    })
    mine[id] = claimToken
    changed[id] = true
    save()
    localStorage.setItem(NAME_STORE, giverName.value.trim())
    claimOpen.value = false
    toast.add({ title: t('wishlist.claimed'), icon: 'i-tabler-gift', color: 'success' })
  } catch (error) {
    const status = error?.statusCode ?? error?.status
    if (status === 409) {
      changed[id] = true
      learned.add(id)
      claimOpen.value = false
      toast.add({ title: t('wishlist.taken'), icon: 'i-tabler-gift-off', color: 'warning' })
    } else {
      console.error('Could not claim the gift:', error)
      toast.add({ title: t('wishlist.claim_error'), color: 'error' })
    }
  } finally {
    busy.value = null
  }
}

const unclaim = async (item) => {
  const id = item.website.id
  busy.value = id
  try {
    await $fetch(api(`/${encodeURIComponent(id)}`), {
      method: 'DELETE',
      body: { token: props.token, claimToken: mine[id] }
    })
    delete mine[id]
    changed[id] = false
    learned.delete(id)
    save()
    toast.add({ title: t('wishlist.undone') })
  } catch (error) {
    console.error('Could not undo the gift:', error)
    toast.add({ title: t('wishlist.undo_error'), color: 'error' })
  } finally {
    busy.value = null
  }
}
</script>

<style scoped>
/* Bento's grid: square cells, 175px with 40px gutters on a wide screen, and two
   fluid columns below that (sized off the column, not the viewport, which
   counts a scrollbar). Every tile spans whole cells. */
.bento-wrap { container-type: inline-size; }
.bento {
  --gap: 20px;
  --cell: calc((min(100cqi, 592px) - var(--gap)) / 2);
  display: grid;
  grid-template-columns: repeat(2, var(--cell));
  grid-auto-rows: var(--cell);
  grid-auto-flow: dense;
  gap: var(--gap);
  width: fit-content;
}
@media (min-width: 1280px) {
  .bento {
    --gap: 40px;
    --cell: 175px;
    grid-template-columns: repeat(4, var(--cell));
  }
}
.tile-lg { grid-column: span 2; grid-row: span 2; }
.tile-wide { grid-column: span 2; }
.tile-tall { grid-row: span 2; }

.pill {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  min-width: 0;
  max-width: 100%;
  white-space: nowrap;
  border-radius: 9999px;
  padding: 0.375rem 0.625rem;
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1rem;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.12), 0 0 0 1px rgb(0 0 0 / 0.08);
  backdrop-filter: blur(8px);
}
.pill:disabled { opacity: 0.6; }
</style>
