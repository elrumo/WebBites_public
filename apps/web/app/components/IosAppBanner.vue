<template>
  <aside v-if="show" class="ios-app-banner bg-[#f2f2f7] text-black dark:bg-[#1c1c1e] dark:text-white" aria-label="WebBites">
    <button type="button" class="ios-app-banner-close" :aria-label="$t('common.close')" @click="hide">
      <svg viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
        <path d="M1 1l8 8M9 1L1 9" />
      </svg>
    </button>
    <img src="/images/native/ios-app-icon.webp" alt="" width="48" height="48" class="ios-app-banner-icon">
    <div class="ios-app-banner-text">
      <p class="ios-app-banner-title">WebBites</p>
      <p class="ios-app-banner-subtitle">{{ $t('ios_app_banner.subtitle') }}</p>
    </div>
    <a href="webbites://" class="ios-app-banner-action text-[#0066cc] dark:text-[#409cff]">{{ $t('common.open') }}</a>
    <a :href="TESTFLIGHT_URL" class="ios-app-banner-action ios-app-banner-action--main">{{ $t('ios_app_banner.get') }}</a>
  </aside>
</template>

<script setup>
// Stands in for Safari's Smart App Banner, which only knows apps on the App Store: once
// `appleAppId` is set, app.vue emits Apple's own tag and this one stays away.
// Safari never tells a page whether an app is installed, and trying `webbites://` first and
// falling back on a timer shows an "address is invalid" alert to people without the app (and
// races the "Open in WebBites?" prompt for people with it), so both actions are on offer.
import { TESTFLIGHT_URL } from '~/utils/appLinks'

const KEY = 'ios-app-banner-hidden'
const { appleAppId, selfHosted } = useRuntimeConfig().public

const show = ref(false)
onMounted(() => {
  // Only iOS and iPadOS support -webkit-touch-callout; an iPad's user agent says Mac.
  const isIos = CSS.supports('-webkit-touch-callout', 'none') && !navigator.standalone
  // The app signs in to webbites.io only, so a self-hosted install has nothing to open.
  show.value = isIos && !appleAppId && !selfHosted && !localStorage.getItem(KEY)
})
const hide = () => {
  show.value = false
  localStorage.setItem(KEY, '1')
}
</script>

<style scoped>
/* Safari's banner, by eye: grey bar, small cross, app icon, one blue capsule.
   In the page's flow, not sticky: it scrolls away like Safari's, and the top bar sticks as usual. */
.ios-app-banner {
  display: flex;
  align-items: center;
  padding: 8px 12px 8px 0;
  border-bottom: 0.5px solid rgb(128 128 128 / 0.35);
  font-family: -apple-system, system-ui, sans-serif;
}
.ios-app-banner-close {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 30px;
  height: 48px;
  cursor: pointer;
  opacity: 0.55;
}
.ios-app-banner-icon {
  flex-shrink: 0;
  width: 48px;
  height: 48px;
  border-radius: 11px;
}
.ios-app-banner-text {
  flex: 1;
  min-width: 0;
  padding: 0 8px 0 10px;
}
.ios-app-banner-title {
  font-size: 15px;
  font-weight: 600;
  line-height: 19px;
}
.ios-app-banner-subtitle {
  font-size: 12px;
  line-height: 15px;
  opacity: 0.6;
}
.ios-app-banner-action {
  position: relative;
  flex-shrink: 0;
  padding: 4px 8px;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
}
/* The buttons are 28px tall like Apple's; this keeps the tap target at 44px. */
.ios-app-banner-action::after {
  content: '';
  position: absolute;
  inset: -8px 0;
}
/* The main one because it does no harm either way: with the app installed, TestFlight offers Open. */
.ios-app-banner-action--main {
  margin-left: 4px;
  padding-inline: 12px;
  border-radius: 14px;
  color: #fff;
  background: #0071e3;
}
</style>
