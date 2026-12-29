# Custom digest and bookmark stats

A scheduled, AI-written digest of the feeds a user follows, kept forever and readable
as an Atom feed, plus a weekly/monthly "your bookmarks" email. Code: `server/utils/digestCore.ts`
(pure), `digest.ts` (Parse, AI, email), `bookmarkStats.ts` (pure), `emailTemplates/statsDigestTemplate.ts`,
routes under `server/routes/v1/digest/` and `server/routes/v1/public/digest/`, tasks under `server/tasks/digest/`.
Tests: `npm run test:digest`.

## Data (Parse classes, created on first save, owner-only ACL, erased in `beforeDelete`)

- `digestSettings`: one row per user. `enabled`, `frequency` (`morning|daily|weekly`), `time` (`HH:MM` local),
  `weekday` (0 = Sunday), `timezone` (IANA), `delivery {inApp, notification, email}`, `aiSource` (`server|device`),
  `style`, `statsEmail` (`weekly|monthly|off`, default `weekly`), `feedToken`, `nextRunAt`, `lastRunAt`,
  `statsNextRunAt`, `lastError`.
- `digestDevices`: APNs device tokens (`token` lowercase hex, `environment` `sandbox|production`, `platform`
  `ios|macos`, `lastSeenAt`). A token belongs to one account (registering it again moves it); 20 per user.
- `digests`: one row per digest. `payload` is the whole `DigestPayload` (shared contract with web and Swift,
  documented at the top of digestCore.ts); `aiSource`, `trigger`, `periodFrom/To`, `itemCount`, `title`.
  Articles are copied into the payload, so a digest reads the same after the RSS retention purge.

## Generation

