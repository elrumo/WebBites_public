/**
 * The date headings of the bookmark grid, by one of two rules
 * (`userOptions.groupByDate`):
 *
 * - `periods`, the ones Apple's Notes uses: Today, Yesterday, Previous 7 Days,
 *   Previous 30 Days, then this year's months, then years.
 * - `days`: every day on its own.
 *
 * Days are the reader's own calendar days.
 */
export const dateGroupings = ['off', 'periods', 'days']

const DAY = 24 * 60 * 60 * 1000

// As a UTC midnight, so a clock change doesn't make a day 23 or 25 hours long.
const dayNumber = (date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY

const pad = (number) => String(number).padStart(2, '0')

/** The group a date falls in: a relative one by name, or `2025`, `2026-10` or `2026-10-04`. */
export function dateGroup(value, grouping, now = new Date()) {
  let date = new Date(value ?? NaN)
  // A card still being saved has no date yet, and it is being saved now.
  if (Number.isNaN(date.getTime())) date = now

  const year = date.getFullYear()
  const month = `${year}-${pad(date.getMonth() + 1)}`
  if (grouping === 'days') return `${month}-${pad(date.getDate())}`

  const daysAgo = dayNumber(now) - dayNumber(date)
  if (daysAgo <= 0) return 'today'
  if (daysAgo === 1) return 'yesterday'
  if (daysAgo <= 7) return 'previous_7_days'
  if (daysAgo <= 30) return 'previous_30_days'
  return year === now.getFullYear() ? month : String(year)
}

/** What the heading of a year, a month or a day reads, in the reader's language. Null for a relative group. */
export function calendarLabel(group, locale) {
  if (!/^\d/.test(group)) return null
  const [year, month, day] = group.split('-').map(Number)
  const format = day
    ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
    : month ? { month: 'long' } : { year: 'numeric' }
  return new Intl.DateTimeFormat(locale, format).format(new Date(year, (month || 1) - 1, day || 1))
}

/**
 * Splits dates that are already in order into runs of the same group, as
 * `{ group, start, end }`. Later pages only add runs, or lengthen the last one.
 */
export function groupByDate(dates, grouping, now = new Date()) {
  const runs = []
  dates.forEach((date, index) => {
    const group = dateGroup(date, grouping, now)
    const last = runs[runs.length - 1]
    if (last?.group === group) last.end = index + 1
    else runs.push({ group, start: index, end: index + 1 })
  })
  return runs
}
