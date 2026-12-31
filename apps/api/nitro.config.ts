import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { defineConfig } from 'nitro';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const runtimeDependencies = [
  ...Object.keys(pkg.dependencies || {}),
  ...Object.keys(pkg.optionalDependencies || {}),
];

const wellKnown = (file: string) => fileURLToPath(new URL(`./server/wellKnown/${file}`, import.meta.url));

// Development: Allow self-signed certificates for local Parse Server
if (process.env.NODE_ENV === 'development' || !process.env.NODE_ENV) {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
}

// https://nitro.build/config
export default defineConfig({
  compatibilityDate: '2025-11-20',
  // Nitro 3 scans nothing unless told where the server code lives. Absolute, so a project that
  // extends this config (webbites-cloud) still points at this directory.
  serverDir: fileURLToPath(new URL('./server', import.meta.url)),
  preset: 'bun',

  // Build optimizations
  minify: true, // Enable minification for smaller output
  sourcemap: true, // readable stack traces in production

  // Nitro 2 left every npm dependency outside the bundle and copied it into
  // .output/server/node_modules. Nitro 3 bundles them, which breaks the ones
  // that load files of their own at runtime (jsdom's xhr-sync-worker.js,
  // BullMQ's Lua scripts, tesseract.js's workers and WASM, ...). Keep them
  // external, as before.
  traceDeps: runtimeDependencies,

  experimental:{
    openAPI: true,
    tasks: true,
    wasm: true
  },
  
  scheduledTasks: {
    // Run smart sync daily at 2:00 AM (detects and fixes sync issues)
    // '0 2 * * *': ['analytics:smartSync']
    // Purge soft-deleted board records older than 30 days, daily at 3:00 AM
    '0 3 * * *': ['boards:purgeDeleted', 'bookmarks:purgeDeleted', 'boards:purgeNotifications'],
    // Queue a fetch for every RSS feed whose next poll is due
    '*/10 * * * *': ['rss:pollFeeds'],
    // RSS retention, soft-delete purge and unread counter reconciliation
    '0 4 * * *': ['rss:maintenance'],
    // Queue every user backup that is due (and resume stalled ones)
    '20 * * * *': ['backups:dispatch'],
    // Custom digests (see docs/digest-feature-architecture.md). `digest:dispatch`
    // runs unless DIGEST_SCHEDULER=off. `digest:statsDispatch` is a no-op (one log
    // line) unless DIGEST_STATS_SCHEDULER=on: read the enable checklist first.
    // `boards:wishlistTodos` marks gifted wishlist items done once their reveal date has passed.
    '*/15 * * * *': ['digest:dispatch', 'boards:wishlistTodos'],
    // Bookmark reminders that are due
    '*/5 * * * *': ['bookmarks:reminders'],
    '5 * * * *': ['digest:statsDispatch'],
    // Files of deleted accounts that the file store refused to delete at the time
    '40 * * * *': ['files:deletePending']
  },
  
  openAPI: {
    route: "/_docs/openapi.json",
    ui: {
      scalar: {
        theme: 'purple',
        route: "/_docs/scalar"
      },
      swagger: {
        route: "/_docs/swagger"
      }
    }
  },

  // CORS is no longer a route rule: Nitro 3's `cors` answers preflights before
  // the middleware that answers them here (api-key.ts, cors-mcp.ts), and its
  // `headers` rule overwrites headers a handler sets. The headers `cors: true`
  // used to write now come from server/middleware/0-response-headers.ts.
  routeRules: {
    '/v1/search/saveToSearchIndex': {
      cache: false
    },
  },

  // Error bodies in Nitro 2's shape. See server/error.ts.
  errorHandler: fileURLToPath(new URL('./server/error.ts', import.meta.url)),
  
  alias: {
    '#root': fileURLToPath(new URL('./', import.meta.url)),
  },

  // OAuth discovery documents for the MCP server. Registered by hand because
  // route scanning skips dot-directories, so routes/.well-known/ would never
  // be served. See docs/mcp-feature-architecture.md.
  handlers: [
    { route: '/.well-known/oauth-protected-resource/mcp', method: 'get', handler: wellKnown('protectedResourceMcp.ts') },
    { route: '/.well-known/oauth-protected-resource', method: 'get', handler: wellKnown('protectedResource.ts') },
    { route: '/.well-known/oauth-authorization-server', method: 'get', handler: wellKnown('authorizationServer.ts') },
  ],
});
