#!/usr/bin/env bun
/**
 * Gives every saved Amazon bookmark its product (price, gallery, rating,
 * reviews), the same way a fresh save gets one (see `server/utils/productPage.ts`).
 * Amazon pages saved before that existed have a blank card: Amazon ships no
 * og:image, so the gallery is the only picture.
 *
 *   bun --env-file=.env run scripts/backfill-amazon-products.ts --dry
 *   bun --env-file=.env run scripts/backfill-amazon-products.ts
 *   bun --env-file=.env run scripts/backfill-amazon-products.ts --delay=5000 --limit=200
 *
 * Each row's stored page (`siteHtmlFile`) is read first, so most rows need no
 * request to Amazon. Only when that copy holds no product (a bot check, a page
 * saved before the HTML was kept) is the live page fetched, with `--delay`
 * (default 3000 ms) after each fetch so Amazon does not start answering with
 * captchas.
 *
 * `--dry` reads and parses everything but saves nothing.
 *
 * Idempotent: only rows with no `product` are touched, so a re-run retries
 * what failed and nothing else. Rows are walked in `createdAt` order, 30 days
 * at a time, so the URL match never scans the whole class. Saving a row
 * reindexes it but does not touch `saveStage`, so no webhook fires again.
 */
import Parse from 'parse/node.js'
import { productCardOf, productFromHtml } from '../server/utils/productPage'
import { safeFetch, readCappedBody } from '../server/utils/safeUrl'
import { BROWSER_HEADERS } from '../server/utils/contentExtraction'

if (!process.env.VITE_PARSE_URL || !process.env.VITE_PARSE_MASTER_KEY) {
  console.error('VITE_PARSE_URL and VITE_PARSE_MASTER_KEY are not set: run it with --env-file=<path to the API .env>')
  process.exit(1)
}
Parse.initialize(process.env.VITE_PARSE_ID as string, process.env.VITE_PARSE_JS_KEY as string, process.env.VITE_PARSE_MASTER_KEY as string)
Parse.serverURL = process.env.VITE_PARSE_URL as string

const arg = (name: string, fallback: number) => {
  const raw = process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1]
  return raw && Number.isFinite(Number(raw)) ? Number(raw) : fallback
}
const dry = process.argv.includes('--dry')
const delay = arg('delay', 3000)
const limit = arg('limit', Infinity)
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000
const PAGE = 200
const MAX_BYTES = 5 * 1024 * 1024

// amazon.com, smile.amazon.de, amazon.co.uk, amazon.com.br, and the amzn.to / amzn.eu / a.co
// short links; not amazon.science or amazon.jobs.
const AMAZON_URL = /^https?:\/\/([^/?#]*\.)?(amazon\.(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})|amzn\.[a-z]+|a\.co)([/?#:]|$)/i
// A product page (or a short link to one); the home page and searches have no product to find.
const PRODUCT_PATH = /\/(dp|gp\/product|gp\/aw\/d|exec\/obidos\/asin)\/|^https?:\/\/(amzn\.[a-z]+|a\.co)\//i

const base = () =>
  new Parse.Query('websites')
    .matches('url', AMAZON_URL)
    .doesNotExist('product')
    .notEqualTo('isDeleted', true)
    .select('url', 'siteHtmlFile', 'siteHtmlFileUrl', 'OGImage', 'siteDescription', 'subType')

const readHtml = async (url: string, headers: Record<string, string> = {}) => {
  const response = await safeFetch(url, { headers, signal: AbortSignal.timeout(30000) })
  if (!response.ok) return ''
  return (await readCappedBody(response, MAX_BYTES, { truncate: true }))?.toString('utf8') || ''
}

const first = await new Parse.Query('websites').ascending('createdAt').select('createdAt').first({ useMasterKey: true })
if (!first) {
  console.log('no bookmarks')
  process.exit(0)
}

let from = first.createdAt as Date
const now = Date.now()
let found = 0, skipped = 0, fromStored = 0, fromLive = 0, failed = 0

windows: while (from.getTime() <= now) {
  const to = new Date(from.getTime() + WINDOW_MS)
  let lastId: string | undefined
  while (true) {
    const query = base().greaterThanOrEqualTo('createdAt', from).lessThan('createdAt', to).ascending('objectId').limit(PAGE)
    if (lastId) query.greaterThan('objectId', lastId)
    const rows = await query.find({ useMasterKey: true })
    if (!rows.length) break
    lastId = rows[rows.length - 1].id

    for (const row of rows.slice(0, limit - found)) {
      found++
      const url = row.get('url') as string
      if (!PRODUCT_PATH.test(url)) { skipped++; continue }
      try {
        const storedUrl = row.get('siteHtmlFile')?.url?.() || row.get('siteHtmlFileUrl')
        let product = storedUrl ? productFromHtml(await readHtml(storedUrl).catch(() => ''), url) : null
        if (product) fromStored++
        else {
          product = productFromHtml(await readHtml(url, BROWSER_HEADERS).catch(() => ''), url)
          if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
          if (product) fromLive++
        }
        if (!product) {
          failed++
          console.log(`no product  ${row.id}  ${url}`)
          continue
        }
        console.log(`${dry ? 'would attach' : 'attached'}  ${row.id}  "${product.name.slice(0, 60)}"  ${product.priceText}  ${product.images.length} pictures`)
        if (dry) continue
        // What a fresh save sets (saveBookmark's getWebsiteDescription).
        row.set('product', product)
        row.set('productCard', productCardOf(product))
        row.set('subType', [...new Set([...(row.get('subType') || []), 'shopping'])])
        if (!row.get('OGImage') && product.images[0]) row.set('OGImage', product.images[0])
        if (!row.get('siteDescription') && product.description) row.set('siteDescription', product.description.slice(0, 1200))
        // Amazon's <title> is "Amazon.com: <name> : Electronics".
        if (product.source === 'amazon') row.set('siteTitle', product.name)
        await row.save(null, { useMasterKey: true })
      } catch (error: any) {
        failed++
        console.warn(`failed  ${row.id}  ${url}: ${error?.message || error}`)
      }
    }
    if (found >= limit) break windows
    if (rows.length < PAGE) break
  }
  from = to
}

console.log(`${dry ? 'dry run: ' : ''}${found} Amazon bookmarks without a product, ${skipped} not product pages, ${fromStored} from the stored page, ${fromLive} fetched live, ${failed} without one`)
process.exit(0)
