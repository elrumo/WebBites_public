/**
 * Run: npm run test:productPage
 *
 * A shop page becomes the stored product: Amazon's own markup (no JSON-LD, no
 * og:image), a schema.org Product elsewhere, and pages that are not products.
 */
import { applyProduct, pageFacts, parseCount, parsePrice, parseRating, priceCandidates, productCardOf, productFromHtml, productFromPage } from './productPage';

let pass = 0, fail = 0;
const check = (name: string, cond: boolean, detail?: unknown) => {
    if (cond) pass++; else { fail++; console.log(`FAIL: ${name}`, detail === undefined ? '' : JSON.stringify(detail)); }
};

// Parsers
check('rating en', parseRating('4.6 out of 5 stars') === 4.6);
check('rating de', parseRating('4,3 von 5 Sternen') === 4.3);
check('rating out of range', parseRating('46 stars') === null);
check('count en', parseCount('(46,642)') === 46642);
check('count de', parseCount('2.267 Sternebewertungen') === 2267);
check('price dot', parsePrice('€26.99') === 26.99);
check('price eu', parsePrice('1.299,00 €') === 1299);
check('price thousands only', parsePrice('$1,299') === 1299);
check('price number', parsePrice(9.5) === 9.5);

// Amazon: gallery script, price inputs, bullets, overview table, reviews
{
    const amazon = `<html><body>
<script>P.when('A').register("ImageBlockATF", function(A){ var data = { 'colorImages': { 'initial': A.$.parseJSON('[{"hiRes":"https://m.media-amazon.com/images/I/A.jpg","thumb":"https://m.media-amazon.com/images/I/a_SR38,50_.jpg","large":"https://m.media-amazon.com/images/I/a.jpg"},{"hiRes":null,"thumb":"https://m.media-amazon.com/images/I/b_SR38,50_.jpg","large":"https://m.media-amazon.com/images/I/b.jpg"}]')}, 'colorToAsin': {'initial': {}} }; });</script>
<div id="dp">
<span id="productTitle">  Tablet Holder  </span>
<a id="bylineInfo">Visit the ULANZI Store</a>
<input type="hidden" id="twister-plus-price-data-price" value="26.99"><input type="hidden" id="twister-plus-price-data-price-unit" value="€">
<div id="apex_offerDisplay_desktop"><span class="a-price"><span class="a-offscreen">€26.99</span></span></div>
<div id="availability"><span> In stock </span><script>var x = {"leak": true}</script></div>
<span id="acrPopover" title="4.1 out of 5 stars"></span><span id="acrCustomerReviewText">(2,267)</span>
<div id="feature-bullets"><ul><li><span class="a-list-item">Strong clamp</span></li><li class="aok-hidden"><span class="a-list-item">hidden</span></li><li><span class="a-list-item">Rotates 360°</span></li></ul></div>
<div id="productOverview_feature_div"><table><tr class="po-brand"><td><span>Brand</span></td><td class="po-break-word"><span>ULANZI</span></td></tr><tr><td><span>Colour</span></td><td><span>black</span></td></tr></table></div>
<div id="productDescription"><p><span>A holder for tablets.</span></p></div>
<div data-hook="review"><span class="a-profile-name">Heike S.</span><i data-hook="review-star-rating"><span class="a-icon-alt">5,0 von 5 Sternen</span></i><h5 data-hook="reviewTitle">Perfect</h5><span data-hook="review-date">Reviewed in Germany on 1 January 2026</span><div data-hook="reviewRichContentContainer"><p><span>Works great.</span></p></div></div>
<div data-hook="review"><span class="a-profile-name">Empty</span></div>
</div>
<div id="navFooter"><span id="productTitle">footer noise</span></div>
</body></html>`;
    const p = productFromHtml(amazon, 'https://www.amazon.de/dp/B09ZY5W4QV');
    check('amazon found', p?.source === 'amazon', p);
    check('amazon name', p?.name === 'Tablet Holder', p?.name);
    check('amazon brand from overview', p?.brand === 'ULANZI', p?.brand);
    check('amazon price', p?.price === 26.99 && p?.currency === '€' && p?.priceText === '€26.99', p);
    check('amazon availability without script text', p?.availability === 'In stock', p?.availability);
    check('amazon gallery: hiRes, else large', JSON.stringify(p?.images) === JSON.stringify(['https://m.media-amazon.com/images/I/A.jpg', 'https://m.media-amazon.com/images/I/b.jpg']), p?.images);
    check('amazon rating', p?.rating === 4.1 && p?.ratingCount === 2267, p);
    check('amazon bullets skip hidden', JSON.stringify(p?.features) === JSON.stringify(['Strong clamp', 'Rotates 360°']), p?.features);
    check('amazon details', p?.details.some((d) => d.label === 'Colour' && d.value === 'black'), p?.details);
    check('amazon description', p?.description === 'A holder for tablets.', p?.description);
    check('amazon reviews, empty one dropped', p?.reviews.length === 1 && p.reviews[0].author === 'Heike S.' && p.reviews[0].rating === 5 && p.reviews[0].title === 'Perfect' && p.reviews[0].body === 'Works great.', p?.reviews);
}

