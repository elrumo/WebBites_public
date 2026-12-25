/**
 * Custom digest API calls, types and the viewer-style preference.
 * Thin wrapper over useBackendFetch(), like useRssFeeds(). Every digest is
 * stored on the server as one `DigestPayload` (see webbites-backend
 * server/utils/digestCore.ts) and every design in components/digest renders
 * that same payload.
 */
import type { InjectionKey } from 'vue'

export type DigestStyle = 'classic' | 'magazine' | 'stories' | 'bento'
export const DIGEST_STYLES: DigestStyle[] = ['classic', 'magazine', 'stories', 'bento']

export interface DigestItem {
  id: string
  title: string
  link: string
  source: string
  sourceIcon: string | null
  image: string | null
  publishedAt: string | null
  blurb: string
}

export interface DigestSection {
  id: string
  heading: string
  blurb: string
  items: DigestItem[]
}

export interface DigestPayload {
  version: 1
  title: string
  tagline: string
  intro: string
  period: { from: string; to: string }
  sections: DigestSection[]
  stats: { items: number; feeds: number; readingMinutes: number }
  ai: { source: 'server' | 'device' | 'fallback'; model: string | null }
}

export interface DigestSummary {
  id: string
  title: string
  tagline: string
  aiSource: 'server' | 'device' | 'fallback'
  itemCount: number
  periodFrom: string | null
  periodTo: string | null
  createdAt: string | null
  cover: string | null
}

export interface DigestSettings {
  enabled: boolean
  frequency: 'morning' | 'daily' | 'weekly'
  time: string
  weekday: number
  timezone: string
  delivery: { inApp: boolean; notification: boolean; email: boolean }
  aiSource: 'server' | 'device'
  /** False on the free plan: `aiSource: 'server'` then writes the plain, no-AI digest. */
  serverAiAllowed?: boolean
  style: DigestStyle
  statsEmail: 'weekly' | 'monthly' | 'off'
  nextRunAt: string | null
  lastRunAt: string | null
  lastError: string | null
  statsNextRunAt: string | null
  feedUrl: string
}

export interface BookmarkStats {
  period: 'weekly' | 'monthly' | 'year'
  from: string
  to: string
  timezone: string
  total: number
  previousTotal: number
  change: number | null
  allTime: number
  types: Array<{ type: string; count: number; pct: number }>
  topTags: Array<{ tag: string; count: number }>
  topDomains: Array<{ domain: string; count: number }>
  heatmap: Array<{ date: string; count: number }>
  rhythm: { weekdays: number[]; hours: number[]; busiestWeekday: number | null; busiestHour: number | null }
  streak: { current: number; longest: number }
  bookmarkerType: { id: string; title: string; blurb: string }
  highlights: Array<{ title: string; url: string | null; summary: string | null }>
  activity?: {
    opened: number
    unopened: number
    articlesRead: number
    todosDone: number
    todosOpen: number
  }
  summary: string
}

export const useDigest = () => {
  const { backendFetch } = useBackendFetch()

  const fetchSettings = () => backendFetch<{ settings: DigestSettings }>('digest/settings')

  const updateSettings = (patch: Partial<Omit<DigestSettings, 'delivery'>> & { delivery?: Partial<DigestSettings['delivery']> }) =>
    backendFetch<{ settings: DigestSettings }>('digest/settings', { method: 'PUT', body: patch })

  const listDigests = (before?: string | null) =>
    backendFetch<{ digests: DigestSummary[]; nextBefore: string | null }>('digest', {
      query: before ? { before } : {}
    })

  const fetchDigest = (id: string) =>
    backendFetch<{ digest: DigestSummary & { payload: DigestPayload } }>(`digest/${id}`)

  const deleteDigest = (id: string) => backendFetch(`digest/${id}`, { method: 'DELETE' })

  /** Writes one now. 429 inside the ten-minute cooldown. */
  const generateDigest = () =>
    backendFetch<{ digest: (DigestSummary & { payload: DigestPayload }) | null; skipped: string | null; emailed: boolean }>(
      'digest/generate',
      { method: 'POST' }
    )

  const rotateFeed = () => backendFetch<{ settings: DigestSettings }>('digest/feed/rotate', { method: 'POST' })

  const fetchStats = (period: 'weekly' | 'monthly' | 'year', timezone?: string) =>
    backendFetch<{ stats: BookmarkStats }>('digest/stats', { query: { period, ...(timezone ? { timezone } : {}) } })

  const emailMe = (body: { kind: 'stats' } | { kind: 'digest'; id: string }) =>
    backendFetch<{ sent: boolean }>('digest/email', { method: 'POST', body })

  return {
    fetchSettings, updateSettings, listDigests, fetchDigest, deleteDigest,
    generateDigest, rotateFeed, fetchStats, emailMe
  }
}

/** Lets a design hand a tapped story to whatever shows the digest; the app's pane opens it beside the list. */
export const DIGEST_OPEN_STORY: InjectionKey<(item: DigestItem) => void> = Symbol('digest-open-story')

/**
 * Click handler for a story's link. A plain click opens the story in the app;
 * a modified or middle click keeps the browser's own new-tab behaviour, and so
 * does a design shown where nothing opens stories.
 */
export const useDigestStoryClick = () => {
  const open = inject(DIGEST_OPEN_STORY, null)
  return (event: MouseEvent, item: DigestItem) => {
    if (!open || event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    open(item)
  }
}

/**
 * The style the viewer opens in: the URL (old links carry `?style=`), else the
 * last one picked, else the saved default. `hasPreference` says whether the
 * first two spoke, so a caller that loads the saved default later knows
 * whether it may apply it.
 */
export const useDigestStyle = (fallback: DigestStyle = 'magazine') => {
  const route = useRoute()
  const stored = useCookie<DigestStyle | null>('digest.style', { default: () => null, maxAge: 60 * 60 * 24 * 365 })
  const fromUrl = String(route.query.style || '')
  const hasUrl = (DIGEST_STYLES as string[]).includes(fromUrl)
  const hasStored = !!stored.value && DIGEST_STYLES.includes(stored.value)
  const hasPreference = hasUrl || hasStored
  const style = ref<DigestStyle>(hasUrl ? (fromUrl as DigestStyle) : hasStored ? (stored.value as DigestStyle) : fallback)
  watch(style, (next) => { stored.value = next })
  return { style, hasPreference }
}
