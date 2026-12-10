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