// Amazon with no gallery script falls back to #landingImage's largest size
{
    const p = productFromHtml(`<span id="productTitle">Thing</span><img id="landingImage" data-a-dynamic-image='{"https://m.media-amazon.com/s.jpg":[300,300],"https://m.media-amazon.com/l.jpg":[1000,1000]}'>`, '');
    check('landing image fallback', p?.images[0] === 'https://m.media-amazon.com/l.jpg', p?.images);
    check('byline brand', productFromHtml(`<span id="productTitle">T</span><a id="bylineInfo">Brand: Amazon</a><img id="landingImage" src="https://x/y.jpg">`, '')?.brand === 'Amazon');
}

// Amazon's phone layout, which the iPhone app renders and sends: #title, no gallery script
{
    const phone = `<div id="bylineInfo_feature_div">Marca: Bandai Namco</div>
<h1 id="title"> Elden Ring Tarnished Edition </h1>
<a id="acrCustomerReviewLink"><span aria-hidden="true">4,5</span><i class="a-icon-star-mini"><span class="a-icon-alt">4,5 de 5 estrellas</span></i><span aria-label="25 Reseñas"> (25) </span></a>
<img id="main-image" src="https://m.media-amazon.com/images/I/s.jpg" data-a-hires="https://m.media-amazon.com/images/I/l.jpg">
<input id="twister-plus-price-data-price" value="50.83"><input id="twister-plus-price-data-price-unit" value="€">
<div id="corePriceDisplay_mobile_feature_div"><span class="a-price"><span class="a-offscreen"></span><span aria-hidden="true">50,83 €</span></span></div>
<div data-hook="mobley-review-content"><span class="a-profile-name">Ana</span><i data-hook="review-star-rating"><span class="a-icon-alt">5,0 de 5 estrellas</span></i><span data-hook="reviewTitle">Bien</span><div data-hook="reviewRichContentContainer">Llegó rápido.</div></div>`;
    const p = productFromHtml(phone, 'https://amzn.eu/d/06hPItHG');
    check('phone name', p?.source === 'amazon' && p.name === 'Elden Ring Tarnished Edition', p);
    check('phone price', p?.price === 50.83 && p.currency === '€' && p.priceText === '50,83 €', p);
    check('phone picture', p?.images[0] === 'https://m.media-amazon.com/images/I/l.jpg', p?.images);
    check('phone rating', p?.rating === 4.5 && p.ratingCount === 25, p);
    check('phone brand', p?.brand === 'Bandai Namco', p?.brand);
    check('phone review', p?.reviews[0]?.author === 'Ana' && p.reviews[0].rating === 5 && p.reviews[0].body === 'Llegó rápido.', p?.reviews);
    const row = new Map<string, any>([['subType', ['article']], ['siteTitle', 'Elden Ring : Amazon.es: Videogames']]);
    applyProduct({ get: (k) => row.get(k), set: (k, v) => row.set(k, v) }, p!);
    check('applyProduct', row.get('productCard')?.price === 50.83 && row.get('subType').join() === 'article,shopping'
        && row.get('siteTitle') === 'Elden Ring Tarnished Edition' && row.get('OGImage') === 'https://m.media-amazon.com/images/I/l.jpg', [...row]);
    check('a page with #title is not Amazon', productFromHtml(`<h1 id="title">Post</h1><img id="main-image" data-a-hires="https://x/y.jpg">`, '') === null);
}

