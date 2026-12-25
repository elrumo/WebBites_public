<template>
  <div ref="frame" class="graph-canvas">
    <canvas
      ref="canvas"
      role="img"
      :aria-label="label"
      :style="{ cursor: grabbed ? 'grabbing' : hovered === -1 ? 'grab' : 'pointer' }"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onUp"
      @pointerleave="hovered = -1"
      @dblclick="onDoubleClick"
      @wheel.prevent="onWheel"
    />
    <div v-if="tip" class="graph-tip" :style="{ transform: `translate(${tip.x}px, ${tip.y}px)` }">
      <span class="graph-tip__title">{{ tip.node.label || $t('note_links.untitled') }}</span>
      <span class="graph-tip__detail">{{ $t(`references.graph.kinds.${tip.node.kind}`) }} · {{ $t('references.graph.links', { count: tip.node.degree }, tip.node.degree) }}</span>
    </div>
    <div class="graph-zoom">
      <UButton color="neutral" variant="soft" size="sm" icon="i-lucide-plus" :aria-label="$t('references.graph.zoom_in')" @click="zoomBy(1.4)" />
      <UButton color="neutral" variant="soft" size="sm" icon="i-lucide-minus" :aria-label="$t('references.graph.zoom_out')" @click="zoomBy(1 / 1.4)" />
      <UButton color="neutral" variant="soft" size="sm" icon="i-lucide-maximize" :aria-label="$t('references.graph.fit')" @click="fit()" />
    </div>
  </div>
</template>

