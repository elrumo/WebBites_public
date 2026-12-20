/**
 * A saved shop page, read out of the `product` column. Same field names as the
 * backend's `apps/api/server/utils/productPage.ts`.
 */

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : '')
const link = (value) => (typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null)
const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const list = (value) => (Array.isArray(value) ? value : [])

/** Normalised product for a website row, or null when it is not a product page. */
export function productOf(website) {
  if (website?.type === 'book') return null
  let raw = website?.product
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw) } catch { return null }
  }
  if (!raw || typeof raw !== 'object' || !text(raw.name)) return null

  return {
    name: text(raw.name),
    brand: text(raw.brand),
    price: number(raw.price),
    currency: text(raw.currency),
    priceText: text(raw.priceText),
    availability: text(raw.availability),
    images: list(raw.images).filter(link),
    description: text(raw.description),
    features: list(raw.features).map(text).filter(Boolean),
    details: list(raw.details).filter((d) => text(d?.label) && text(d?.value)),
    rating: number(raw.rating),
    ratingCount: number(raw.ratingCount),
    reviews: list(raw.reviews)
      .filter((r) => text(r?.body))
      .map((r) => ({ author: text(r.author), rating: number(r.rating), title: text(r.title), body: text(r.body), date: text(r.date) })),
  }
}

/**
 * What a product card draws, from the small `productCard` column that rides in
 * list queries and search documents. Falls back to the full `product` when a
 * row has that loaded (the open modal's row). Null for every other bookmark.
 */
export function productCardOf(website) {
  const raw = website?.productCard
  if (raw && typeof raw === 'object' && text(raw.name)) {
    return {
      image: link(raw.image),
      name: text(raw.name),
      price: number(raw.price),
      currency: text(raw.currency),
      priceText: text(raw.priceText),
      rating: number(raw.rating),
      ratingCount: number(raw.ratingCount),
    }
  }
  const product = website?.product ? productOf(website) : null
  return product && { image: product.images[0] || null, name: product.name, price: product.price, currency: product.currency, priceText: product.priceText, rating: product.rating, ratingCount: product.ratingCount }
}

/**
 * The price for display. An ISO code is formatted in the reader's locale; a
 * bare symbol ("€") is shown the way the shop printed it.
 */
export function productPriceLabel({ price, currency, priceText } = {}, locale) {
  if (price != null && /^[A-Z]{3}$/.test(currency || '')) {
    try { return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(price) } catch { /* unknown code */ }
  }
  return priceText || null
}

/** Amazon resizes on the URL: `…/I/<id>._AC_SL1500_.jpg` → `._AC_US<size>_.jpg`. */
export function productThumbnail(url, size) {
  return typeof url === 'string' && /\.media-amazon\.com\//.test(url)
    ? url.replace(/\._[A-Z0-9,_]+_\.(jpe?g|png|webp)$/i, `._AC_US${size}_.$1`)
    : url
}
