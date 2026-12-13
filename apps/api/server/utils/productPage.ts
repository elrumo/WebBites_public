/**
 * A shop page's product: price, pictures, description, rating and reviews.
 *
 * Three sources, best first:
 *  - Amazon's own markup. Amazon ships no schema.org JSON-LD and no `og:image`,
 *    which is why its bookmarks used to save with a blank card: the pictures
 *    are only in the gallery script (`'colorImages'`) and `#landingImage`.
 *  - A schema.org `Product` in the page's JSON-LD, which most other shops
 *    (Shopify, WooCommerce, big retailers) publish for search engines.
 *  - Any other page (`pageFacts` + `productFromPage`): its heading, pictures
 *    and the amounts it prints. Only once Jev has called the page a product
 *    and picked which amount is the price (extractProduct).
 *
 * Pure: HTML in, a `Product` (or null) out. Stored as `websites.product` and
 * shown by the web modal's ProductView.
 */
import { JSDOM, VirtualConsole } from 'jsdom'
import { asArray, jsonLdNodes, plain } from './recipeJsonLd'

export interface ProductReview {
  author: string
  /** Stars out of 5. */
  rating: number | null
  title: string
  body: string
  /** As the shop printed it ("Reviewed in Germany on 3 May 2026"). */
  date: string
}

export interface Product {
  /** `page`: any other shop page, read by `pageFacts` once Jev called it a product. */
  source: 'amazon' | 'jsonld' | 'page'
  name: string
  brand: string
  price: number | null
  /** ISO code from JSON-LD, or the symbol Amazon prints ("€"). */
  currency: string
  /** The price as the shop shows it, for display ("€26.99"). */
  priceText: string
  availability: string
  images: string[]
  description: string
  features: string[]
  details: Array<{ label: string; value: string }>
  /** Out of 5. */
  rating: number | null
  ratingCount: number | null
  reviews: ProductReview[]
  url: string
}

/**
 * What a product card draws: the first picture, the name and the price. Rides
 * in list queries and search documents (`productCard`); the full `product` is
 * fetched when the modal opens.
 */
export interface ProductCard {
  image: string
  name: string
  price: number | null
  currency: string
  priceText: string
  rating: number | null
  ratingCount: number | null
}

export const productCardOf = (p: Product): ProductCard => ({
  image: p.images[0] || '',
  name: p.name,
  price: p.price,
  currency: p.currency,
  priceText: p.priceText,
  rating: p.rating,
  ratingCount: p.ratingCount,
})

/**
 * What a product sets on its bookmark row, for a writer that has no save's
 * metadata to go through (enrichBookmark's late device page, the backfill).
 */
export function applyProduct(row: { get(key: string): any; set(key: string, value: any): unknown }, product: Product) {
  row.set('product', product)
  row.set('productCard', productCardOf(product))
  // `product` stays out of list queries; this is how a client knows to offer its Product view.
  row.set('subType', [...new Set([...(row.get('subType') || []), 'shopping'])])
  if (!row.get('OGImage') && product.images[0]) row.set('OGImage', product.images[0])
  if (!row.get('siteDescription') && product.description) row.set('siteDescription', product.description.slice(0, 1200))
  // Amazon's <title> is "Amazon.com: <name> : Electronics".
  if (product.source === 'amazon') row.set('siteTitle', product.name)
}

export const PRODUCT_LIMITS = { images: 20, features: 20, details: 20, reviews: 10, description: 5000, reviewBody: 2000, text: 300 }

const cap = (value: string, max = PRODUCT_LIMITS.text) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value)
const fold = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim()
const isHttp = (value: unknown): value is string => typeof value === 'string' && /^https?:\/\//i.test(value.trim())

/** "4.6 out of 5 stars", "4,6 von 5 Sternen", "4.5" → 4.6 / 4.6 / 4.5. */
export function parseRating(value: unknown): number | null {
  const m = String(value ?? '').match(/\d+(?:[.,]\d+)?/)
  if (!m) return null
  const n = Number(m[0].replace(',', '.'))
  return Number.isFinite(n) && n >= 0 && n <= 5 ? n : null
}

