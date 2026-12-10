#!/usr/bin/env bun
/**
 * Gives every saved shop page that has a `product` its `productCard`: the
 * picture, name and price its grid card draws (see `server/utils/productPage.ts`).
 * Rows saved before the card summary existed only have the full product, which
 * list queries and search documents leave out.
 *
 *   bun run scripts/backfill-product-cards.ts --dry
 *   bun run scripts/backfill-product-cards.ts --days=30
 *
 * Idempotent: only rows with a `product` and no `productCard` are touched, and
 * nothing is fetched from the shops. Saving a row reindexes it, so the card
 * reaches search too. `--days` (default 90) bounds the walk to recent rows,
 * since `product` only exists on bookmarks saved after it shipped.
 */
import Parse from 'parse/node.js'
import { productCardOf, type Product } from '../server/utils/productPage'

Parse.initialize(process.env.VITE_PARSE_ID as string, process.env.VITE_PARSE_JS_KEY as string, process.env.VITE_PARSE_MASTER_KEY as string)
Parse.serverURL = process.env.VITE_PARSE_URL as string

const dry = process.argv.includes('--dry')
const days = Number(process.argv.find(a => a.startsWith('--days='))?.split('=')[1]) || 90

const query = new Parse.Query('websites')
  .greaterThan('createdAt', new Date(Date.now() - days * 24 * 60 * 60 * 1000))
  .exists('product')
  .doesNotExist('productCard')
  .select('product')
  .limit(1000)

const rows = await query.find({ useMasterKey: true })
console.log(`${rows.length} product rows without a card`)
let saved = 0
for (const row of rows) {
  const product = row.get('product') as Product | undefined
  if (!product?.name || !Array.isArray(product.images)) continue
  const card = productCardOf(product)
  console.log(row.id, card.name.slice(0, 60), card.priceText || card.price || '')
  if (dry) continue
  row.set('productCard', card)
  await row.save(null, { useMasterKey: true })
  saved++
}
console.log(dry ? 'dry run, nothing saved' : `saved ${saved}`)
