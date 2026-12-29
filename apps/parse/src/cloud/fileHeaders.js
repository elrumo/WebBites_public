'use strict';

// Files a browser would run as a page of the address they are served from. That address is Parse's own, and on
// a one-domain install the website's too, so a saved page (or an upload) must not act as either.
const MARKUP = /\.(html?|xhtml|xht|svgz?|xml|xsl|mhtml?)$/i;

const PAGE_POLICY = "sandbox; default-src 'none'; img-src data: https: http:; media-src data: https: http:; font-src data: https: http:; style-src 'unsafe-inline' https: http:";

/** The headers a stored file is served with: markup may be looked at, but it runs nothing and has no origin. */
function fileHeaders(name, headers = {}) {
  return { ...headers, 'X-Content-Type-Options': 'nosniff', ...(MARKUP.test(String(name || '')) ? { 'Content-Security-Policy': PAGE_POLICY } : {}) };
}

Parse.Cloud.afterFind(Parse.File, (request) => {
  request.responseHeaders = fileHeaders(request.file.name(), request.responseHeaders);
});

module.exports = { fileHeaders };
