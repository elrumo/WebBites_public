#!/usr/bin/env bun
/**
 * Gives every saved shop page its product (price, gallery, rating, reviews),
 * the same way a fresh save gets one (see `server/utils/productPage.ts`):
 * Amazon's own markup, or the schema.org `Product` most other shops (Shopify,
 * WooCommerce, big retailers) put in their JSON-LD. Pages saved before that
 * existed have no product, and Amazon ones a blank card (no og:image).
 *
 *   bun --env-file=.env run scripts/backfill-products.ts --dry
 *   bun --env-file=.env run scripts/backfill-products.ts
 *   bun --env-file=.env run scripts/backfill-products.ts --delay=5000 --limit=2000
 *
 * Every website bookmark with no `product` is looked at. Its stored page
 * (`siteHtmlFile`) is read first, so most rows need no request to the shop.
 * Only a known shop page (an Amazon product link, or a row already typed
 * `shopping`) whose stored copy holds no product is fetched live, one at a
 * time with `--delay` (default 3000 ms) after each, so shops do not start
 * answering with captchas. Any other page is only ever read from its copy.
 * `--dry` reads and parses everything but saves nothing.
 *
 * Idempotent: only rows with no `product` are touched, so a re-run retries
 * what failed and nothing else. Rows are walked in `createdAt` order, 30 days
 * at a time. Saving a row reindexes it but does not touch `saveStage`, so no
 * webhook fires again.
 */
import Parse from 'parse/node.js'
import { productCardOf, productFromHtml, type Product } from '../server/utils/productPage'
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
const STORED_CONCURRENCY = 8
const MAX_BYTES = 5 * 1024 * 1024

// An Amazon product page or short link (amazon.com, amazon.co.uk, amazon.com.br, amzn.to, a.co).
const AMAZON_PRODUCT = /^https?:\/\/([^/?#]*\.)?amazon\.(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})\/.*\/(dp|gp\/product|gp\/aw\/d|exec\/obidos\/asin)\/|^https?:\/\/(amzn\.[a-z]+|a\.co)\//i

type Row = Parse.Object

const base = () =>
  new Parse.Query('websites')
    .equalTo('type', 'website')
    .doesNotExist('product')
    .notEqualTo('isDeleted', true)
    .select('url', 'siteHtmlFile', 'siteHtmlFileUrl', 'OGImage', 'siteDescription', 'subType')

const readHtml = async (url: string, headers: Record<string, string> = {}) => {
  const response = await safeFetch(url, { headers, signal: AbortSignal.timeout(30000) })
  if (!response.ok) return ''
  return (await readCappedBody(response, MAX_BYTES, { truncate: true }))?.toString('utf8') || ''
}

const pool = async <T>(items: T[], n: number, fn: (item: T) => Promise<void>) => {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]) }))
}

const AMAZON_HOST = /^https?:\/\/([^/?#]*\.)?amazon\./i
// Amazon's home, search and sign-in pages are typed `shopping` too, but have no product.
const isKnownShop = (row: Row) => AMAZON_PRODUCT.test(row.get('url')) || (!AMAZON_HOST.test(row.get('url')) && (row.get('subType') || []).includes('shopping'))

let found = 0, fromStored = 0, fromLive = 0, noProduct = 0, failed = 0

/** What a fresh save sets (saveBookmark's getWebsiteDescription). */
const attach = async (row: Row, product: Product) => {
  console.log(`${dry ? 'would attach' : 'attached'}  ${row.id}  ${product.source}  "${product.name.slice(0, 60)}"  ${product.priceText}  ${product.images.length} pictures`)
  if (dry) return
  row.set('product', product)
  row.set('productCard', productCardOf(product))
  row.set('subType', [...new Set([...(row.get('subType') || []), 'shopping'])])
  if (!row.get('OGImage') && product.images[0]) row.set('OGImage', product.images[0])
  if (!row.get('siteDescription') && product.description) row.set('siteDescription', product.description.slice(0, 1200))
  // Amazon's <title> is "Amazon.com: <name> : Electronics".
  if (product.source === 'amazon') row.set('siteTitle', product.name)
  await row.save(null, { useMasterKey: true })
}

/** The stored copy; true when it held a product. */
const fromStoredPage = async (row: Row) => {
  const storedUrl = row.get('siteHtmlFile')?.url?.() || row.get('siteHtmlFileUrl')
  if (!storedUrl) return false
  const product = productFromHtml(await readHtml(storedUrl).catch(() => ''), row.get('url'))
  if (!product) return false
  await attach(row, product)
  fromStored++
  return true
}

/** The live page, for a known shop whose copy had nothing. */
const fromLivePage = async (row: Row) => {
  const product = productFromHtml(await readHtml(row.get('url'), BROWSER_HEADERS).catch(() => ''), row.get('url'))
  if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
  if (!product) {
    noProduct++
    console.log(`no product  ${row.id}  ${row.get('url')}`)
    return
  }
  await attach(row, product)
  fromLive++
}

const guarded = (fn: (row: Row) => Promise<unknown>) => async (row: Row) => {
  try { await fn(row) } catch (error: any) {
    failed++
    console.warn(`failed  ${row.id}  ${row.get('url')}: ${error?.message || error}`)
  }
}

const first = await new Parse.Query('websites').ascending('createdAt').select('createdAt').first({ useMasterKey: true })
if (!first) {
  console.log('no bookmarks')
  process.exit(0)
}

let from = first.createdAt as Date
const now = Date.now()

windows: while (from.getTime() <= now) {
  const to = new Date(from.getTime() + WINDOW_MS)
  let lastId: string | undefined
  while (true) {
    const query = base().greaterThanOrEqualTo('createdAt', from).lessThan('createdAt', to).ascending('objectId').limit(PAGE)
    if (lastId) query.greaterThan('objectId', lastId)
    const rows = await query.find({ useMasterKey: true })
    if (!rows.length) break
    lastId = rows[rows.length - 1].id

    const batch = rows.slice(0, limit - found)
    found += batch.length
    const live: Row[] = []
    await pool(batch, STORED_CONCURRENCY, guarded(async row => {
      if (!(await fromStoredPage(row)) && isKnownShop(row)) live.push(row)
    }))
    // One at a time, with the pause: these are requests to the shops.
    await pool(live, 1, guarded(fromLivePage))
    if (found >= limit) break windows
    if (rows.length < PAGE) break
  }
  from = to
}

console.log(`${dry ? 'dry run: ' : ''}${found} bookmarks without a product: ${fromStored} found in the stored page, ${fromLive} fetched live, ${noProduct} shop pages without one, ${failed} failed`)
process.exit(0)
