import type { Component } from 'vue'

const idle = () => new Promise<void>((resolve) => {
  if ('requestIdleCallback' in window) window.requestIdleCallback(() => resolve())
  else setTimeout(resolve, 200) // Safari
})

/**
 * Fetches lazy components once the page has loaded and is idle, one at a time, so the first use of
 * each opens at once without any of them slowing the load down. Takes `Lazy*` components (from
 * `#components`) and `defineAsyncComponent`s. Call it in setup.
 */
export function preloadOnIdle(...components: Component[]) {
  onNuxtReady(async () => {
    for (const component of components) {
      await idle()
      // Vue keeps the result, so a later render does not wait. A failed fetch is tried again on use.
      await (component as { __asyncLoader?: () => Promise<unknown> }).__asyncLoader?.().catch(() => {})
    }
  })
}
