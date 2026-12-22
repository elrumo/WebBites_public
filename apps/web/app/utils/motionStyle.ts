import { toRaw, type Directive } from 'vue'
import { isMotionValue, styleEffect, type MotionValue } from 'motion-v'

type Styles = Record<string, unknown>

const stops = new WeakMap<HTMLElement, () => void>()

function bind(el: HTMLElement, styles: Styles) {
  stops.get(el)?.()
  const values: Record<string, MotionValue> = {}
  for (const [name, value] of Object.entries(styles)) {
    if (isMotionValue(value)) values[name] = toRaw(value)
  }
  stops.set(el, styleEffect(el, values))
}

/**
 * Scroll-linked styles: `<div v-motion-style="{ y, scale }">`, where each value comes from
 * `useScroll`/`useTransform`. It does what `<motion.div :style>` does with them, without loading
 * motion's layout, drag and gesture engine (about 35 KB compressed) in front of the landing page.
 * Values that are not motion values yet are skipped until they are.
 */
export const vMotionStyle: Directive<HTMLElement, Styles> = {
  mounted: (el, { value }) => bind(el, value),
  updated(el, { value, oldValue }) {
    if (Object.keys(value).some(name => value[name] !== oldValue?.[name])) bind(el, value)
  },
  unmounted: el => stops.get(el)?.(),
}
