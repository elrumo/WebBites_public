import { describe, expect, test } from 'bun:test'
import { Layout, buildGraph } from './graph'

const note = (id) => `<a href="https://webbites.io/app?bookmarkId=${id}">x</a>`
const tag = (name) => `<a href="https://webbites.io/app?tag=${name}">#${name}</a>`
const rows = [
  { objectId: 'aaaaaaaaaa', type: 'textNote', siteTitle: 'A', textNote: note('bbbbbbbbbb') + tag('inline') },
  { objectId: 'bbbbbbbbbb', type: 'website', siteTitle: 'B', tags: ['shared', 'only-b'] },
  { objectId: 'cccccccccc', type: 'website', siteTitle: 'C', tags: ['Shared'] },
  { objectId: 'dddddddddd', type: 'website', siteTitle: 'D' },
  { objectId: 'eeeeeeeeee', type: 'textNote', siteTitle: 'E', textNote: note('gone123456') },
]
const boards = [{ id: 'board12345', name: 'Board' }, { id: 'empty12345', name: 'Empty' }]
const members = [{ boardId: 'board12345', websiteId: 'dddddddddd' }]
const labels = (graph) => graph.nodes.map(({ label }) => label).sort()
const pairs = (graph) => graph.links.map(({ source, target }) => [graph.nodes[source].label, graph.nodes[target].label].sort().join(' ')).sort()

describe('the graph', () => {
  test('what is joined, and what joins it', () => {
    const graph = buildGraph({ rows, boards, members })
    expect(labels(graph)).toEqual(['#inline', '#shared', 'A', 'B', 'Board', 'C', 'D'])
    expect(pairs(graph)).toEqual(['#inline A', '#shared B', '#shared C', 'A B', 'Board D'])
  })

  test('without tags and boards only the bookmarks that refer to each other are left', () => {
    expect(labels(buildGraph({ rows, boards, members }, { tags: false, boards: false }))).toEqual(['A', 'B'])
  })

  test('around one bookmark, as far as asked', () => {
    const focus = 'note:aaaaaaaaaa'
    expect(labels(buildGraph({ rows, boards, members }, { focus, depth: 1 }))).toEqual(['#inline', 'A', 'B'])
    expect(labels(buildGraph({ rows, boards, members }, { focus, depth: 3 }))).toEqual(['#inline', '#only-b', '#shared', 'A', 'B', 'C'])
    expect(buildGraph({ rows }, { focus: 'note:dddddddddd' }).nodes).toHaveLength(1)
    expect(buildGraph({ rows }, { focus: 'note:nothere123' }).nodes).toHaveLength(0)
  })

  test('past the limit, bookmarks that refer to each other stay', () => {
    const graph = buildGraph({ rows, boards, members }, { limit: 2 })
    expect(labels(graph)).toEqual(['A', 'B'])
    expect(graph.total).toBe(7)
  })
})

describe('the layout', () => {
  const settle = (graph) => {
    const layout = new Layout(graph)
    for (let step = 0; step < 600 && !layout.isSettled; step++) layout.step()
    return layout
  }

  test('comes to rest with nothing on top of anything else', () => {
    const layout = settle(buildGraph({ rows, boards, members }))
    expect(layout.isSettled).toBe(true)
    for (let a = 0; a < layout.x.length; a++) {
      for (let b = 0; b < a; b++) expect(Math.hypot(layout.x[a] - layout.x[b], layout.y[a] - layout.y[b])).toBeGreaterThan(12)
    }
  })

  test('joined nodes end up nearer than the rest', () => {
    const nodes = Array.from({ length: 40 }, (_, index) => ({ key: String(index), degree: 1 }))
    const links = Array.from({ length: 20 }, (_, index) => ({ source: index, target: index + 20 }))
    const { x, y } = settle({ nodes, links })
    const distance = (a, b) => Math.hypot(x[a] - x[b], y[a] - y[b])
    const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length
    const joined = mean(links.map(({ source, target }) => distance(source, target)))
    const all = mean(nodes.flatMap((_, a) => nodes.slice(0, a).map((__, b) => distance(a, b))))
    expect(joined).toBeLessThan(all / 2)
  })

  test('nodes in the same place part', () => {
    const layout = new Layout({ nodes: [{ key: 'a', degree: 0 }, { key: 'b', degree: 0 }], links: [] })
    layout.x.fill(3)
    layout.y.fill(3)
    for (let step = 0; step < 100; step++) layout.step()
    expect(Number.isFinite(layout.x[0])).toBe(true)
    expect(Math.hypot(layout.x[0] - layout.x[1], layout.y[0] - layout.y[1])).toBeGreaterThan(5)
  })

  test('a thousand nodes take a few milliseconds a step', () => {
    const nodes = Array.from({ length: 1000 }, (_, index) => ({ key: String(index), degree: 2 }))
    const links = nodes.map((_, index) => ({ source: index, target: (index * 7 + 1) % 1000 }))
    const layout = new Layout({ nodes, links })
    const start = performance.now()
    for (let step = 0; step < 50; step++) layout.step()
    expect((performance.now() - start) / 50).toBeLessThan(40)
  })
})
