// node app/utils/todos.test.js
import assert from 'node:assert/strict'
import { isOpened, matchesState, reminderOf, reminderPresets, stateClauses, toLocalInput, todoStatusOf } from './todos.js'

// Both shapes of a bookmark: a search hit and a live Parse row.
assert.equal(todoStatusOf({ todoStatus: 'todo' }), 'todo')
assert.equal(todoStatusOf({ todoStatus: '' }), null)
assert.equal(todoStatusOf({}), null)
assert.equal(isOpened({ opened: true }), true)
assert.equal(isOpened({ openedAt: new Date() }), true)
assert.equal(isOpened({ opened: false }), false)

assert.equal(reminderOf({ remindAt: '', remindVia: '' }), null)
assert.equal(reminderOf({ remindAt: 'soon' }), null)
const iso = '2026-12-31T09:00:00.000Z'
for (const remindAt of [iso, new Date(iso), { __type: 'Date', iso }]) {
  assert.deepEqual(reminderOf({ remindAt, remindVia: 'email' }), { at: new Date(iso), via: 'email' })
}
assert.equal(reminderOf({ remindAt: iso, remindVia: 'device' }).via, 'notification')

// Filters: nothing chosen adds nothing, and the clause and the check in hand agree.
assert.deepEqual(stateClauses(), [])
assert.deepEqual(stateClauses({ todo: 'any', opened: 'unopened' }), ['todoStatus IN ["todo", "done"]', 'opened != true'])
assert.deepEqual(stateClauses({ todo: 'done', opened: 'opened' }), ['todoStatus = "done"', 'opened = true'])
assert.ok(matchesState({}, {}))
assert.ok(matchesState({ todoStatus: 'done' }, { todo: 'any' }) && !matchesState({}, { todo: 'any' }))
assert.ok(matchesState({ todoStatus: 'todo' }, { todo: 'todo' }) && !matchesState({ todoStatus: 'todo' }, { todo: 'done' }))
assert.ok(matchesState({}, { opened: 'unopened' }) && !matchesState({ opened: true }, { opened: 'unopened' }))

// Presets: local times, all ahead of now, in order, and no two for the same day.
const keys = (now) => reminderPresets(now).map((p) => p.key)
assert.deepEqual(keys(new Date(2026, 11, 23, 10)), ['evening', 'tomorrow', 'weekend', 'next_week']) // Wednesday
assert.deepEqual(keys(new Date(2026, 11, 23, 20)), ['tomorrow', 'weekend', 'next_week'])
assert.deepEqual(keys(new Date(2026, 11, 25, 20)), ['tomorrow', 'next_week']) // Friday: tomorrow is the weekend
assert.deepEqual(keys(new Date(2026, 11, 27, 20)), ['tomorrow']) // Sunday: tomorrow is next week
for (let hour = 0; hour < 24 * 14; hour++) {
  const now = new Date(2026, 11, 21, hour, 30)
  const presets = reminderPresets(now)
  const days = presets.map((p) => p.at.toDateString())
  assert.equal(new Set(days).size, days.length, `${now}`)
  presets.forEach((p, i) => assert.ok(p.at > (presets[i - 1]?.at ?? now), `${now} ${p.key}`))
}
assert.equal(toLocalInput(new Date(2026, 0, 5, 7, 3)), '2026-01-05T07:03')

console.log('todos: ok')