/** "(46,642)", "46.642 Sternebewertungen", "1 234" → 46642 / 46642 / 1234. */
export function parseCount(value: unknown): number | null {
  const digits = String(value ?? '').match(/\d[\d.,\s\u00a0\u202f]*/)?.[0].replace(/\D/g, '')
  const n = digits ? Number(digits) : NaN
  return Number.isFinite(n) && n > 0 ? n : null
}

/** "29.99", 29.99, "1.299,00" → a number, or null. */
export function parsePrice(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null
  let s = String(value ?? '').replace(/[^\d.,]/g, '')
  if (!s) return null
  // The last separator followed by exactly two digits is the decimal point.
  const decimal = s.match(/[.,](\d{1,2})$/)
  s = decimal ? `${s.slice(0, decimal.index).replace(/[.,]/g, '')}.${decimal[1]}` : s.replace(/[.,]/g, '')
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

const unique = (values: string[]) => [...new Set(values.filter(Boolean))]

// ── JSON-LD ─────────────────────────────────────────────────────────────

const isProductNode = (node: Record<string, unknown>) =>
  asArray(node['@type']).some((t) => typeof t === 'string' && /(^|\/)(Product|ProductGroup|IndividualProduct)$/.test(t))

const nameOf = (value: unknown): string => {
  for (const v of asArray(value)) {
    const text = typeof v === 'string' ? v : (v as any)?.name
    if (typeof text === 'string' && plain(text)) return plain(text)
  }
  return ''
}

const imagesOf = (value: unknown): string[] =>
  asArray(value).flatMap((v) => {
    const url = typeof v === 'string' ? v : (v as any)?.url ?? (v as any)?.contentUrl
    return isHttp(url) ? [url.trim()] : []
  })

/** "https://schema.org/InStock" → "In stock". */
const availabilityOf = (value: unknown) =>
  typeof value === 'string' ? value.replace(/^.*\//, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^(\w)(.*)$/, (_, a, b) => a + b.toLowerCase()) : ''

// News posts, reviews and app sites mark up a Product only to get stars or a price in search results.
const isNotAShopNode = (node: Record<string, unknown>) =>
  asArray(node['@type']).some((t) => typeof t === 'string' && /(^|\/)(\w*Article|BlogPosting|SoftwareApplication|WebApplication|MobileApplication)$/.test(t))

function fromJsonLd(html: string, url: string): Product | null {
  const nodes = [...jsonLdNodes(html)]
  if (nodes.some(isNotAShopNode)) return null
  for (const node of nodes) {
    if (!isProductNode(node)) continue
    // A ProductGroup carries its variants under hasVariant; the first one has the offer.
    const variant = asArray(node.hasVariant)[0] as Record<string, unknown> | undefined
    const offer = asArray(node.offers ?? variant?.offers)[0] as Record<string, any> | undefined
    const priceSpec = asArray(offer?.priceSpecification)[0] as Record<string, any> | undefined
    const price = parsePrice(offer?.price ?? offer?.lowPrice ?? priceSpec?.price)
    const currency = String(offer?.priceCurrency ?? priceSpec?.priceCurrency ?? '').trim()
    const aggregate = node.aggregateRating as Record<string, unknown> | undefined

    const product: Product = {
      source: 'jsonld',
      name: plain(String(node.name ?? '')),
      brand: nameOf(node.brand) || nameOf(node.manufacturer),
      price,
      currency,
      priceText: price == null ? '' : formatPrice(price, currency),
      availability: availabilityOf(offer?.availability),
      images: unique([...imagesOf(node.image), ...imagesOf(variant?.image)]),
      description: plain(String(node.description ?? '')),
      features: [],
      details: [],
      rating: parseRating(aggregate?.ratingValue),
      ratingCount: parseCount(aggregate?.reviewCount ?? aggregate?.ratingCount),
      reviews: asArray(node.review).map((r: any) => ({
        author: nameOf(r?.author),
        rating: parseRating(r?.reviewRating?.ratingValue),
        title: plain(String(r?.name ?? '')),
        body: plain(String(r?.reviewBody ?? r?.description ?? '')),
        date: String(r?.datePublished ?? ''),
      })).filter((r) => r.body || r.title),
      url,
    }
    // Something for sale has a price; a Product with only stars is a site asking for them in search.
    if (product.name && price) return product
  }
  return null
}

function formatPrice(price: number, currency: string): string {
  if (/^[A-Z]{3}$/.test(currency)) {
    try { return new Intl.NumberFormat('en', { style: 'currency', currency }).format(price) } catch { /* unknown code */ }
  }
  return `${currency}${price.toFixed(2)}`
}

// ── Amazon ──────────────────────────────────────────────────────────────

/** The current variant's gallery, largest size of each, in the order Amazon shows it. */
function amazonGallery(html: string): string[] {
  const start = html.indexOf("'colorImages'")
  if (start < 0) return []
  const block = html.slice(start, html.indexOf('</script>', start))
  const initial = block.slice(0, block.indexOf("'colorToAsin'") > 0 ? block.indexOf("'colorToAsin'") : undefined)
  const urls: string[] = []
  // One entry per picture: hiRes when Amazon has it, else large.
  for (const entry of initial.matchAll(/\{"hiRes":(null|"[^"]*"),"thumb":(?:null|"[^"]*"),"large":"([^"]*)"/g)) {
    const hiRes = entry[1] === 'null' ? '' : entry[1].slice(1, -1)
    const url = hiRes || entry[2]
    if (isHttp(url)) urls.push(url)
  }
  return unique(urls)
}

/** `#landingImage`'s biggest rendition, for a page whose gallery script moved. */
function amazonLandingImage(doc: Document): string[] {
  const img = doc.querySelector('#landingImage, #imgBlkFront, #ebooksImgBlkFront, #main-image')
  if (!img) return []
  const hires = img.getAttribute('data-old-hires') || img.getAttribute('data-a-hires')
  if (isHttp(hires)) return [hires]
  try {
    const sizes = JSON.parse(img.getAttribute('data-a-dynamic-image') || '{}') as Record<string, [number, number]>
    const best = Object.entries(sizes).sort((a, b) => b[1][0] * b[1][1] - a[1][0] * a[1][1])[0]?.[0]
    if (isHttp(best)) return [best]
  } catch { /* not JSON */ }
  const src = img.getAttribute('src')
  return isHttp(src) ? [src] : []
}

/** "Visit the Apple Store" / "Brand: Amazon" → "Apple" / "Amazon". */
const bylineBrand = (byline: string) => byline.replace(/^Visit the (.+) Store$/i, '$1').replace(/^[^:]{1,20}:\s*/, '')

const text = (root: ParentNode, selector: string) => fold(root.querySelector(selector)?.textContent)

function fromAmazon(html: string, url: string): Product | null {
  // The desktop page names the product in #productTitle; the phone layout, which
  // is what the iPhone app renders and sends, in #title.
  if (!html.includes('id="productTitle"') && !(html.includes('id="title"') && html.includes('media-amazon.com'))) return null
  const gallery = amazonGallery(html)
  // Scripts, styles, comments and the site footer out: they are most of the
  // page and most of the parse time (jsdom blocks the event loop), and scripts
  // leak into textContent (`#availability` holds an inline script).
  const footer = html.indexOf('id="navFooter"')
  const stripped = (footer > 0 ? html.slice(0, footer) + '"></div></body></html>' : html)
    .replace(/<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<noscript\b[\s\S]*?<\/noscript>|<!--[\s\S]*?-->/gi, '')
  const doc = new JSDOM(stripped, { virtualConsole: new VirtualConsole() }).window.document

  const name = text(doc, '#productTitle') || text(doc, '#title')
  if (!name) return null

  const priceValue = (doc.querySelector('#twister-plus-price-data-price') as HTMLInputElement | null)?.value
  const priceText = ['#corePrice_feature_div .a-price .a-offscreen', '#apex_offerDisplay_desktop .a-price .a-offscreen',
    '#tp_price_block_total_price_ww .a-offscreen', '#corePriceDisplay_desktop_feature_div .a-price .a-offscreen',
    '#priceblock_ourprice', '#priceblock_dealprice', '#kindle-price', '#price',
    '#corePriceDisplay_mobile_feature_div .a-price span[aria-hidden="true"]']
    .map((s) => text(doc, s)).find(Boolean) || ''
  const currency = fold((doc.querySelector('#twister-plus-price-data-price-unit') as HTMLInputElement | null)?.value)
    || priceText.replace(/[\d.,\s]/g, '')

  const details: Product['details'] = []
  for (const row of doc.querySelectorAll('#productOverview_feature_div tr, #productDetails_techSpec_section_1 tr, #detailBullets_feature_div li')) {
    const cells = [...row.querySelectorAll('td, th, span.a-text-bold, span.a-list-item > span')].map((c) => fold(c.textContent).replace(/[\s:\u200e\u200f‎‏]+$/g, ''))
    const [label, value] = cells.length >= 2 ? [cells[0], cells[cells.length - 1]] : []
    if (label && value && label !== value && !details.some((d) => d.label === label)) details.push({ label: cap(label, 80), value: cap(value) })
  }

  const reviews: ProductReview[] = [...doc.querySelectorAll('[data-hook="review"], [data-hook="mobley-review-content"]')].map((r) => ({
    author: text(r, '.a-profile-name'),
    rating: parseRating(text(r, '[data-hook="review-star-rating"] .a-icon-alt, [data-hook="cmps-review-star-rating"] .a-icon-alt')),
    // The old layout put the star text inside the title link; the last span is the title itself.
    title: fold(r.querySelector('[data-hook="reviewTitle"], [data-hook="review-title"] > span:last-child, [data-hook="review-title"]')?.textContent),
    body: text(r, '[data-hook="reviewRichContentContainer"], [data-hook="review-body"]'),
    date: text(r, '[data-hook="review-date"]'),
  })).filter((r) => r.body)

  return {
    source: 'amazon',
    name,
    brand: text(doc, '#productOverview_feature_div tr.po-brand td:last-child, tr.po-brand td.po-break-word') || bylineBrand(text(doc, '#bylineInfo') || text(doc, '#bylineInfo_feature_div')),
    price: parsePrice(priceValue || priceText),
    currency,
    priceText,
    availability: text(doc, '#availability > span, #availability .a-color-success, #availability .a-color-price, #outOfStock .a-color-price'),
    images: gallery.length ? gallery : amazonLandingImage(doc),
    description: text(doc, '#productDescription, #bookDescription_feature_div .a-expander-content, #productDescription_fullView'),
    features: [...doc.querySelectorAll('#feature-bullets li:not(.aok-hidden) .a-list-item')].map((li) => fold(li.textContent)).filter(Boolean),
    details,
    rating: parseRating(doc.querySelector('#acrPopover')?.getAttribute('title') || text(doc, '#acrPopover') || text(doc, '#acrCustomerReviewLink .a-icon-alt')),
    ratingCount: parseCount(text(doc, '#acrCustomerReviewText') || text(doc, '#acrCustomerReviewLink span[aria-label]')),
    reviews,
    url,
  }
}

// ── Entry point ─────────────────────────────────────────────────────────

function clamp(p: Product): Product {
  return {
    ...p,
    name: cap(p.name),
    brand: cap(p.brand, 120),
    currency: cap(p.currency, 8),
    priceText: cap(p.priceText, 40),
    availability: cap(p.availability, 160),
    images: p.images.slice(0, PRODUCT_LIMITS.images),
    description: cap(p.description, PRODUCT_LIMITS.description),
    features: p.features.slice(0, PRODUCT_LIMITS.features).map((f) => cap(f, 600)),
    details: p.details.slice(0, PRODUCT_LIMITS.details),
    reviews: p.reviews.slice(0, PRODUCT_LIMITS.reviews).map((r) => ({
      author: cap(r.author, 120),
      rating: r.rating,
      title: cap(r.title, 200),
      body: cap(r.body, PRODUCT_LIMITS.reviewBody),
      date: cap(r.date, 120),
    })),
  }
}

// ── Any other shop page ─────────────────────────────────────────────────

/** An amount the page prints, as it prints it. */
export interface PriceCandidate {
  /** The page's own text ("91,00 €"): a Jev option, and the priceText once picked. */
  text: string
  price: number
  /** ISO code where the symbol says it ("€" → EUR), else the symbol ("$"). */
  currency: string
}

/** What a shop page says about its product outside any schema.org markup. */
export interface PageFacts {
  name: string
  brand: string
  description: string
  images: string[]
  /** A price the page states in meta tags (`product:price:amount`, `itemprop="price"`): no need to ask. */
  metaPrice: PriceCandidate | null
  /** Amounts printed around the name, in page order, deduplicated. */
  prices: PriceCandidate[]
  /** The visible text around the name, which `prices` were read from. */
  nearName: string
}

const CURRENCIES: Record<string, string> = {
  '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR', '₩': 'KRW', 'zł': 'PLN',
  'US$': 'USD', 'C$': 'CAD', 'A$': 'AUD', 'R$': 'BRL', 'MX$': 'MXN', '$': '$',
}
const CODES = ['EUR', 'USD', 'GBP', 'CAD', 'AUD', 'BRL', 'MXN', 'JPY', 'INR', 'KRW', 'PLN', 'CHF', 'SEK', 'NOK', 'DKK']
const SYMBOL = `(?<!\\p{L})(${[...CODES, 'US\\$', 'C\\$', 'A\\$', 'R\\$', 'MX\\$', 'zł', '€', '£', '¥', '₹', '₩', '\\$'].join('|')})(?!\\p{L})`
// 1.299,00 · 1 299,00 (no-break spaces only: a plain space joins unrelated numbers) · 91.00 · 91
const AMOUNT = '(?<![\\d.,])(\\d{1,3}(?:[.,\\u00a0\\u202f]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)(?!\\d)'
const GAP = '[\\s\\u00a0\\u202f]?'
const MONEY = new RegExp(`${SYMBOL}${GAP}${AMOUNT}|${AMOUNT}${GAP}${SYMBOL}`, 'gu')
const GLUED_PRICE = new RegExp(`(\\d) ?([.,]) ?(\\d{1,2})(?=${GAP}${SYMBOL})`, 'gu')

/** How many amounts Jev chooses between, and how much text it reads them in. */
const MAX_PRICES = 20
const NEAR_BEFORE = 300
const NEAR_AFTER = 3000

/** Every amount with a currency in `text`, in order, each printed form once. Zero (free shipping) is never a price. */
export function priceCandidates(text: string): PriceCandidate[] {
  const seen = new Set<string>()
  const found: PriceCandidate[] = []
  for (const m of text.matchAll(MONEY)) {
    const symbol = m[1] ?? m[4]
    const price = parsePrice(m[2] ?? m[3])
    const printed = fold(m[0])
    if (!price || seen.has(printed)) continue
    seen.add(printed)
    found.push({ text: printed, price, currency: CURRENCIES[symbol] ?? symbol })
    if (found.length === MAX_PRICES) break
  }
  return found
}

/** "Name | Shop.com", "Name – Shop" → "Name". */
const withoutSiteName = (title: string) => fold(title.split(/\s+[|–—]\s+|\s+-\s+/)[0])

/**
 * The product facts any shop page carries: the heading, the share pictures,
 * meta tags, and the amounts printed around the heading. Null when the page
 * cannot be read. Never throws.
 */
export function pageFacts(html: string, url = ''): PageFacts | null {
  if (!html) return null
  try {
    const doc = new JSDOM(
      html.replace(/<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<noscript\b[\s\S]*?<\/noscript>|<svg\b[\s\S]*?<\/svg>|<template\b[\s\S]*?<\/template>|<!--[\s\S]*?-->/gi, ''),
      { virtualConsole: new VirtualConsole() },
    ).window.document
    const attr = (selector: string) => [...doc.querySelectorAll(selector)]
      .map((el) => el.getAttribute('content') || el.getAttribute('href') || el.getAttribute('src') || fold(el.textContent))
      .filter(Boolean)
    const absolute = (value: string) => { try { return new URL(value.trim(), url || undefined).href } catch { return '' } }

    const title = attr('meta[property="og:title"], meta[name="twitter:title"]')[0] || fold(doc.title)
    // The page's own heading: the longest one its title repeats (a logo can be an h1 too, and is in the title as the shop's name).
    // A heading the title doesn't repeat is as likely a banner ("Coming soon") as the name, so the title comes first then.
    const headings = [...doc.querySelectorAll('h1')].map((h) => fold(h.textContent)).filter((h) => h.length >= 3 && h.length <= 300)
    const inTitle = headings.filter((h) => title.toLowerCase().includes(h.toLowerCase())).sort((a, b) => b.length - a.length)
    const name = inTitle[0] || withoutSiteName(title) || headings[0] || ''

    // Text nodes joined with spaces: textContent would glue "Antes" to "120,00 €".
    const parts: string[] = []
    const walker = doc.createTreeWalker(doc.body ?? doc.documentElement, 4 /* NodeFilter.SHOW_TEXT */)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.nodeValue?.trim()
      if (value) parts.push(value)
    }
    // ASCII whitespace only: a no-break space is a thousands separator ("1 299,00 €").
    // Shops print a price in pieces (<span>91</span><span>,</span><span>00</span>),
    // which the join turns into "91 , 00 €": put it back together.
    const text = parts.join(' ').replace(/[ \t\n\r\f\v]+/g, ' ').replace(GLUED_PRICE, '$1$2$3')
    const at = name ? text.indexOf(name) : -1
    const nearName = at >= 0 ? text.slice(Math.max(0, at - NEAR_BEFORE), at + name.length + NEAR_AFTER) : text.slice(0, NEAR_BEFORE + NEAR_AFTER)

    const metaAmount = parsePrice(attr('meta[property="product:price:amount"], meta[property="og:price:amount"], [itemprop="price"]')[0])
    const metaCurrency = attr('meta[property="product:price:currency"], meta[property="og:price:currency"], [itemprop="priceCurrency"]')[0] || ''

    return {
      name,
      brand: attr('meta[property="product:brand"], meta[property="og:brand"], [itemprop="brand"] [itemprop="name"], [itemprop="brand"]')[0] || '',
      description: attr('meta[name="description"], meta[property="og:description"]')[0] || '',
      images: unique(attr('meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="twitter:image"], meta[property="twitter:image"], [itemprop="image"], link[rel="image_src"]').map(absolute).filter(isHttp)),
      metaPrice: metaAmount ? { text: formatPrice(metaAmount, metaCurrency), price: metaAmount, currency: metaCurrency } : null,
      prices: priceCandidates(nearName),
      nearName,
    }
  } catch (error: any) {
    console.warn(`[productPage] facts for ${url} failed: ${error?.message || error}`)
    return null
  }
}

/** A product from page facts and the price Jev picked. The same bar as markup: a name, and a price or a picture. */
export function productFromPage(facts: PageFacts, url: string, price: PriceCandidate | null): Product | null {
  if (!facts.name || (!price && !facts.images.length)) return null
  return clamp({
    source: 'page',
    name: facts.name,
    brand: facts.brand,
    price: price?.price ?? null,
    currency: price?.currency ?? '',
    priceText: price?.text ?? '',
    availability: '',
    images: facts.images,
    description: facts.description,
    features: [],
    details: [],
    rating: null,
    ratingCount: null,
    reviews: [],
    url,
  })
}

/**
 * The page's product, or null when it is not a product page. Never throws:
 * it runs on the save path, where a bad page must only mean no product.
 */
export function productFromHtml(html: string, url = ''): Product | null {
  if (!html) return null
  try {
    const product = fromAmazon(html, url) ?? fromJsonLd(html, url)
    // A name alone is any page; a product has a price, a picture or a rating too.
    if (!product?.name || (product.price == null && !product.images.length && product.rating == null)) return null
    return clamp(product)
  } catch (error: any) {
    console.warn(`[productPage] ${url} failed: ${error?.message || error}`)
    return null
  }
}
