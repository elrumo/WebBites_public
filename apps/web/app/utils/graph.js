/**
 * The graph of a library: bookmarks, boards and tags, and what joins them. No
 * DOM and no Vue here; GraphCanvas.vue draws what comes out.
 */
import { bookmarkTitle } from './noteLinks'
import { referenceKey, referencesOf, writtenReferences } from './noteReferences'

const NOTE_TYPES = ['textNote']
export const bookmarkKey = (id) => `note:${id}`

/**
 * `{ nodes, links, total }`. A node is `{ key, kind, id, label, degree }`, its
 * kind `note`, `bookmark`, `board` or `tag`; a link `{ source, target }`, as
 * places in `nodes`.
 *
 * `focus` (a key) keeps what is within `depth` steps of it. Without it, what is
 * joined to nothing is left out, and so is a tag that joins nothing: one bookmark
 * has it, and nobody wrote it in a note. Past `limit` the best connected stay,
 * and `total` says how many there were.
 */
export function buildGraph({ rows, boards = [], members = [] }, { tags = true, boards: showBoards = true, focus = null, depth = 2, limit = 1000 } = {}) {
  const nodes = new Map()
  const joined = new Map() // key → Set of keys
  const written = new Set() // tags that are in the text of a note

  const add = (key, node) => { if (!nodes.has(key)) nodes.set(key, { key, ...node }) }
  const join = (a, b) => {
    if (a === b) return
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!joined.has(from)) joined.set(from, new Set())
      joined.get(from).add(to)
    }
  }

  for (const row of rows) {
    add(bookmarkKey(row.objectId), {
      kind: NOTE_TYPES.includes(row.type) ? 'note' : 'bookmark', id: row.objectId, type: row.type, label: bookmarkTitle(row),
    })
  }
  if (showBoards) for (const { id, name, kind } of boards) if (kind !== 'folder') add(`board:${id}`, { kind: 'board', id, label: name })

  for (const row of rows) {
    const from = bookmarkKey(row.objectId)
    for (const reference of referencesOf(row)) {
      const key = referenceKey(reference)
      if (reference.kind === 'tag') {
        if (!tags) continue
        add(key, { kind: 'tag', id: reference.id, label: `#${reference.id}` })
      }
      if (nodes.has(key)) join(from, key)
    }
    if (tags) for (const { kind, id } of writtenReferences(row)) if (kind === 'tag') written.add(referenceKey({ kind, id }))
  }
  if (showBoards) {
    for (const { boardId, websiteId } of members) {
      const [board, bookmark] = [`board:${boardId}`, bookmarkKey(websiteId)]
      if (nodes.has(board) && nodes.has(bookmark)) join(board, bookmark)
    }
  }

  const neighbours = (key) => joined.get(key) ?? new Set()
  // A link between two notes says more than a tag they share, so those come first.
  const weight = (key) => {
    const { kind } = nodes.get(key)
    if (kind === 'tag' || kind === 'board') return neighbours(key).size
    let direct = 0
    for (const other of neighbours(key)) if (other.startsWith('note:')) direct++
    return direct * 1000 + neighbours(key).size
  }

  let keys
  if (focus) {
    keys = nodes.has(focus) ? around(focus, depth, neighbours, weight) : []
  } else {
    keys = [...nodes.keys()].filter((key) => {
      const { size } = neighbours(key)
      return size > 0 && (nodes.get(key).kind !== 'tag' || size > 1 || written.has(key))
    })
    if (keys.length > limit) {
      const weights = new Map(keys.map((key) => [key, weight(key)]))
      keys.sort((a, b) => weights.get(b) - weights.get(a))
    }
  }
  const total = keys.length
  keys = keys.slice(0, limit)

  const place = new Map(keys.map((key, index) => [key, index]))
  const links = []
  for (const [source, key] of keys.entries()) {
    for (const other of neighbours(key)) {
      const target = place.get(other)
      if (target > source) links.push({ source, target })
    }
  }
  return { nodes: keys.map((key) => ({ ...nodes.get(key), degree: neighbours(key).size })), links, total }
}

/** `start` and what is within `depth` steps of it, nearest first. */
function around(start, depth, neighbours, weight) {
  const seen = new Set([start])
  let edge = [start]
  for (let step = 0; step < depth && edge.length; step++) {
    const next = []
    for (const key of edge) {
      for (const other of [...neighbours(key)].sort((a, b) => weight(b) - weight(a))) {
        if (seen.has(other)) continue
        seen.add(other)
        next.push(other)
      }
    }
    edge = next
  }
  return [...seen]
}

// ── Layout ────────────────────────────────────────────────────────────

const REPULSION = 260
const LINK_LENGTH = 46
const GRAVITY = 0.09
const FRICTION = 0.62
const THETA = 0.81 // squared: how far away a group of nodes is pushed as one
const COOLING = 0.02

/**
 * A force layout: nodes push each other away, links pull together, and a little
 * gravity keeps the parts that are not joined from drifting off. `previous`
 * (a layout) starts the nodes it had where they were.
 */
export class Layout {
  constructor({ nodes, links }, previous = null) {
    const count = nodes.length
    this.nodes = nodes
    this.links = links
    this.x = new Float64Array(count)
    this.y = new Float64Array(count)
    this.vx = new Float64Array(count)
    this.vy = new Float64Array(count)
    this.heat = 1
    this.held = -1 // the node under the pointer goes where the pointer is

    const known = new Map(previous?.nodes.map((node, index) => [node.key, index]))
    for (let index = 0; index < count; index++) {
      const before = known.get(nodes[index].key)
      // A sunflower: evenly spread, and the same every time.
      const radius = 14 * Math.sqrt(index + 0.5)
      const angle = index * Math.PI * (3 - Math.sqrt(5))
      this.x[index] = before === undefined ? radius * Math.cos(angle) : previous.x[before]
      this.y[index] = before === undefined ? radius * Math.sin(angle) : previous.y[before]
    }
    this.pull = links.map(({ source, target }) => 1 / Math.min(nodes[source].degree, nodes[target].degree))
  }