// A bot-check page is not a product
{
    const p = productFromHtml(`<span id="productTitle">Thing</span><img id="landingImage" src="https://x/y.jpg">`, '');
    const card = p && productCardOf(p);
    check('card', card?.image === 'https://x/y.jpg' && card?.name === 'Thing' && card?.price === null, card);
}
check('captcha page', productFromHtml('<html><body><form action="/errors/validateCaptcha"></form></body></html>', '') === null);

// schema.org Product, offers as a list, reviews
{
    const page = `<html><head><script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@graph': [{ '@type': 'Organization', name: 'Shop' }, {
            '@type': 'Product',
            name: 'Linen &amp; Wool Throw',
            brand: { '@type': 'Brand', name: 'Hay' },
            image: ['https://cdn.shop/1.jpg', { '@type': 'ImageObject', url: 'https://cdn.shop/2.jpg' }, 'data:image/png;base64,xx'],
            description: '<p>Soft and warm.</p>',
            offers: [{ '@type': 'Offer', price: '89.00', priceCurrency: 'EUR', availability: 'https://schema.org/InStock' }],
            aggregateRating: { ratingValue: '4.5', reviewCount: '12' },
            review: [{ author: { name: 'Ana' }, reviewRating: { ratingValue: 4 }, name: 'Cosy', reviewBody: 'Lovely.', datePublished: '2026-01-02' }],
        }],
    })}</script></head><body></body></html>`;
    const p = productFromHtml(page, 'https://shop.example/p/1');
    check('jsonld found', p?.source === 'jsonld', p);
    check('jsonld name decoded', p?.name === 'Linen & Wool Throw', p?.name);
    check('jsonld brand', p?.brand === 'Hay');
    check('jsonld price', p?.price === 89 && p?.currency === 'EUR' && p?.priceText === '€89.00', p);
    check('jsonld availability', p?.availability === 'In stock', p?.availability);
    check('jsonld images, http only', JSON.stringify(p?.images) === JSON.stringify(['https://cdn.shop/1.jpg', 'https://cdn.shop/2.jpg']), p?.images);
    check('jsonld description plain', p?.description === 'Soft and warm.', p?.description);
    check('jsonld rating', p?.rating === 4.5 && p?.ratingCount === 12);
    check('jsonld review', p?.reviews[0]?.author === 'Ana' && p.reviews[0].rating === 4 && p.reviews[0].body === 'Lovely.', p?.reviews);
}

// A Product with only a name (no price, picture or rating) is not enough
check('bare product name', productFromHtml(`<script type="application/ld+json">{"@type":"Product","name":"X"}</script>`, '') === null);
// An article is not a product
check('article', productFromHtml(`<script type="application/ld+json">{"@type":"NewsArticle","headline":"X","image":"https://x/y.jpg"}</script>`, '') === null);

// Product markup that is not a shop page
const ld = (...nodes: object[]) => nodes.map((n) => `<script type="application/ld+json">${JSON.stringify(n)}</script>`).join('');
const offer = { '@type': 'Offer', price: '219.99', priceCurrency: 'USD' };
check('review article with a product', productFromHtml(ld({ '@type': 'NewsArticle', headline: 'Deal' }, { '@type': 'Product', name: 'Kindle', image: 'https://x/k.jpg', offers: offer }), '') === null);
check('app site with a product', productFromHtml(ld({ '@type': 'SoftwareApplication', name: 'App' }, { '@type': 'Product', name: 'App', offers: offer }), '') === null);
check('stars, no price', productFromHtml(ld({ '@type': 'Product', name: 'SaaS', image: 'https://x/s.jpg', aggregateRating: { ratingValue: 5 } }), '') === null);
check('free product', productFromHtml(ld({ '@type': 'Product', name: 'Free', image: 'https://x/f.jpg', offers: { price: '0' } }), '') === null);
// Dell: the first Product has no price, a later one does
check('later product with the price', productFromHtml(ld({ '@type': 'Product', name: 'Monitor', offers: { '@type': 'Offer' } }, { '@type': 'Product', name: 'Monitor', offers: { price: '843.37', priceCurrency: 'EUR' } }), '')?.price === 843.37);

