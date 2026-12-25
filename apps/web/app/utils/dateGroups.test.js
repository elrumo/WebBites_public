import { describe, expect, test } from 'bun:test'
import { calendarLabel, dateGroup, groupByDate } from './dateGroups.js'

const now = new Date(2026, 11, 25, 9, 30)
const at = (...parts) => new Date(...parts).toISOString()

describe('dateGroup', () => {
  test('goes by calendar days, not by hours', () => {
    expect(dateGroup(at(2026, 11, 25, 0, 0), 'periods', now)).toBe('today')
    expect(dateGroup(at(2026, 11, 24, 23, 59), 'periods', now)).toBe('yesterday')
    expect(dateGroup(at(2026, 11, 23, 23, 59), 'periods', now)).toBe('previous_7_days')
  })

  test('changes group where it says it does', () => {
    expect(dateGroup(at(2026, 11, 18), 'periods', now)).toBe('previous_7_days')
    expect(dateGroup(at(2026, 11, 17, 23, 59), 'periods', now)).toBe('previous_30_days')
    expect(dateGroup(at(2026, 10, 25), 'periods', now)).toBe('previous_30_days')
    expect(dateGroup(at(2026, 10, 24, 23, 59), 'periods', now)).toBe('2026-11')
    expect(dateGroup(at(2026, 0, 1), 'periods', now)).toBe('2026-01')
    expect(dateGroup(at(2025, 11, 31, 23, 59), 'periods', now)).toBe('2025')
  })

  test('early in January the last weeks of December are still recent', () => {
    const january = new Date(2027, 0, 5)
    expect(dateGroup(at(2026, 11, 31), 'periods', january)).toBe('previous_7_days')
    expect(dateGroup(at(2026, 11, 10), 'periods', january)).toBe('previous_30_days')
    expect(dateGroup(at(2026, 11, 1), 'periods', january)).toBe('2026')
  })

  test('every day across the clock changes is one day', () => {
    for (let day = 1; day < 365; day++) {
      expect(dateGroup(new Date(2026, 0, day), 'periods', new Date(2026, 0, day + 1))).toBe('yesterday')
      expect(dateGroup(new Date(2026, 0, day, 23, 30), 'periods', new Date(2026, 0, day + 7, 0, 30))).toBe('previous_7_days')
    }
  })

  test('by day, every date is its own', () => {
    expect(dateGroup(at(2026, 11, 25, 0, 0), 'days', now)).toBe('2026-12-25')
    expect(dateGroup(at(2026, 11, 24, 23, 59), 'days', now)).toBe('2026-12-24')
    expect(dateGroup(at(2024, 1, 3), 'days', now)).toBe('2024-02-03')
    expect(dateGroup(undefined, 'days', now)).toBe('2026-12-25')
  })

  test('no date, or one ahead of this clock, is today', () => {
    for (const value of [undefined, null, '', 'nonsense', at(2026, 11, 26)]) expect(dateGroup(value, 'periods', now)).toBe('today')
  })
})

describe('groupByDate', () => {
  const dates = [undefined, at(2026, 11, 25), at(2026, 11, 20), at(2026, 11, 19), at(2026, 5, 2), at(2024, 5, 2), at(2024, 1, 2)]

  test('covers the list in order, without gaps', () => {
    expect(groupByDate(dates, 'periods', now)).toEqual([
      { group: 'today', start: 0, end: 2 },
      { group: 'previous_7_days', start: 2, end: 4 },
      { group: '2026-06', start: 4, end: 5 },
      { group: '2024', start: 5, end: 7 }
    ])
    expect(groupByDate([], 'periods', now)).toEqual([])
  })

  test('a later page never moves an earlier heading', () => {
    const starts = (list, grouping) => groupByDate(list, grouping, now).map((run) => run.start)
    for (const grouping of ['periods', 'days']) {
      for (let length = 1; length < dates.length; length++) {
        const shorter = starts(dates.slice(0, length), grouping)
        expect(starts(dates, grouping).slice(0, shorter.length)).toEqual(shorter)
      }
    }
  })
})

test('headings read in the language of the app', () => {
  expect(calendarLabel('2026-10', 'en-GB')).toBe('October')
  expect(calendarLabel('2026-10', 'es-ES')).toBe('octubre')
  expect(calendarLabel('2024', 'en-GB')).toBe('2024')
  expect(calendarLabel('2024', 'ja')).toBe('2024年')
  expect(calendarLabel('2026-12-24', 'en-GB')).toMatch(/^Thursday,? 24 December 2026$/)
  expect(calendarLabel('2026-12-24', 'ca')).toMatch(/^dijous, 24 (de )?desembre (del? )?2026$/)
  expect(calendarLabel('today', 'en-GB')).toBeNull()
})