`generateDigest(userId)`: window since the last digest (6 h to 2 days, 8 for weekly), new `rssItems` from active
subscriptions (not older than `subscribedAt`), at most 6 per feed and 48 overall, then one LiteLLM call
(`AI_WRITING_MODEL`, or the default text model; 4000 max tokens, JSON answer, user's `aiLanguage`). The model only returns ids, grouping, headline
and one-line blurbs; titles, links and images are copied from the candidates by id so it cannot invent a link.
A writing model the endpoint refuses (400 or 404: it does not serve it) is followed by the default text model.
An unusable answer or a failed call falls back to `buildFallbackDigest` (one section per busiest feed), so a
due digest is never simply missing. Manual "write now" has a 10 minute cooldown.

Device AI: the app writes the digest with Apple Intelligence and `POST /v1/digest/upload`s the payload
(validated by `sanitizePayload`). The dispatcher skips `aiSource: device` users.

## Plan gating (server AI is paid)

Server-written (LLM) digests need the `aiSummaries` plan feature, the same entitlement as on-demand feed-item
summaries (`hasPlanFeature(plan, 'aiSummaries')`, via `userHasPlanFeature` in `plans.ts`, memoised 30 s per user).

- `generateDigest` checks it before the model call. Free accounts on `aiSource: "server"` get the no-AI fallback
  digest (`ai.source: "fallback"`): the feature works and costs no LLM spend. Nothing is rejected, and the stored
  `aiSource` is untouched, so upgrading just starts using the model.
- `GET/PUT /v1/digest/settings` (and `feed/rotate`) return `serverAiAllowed`; the web settings tell free users
  their digest is the plain version. Device AI is free (no server cost).
- `POST /v1/rss/items/:id/summary` checks the plan first thing, before any row is read: free accounts get
  `403 { success:false, errorType:'UsageError', quotaKind:'aiSummaries' }` (the same body the extraction gate uses),
  even for an article that already has a cached summary. Paid accounts get cached summaries with no extra work.

## Delivery

- Every digest: stored, listed (`GET /v1/digest`), in the private Atom feed
  `GET /v1/public/digest/feed/:token` (192-bit hex token is the credential; rotate with `POST /v1/digest/feed/rotate`).
- Email: `delivery.email` mails the digest through `sendEmail` (Mailgun). The footer link goes to the
  token-authorised `/v1/public/digest/unsubscribe/:token` (GET shows a button, POST opts out).
- Push (APNs, `utils/apns.ts` + `utils/digestPush.ts`): after a server-written digest is stored (scheduled or manual),
  when `delivery.notification` is on, every registered device gets an alert push: title = digest title, body =
  tagline, `thread-id: digest`, `content-available: 1`, custom key `digest` = the digest id. Off until the four
  `APNS_*` vars are set (logs once, otherwise silent). 410 / `BadDeviceToken` / `Unregistered` delete the token.
  Failures never fail generation. Device-written digests are not pushed (the app already knows).
  The ES256 JWT is signed with `jose` and reused 50 min; one HTTP/2 session per host per batch.
  - `POST /v1/digest/push-token` `{ token, environment: "sandbox"|"production", platform: "ios"|"macos" }` registers
    (upsert) and answers `{ success, pushes }`, `pushes` being whether this server has `APNS_*` set;
    `DELETE /v1/digest/push-token` `{ token }` removes. Both user-authenticated like every `/v1/digest` route.
- The Swift apps also keep a local notification at the user's time and fetch the digest in a BGAppRefreshTask.

## Scheduler

`nitro.config.ts` runs `digest:dispatch` (every 15 min, claims due rows then generates, 4 at a time, Redis lock)
and `digest:statsDispatch` (hourly). A digest is only due for a user who turned it on, so the first runs by default; the
stats email is on for every user, so the second is a no-op that logs one line until its flag is set:

| Env | Task |
| --- | --- |
| `DIGEST_SCHEDULER=off` | stops `digest:dispatch`, which writes due digests (and pushes/emails them). Every enabled user's `nextRunAt` then stays in the past, and each gets one late digest when it starts again |
| `DIGEST_STATS_SCHEDULER=on` | `digest:statsDispatch` sends the weekly/monthly stats email |

`digest:seedStats` is manual and a DRY RUN by default (counts users and existing settings rows, writes nothing).
Run it for real with `--payload '{"dryRun":false}'`, repeatedly until `done: true`.

### Enable checklist

1. Deploy with `DIGEST_SCHEDULER=off` and the stats flag unset (nothing runs). Confirm `[digest:dispatch] off` in the logs.
2. Confirm Mailgun (`MAILGUN_*`) and the LiteLLM env the digest model uses; try `POST /v1/digest/generate` on your own
   account and `POST /v1/digest/email {kind:"stats"}`.
3. Optional push: set `APNS_KEY_P8` (PEM text or file path), `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`
   (and `APNS_ENV=sandbox` for a TestFlight/dev build; per-device `environment` wins). Register a device through the app
   and generate a digest.
4. `nitro task run digest:seedStats` (dry run) and read the counts. Then `--payload '{"dryRun":false}'` until `done`,
   so the on-by-default stats email reaches users who never opened settings.
5. Remove `DIGEST_SCHEDULER=off` first. Watch `[digest:dispatch] due=... generated=... failed=...`.
6. Set `DIGEST_STATS_SCHEDULER=on` last: the first Monday after, every seeded user gets the stats email.

## Stats

`GET /v1/digest/stats?period=weekly|monthly|year&timezone=`: totals and change vs the previous period, type
breakdown, top tags and domains, 26-week heatmap, weekday/hour rhythm ("tips of the day" read as when you save),
streaks, a rule-based "type of bookmarker" (11 types), highlights and a one-line summary. `activity` is what
the person got through: `opened`, `unopened` (saved in the period, never opened), `articlesRead`, `todosDone`,
`todosOpen` (all of them, now), and up to 12 `savedItems` and `openedItems` (`id, title, url, image, type`).
Hidden (Private) bookmarks and trash are excluded. Web: `/insights` (dashboard) and the Wrapped stories overlay.