<script setup>
  import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
  import { useResizeObserver } from '@vueuse/core'
  import { Layout, radiusOf } from '~/utils/graph'

  /**
   * Draws a graph (utils/graph.js) and lets it be moved about: drag the ground to
   * pan, wheel or pinch to zoom, drag a node to pull it, click one to select it
   * and double-click to open it. The list beside it (GraphModal) has the same
   * nodes for the keyboard and for screen readers.
   */
  const props = defineProps({
    graph: { type: Object, required: true },
    selected: { type: String, default: '' },
    /** Keys to bring out, or null for no search. */
    found: { type: Object, default: null },
    label: { type: String, default: '' },
  })
  const emit = defineEmits(['select', 'open'])

  const MIN_ZOOM = 0.08
  const MAX_ZOOM = 5
  const REACH = 12 // px around a node that still count as on it

  const frame = ref(null)
  const canvas = ref(null)
  const hovered = ref(-1)
  const grabbed = ref(false)
  const tip = shallowRef(null)

  let layout = new Layout({ nodes: [], links: [] })
  let near = [] // the places of each node's neighbours
  let view = { zoom: 1, x: 0, y: 0 } // where the middle of the graph is, in px
  let size = { width: 0, height: 0 }
  let isFitted = true // until the user moves the view
  let colors = null
  let scheduled = 0

  const colorMode = useColorMode()
  const isStill = () => matchMedia('(prefers-reduced-motion: reduce)').matches

  const selectedIndex = computed(() => props.graph.nodes.findIndex(({ key }) => key === props.selected))

  function readColors() {
    const style = getComputedStyle(frame.value)
    const read = (name) => style.getPropertyValue(`--graph-${name}`).trim()
    colors = Object.fromEntries(['note', 'bookmark', 'board', 'tag', 'link', 'text', 'surface'].map((name) => [name, read(name)]))
    colors.font = `500 11px ${style.fontFamily}`
  }

  watch(() => props.graph, (graph) => {
    layout = new Layout(graph, layout.nodes.length ? layout : null)
    near = graph.nodes.map(() => new Set())
    for (const { source, target } of graph.links) {
      near[source].add(target)
      near[target].add(source)
    }
    hovered.value = -1
    isFitted = true
    // Untangled before it is first seen, for as long as nobody would notice.
    const until = performance.now() + (isStill() ? 1200 : 60)
    while (!layout.isSettled && performance.now() < until) layout.step()
    if (isStill()) layout.heat = 0
    redraw()
  }, { immediate: true })

  watch(() => [props.selected, props.found, hovered.value], redraw)
  // The class on <html> changes after the value does.
  watch(() => colorMode.value, () => requestAnimationFrame(() => {
    readColors()
    redraw()
  }))

  function redraw() {
    if (!scheduled && canvas.value) scheduled = requestAnimationFrame(tick)
  }

  function tick() {
    scheduled = 0
    if (!layout.isSettled) {
      const until = performance.now() + 9
      do layout.step(); while (performance.now() < until && !layout.isSettled && layout.held === -1 && layout.heat > 0.4)
      if (isFitted) follow()
      redraw()
    }
    draw()
  }

  // ── View ──────────────────────────────────────────────────────────────

  const toScreen = (index) => [layout.x[index] * view.zoom + view.x, layout.y[index] * view.zoom + view.y]
  const toGraph = (px, py) => [(px - view.x) / view.zoom, (py - view.y) / view.zoom]

  function fitted() {
    const { left, top, right, bottom } = layout.bounds
    const margin = 60
    const zoom = Math.min(1.6, (size.width - margin * 2) / (right - left || 1), (size.height - margin * 2) / (bottom - top || 1))
    const safe = Math.max(MIN_ZOOM, zoom)
    return { zoom: safe, x: size.width / 2 - ((left + right) / 2) * safe, y: size.height / 2 - ((top + bottom) / 2) * safe }
  }

  function follow() { if (size.width) view = fitted() }

  function fit() {
    isFitted = true
    follow()
    redraw()
  }

  function zoomAt(px, py, factor) {
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor))
    const [gx, gy] = toGraph(px, py)
    view = { zoom, x: px - gx * zoom, y: py - gy * zoom }
    isFitted = false
    redraw()
  }

  const zoomBy = (factor) => zoomAt(size.width / 2, size.height / 2, factor)

  function onWheel(event) {
    const { left, top } = canvas.value.getBoundingClientRect()
    // Lines or pages instead of pixels, from some mice. A pinch arrives as small steps with ctrl.
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1)
    zoomAt(event.clientX - left, event.clientY - top, Math.exp(-Math.max(-120, Math.min(120, delta)) * (event.ctrlKey ? 0.01 : 0.002)))
  }

  /** Puts a node in the middle, for one chosen in the list. */
  function show(key) {
    const index = props.graph.nodes.findIndex((node) => node.key === key)
    if (index === -1) return
    const zoom = Math.max(view.zoom, 0.9)
    view = { zoom, x: size.width / 2 - layout.x[index] * zoom, y: size.height / 2 - layout.y[index] * zoom }
    isFitted = false
    redraw()
  }

  // ── Pointers ──────────────────────────────────────────────────────────

  const pointers = new Map()
  let drag = null // `{ index, x, y, moved }`

  const at = (event) => {
    const { left, top } = canvas.value.getBoundingClientRect()
    return [event.clientX - left, event.clientY - top]
  }
  const nodeAt = (px, py) => layout.nodeAt(...toGraph(px, py), REACH / view.zoom)

  function onDown(event) {
    if (event.button !== 0) return
    canvas.value.setPointerCapture(event.pointerId)
    const [x, y] = at(event)
    pointers.set(event.pointerId, [x, y])
    drag = pointers.size === 1 ? { index: nodeAt(x, y), x, y, moved: false } : null
    layout.held = -1
  }

  function onMove(event) {
    const [x, y] = at(event)
    const before = pointers.get(event.pointerId)
    if (!before) {
      hovered.value = nodeAt(x, y)
      return
    }
    if (pointers.size === 2) {
      // Two fingers: what is between them stays between them.
      const [other] = [...pointers].filter(([id]) => id !== event.pointerId).map(([, point]) => point)
      const spread = (point) => Math.hypot(point[0] - other[0], point[1] - other[1]) || 1
      view = { ...view, x: view.x + (x - before[0]) / 2, y: view.y + (y - before[1]) / 2 }
      zoomAt((x + other[0]) / 2, (y + other[1]) / 2, spread([x, y]) / spread(before))
    } else if (drag) {
      if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) < 4) return
      drag.moved = true
      grabbed.value = true
      isFitted = false
      if (drag.index === -1) {
        view = { ...view, x: view.x + x - before[0], y: view.y + y - before[1] }
      } else {
        [layout.x[drag.index], layout.y[drag.index]] = toGraph(x, y)
        if (!isStill()) {
          layout.held = drag.index
          layout.warm()
        }
      }
      redraw()
    }
    pointers.set(event.pointerId, [x, y])
  }

  function onUp(event) {
    if (!pointers.delete(event.pointerId)) return
    if (drag && !drag.moved && event.type === 'pointerup') emit('select', props.graph.nodes[drag.index]?.key ?? '')
    drag = null
    grabbed.value = false
    layout.held = -1
    redraw()
  }

  function onDoubleClick(event) {
    const node = props.graph.nodes[nodeAt(...at(event))]
    if (node) emit('open', node.key)
  }

  // ── Drawing ───────────────────────────────────────────────────────────

  function shape(context, kind, x, y, radius) {
    context.beginPath()
    if (kind === 'board') context.roundRect(x - radius * 0.9, y - radius * 0.9, radius * 1.8, radius * 1.8, radius * 0.45)
    else if (kind === 'tag') {
      const reach = radius * 1.2
      context.moveTo(x, y - reach)
      context.lineTo(x + reach, y)
      context.lineTo(x, y + reach)
      context.lineTo(x - reach, y)
      context.closePath()
    } else context.arc(x, y, radius, 0, Math.PI * 2)
  }

  function draw() {
    const context = canvas.value?.getContext('2d')
    if (!context || !size.width) return
    if (!colors) readColors()
    const { nodes, links } = props.graph
    const ratio = window.devicePixelRatio || 1
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, size.width, size.height)

    const picked = hovered.value !== -1 ? hovered.value : selectedIndex.value
    const isLit = (index) => (picked !== -1
      ? index === picked || near[picked].has(index)
      : !props.found || props.found.has(nodes[index].key))
    const isDimming = picked !== -1 || Boolean(props.found)
    const points = nodes.map((_, index) => toScreen(index))

    context.lineWidth = 1
    context.strokeStyle = colors.link
    for (const lit of isDimming ? [false, true] : [true]) {
      context.globalAlpha = lit ? (isDimming ? 0.9 : 0.55) : 0.12
      context.beginPath()
      for (const { source, target } of links) {
        if (isDimming && (picked !== -1 ? source === picked || target === picked : isLit(source) && isLit(target)) !== lit) continue
        context.moveTo(...points[source])
        context.lineTo(...points[target])
      }
      context.stroke()
    }

    const scale = Math.min(1.6, Math.max(0.55, Math.sqrt(view.zoom)))
    const order = nodes.map((_, index) => index).sort((a, b) => nodes[a].degree - nodes[b].degree)
    for (const index of order) {
      const [x, y] = points[index]
      const radius = radiusOf(nodes[index]) * scale
      if (x < -30 || y < -30 || x > size.width + 30 || y > size.height + 30) continue
      context.globalAlpha = isLit(index) ? 1 : 0.18
      shape(context, nodes[index].kind, x, y, radius)
      context.fillStyle = colors[nodes[index].kind]
      context.fill()
      context.lineWidth = 2
      context.strokeStyle = colors.surface
      context.stroke()
      if (index === selectedIndex.value) {
        shape(context, nodes[index].kind, x, y, radius + 3)
        context.strokeStyle = colors.text
        context.stroke()
      }
    }

    drawLabels(context, order.reverse(), points, scale, isLit, isDimming, picked)
    placeTip(points)
  }

  /** Names, the best connected first, where there is room for them. */
  function drawLabels(context, order, points, scale, isLit, isDimming, picked) {
    context.font = colors.font
    context.textAlign = 'center'
    context.textBaseline = 'top'
    context.lineJoin = 'round'
    context.lineWidth = 3
    const { nodes } = props.graph
    // No name over a node that is itself worth seeing, or for a bookmark on the edge of things until it is zoomed in on.
    const taken = order.filter((index) => nodes[index].degree > 3).map((index) => {
      const [[x, y], radius] = [points[index], radiusOf(nodes[index]) * scale]
      return [x - radius, y - radius, x + radius, y + radius]
    })
    const isWorthNaming = (index) => isDimming || view.zoom > 1.4 || nodes[index].degree > 1
    const first = [picked, selectedIndex.value].filter((index) => index !== -1)
    const wanted = [...first, ...order.filter((index) => !first.includes(index) && isLit(index) && isWorthNaming(index))]
    let left = isDimming ? 60 : 24 + Math.round(view.zoom * 60)
    for (const index of wanted) {
      if (left <= 0) break
      const [x, y] = points[index]
      if (x < 0 || y < 0 || x > size.width || y > size.height) continue
      const { label, kind } = nodes[index]
      if (!label) continue
      const text = label.length > 28 ? `${label.slice(0, 27).trimEnd()}…` : label
      const width = context.measureText(text).width
      const top = y + radiusOf(nodes[index]) * scale + (kind === 'tag' ? 5 : 3)
      const box = [x - width / 2 - 3, top - 1, x + width / 2 + 3, top + 13]
      if (!first.includes(index) && taken.some((other) => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1])) continue
      taken.push(box)
      left--
      context.globalAlpha = 1
      context.strokeStyle = colors.surface
      context.strokeText(text, x, top)
      context.fillStyle = colors.text
      context.fillText(text, x, top)
    }
  }

  function placeTip(points) {
    const node = props.graph.nodes[hovered.value]
    if (!node || grabbed.value) {
      tip.value = null
      return
    }
    const [x, y] = points[hovered.value]
    tip.value = { node, x: Math.min(Math.max(8, x + 14), Math.max(8, size.width - 248)), y: Math.min(Math.max(8, y - 56), size.height - 60) }
  }

  useResizeObserver(frame, ([{ contentRect: { width, height } }]) => {
    const ratio = window.devicePixelRatio || 1
    canvas.value.width = Math.round(width * ratio)
    canvas.value.height = Math.round(height * ratio)
    if (!isFitted) view = { ...view, x: view.x + (width - size.width) / 2, y: view.y + (height - size.height) / 2 }
    size = { width, height }
    if (isFitted) follow()
    draw()
  })

  onMounted(redraw)
  onBeforeUnmount(() => cancelAnimationFrame(scheduled))

  defineExpose({ show, fit })
</script>

<style>
@reference "../assets/css/tailwind.css";

/* Checked for colour blindness as a set, in light and in dark. The shapes say the same. */
.graph-colors {
  --graph-surface: #ffffff;
  --graph-text: #262626;
  --graph-link: #a3a3a3;
  --graph-bookmark: #8b8b8b;
  --graph-note: #257de0;
  --graph-board: #f47230;
  --graph-tag: #00b894;
}

.dark .graph-colors {
  --graph-surface: #171717;
  --graph-text: #ededed;
  --graph-link: #737373;
  --graph-bookmark: #8b8b8b;
  --graph-note: #338ced;
  --graph-board: #e76624;
  --graph-tag: #00a888;
}

.graph-canvas {
  @apply relative h-full w-full overflow-hidden;

  canvas { @apply block h-full w-full touch-none select-none; }
}

.graph-zoom {
  @apply absolute bottom-3 left-3 flex flex-col gap-1;
}

.graph-tip {
  @apply pointer-events-none absolute left-0 top-0 flex max-w-60 flex-col rounded-lg px-2.5 py-1.5 text-xs shadow-lg
         bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900;
}

.graph-tip__title { @apply truncate font-medium; }
.graph-tip__detail { @apply opacity-70; }
</style>
