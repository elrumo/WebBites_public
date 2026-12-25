# Security

## What is reachable from the internet

Only Caddy, on ports 80 and 443. Behind it, by path:

| Path | Goes to |
|---|---|
| `/v1/*`, `/mcp`, `/oauth/*`, `/.well-known/oauth-*`, `/extension-auth`, `/verify-extension-token`, `/health`, `/_docs/*`, and the upload and extension endpoints listed in `deploy/Caddyfile` | api |
| `/parse*` | Parse Server (REST, live updates, files) |
| `/s3/*` | RustFS, if enabled |
| everything else | web |

The API's internal routes (`/v1/jobs`, `/v1/triggers`, `/newUserFlow`, `/qstash-webhook`...) are not
forwarded, and refuse requests without the internal key anyway. MongoDB, Redis, Meilisearch and the
screenshot service publish no ports at all.

## The master key

`PARSE_MASTER_KEY` bypasses every permission. It is only honoured from private network ranges
(`PARSE_MASTER_KEY_IPS`), which includes the containers and excludes the internet (Caddy reports the real
client address, which Parse trusts one hop deep). Keep `.env` private (`chmod 600`, not in git).

## Claiming the install

The first account becomes administrator. Give the installer your email (`INITIAL_ADMIN_EMAIL`) so nobody
else can. Right after that sign-up, WebBites asks who else may create an account: anyone, only the
addresses or domains you list (`ana@example.com`, `@mycompany.com`), or nobody. Change it later in
/admin → Settings → "Who can create an account" (or set `SIGNUP_MODE` = `open` | `allowlist` | `closed` and
`SIGNUP_ALLOWLIST` in `.env`, which locks the field). It applies to email and Sign in with Apple sign-ups;
existing accounts are unaffected. For a server that should not be reachable at all, put it behind a VPN or an
authenticating proxy.

## Telemetry

None by default. No analytics, no error reporting (`SENTRY_DSN` sends reports only to a Sentry you run),
Meilisearch analytics off, no fonts or scripts loaded from third parties. The AI endpoint and the screenshot
service only receive what you point them at; with no screenshot service, page addresses are not sent
anywhere beyond the sites themselves.

## Fetching pages

The server fetches the addresses users save. It refuses private and loopback addresses, including after
redirects. The screenshot service re-checks every request its browser makes and runs on its own network
with only the API.

## Updates

Pin `WEBBITES_VERSION`, subscribe to releases, and update. Report vulnerabilities as described in
[SECURITY.md](../SECURITY.md).

## What stays in the browser

So that the web app works offline, each browser that signs in keeps a copy of the library: bookmarks,
notes, boards and small pictures, in IndexedDB and Cache Storage. Signing out deletes it. Bookmarks in
Private and the contents of locked boards are never kept. See [Offline](offline-and-references.md).