  get isSettled() { return this.heat < 0.01 && this.held === -1 }

  warm(heat = 0.3) { this.heat = Math.max(this.heat, heat) }

  step() {
    const { x, y, vx, vy, nodes, links, heat } = this
    links.forEach(({ source, target }, index) => {
      const dx = x[target] + vx[target] - x[source] - vx[source] || 1e-3
      const dy = y[target] + vy[target] - y[source] - vy[source] || 1e-3
      const distance = Math.hypot(dx, dy)
      const force = ((distance - LINK_LENGTH) / distance) * heat * this.pull[index]
      // The better connected of the two moves less.
      const share = nodes[source].degree / (nodes[source].degree + nodes[target].degree)
      vx[target] -= dx * force * share
      vy[target] -= dy * force * share
      vx[source] += dx * force * (1 - share)
      vy[source] += dy * force * (1 - share)
    })
    repel(x, y, vx, vy, REPULSION * heat)
    for (let index = 0; index < x.length; index++) {
      if (index === this.held) {
        vx[index] = vy[index] = 0
        continue
      }
      vx[index] = (vx[index] - x[index] * GRAVITY * heat) * FRICTION
      vy[index] = (vy[index] - y[index] * GRAVITY * heat) * FRICTION
      x[index] += vx[index]
      y[index] += vy[index]
    }
    this.heat += (0 - this.heat) * COOLING
  }

  /** The node nearest to a point, within `reach`, or -1. */
  nodeAt(px, py, reach) {
    let best = -1
    let nearest = Infinity
    for (let index = 0; index < this.x.length; index++) {
      const distance = Math.hypot(this.x[index] - px, this.y[index] - py) - radiusOf(this.nodes[index])
      if (distance < reach && distance < nearest) {
        nearest = distance
        best = index
      }
    }
    return best
  }

  get bounds() {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
    for (let index = 0; index < this.x.length; index++) {
      left = Math.min(left, this.x[index])
      right = Math.max(right, this.x[index])
      top = Math.min(top, this.y[index])
      bottom = Math.max(bottom, this.y[index])
    }
    return this.x.length ? { left, top, right, bottom } : { left: -1, top: -1, right: 1, bottom: 1 }
  }
}

export const radiusOf = ({ degree }) => 4 + Math.min(10, Math.sqrt(degree) * 1.3)

/**
 * Barnes-Hut: every node pushes every other, a far group of them as if it were
 * one, which takes n·log(n) steps instead of n². The tree is four children to a
 * square, in flat arrays.
 */
function repel(x, y, vx, vy, strength) {
  const count = x.length
  if (count < 2) return
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (let index = 0; index < count; index++) {
    left = Math.min(left, x[index])
    right = Math.max(right, x[index])
    top = Math.min(top, y[index])
    bottom = Math.max(bottom, y[index])
  }
  const size = Math.max(right - left, bottom - top, 1)

  const children = [0, 0, 0, 0] // of cell c: children[4c…4c+3], 0 for none
  const point = [-1] // the node in a cell that holds one
  const mass = [0]
  const massX = [0]
  const massY = [0]
  const cell = () => {
    children.push(0, 0, 0, 0)
    point.push(-1)
    mass.push(0)
    massX.push(0)
    massY.push(0)
    return mass.length - 1
  }

  const insert = (index) => {
    let at = 0
    let [cx, cy, half] = [left + size / 2, top + size / 2, size / 2]
    for (let level = 0; ; level++) {
      const resident = point[at]
      const isEmpty = mass[at] === 0
      mass[at]++
      massX[at] += x[index]
      massY[at] += y[index]
      if (isEmpty) {
        point[at] = index
        return
      }
      if (level === 24) return // on top of each other: they share the cell
      half /= 2
      const childOf = (other) => (x[other] >= cx ? 1 : 0) + (y[other] >= cy ? 2 : 0)
      if (resident !== -1) {
        // A cell with one node in it gives it to a child, and is a group from now on.
        const child = cell()
        children[4 * at + childOf(resident)] = child
        point[at] = -1
        point[child] = resident
        mass[child] = 1
        massX[child] = x[resident]
        massY[child] = y[resident]
      }
      const quarter = childOf(index)
      const slot = 4 * at + quarter
      if (!children[slot]) children[slot] = cell()
      at = children[slot]
      cx += quarter & 1 ? half : -half
      cy += quarter & 2 ? half : -half
    }
  }
  for (let index = 0; index < count; index++) insert(index)

  const cells = []
  const sizes = []
  for (let index = 0; index < count; index++) {
    cells.push(0)
    sizes.push(size)
    while (cells.length) {
      const at = cells.pop()
      const width = sizes.pop()
      if (point[at] === index && mass[at] === 1) continue
      let dx = massX[at] / mass[at] - x[index]
      let dy = massY[at] / mass[at] - y[index]
      let distance = dx * dx + dy * dy
      if (point[at] === -1 && width * width > THETA * distance) {
        for (let quarter = 0; quarter < 4; quarter++) {
          const child = children[4 * at + quarter]
          if (!child) continue
          cells.push(child)
          sizes.push(width / 2)
        }
        continue
      }
      if (distance < 1) {
        // Two in the same place part in a direction of their own.
        dx ||= Math.cos(index)
        dy ||= Math.sin(index)
        distance = 1
      }
      const force = (strength * mass[at]) / distance
      vx[index] -= dx * force
      vy[index] -= dy * force
    }
  }
}
