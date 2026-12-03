# Install from the terminal

Install on a server with one command, by hand with compose.yaml, from a clone, or with the webbites-server command.

## Which way

Five ways in, all ending in the same place: a folder with the compose setup and an `.env` of fresh secrets, running in Docker. Pick by where WebBites will run.

| Way | Best for | Upgrade by |
|---|---|---|
| [One command](https://webbites.io/developers/docs/self-hosting-terminal#one-command) | A Linux server or VPS over SSH. The quickest. | Running the same command again |
| [The `webbites-server` command](https://webbites.io/developers/docs/self-hosting-terminal#cli) | A server you also want to start, stop, update and read logs on with short commands. | `webbites-server update` |
| [The install script](https://webbites.io/developers/docs/self-hosting-terminal#install-script) | A server or a NAS, for your domain, behind a reverse proxy you run, or on your local network. Checks the machine first. | Running it again with `--update-compose` |
| [By hand with `compose.yaml`](https://webbites.io/developers/docs/self-hosting-terminal#by-hand) | Seeing every line, or fitting WebBites into a setup you already have. | Downloading the file again, then `docker compose pull` |
| [From a clone](https://webbites.io/developers/docs/self-hosting-terminal#from-a-clone) | Following the code, or contributing. | `git pull` |

On your own Mac, PC or Linux desktop, the [WebBites Server app](https://webbites.io/developers/docs/self-hosting-app) does all of this without a terminal. On a Synology NAS, see [Synology Container Manager](https://webbites.io/developers/docs/self-hosting-terminal#synology).

## One command

On a machine with Docker, run:

```bash
curl -fsSL https://raw.githubusercontent.com/elrumo/webbites_public/master/deploy/get.sh | sh
```

It downloads only the deployment files of the latest release into `./webbites` (no clone, nothing to build), asks a few questions, writes `.env` with fresh secrets, pulls the images and starts WebBites. The questions:

1. **Domain**: your domain, such as `bookmarks.example.com`, for HTTPS from anywhere. Or `localhost` to try it on this machine.
2. **Email**: only an account with this address can become the administrator. Leave it empty and the first account to sign up does.
3. **Page previews**: the screenshot service, about 1 GB of memory.
4. **Separate file storage**: a bundled S3 store for uploads instead of the database.

Give the answers up front to skip the questions, for a script or a provisioning tool:

```bash
curl -fsSL https://raw.githubusercontent.com/elrumo/webbites_public/master/deploy/get.sh \
  | sh -s -- --domain bookmarks.example.com --email you@example.com --yes
```

| Option | Does |
|---|---|
| `--domain <name>` | Your domain, or localhost. |
| `--email <address>` | The only address that can become the administrator. |
| `--http-port <port>` | For localhost: the port to use if 80 is taken (for example 8080). |
| `--no-screenshots` | No page previews; saves about 1 GB of memory. |
| `--rustfs` | Keep uploads in the bundled S3 store. |
| `--yes` | Ask nothing; use the answers given and the defaults. |
| `--dir <folder>` | Where WebBites lives (default ./webbites). |
| `--version <x.y.z>` | A specific release instead of the latest. |
| `--no-start` | Set up or upgrade the files only; start later with docker compose up -d. |

**To upgrade**, run the same command again in the same place. The deployment files are replaced by the new release's (the old ones are kept in `webbites/.previous`), and `.env` is kept with its `WEBBITES_VERSION` moved on.

> Want to read it before running it? It is short: [deploy/get.sh](https://raw.githubusercontent.com/elrumo/webbites_public/master/deploy/get.sh). Or download it first: `curl -fsSLO https://raw.githubusercontent.com/elrumo/webbites_public/master/deploy/get.sh`, read it, then `sh get.sh`.

## The `webbites-server` command

The [WebBites Server app](https://webbites.io/developers/docs/self-hosting-app) is also a command-line tool, so a server without a desktop can use it too. Download it for Linux:

```bash
# x64 servers; use linux-arm64 on Arm
curl -fsSL https://github.com/elrumo/webbites_public/releases/latest/download/WebBites-Server-linux-amd64.tar.gz | tar xz
sudo install WebBites-Server-linux-amd64/webbites-server /usr/local/bin/
```

Then:

```bash
webbites-server install          # the same questions (or --domain ... --email ... --yes)
webbites-server status           # running? which version, which address
webbites-server update           # to the latest release (--version x.y.z for another)
webbites-server start | stop | restart
webbites-server logs api -f      # one part's logs: web, api, parse, mongo, ...
webbites-server ui               # the setup page, through an SSH tunnel
```

Every command takes `--dir <folder>`; the default is the folder used last, or `~/WebBites`. It manages installs made the other ways too: point it at their folder.

`webbites-server ui` starts the same setup page as the app, on `127.0.0.1` only. From your own computer, reach it through an SSH tunnel to the port it prints:

```bash
ssh -L 8765:127.0.0.1:<port> you@your-server
# then open the address it printed, with 8765 in place of its port
```

## How people reach it

The single-file setup (`compose.yaml`: the install script, by hand and Synology) works three ways. All three are set in `.env`; `compose.yaml` is the same for everyone.

| Way | In `.env` | Notes |
|---|---|---|
| Standalone, on your domain | `PUBLIC_URL=https://notes.example.com` | Caddy gets and renews the certificate. Ports 80 and 443 must be free on the machine and reachable from the internet. |
| On a local network: an IP address, a hostname or Tailscale, no domain | `PUBLIC_URL=http://192.168.1.50:8180` `HTTP_PORT=8180` `HTTPS_PORT=127.0.0.1:0` | Plain http, no certificate. See [On a local network](https://webbites.io/developers/docs/self-hosting-terminal#local-network). |
| Behind a reverse proxy you already run | `PUBLIC_URL=https://notes.example.com` `BEHIND_PROXY=true` `HTTP_PORT=8180` `HTTPS_PORT=127.0.0.1:0` | Your proxy does the HTTPS and forwards plain http to `HTTP_PORT`. Use `HTTP_PORT=127.0.0.1:8180` when the proxy runs on the same machine. See [Behind a reverse proxy](https://webbites.io/developers/docs/self-hosting-terminal#behind-a-proxy). |

`PUBLIC_URL` is the address people type. It goes into links, cookies, sign-in and MCP callbacks and shared links. It is not where Caddy listens: inside its container Caddy always listens on 80 (and on 443 only when it does the HTTPS itself), and `HTTP_PORT` and `HTTPS_PORT` only choose the port on the machine that maps to those.

`HTTP_PORT` (default 80) and `HTTPS_PORT` (default 443) each take a port number or `address:port`, such as `127.0.0.1:8180` to publish on the machine itself only. To publish no HTTPS at all, set `HTTPS_PORT=127.0.0.1:0`: Docker then picks a random port on the loopback address, and nothing is reachable from the network. Only Caddy publishes ports; no other container does. Standalone needs both, 80 and 443, reachable from the internet to get its certificate.

### Behind a reverse proxy

With `BEHIND_PROXY=true`, Caddy serves plain http on :80 only and redirects nothing, so there are no redirect loops. It trusts `X-Forwarded-For` and `X-Forwarded-Proto` from private addresses (`TRUSTED_PROXIES` defaults to `private_ranges`), so the app sees the real client and https. Set `TRUSTED_PROXIES` to your proxy's address range (CIDR) to be stricter, or to `none` to trust nobody. A standalone install trusts nobody unless you set `TRUSTED_PROXIES`, for example for a CDN in front of it. `CADDY_SITE_ADDRESS` overrides the address Caddy serves, for setups none of this covers.

Your proxy must:

- forward to `http://<this machine>:8180` (your `HTTP_PORT`), plain http;
- keep the `Host` header;
- allow WebSockets (Parse's live updates use them, on `/parse`);
- allow uploads of up to 600 MB;
- send `X-Forwarded-For` and `X-Forwarded-Proto`.

| Proxy | Notes |
|---|---|
| Synology Reverse Proxy | Control Panel → Login Portal → Advanced → Reverse Proxy. Turn WebSockets on in the entry's Custom Header tab: Create → WebSocket. See [Synology Container Manager](https://webbites.io/developers/docs/self-hosting-terminal#synology). |
| Nginx Proxy Manager | A proxy host with scheme http, the machine's address and `HTTP_PORT`. Turn Websockets Support on; Block Common Exploits can stay off. |
| Traefik | A router for your domain to a service with the url `http://<machine>:8180`. No extra middleware needed. |
| Another Caddy | `notes.example.com { reverse_proxy 192.168.1.50:8180 }` |
| Dokploy | Point a domain at the service and port that serve WebBites, and let Dokploy do the HTTPS. |
| Cloudflare Tunnel | A public hostname with the service `http://localhost:8180` (`cloudflared` running on the same machine). Cloudflare limits uploads to 100 MB on its free plans. |

Session cookies are `Secure` whenever `PUBLIC_URL` is https (or `http://localhost`), whatever Caddy itself sees, so sign-in works behind a proxy that ends HTTPS.

### On a local network

Plain http works on a LAN: set `PUBLIC_URL` to the address people will type, port included. Browsers, though, treat only https and `localhost` / `127.0.0.1` as secure contexts. Over `http://192.168.1.50:8180` or `http://nas.local:8180`:

- Cookies cannot be `Secure`. WebBites then sets them without it, and sign-in works.
- The async Clipboard API (some copy buttons use it), service workers (offline use, installing as an app) and some other browser features are unavailable or limited.
- The browser extension and the iOS and macOS apps cannot use your own server yet (see [What is different](https://webbites.io/developers/docs/self-hosting#not-yet)). When they can, expect them to need https: the extension may refuse servers that are not https, and the apps may refuse plain http (App Transport Security) unless the address is a local-network one.

For all of that to work privately, use Tailscale.

### Private access with Tailscale

With Tailscale only your own devices reach WebBites, and nothing is exposed to the internet. Either use the machine's tailnet IP or MagicDNS name over plain http, as a local-network address (the same browser limits apply; the install script offers the tailnet IP when Tailscale is installed), or let Tailscale do the HTTPS, for a real https address:

```bash
tailscale serve --bg --https=443 http://127.0.0.1:8180
```

```bash
PUBLIC_URL=https://<machine>.<tailnet>.ts.net
BEHIND_PROXY=true
HTTP_PORT=127.0.0.1:8180
HTTPS_PORT=127.0.0.1:0
```

That is the behind-a-proxy setup with Tailscale as the proxy: secure-context features work, and with `HTTP_PORT` on `127.0.0.1` nothing is reachable from the LAN either. Your tailnet needs MagicDNS and HTTPS certificates turned on. `tailscale cert` gives you the certificate files instead, if you would rather use them in a proxy of your own.

## The install script

For the single-file setup, on a server or a NAS. On a machine with Docker, run:

```bash
curl -fsSL https://webbites.io/self-hosting/install.sh | sh
```

It:

1. Asks how you will reach WebBites (standalone, behind your proxy, or on your local network: see [How people reach it](https://webbites.io/developers/docs/self-hosting-terminal#reach)) and at which address.
2. Checks the machine, before anything is written or downloaded: the CPU (x86-64 with SSE4.2 and AVX, or Arm 64-bit), memory (fails under 1.5 GB, warns under 3 GB), free disk (fails under 4 GB, warns under 10 GB), that Docker runs with Compose 2.3 or newer, that the ports are free on the machine (it suggests a free one if not), and that Docker can still create the two networks WebBites needs.
3. Writes `.env` with fresh secrets, readable by its owner only (`chmod 600`).
4. Downloads `compose.yaml` (with `--database-uri`, `compose.external-db.yaml`, saved as `compose.yaml`).
5. Pulls the images and starts WebBites. Behind a proxy, it then prints what to set in the proxy.

Give the answers up front for a script or a provisioning tool. Each option also reads the `WB_*` variable shown, which suits unattended installs:

```bash
curl -fsSL https://webbites.io/self-hosting/install.sh \
  | sh -s -- --mode proxy --url https://notes.example.com --http-port 8180 --email you@example.com --yes
```

| Option | Variable | Does |
|---|---|---|
| `--dir <folder>` | `WB_DIR` | Where to install (default ./webbites). |
| `--mode <mode>` | `WB_MODE` | standalone, proxy or local. Without it, an https --url means standalone and anything else local. |
| `--url <url>` | `WB_URL` | The address people will type, such as https://notes.example.com. |
| `--domain <name>` | | Short for `--url https://<name>`, standalone unless --mode says otherwise. |
| `--http-port <port>` | `WB_HTTP_PORT` | Host port for http (default 80, or a free one from 8180 in proxy and local). A number or address:port. |
| `--https-port <n\|off>` | `WB_HTTPS_PORT` | Host port for https, standalone only (default 443). The other ways publish no HTTPS. |
| `--email <address>` | `WB_EMAIL` | The only address that can become the administrator. |
| `--mongo-image <image>` | `WB_MONGO_IMAGE` | A MongoDB image instead of mongo:7. See Hardware first. |
| `--database-uri <uri>` | `WB_DATABASE_URI` | Use your own MongoDB (mongodb:// or mongodb+srv://), with no bundled one. |
| `--version <x.y.z>` | `WB_VERSION` | Pin the WebBites images (default latest). |
| `--prepare-only` | `WB_PREPARE_ONLY=1` | Write .env and compose.yaml, check nothing about Docker, start nothing. For Synology Container Manager. |
| `--no-start` | `WB_NO_START=1` | Write the files and check Docker, but do not start. |
| `--update-compose` | | Replace compose.yaml in an existing install (the old one is kept as compose.yaml.bak). |
| `--force` | | Carry on past failed checks. |
| `--yes` | `WB_YES=1` | Ask nothing; take the answers given and the defaults. |

**It is safe to run again.** It never overwrites an existing `.env` or `compose.yaml` (only `--update-compose` replaces `compose.yaml`, and keeps the old one as `compose.yaml.bak`), never stops anything that is running, and never touches your firewall or your reverse proxy: it only prints what to set there. A failed check stops it before anything is written; `--force` carries on anyway.

**To upgrade**, run it again in the same place with `--update-compose`: it keeps `.env`, fetches the current `compose.yaml`, pulls and starts. With your own database (`DATABASE_URI` in `.env`), it fetches the file without the bundled MongoDB.

> Want to read it before running it? [install.sh](https://webbites.io/self-hosting/install.sh). Or download it first: `curl -fsSLO https://webbites.io/self-hosting/install.sh`, read it, then `sh install.sh`.

## By hand with compose.yaml

Make a folder, download `compose.yaml` into it and write a `.env` next to it with how people reach it and fresh secrets. Change `PUBLIC_URL` to your domain first, swap in the lines for a local network or a reverse proxy from [How people reach it](https://webbites.io/developers/docs/self-hosting-terminal#reach), or use `http://localhost` to try it on one machine.

```bash
mkdir webbites && cd webbites
curl -fsSLO https://webbites.io/self-hosting/compose.yaml

# How people reach it. Standalone, on your domain (Caddy gets the certificate):
cat > .env <<EOF
PUBLIC_URL=https://notes.example.com
EOF
# On a local network instead, these three lines in place of the one above:
#   PUBLIC_URL=http://192.168.1.50:8180
#   HTTP_PORT=8180
#   HTTPS_PORT=127.0.0.1:0
# Behind your own reverse proxy instead, these four:
#   PUBLIC_URL=https://notes.example.com
#   BEHIND_PROXY=true
#   HTTP_PORT=8180
#   HTTPS_PORT=127.0.0.1:0

# Fresh secrets
cat >> .env <<EOF
INITIAL_ADMIN_EMAIL=you@example.com
MONGO_PASSWORD=$(openssl rand -hex 24)
PARSE_APP_ID=$(openssl rand -hex 8)
PARSE_JS_KEY=$(openssl rand -hex 24)
PARSE_MASTER_KEY=$(openssl rand -hex 32)
CUSTOM_API_KEY=$(openssl rand -hex 32)
AUDIO_TOKEN_SECRET=$(openssl rand -hex 32)
SHARE_LINK_SECRET=$(openssl rand -hex 32)
BACKUP_ENCRYPTION_KEY=$(openssl rand -hex 32)
SETTINGS_ENCRYPTION_KEY=$(openssl rand -hex 32)
MEILI_MASTER_KEY=$(openssl rand -hex 24)
SCREENSHOT_API_KEY=$(openssl rand -hex 24)
EOF
chmod 600 .env

docker compose up -d
```

That is the whole install. `compose.yaml` is the setup, the same for everyone: read it at https://webbites.io/self-hosting/compose.yaml. `.env` holds what is yours: the address and the secrets. Keep it private and back it up; upgrading replaces `compose.yaml` and never touches it. Every setting is listed in the [Settings reference](https://webbites.io/developers/docs/self-hosting-operations#settings-reference). Email, AI, file storage and the rest are set from the admin page, so they are not in the file.

It needs **Docker Compose 2.3 or newer** (tested with 2.3, 2.9 and the current release), so Synology's Container Manager can run it: the file uses no `configs:` content and no `!reset` or `!override`. To use a MongoDB you already run, see [Your own MongoDB](https://webbites.io/developers/docs/self-hosting-operations#external-database).

The images are published on Docker Hub as `elrumo/webbites-web`, `elrumo/webbites-api`, `elrumo/webbites-parse` and `elrumo/webbites-screenshot`, for both `amd64` and `arm64`.

## Synology Container Manager

On DSM 7.2 or newer, with the Container Manager package. The NAS needs an Intel or AMD (x86-64) CPU with AVX for the bundled MongoDB, or see [Hardware](https://webbites.io/developers/docs/self-hosting-operations#hardware). Most Arm-based models cannot run Container Manager; check the CPU notes there.

1. In File Station, create the folder `docker/webbites`.
2. Put `compose.yaml` and `.env` in it. Either over SSH, with the install script:

   ```bash
   cd /volume1/docker/webbites && curl -fsSL https://webbites.io/self-hosting/install.sh | sudo sh -s -- --prepare-only --dir .
   ```

   It asks how you will reach WebBites, writes `.env` with generated secrets and `compose.yaml`, needs no Docker and starts nothing. Or download `compose.yaml` and write `.env` yourself, as in [By hand](https://webbites.io/developers/docs/self-hosting-terminal#by-hand).
3. In Container Manager → Project → Create: name `webbites`, path the folder, and **Use existing docker-compose.yml**. It reads `.env` from that folder. Leave the Web Station portal option off, then Build. Keep the name `webbites`: `compose.yaml` sets `name: webbites` too, and the volumes are named after it, so upgrades find your data.

**DSM already uses ports 80 and 443 itself**, so do not use standalone. Use the local network way, or put WebBites behind DSM's own reverse proxy:

- Control Panel → Login Portal → Advanced → Reverse Proxy → Create. Source: HTTPS, your domain, port 443. Destination: HTTP, `localhost`, port 8180.
- In the same entry's Custom Header tab: Create → WebSocket.
- In `.env`: `PUBLIC_URL=https://your-domain`, `BEHIND_PROXY=true`, `HTTP_PORT=8180`, `HTTPS_PORT=127.0.0.1:0`.
- A certificate for the domain in Control Panel → Security → Certificate.

**Compose version.** The file needs Compose 2.3 or newer; Container Manager ships 2.9 or newer, so it loads. An error saying `configs.caddyfile Additional property content is not allowed` means an old copy of `compose.yaml` (from before December 2026): download the current one.

**Hardware.** The Celeron J4125 and other CPUs without AVX cannot run the bundled MongoDB: see [Hardware](https://webbites.io/developers/docs/self-hosting-operations#hardware) for what to do.

| Problem | Fix |
|---|---|
| `port is already allocated` | Something else uses that port. Change `HTTP_PORT` in `.env` (and the reverse proxy's destination port). |
| `all predefined address pools have been fully subnetted` | See [Docker says it has no address range left](https://webbites.io/developers/docs/self-hosting-operations#docker-subnets). |
| No `docker compose` on the command line, but the Project works | That is fine: manage WebBites from Container Manager. |

## From a clone

```bash
git clone https://github.com/elrumo/webbites_public.git
cd webbites_public/deploy
./install.sh            # or: ./install.sh --domain bookmarks.example.com --email you@example.com --yes
docker compose pull
docker compose up -d
```

`install.sh` asks the same questions as the one-line installer, takes the same options, and never overwrites an existing `.env`. To upgrade, `git pull`, then `docker compose pull` and `docker compose up -d` in `deploy/`.

## Then

Open the address it prints and **create your account straight away**: the first account becomes the administrator. See [Claim the install](https://webbites.io/developers/docs/self-hosting#first-account), then [configuration, backups and upgrades](https://webbites.io/developers/docs/self-hosting-operations).
