import Parse from 'parse/node.js'
import { defineHandler, readBody, HTTPError } from 'nitro/h3'
import { htmlSourceManager } from '../../../utils/htmlSourceManager.js'
import { getSiteById } from '../../../utils/serverUtils.js'
import { validateInternalApiKey } from '../../../utils/api-keys'
import { askJev } from '../../../utils/aiClients'
import { jevOn, pickPrice, productRequest, readProductCheck, PRODUCT_AT } from '../../../utils/jevJudgments'
import { applyProduct, pageFacts, productFromHtml, productFromPage, type Product } from '../../../utils/productPage'
import { parseAppUrl } from '../../../utils/appListing'
import { defineRouteMeta } from 'nitro'

Parse.initialize(process.env.VITE_PARSE_ID as string, process.env.VITE_PARSE_JS_KEY as string, process.env.VITE_PARSE_MASTER_KEY as string)
Parse.serverURL = process.env.VITE_PARSE_URL as string

defineRouteMeta({
  openAPI: {
    tags: ['Content'],
    summary: 'Turn a saved shop page into a product bookmark',
    description: 'Internal pipeline stage, run on every saved page. Reads the page\'s own product markup (Amazon, schema.org Product); a page without any is asked of Jev, which says whether it is one product for sale and picks its price from the amounts the page prints. On success the row gets `product`, `productCard` and the `shopping` subType; otherwise it is left as it was.',
    requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['savedSiteId'], properties: { savedSiteId: { type: 'string' } } } } } },
    responses: { 200: { description: '`{ success, extracted, source?, reason? }`' }, 403: { description: 'Internal API key required.' } },
  },
})

/** Types that are no shop page: notes, files, media searches, recipes. */
const NOT_A_PAGE = new Set(['textNote', 'image', 'pdf', 'audio', 'movie', 'game', 'drawing', 'recipe'])

export default defineHandler(async (event) => {
  const raw = await readBody(event)
  const body = raw?.websiteData || raw || {}
  // Only the pipeline names a row.
  if (!validateInternalApiKey(event)) throw new HTTPError({ statusCode: 403, statusMessage: 'savedSiteId requires the internal API key' })
  if (!body.savedSiteId) throw new HTTPError({ statusCode: 400, statusMessage: 'No savedSiteId provided' })

  // Not caught: a Jev outage fails the job, and the queue retries it.
  const savedSite = await getSiteById(body.savedSiteId, 'extractProduct')
  if (!savedSite) return { success: false, extracted: false, reason: 'not found' }
  return await extractProduct(savedSite as Parse.Object)
})

const skip = (reason: string) => ({ success: true, extracted: false, reason })

async function extractProduct(savedSite: Parse.Object) {
  const type = savedSite.get('type') || 'website'
  if (NOT_A_PAGE.has(type)) return skip(`type ${type}`)
  // The save read the page's markup already, or an earlier run did.
  if (savedSite.get('product')?.name) return skip('has a product')
  if (savedSite.get('contentWalled')) return skip('content walled')

  const url: string = savedSite.get('url') || ''
  // App Store and Google Play links get their own app card.
  if (parseAppUrl(url)) return skip('app store')
  // The stored page: the device's or the extension's copy, or the real page
  // getPageContent kept when the first fetch only got a bot check.
  const html = await htmlSourceManager.getSharedHtmlContent(savedSite.id, { removeHtml: false, funcName: 'extractProduct' })
  if (typeof html !== 'string' || !html) return skip('no page')

  // 1. The page's own product markup: exact, and free.
  const marked = productFromHtml(html, url)
  if (marked) return await save(savedSite, marked)

  // 2. Any other page: Jev says whether it is one product for sale, and picks
  //    its price from the amounts printed around its name.
  if (!jevOn('JEV_PRODUCT')) return skip('jev off')
  const facts = pageFacts(html, url)
  if (!facts?.name) return skip('no name')
  // Only what this page says: the row's title and body can come from another
  // copy (the device's, or a rendered fetch), and a bot check stored here must
  // not borrow a real page's text to pass as a product.
  const response = await askJev(productRequest({
    url,
    title: facts.name,
    text: facts.description,
    nearName: facts.nearName,
    // A price in the page's meta tags needs no choosing.
    prices: facts.metaPrice ? [] : facts.prices.map((p) => p.text),
  }), 'extractProduct')
  const p = readProductCheck(response)
  if (p === undefined || p < PRODUCT_AT) return skip(`jev: not a product (${p?.toFixed(2)})`)

  const product = productFromPage(facts, url, facts.metaPrice ?? pickPrice(response, facts.prices))
  if (!product) return skip('no price or picture')
  return await save(savedSite, product)
}

async function save(savedSite: Parse.Object, product: Product) {
  applyProduct(savedSite, product)
  await savedSite.save(null, { useMasterKey: true })
  return { success: true, extracted: true, source: product.source }
}
