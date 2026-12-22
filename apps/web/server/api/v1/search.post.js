export default defineEventHandler(async (event) => {
  try {
    let body = await readBody(event);
    if (typeof body !== 'object') body = JSON.parse(body);

    const performanceStartTime = performance.now()

    let filters = body.filters

    const search = (headers) => backendFetch(event, 'v1/search', {
      method: 'POST',
      headers,
      body: {
        userId: body.userId,
        attributesToRetrieve: ['*'],
        query: body.query,
        useEmbeddings: body.useEmbeddings || false,
        filters: filters || undefined,
        orderBy: body.orderBy || 'newFirst',
        hitsPerPage: body.hitsPerPage || 40,
        page: body.page || 0,
        // The trash is the one place that asks for deleted bookmarks; every
        // other search leaves this off and the backend filters them out.
        deletedOnly: body.deletedOnly || false,
        // Likewise the Private section and hidden bookmarks. This proxy sends a
        // fixed set of fields rather than the caller's body, so a flag missing
        // here is a flag the backend never sees.
        hiddenOnly: body.hiddenOnly || false
      }
    }).then((answer) => answer.search || answer);

    // The API answers a failed search, a dead API key included, with 200 and
    // `success: false`. That is not an empty library, and must not be shown as
    // one. The session may still be good when the key is not.
    const hitsOf = (answer) => answer.hits || answer.results
    const session = getHeader(event, 'x-parse-session-token') || getCookie(event, 'parse.session')
    let results = await search()
    if (!hitsOf(results) && session && getCookie(event, 'wb_api_key')) {
      results = await search({ Authorization: `Bearer ${session}` })
    }
    if (!hitsOf(results)) throw createError({ statusCode: 502, message: results.error || 'Search failed' })

    let searchResults = {
      hits: slimHits(hitsOf(results)),
      searchType: results.searchType || '',
      nbHits: results.totalHits || 0,
      page: results.page || 0,
      hitsPerPage: results.hitsPerPage || 0,
    };

    // Log performance metrics
    // console.log('Search Performance backend:', performance.now() - performanceStartTime, 'ms')

    return { search: searchResults };
  } catch (error) {
    const statusCode = error.statusCode || 500
    // A 4xx is the caller's (signed out, expired session) and is answered as
    // such; only failures on our side are worth a stack trace in the logs.
    if (statusCode >= 500) console.error('Error in search.post.js: ', error);
    throw createError({
      statusCode,
      message: error.message || 'Search failed'
    });
  }
})