// ── Any other shop page: amounts, facts, and the product Jev's pick makes ──
{
  const texts = (t: string) => priceCandidates(t).map((p) => `${p.text}=${p.price}${p.currency}`).join(' | ')
  check('amounts: euro after, in order, zero dropped, each once',
    texts('Antes 120,00 € Ahora 91,00 € Envío 0,00 € 91,00 € 3 plazos de 30,33 €') === '120,00 €=120EUR | 91,00 €=91EUR | 30,33 €=30.33EUR',
    texts('Antes 120,00 € Ahora 91,00 € Envío 0,00 € 91,00 € 3 plazos de 30,33 €'))
  check('amounts: dollar before, thousands', texts('Now $1,299.99 was $1,499') === '$1,299.99=1299.99$ | $1,499=1499$', texts('Now $1,299.99 was $1,499'))
  check('amounts: codes and prefixed dollars', texts('US$ 45 or EUR 12.50, CHF 9') === 'US$ 45=45USD | EUR 12.50=12.5EUR | CHF 9=9CHF', texts('US$ 45 or EUR 12.50, CHF 9'))
  check('amounts: a no-break space groups thousands, a plain one does not',
    texts('1 299,00 € · Pack of 3 19,99 €') === '1 299,00 €=1299EUR | 19,99 €=19.99EUR', texts('1 299,00 € · Pack of 3 19,99 €'))
  check('amounts: model numbers and words are not prices', texts('Speedlite EL-1 600EX 580EX II, 5 years, EURO 2024') === '')

  const page = (head: string, body: string) => `<html><head>${head}</head><body>${body}</body></html>`
  const shop = page(
    '<title>Canon AD-E1 | Shop.com</title><meta property="og:title" content="Canon AD-E1 | Shop.com"><meta property="og:image" content="/img/a.jpg"><meta name="description" content="Flash adapter">',
    `<header><h1>Shop.com</h1><a>Cart 0,00 €</a></header><main><h1>Canon AD-E1</h1><s>120,00 €</s> <b>91</b><i>,</i><i>00</i><b>\u00a0€</b><p>Envío gratis</p></main><footer>${'x '.repeat(2000)}Gift card 25,00 €</footer>`)
  const facts = pageFacts(shop, 'https://shop.example/p/ad-e1')!
  check('facts: the heading the title repeats, not the logo', facts?.name === 'Canon AD-E1', facts?.name)
  check('facts: pictures made absolute', facts?.images.join() === 'https://shop.example/img/a.jpg', facts?.images)
  check('facts: description', facts?.description === 'Flash adapter')
  check('facts: amounts near the name only (split elements joined)', facts?.prices.map((p) => p.text).join() === '120,00 €,91,00 €', facts?.prices)
  check('facts: no meta price', facts?.metaPrice === null)

  const meta = pageFacts(page('<meta property="og:title" content="Mug"><meta property="product:price:amount" content="49.90"><meta property="product:price:currency" content="EUR">', '<h1>Mug</h1>'), 'https://s.example/mug')
  check('facts: a price in meta tags', meta?.metaPrice?.price === 49.9 && meta.metaPrice.currency === 'EUR' && meta.metaPrice.text === '€49.90', meta?.metaPrice)
  check('facts: no heading falls back to the title without the shop', pageFacts(page('<title>Blue Mug – Shop</title>', '<p>hi</p>'))?.name === 'Blue Mug')
  check('facts: a banner heading the title does not repeat loses to the title', pageFacts(page('<title>Alt Video - Retro Store on Steam</title>', '<h1>Coming soon</h1>'))?.name === 'Alt Video')
  check('facts: no title, the heading', pageFacts(page('', '<h1>Blue Mug</h1>'))?.name === 'Blue Mug')
  check('facts: no title and no heading is an empty name', pageFacts(page('', '<p>hi</p>'))?.name === '')

  const product = productFromPage(facts, 'https://shop.example/p/ad-e1', facts.prices[1])
  check('page product: picked price', product?.source === 'page' && product.price === 91 && product.currency === 'EUR' && product.priceText === '91,00 €', product)
  check('page product: card', productCardOf(product!)?.image === 'https://shop.example/img/a.jpg')
  check('page product: no price but a picture', productFromPage(facts, '', null)?.price === null)
  check('page product: no price and no picture is none', productFromPage({ ...facts, images: [] }, '', null) === null)
  check('page product: no name is none', productFromPage({ ...facts, name: '' }, '', facts.prices[0]) === null)
}

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
