# Configuration, backups & upgrades

Configure, back up, restore and upgrade a self-hosted WebBites, plus security notes and moving from webbites.io.

## Configuration

Settings come from three places, strongest first:

1. **The environment**: the variables in `compose.yaml`, most of which read their value from `.env`. A setting defined here is locked on the admin page as "Set by the environment".
2. **The admin page** (`/admin → Settings`), stored in MongoDB. Secrets are encrypted with `SETTINGS_ENCRYPTION_KEY`.
3. **Built-in defaults.**

An empty variable counts as not set, so `FOO=` in `.env` locks nothing.

### What the admin page can change

| Group | Covers |
|---|---|
| Email | SMTP or Mailgun, and the sender address |
| AI endpoint | Any OpenAI-style endpoint (or a local model), and the text, multimodal and embedding models |
| File storage | MongoDB, or any S3-compatible bucket |
| Search | Meilisearch host and key |
| Screenshots | The screenshot service address and key |
| Name and contact | App name and support email |

After saving, the page shows a Restart button where a service needs one. Docker starts it again; no Docker socket is mounted anywhere.

### What stays in .env

Things the services need before the page can load, or that must not be editable from a browser: the public address (`PUBLIC_URL`), `WEBBITES_VERSION`, `INITIAL_ADMIN_EMAIL` and the generated secrets (Parse keys, `MONGO_PASSWORD`, `SETTINGS_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY` and so on). Every one is listed in the [Settings reference](https://webbites.io/developers/docs/self-hosting-operations#settings-reference).

A few optional integrations have no admin field: `TMDB_API_KEY` (movies), `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` (games) and `SENTRY_DSN`. Add them to `.env` and to the `environment:` of the services that use them in `compose.yaml`: `web` and `api` for the first three, `api` and `parse` for Sentry.

Losing `SETTINGS_ENCRYPTION_KEY` or `BACKUP_ENCRYPTION_KEY` makes what they protect unreadable. Back up `.env`, keep it private (`chmod 600`) and out of git.

## Settings reference

Everything `compose.yaml` reads from `.env`. Applies to says which installs use it: the three ways are in [How people reach it](https://webbites.io/developers/docs/self-hosting-terminal#reach).

| Variable | Default | What it does | Applies to |
|---|---|---|---|
| `PUBLIC_URL` | Required | The address people type: it goes into links, cookies, sign-in and MCP callbacks. An https address also gets Caddy's automatic HTTPS, unless BEHIND_PROXY is on. | All installs |
| `HTTP_PORT` | 80 | Host port, or address:port, for Caddy's http. | All installs |
| `HTTPS_PORT` | 443 | Host port, or address:port, for Caddy's https. 127.0.0.1:0 publishes none to the network. | All installs; standalone needs 443 |
| `BEHIND_PROXY` | Empty (off) | true: Caddy serves plain http on :80 and trusts forwarded headers from private addresses. | Behind a reverse proxy |
| `TRUSTED_PROXIES` | Empty: nobody, or private_ranges with BEHIND_PROXY | Address ranges (CIDR) whose X-Forwarded-For and X-Forwarded-Proto Caddy trusts. none trusts nobody. | Behind a proxy or a CDN |
| `CADDY_SITE_ADDRESS` | Empty: from PUBLIC_URL and BEHIND_PROXY | Overrides the address Caddy serves. | Unusual setups |
| `INITIAL_ADMIN_EMAIL` | Empty | The only address that can claim the administrator account. Empty: the first account to sign up. | All installs |
| `WEBBITES_VERSION` | latest | The tag of the WebBites images (web, api, parse, screenshot). | All installs |
| `MONGO_IMAGE` | mongo:7 | The image of the bundled MongoDB. Read Hardware before changing it. | compose.yaml |
| `DATABASE_URI` | Empty: the bundled MongoDB | A MongoDB of your own. | Required in compose.external-db.yaml |
| `MONGO_PASSWORD` | Required with the bundled MongoDB | Password of the bundled MongoDB's webbites user. Not needed with DATABASE_URI. | compose.yaml |
| `PARSE_APP_ID` | Required, generated | Identifies the Parse app to the web app and the API. | All installs |
| `PARSE_JS_KEY` | Required, generated | The Parse JavaScript key the web app uses. | All installs |
| `PARSE_MASTER_KEY` | Required, generated | Full access to Parse, for the services among themselves (server to server). | All installs |
| `CUSTOM_API_KEY` | Required, generated | Authenticates the services to each other (server to server). | All installs |
| `AUDIO_TOKEN_SECRET` | Required, generated | Signs audio links. | All installs |
| `SHARE_LINK_SECRET` | Required, generated | Signs share links. | All installs |
| `BACKUP_ENCRYPTION_KEY` | Required, generated | Encrypts backups. Without it they cannot be read. | All installs |
| `SETTINGS_ENCRYPTION_KEY` | Required, generated | Encrypts admin settings such as SMTP and AI keys. Without it they cannot be read. | All installs |
| `MEILI_MASTER_KEY` | Required, generated | Meilisearch's master key: search. | All installs |
| `SCREENSHOT_API_KEY` | Required, generated | Between the API and the screenshot service. | All installs |

The secrets from `PARSE_APP_ID` down are required, and the install script generates them. Do not change them after the first start without reading what each one protects: some sign or encrypt what is already stored.

## Hardware

The images are built for 64-bit x86 (`amd64`) and 64-bit Arm (`arm64`).

- **x86-64**: needs SSE4.2 (Node.js and the image libraries) and, for the bundled MongoDB 7 (and any MongoDB 5 or newer), **AVX**.
- **Arm 64-bit** works. MongoDB 5 and newer need Armv8.2-A: a Raspberry Pi 5 qualifies, a Raspberry Pi 4 and older do not.
- **Memory**: 2 GB at least, 3 GB with the screenshot service.
- **Disk**: about 3 GB for the images, plus your data.

| Container | Runs on | Needs AVX |
|---|---|---|
| `web`, `api` | Bun, from the official `oven/bun` images, which ship Bun's baseline build for x86-64 | No (nor AVX2) |
| `parse` | Node.js 22 | No |
| `screenshot` | Chromium (Playwright) | Not known to |
| `caddy`, `redis`, `meilisearch` | Caddy, Redis, Meilisearch | Not known to |
| `mongo` | MongoDB 7, the official image | Yes |

CPUs without AVX include the Intel Celeron J4125 and other Gemini Lake chips, many older Atom and Celeron NAS CPUs, and some virtual machines (Proxmox's `kvm64` CPU type: set the VM's CPU type to `host`). To check, on the machine itself (it prints `avx`, or nothing if the CPU has none; the install script checks too):

```bash
grep -o -w avx /proc/cpuinfo | head -1
```

### Without AVX

In this order of preference:

1. Run MongoDB on another machine or service with a supported CPU (any supported MongoDB version, MongoDB Atlas included), and point WebBites at it: see [Your own MongoDB](https://webbites.io/developers/docs/self-hosting-operations#external-database).
2. Run the whole install on another machine.
3. Advanced, and not supported by WebBites: set `MONGO_IMAGE` to a MongoDB image you trust that runs without AVX. Read [MongoDB versions](https://webbites.io/developers/docs/self-hosting-operations#mongodb-versions) first.

The default is always a supported MongoDB, and WebBites never downgrades MongoDB for you. MongoDB 4.4, the last version that runs without AVX, reached end of life in February 2024: we do not recommend it for production or for anything exposed to the internet.

### MongoDB versions

Parse Server 9.11.0, which WebBites ships, lists MongoDB 6, 7 and 8 as the versions it is tested against (6 only until its own end of life). The official `mongodb` Node.js driver it uses, 6.20, still connects to 4.4, but 4.4 is not in Parse Server's tested list. Someone ran the stack on MongoDB 4.4.29 on a J4125 NAS, and Parse, the API and the web app passed their health checks: that shows it starts, not that everything works.

WebBites' own end-to-end test (`scripts/selfhost-tests/e2e-modes.sh` with `MONGO_IMAGE=mongo:4.4`, run on an Arm machine, not on a CPU without AVX) also passed: the stack started, Caddy routed to every service, WebSockets and app sign-up and sign-in worked, and a workout of what Parse asks the database for succeeded (create, `$all` and regex queries, count, update with Increment and AddUnique, ordering, a `$unwind`/`$group` aggregation, the stored schema, delete). That is a smoke test, not proof: backups, imports, search indexing and automations were not exercised against 4.4. Since 4.4 is past its end of life, it stays unsupported and is never the default.

Community builds without AVX exist, for example `l33tlamer/mongodb-without-avx` and `dsteinkopf/mongodb-without-avx` on Docker Hub, built from the GitHub project `GermanAizek/mongodb-without-avx`: MongoDB 5 and 6 era source builds with the AVX requirement patched out. They are unofficial, third-party patched builds of MongoDB's SSPL source, with no guarantee of security updates and unclear provenance, and WebBites has not tested them. You can try one through `MONGO_IMAGE` at your own risk; we do not recommend them for production.

FerretDB (the MongoDB wire protocol on PostgreSQL) is not supported: it is untested with Parse Server and lacks features Parse relies on.

Never point a newer data directory at an older MongoDB: a database volume created by MongoDB 7 cannot be opened by 4.4. WebBites and the install script never change an existing database volume. Back up before changing `MONGO_IMAGE`, and move between versions with `mongodump` and `mongorestore`.

`MONGO_IMAGE` must be a MongoDB image (default `mongo:7`). The container's health check works with both the `mongosh` shell (MongoDB 5 and newer) and the older `mongo` shell.

## Your own MongoDB

To use a MongoDB you already run, or MongoDB Atlas, instead of the bundled one, set `DATABASE_URI` in `.env` (URL-encode special characters in the password):

```bash
DATABASE_URI=mongodb://user:password@db.example.com:27017/parse?authSource=admin
# or MongoDB Atlas:
# DATABASE_URI=mongodb+srv://user:password@cluster0.example.mongodb.net/parse
```

and use `compose.external-db.yaml`, saved as `compose.yaml`:

```bash
cd webbites
curl -fsSL https://webbites.io/self-hosting/compose.external-db.yaml -o compose.yaml
docker compose up -d
```

The install script does this with `--database-uri`. The file is `compose.yaml` without the `mongo` service, its volume and `parse`'s startup dependency on it, so `MONGO_PASSWORD` is not needed. The database must be:

- MongoDB 6, 7 or 8, what Parse Server supports;
- reachable from the Docker network: a container on a Docker network you share with WebBites, a LAN address, or Atlas with this machine's IP address allowed;
- used with a user that can create the `parse` database and its collections and indexes.

If the database runs in another container on the same machine, put `parse` on its network with a `compose.override.yaml` next to `compose.yaml` (Compose reads it by itself):

```yaml
services:
  parse:
    networks: [default, db]
networks:
  db:
    external: true
    name: the-database-network
```

**Moving from the bundled database.** Copy the data with `mongodump` and `mongorestore`, then switch. Keep the old `mongo_data` volume until you have checked everything:

```bash
cd webbites
set -a; . ./.env; set +a
docker compose stop caddy web api parse   # nothing writes during the copy

docker compose exec -T mongo mongodump -u webbites -p "$MONGO_PASSWORD" --authenticationDatabase admin \
  --db parse --archive --gzip > parse.archive.gz
# mongorestore from the bundled container; any machine with MongoDB's tools that reaches the new database works too
docker compose exec -T mongo mongorestore --uri "mongodb://user:password@db.example.com:27017/?authSource=admin" \
  --archive --gzip < parse.archive.gz

# Then add DATABASE_URI to .env and switch files. The old mongo_data volume stays.
docker compose down
curl -fsSL https://webbites.io/self-hosting/compose.external-db.yaml -o compose.yaml
docker compose up -d
```

WebBites was tested end to end against an external `mongo:7` in a separate container.

## Upgrading

Images are tagged with the release version, and `WEBBITES_VERSION` in `.env` picks one. The app and the one-line installer pin it to the release they installed; `install.sh` from a clone, the install script without `--version` and a hand-written `.env` without it use `latest`. How to move to a new release depends on how you installed:

| Installed with | Upgrade |
|---|---|
| The WebBites Server app | **Update** on the banner, or **Update to x.y.z…** in the menu |
| The one-line installer | Run the same `curl … get.sh \| sh` again in the same place |
| The `webbites-server` command | `webbites-server update` (`--version x.y.z` for a given one) |
| The install script | Run it again in the same place with `--update-compose` (it keeps the file for your own database if `.env` has `DATABASE_URI`) |
| compose.yaml by hand | The commands below |
| A clone | `git pull`, then `docker compose pull` and `docker compose up -d` in `deploy/` |

The first three keep the previous release's files in `.previous` in the WebBites folder and never touch `.env` beyond `WEBBITES_VERSION`. By hand:

```bash
cd webbites
curl -fsSLO https://webbites.io/self-hosting/compose.yaml   # the release may have changed it
docker compose pull
docker compose up -d
```

With your own database, fetch the other file instead: `curl -fsSL https://webbites.io/self-hosting/compose.external-db.yaml -o compose.yaml`.

If you edited `compose.yaml` (no screenshot service, say), see what changed before replacing it: `curl -fsSL https://webbites.io/self-hosting/compose.yaml | diff compose.yaml -`. A trusted proxy needs no edit any more: it is `BEHIND_PROXY` or `TRUSTED_PROXIES` in `.env`.

Existing installs need no new settings: `.env` and the volumes are never touched, and every setting added since has a default that keeps the old behaviour (ports 80 and 443, automatic HTTPS for an https `PUBLIC_URL`). An install with `PUBLIC_URL=http://localhost` keeps working too.

Compose recreates only containers whose image or settings changed, and Parse and the API run any data upgrades they need when they start.

- **Pin versions.** Set `WEBBITES_VERSION=1.2.3` so a restart never pulls something new by surprise, and bump it deliberately.
- **Back up first**, especially across a major version.
- **Roll back** by setting the previous version and running `docker compose up -d`. If the new version changed the data format, restore your backup.

## Backups and restore

| Holds | If lost |
|---|---|
| `mongo_data`: accounts, bookmarks, boards, notes, settings, and files unless you use S3 | Everything is gone |
| `redis_data`: developer API keys, queued jobs | API keys stop working; users create new ones |
| Your S3 bucket, if you chose one: files | Images and attachments are gone |
| `meili_data`: the search index | Nothing: rebuild it from Admin → Search index → Sync now |
| `.env`: every secret | Encrypted settings and backups cannot be read |

The three that matter, while the stack runs:

```bash
cd webbites
set -a; . ./.env; set +a
STAMP=$(date +%F)
PROJECT="${COMPOSE_PROJECT_NAME:-webbites}"   # Docker's name for this install

# MongoDB (a consistent dump)
docker compose exec -T mongo mongodump -u webbites -p "$MONGO_PASSWORD" --authenticationDatabase admin \
  --archive --gzip > "mongo-$STAMP.archive.gz"

# Redis: save, then copy the append-only file out
docker compose exec -T redis redis-cli SAVE
docker run --rm -v "${PROJECT}_redis_data":/data -v "$PWD":/out alpine tar czf "/out/redis-$STAMP.tgz" -C /data .

# The secrets
cp .env "env-$STAMP.backup" && chmod 600 "env-$STAMP.backup"
```

Restore on a fresh install (or after deleting the volumes), with the original `.env` in place:

```bash
PROJECT="${COMPOSE_PROJECT_NAME:-webbites}"
docker compose up -d mongo redis
docker compose exec -T mongo mongorestore -u webbites -p "$MONGO_PASSWORD" --authenticationDatabase admin \
  --archive --gzip --drop < mongo-2025-01-01.archive.gz

docker compose stop redis
docker run --rm -v "${PROJECT}_redis_data":/data -v "$PWD":/in alpine sh -c 'rm -rf /data/* && tar xzf /in/redis-2025-01-01.tgz -C /data'
docker compose up -d

# then open Admin → Search index → Sync now to rebuild search
```

With your own MongoDB (`DATABASE_URI`) there is no `mongo` container: back the database up where it runs, for example with `mongodump --uri "$DATABASE_URI" --archive --gzip` from a machine with MongoDB's tools, and restore with `mongorestore --uri … --archive --gzip --drop`. Redis and `.env` are backed up as above.

Keep backups somewhere that is not this machine, encrypted: they contain everything, including your users' data. Test a restore once, on a spare machine, before you need it.

## Security

- **One door.** Only Caddy is reachable, on `HTTP_PORT` and `HTTPS_PORT` (80 and 443 by default). The API's internal routes are not forwarded and refuse requests without the internal key anyway.
- **The master key.** `PARSE_MASTER_KEY` bypasses every permission. It is only honoured from private network ranges, which includes the containers and excludes the internet.
- **No telemetry.** No analytics and no error reporting by default; `SENTRY_DSN` sends reports only to a Sentry you run. Nothing contacts webbites.io.
- **Fetching pages.** The server refuses private and loopback addresses, including after redirects, and the screenshot browser runs on its own network.
- **Behind another proxy** (Cloudflare, a load balancer)? Set `BEHIND_PROXY=true`, which trusts private addresses, or `TRUSTED_PROXIES` to the proxy's address ranges (a CDN in front of a standalone install needs this), or rate limits see the wrong address. See [Behind a reverse proxy](https://webbites.io/developers/docs/self-hosting-terminal#behind-a-proxy).

Report vulnerabilities as described in [SECURITY.md](https://github.com/elrumo/webbites_public/blob/main/SECURITY.md).

## Troubleshooting

### Docker says it has no address range left

When `docker compose up` creates WebBites' networks, it fails with:

```bash
all predefined address pools have been fully subnetted
```

WebBites needs two networks: the default one and a private one for the screenshot service. Docker's default pools give each network a /16 from 172.17 to 172.31 (about 15 networks) plus /20s from 192.168, and a busy NAS or server runs out. The install script checks for this before it downloads anything. Fixes, simplest first:

1. Remove unused networks with `docker network prune`. It removes only networks no container uses, and asks before removing anything.
2. Give Docker smaller ranges, so many more fit. In `/etc/docker/daemon.json` (on Synology, `/var/packages/ContainerManager/etc/dockerd.json` for DSM 7.2's Container Manager, or `/var/packages/Docker/etc/dockerd.json` for the older Docker package), add this, merged with the keys already there:

   ```json
   {
     "default-address-pools": [{ "base": "172.16.0.0/12", "size": 24 }]
   }
   ```

   Then restart Docker: `sudo systemctl restart docker` on most Linux systems; on Synology, Package Center → Container Manager → Action → Stop, then Run, or `sudo synopkg restart ContainerManager`. Existing networks keep their ranges.
3. Or pin WebBites' networks to ranges you know are free, in the `networks:` block at the bottom of `compose.yaml`. Check that they are unused first with `docker network ls` and `docker network inspect`. Downloading a new `compose.yaml` undoes this edit, so make it again after an upgrade.

   ```yaml
   networks:
     default:
       ipam:
         config:
           - subnet: 172.31.250.0/24
     screenshots:
       ipam:
         config:
           - subnet: 172.31.251.0/24
   ```

## Moving from webbites.io

1. In the hosted app, go to Settings → Backups and back up now (or download a backup). The zip holds `bookmarks.html`: every live bookmark in the standard browser format.
2. On your install, click Import and choose `bookmarks.html`. Each address is fetched and processed again, so titles, summaries, screenshots and search are rebuilt by your server. A large library takes a while, and a lot of AI calls if you configured an endpoint.

Boards, tags and notes are in the backup's JSON files but have no importer yet, and accounts, passwords, developer keys and MCP connections have to be created again.

## How this is tested

The scripts in `scripts/selfhost-tests/` in the repository test the single-file setup. CI runs the first two; the other two start real stacks (Docker, `curl` and `openssl`) and remove everything afterwards.

| Script | Checks |
|---|---|
| `installer.test.sh` | The install script on a fake machine, with no Docker needed: AVX, ports, Docker's address pools, Compose versions, memory and disk, and that an existing install is left alone. |
| `compose-config.test.sh` | Both compose files load on Compose 2.3, 2.9 and the current release; the Caddyfile of each way renders and Caddy validates it; ports. |
| `e2e-modes.sh` | Starts the real stack standalone, on a local network, behind a proxy and with an external database, and checks routing, WebSockets, redirects, session cookies and a database workout. |
| `upgrade.test.sh` | An install made with the old `compose.yaml` upgrades to the current one with the same `.env`, volumes and data. |

```bash
scripts/selfhost-tests/installer.test.sh
COMPOSE_BINS="docker /path/to/docker-compose-v2.3.4" scripts/selfhost-tests/compose-config.test.sh
scripts/selfhost-tests/e2e-modes.sh local proxy standalone external-db   # MONGO_IMAGE=... for another database image
scripts/selfhost-tests/upgrade.test.sh                                     # OLD_COMPOSE=... for another old file
```
