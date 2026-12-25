/**
 * To-dos, reminders and the opened state of a bookmark, and the library filters on them.
 *
 * A bookmark reaches the grid in two shapes: a search hit (`opened: true`, ISO strings, `''` for none) and
 * a live Parse row (`openedAt`, Dates, the key missing for none). Everything here takes either.
 *
 * The columns and what the server does with them: apps/parse/src/todoState.js.
 */

const toDate = (value) => {
  const date = value ? new Date(value.iso ?? value) : null
  return date && !Number.isNaN(date.getTime()) ? date : null
}

/** `'todo'`, `'done'`, or null for a bookmark that is not a to-do. */
export const todoStatusOf = (site) => (site?.todoStatus === 'todo' || site?.todoStatus === 'done' ? site.todoStatus : null)

export const isOpened = (site) => Boolean(site?.opened || site?.openedAt)

/** The pending reminder as `{ at: Date, via: 'email' | 'notification' }`, or null. An app that rings by itself (`device`) is a notification too. */
export const reminderOf = (site) => {
  const at = toDate(site?.remindAt)
  return at ? { at, via: site.remindVia === 'email' ? 'email' : 'notification' } : null
}

// ── Filters ──────────────────────────────────────────────────────────

/** `any` is every to-do, done or not. */
export const TODO_FILTERS = ['any', 'todo', 'done']
export const OPENED_FILTERS = ['opened', 'unopened']

/** The search clauses for the two filters; null means "everything". */
export const stateClauses = ({ todo = null, opened = null } = {}) => [
  todo === 'any' ? 'todoStatus IN ["todo", "done"]' : todo && `todoStatus = "${todo}"`,
  // Not `= false`: a bookmark indexed before this existed has no `opened` at all.
  opened === 'opened' ? 'opened = true' : opened && 'opened != true'
].filter(Boolean)

/** The same filters on a bookmark in hand. */
export const matchesState = (site, { todo = null, opened = null } = {}) => {
  const status = todoStatusOf(site)
  if (todo && (todo === 'any' ? !status : status !== todo)) return false
  return !opened || isOpened(site) === (opened === 'opened')
}

// ── Reminder times ───────────────────────────────────────────────────

const atHour = (date, hour, addDays = 0) => {
  const at = new Date(date)
  at.setDate(at.getDate() + addDays)
  at.setHours(hour, 0, 0, 0)
  return at
}

/** The one-click times, soonest first: this evening (until 17:00), tomorrow, the weekend, next week. */
export const reminderPresets = (now = new Date()) => {
  const day = now.getDay()
  const presets = []
  if (now.getHours() < 17) presets.push({ key: 'evening', at: atHour(now, 18) })
  presets.push({ key: 'tomorrow', at: atHour(now, 9, 1) })
  // Saturday is "tomorrow" on a Friday, and over by Sunday.
  if (day >= 1 && day <= 4) presets.push({ key: 'weekend', at: atHour(now, 9, 6 - day) })
  // Monday is "tomorrow" on a Sunday.
  if (day !== 0) presets.push({ key: 'next_week', at: atHour(now, 9, 8 - day) })
  return presets
}

/** A date as `<input type="datetime-local">` takes it: local time, to the minute. */
export const toLocalInput = (date) => {
  const two = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`
}
