/** Index fields that nothing in the app reads. `title` repeats `siteTitle`. */
const UNREAD_FIELDS = [
  'title', 'baseUrl', 'metaData', 'favorited', 'deletedAt', 'userId',
  'colorNames', 'colorCategories', 'colorDescription'
]

/**
 * Search hits without the fields nothing reads.
 *
 * Both ways a hit reaches the grid go through here, the server render and
 * `/api/v1/search`, so that the refresh behind a rendered page finds the same
 * cards and has nothing to redraw.
 */
export const slimHits = (hits: Record<string, any>[]) => hits.map((hit) => {
  const slim = { ...hit }
  for (const field of UNREAD_FIELDS) delete slim[field]
  return slim
})
