/**
 * Changes made while the server could not be reached, in the order they were
 * made. Kinds:
 *
 *   create   the original save request, repeated later; `id` is its temporary id
 *   file     a picture put in a note, kept in the browser until it can be uploaded
 *   update   columns of a bookmark, with the values they had (`base`) to merge from
 *   request  any other API call, repeated as it was
 *   put      columns of the user's own rows (options, tour)
 *
 * `needs` are the ids an op acts on: one made here has to exist on the server
 * first. Everything in this file only decides what to store; `replay.js` sends it.
 */
import { isTemporaryId } from './library'

const isWaiting = (op) => op.status === 'queued'

function newOp(library, op) {
  return { status: 'queued', tries: 0, at: new Date().toISOString(), needs: [], ...op, seq: library.nextSeq() }
}

/** `{ put, remove }` for the outbox store, replacing an op still waiting under the same `key`. */
function enqueue(library, op, merge) {
  const old = op.key ? library.ops.find((other) => other.key === op.key && isWaiting(other)) : null
  // At the end, never in the old one's place: it may mention things made since.
  const next = newOp(library, old && merge ? merge(old, op) : op)
  return { put: { outbox: [next] }, remove: { outbox: old ? [old.seq] : [] } }
}

export const queueCreate = (library, { id, customId, request, title, type, needs = [] }) =>
  enqueue(library, { kind: 'create', id, customId, request, title, type, needs })

export const queueFile = (library, { id, url, name, contentType }) =>
  enqueue(library, { kind: 'file', id, url, name, contentType, title: name, type: 'image' })

export const queueRequest = (library, { key, request, title, type, needs = [] }) =>
  enqueue(library, { kind: 'request', key, request, title, type, needs: needs.filter(isTemporaryId) })

export const queuePut = (library, { path, fields, title }) =>
  enqueue(library, { kind: 'put', key: `put:${path}`, path, fields, title, type: 'settings' },
    (old, op) => ({ ...op, fields: { ...old.fields, ...op.fields } }))

/** `base` is what the columns held before: the first edit of a run is the one that knows. */
export const queueUpdate = (library, { id, fields, base, title, type }) =>
  enqueue(library, { kind: 'update', key: `update:${id}`, id, fields, base, title, type, needs: [id].filter(isTemporaryId) },
    (old, op) => ({ ...op, fields: { ...old.fields, ...op.fields }, base: { ...op.base, ...old.base } }))

/** `value` without `id` in any list. Null when it was about `id` alone: a field, or a list with nothing left. */
function withoutId(value, id) {
  if (Array.isArray(value)) {
    if (!value.includes(id)) return value.map((item) => (item && typeof item === 'object' ? withoutId(item, id) ?? item : item))
    const rest = value.filter((item) => item !== id)
    return rest.length ? rest : null
  }
  if (!value || typeof value !== 'object') return value
  const copy = {}
  for (const [key, item] of Object.entries(value)) {
    if (item === id) return null
    const next = item && typeof item === 'object' ? withoutId(item, id) : item
    if (next === null && item !== null) return null
    copy[key] = next
  }
  return copy
}

/**
 * Something made here is deleted before the server ever heard of it: forget its
 * save, and take it out of the changes that mention it.
 */
export function dropTemporary(library, ids) {
  const put = []
  const remove = []
  for (const op of library.ops) {
    if (ids.includes(op.id)) {
      remove.push(op.seq)
      continue
    }
    const mentioned = ids.filter((id) => op.needs?.includes(id))
    if (!mentioned.length) continue
    const body = mentioned.reduce((value, id) => value && withoutId(value, id), op.request?.body ?? null)
    const isTarget = mentioned.some((id) => op.request?.path.includes(id))
    if (!body || isTarget) remove.push(op.seq)
    else put.push({ ...op, needs: op.needs.filter((id) => !ids.includes(id)), request: { ...op.request, body } })
  }
  return { put: { outbox: put }, remove: { outbox: remove } }
}

/** Whether the server may already have, or be working on, what was made here as `id`. */
export const wasSent = (library, id) => library.ops.some((op) => op.id === id && op.kind === 'create' && (op.status !== 'queued' || op.tries > 0))

/** Several `{ put, remove }` as one commit. */
export function together(...parts) {
  const commit = { put: {}, remove: {}, meta: {} }
  for (const part of parts) {
    for (const [store, records] of Object.entries(part.put || {})) (commit.put[store] ||= []).push(...records)
    for (const [store, keys] of Object.entries(part.remove || {})) (commit.remove[store] ||= []).push(...keys)
    Object.assign(commit.meta, part.meta)
  }
  return commit
}
