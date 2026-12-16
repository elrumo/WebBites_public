# WebBites (open source): agent instructions

**You are in the right place** for any web, API, Parse cloud-code, screenshot-service or self-hosting change. Hosted-only code (billing, pricing UI, hosted admin) lives in a separate private repo; do not add it here.

## Where changes go (WebBites repo map)

WebBites is one codebase. The source of truth is the open-source repo, and the older repos are not where new work goes.

| Folder (siblings of each other) | Role |
|---|---|
| `WebBites_public` (GitHub `elrumo/WebBites_public`, also called "the OSS repo") | **Make every web and backend change here:** `apps/web` (the website), `apps/api`, `apps/parse` (Parse cloud code), `apps/screenshot`, `deploy/` (self-hosting). |
| `webbites-cloud` (private) | What webbites.io deploys: the OSS repo as a `public/` git submodule plus hosted-only files (billing, pricing UI, hosted admin analytics, webbites.io defaults). It **only adds files** and never edits one that exists in `public/`. |
| `webBites-website`, `webbites-backend`, `parse-compose` | **Legacy.** No new web or backend work there. |
| `webbites-native`, `webbites-browser-extensions`, Kobo and other clients | Clients. They keep their own repos and call the same API. |

Rule of thumb: would a self-hoster want it? Yes (nearly everything: features, fixes, UI, i18n, Parse cloud code) goes in `WebBites_public`. No, it is about the paid service: new files in `webbites-cloud` (`web/` or `api/`). Commit and push in the repo the change landed in.

## Shipping to webbites.io

Pushing to `WebBites_public` does not update webbites.io. After it is merged, bump the submodule in `webbites-cloud`:

```bash
git -C public fetch origin master && git -C public checkout origin/master
git add public && git commit -m "Bump public"
```

If the web app's dependencies changed, run `node scripts/sync-web-deps.mjs && (cd web && bun install)` first and also `git add web/package.json web/bun.lock web/patches` (CI fails otherwise). Then push and deploy. Full guide: `webbites-cloud/docs/maintaining.md`.
