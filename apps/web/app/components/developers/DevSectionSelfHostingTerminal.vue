<template>
  <section>
    <h2 id="which">Which way</h2>
    <p class="docs-lead">
      Five ways in, all ending in the same place: a folder with the compose setup and an <code>.env</code> of
      fresh secrets, running in Docker. Pick by where WebBites will run.
    </p>
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Way</th><th>Best for</th><th>Upgrade by</th></tr></thead>
        <tbody>
          <tr>
            <td><a href="#one-command">One command</a></td>
            <td>A Linux server or VPS over SSH. The quickest.</td>
            <td>Running the same command again</td>
          </tr>
          <tr>
            <td><a href="#cli">The <code>webbites-server</code> command</a></td>
            <td>A server you also want to start, stop, update and read logs on with short commands.</td>
            <td><code>webbites-server update</code></td>
          </tr>
          <tr>
            <td><a href="#install-script">The install script</a></td>
            <td>A server or a NAS, for your domain, behind a reverse proxy you run, or on your local network. Checks the machine first.</td>
            <td>Running it again with <code>--update-compose</code></td>
          </tr>
          <tr>
            <td><a href="#by-hand">By hand with <code>compose.yaml</code></a></td>
            <td>Seeing every line, or fitting WebBites into a setup you already have.</td>
            <td>Downloading the file again, then <code>docker compose pull</code></td>
          </tr>
          <tr>
            <td><a href="#from-a-clone">From a clone</a></td>
            <td>Following the code, or contributing.</td>
            <td><code>git pull</code></td>
          </tr>
        </tbody>
      </table>
    </div>
    <p>
      On your own Mac, PC or Linux desktop, the
      <NuxtLink to="/developers/docs/self-hosting-app">WebBites Server app</NuxtLink> does all of this without a
      terminal. On a Synology NAS, see <a href="#synology">Synology Container Manager</a>. On a Kubernetes cluster, use
      <NuxtLink to="/developers/docs/self-hosting-kubernetes">the Helm chart</NuxtLink>.
    </p>
  </section>

  <section>
    <h2 id="one-command">One command</h2>
    <p>On a machine with Docker, run:</p>
    <DevCode :code="GET" language="bash" label="Terminal" />
    <p>
      It downloads only the deployment files of the latest release into <code>./webbites</code> (no clone,
      nothing to build), asks a few questions, writes <code>.env</code> with fresh secrets, pulls the images
      and starts WebBites. The questions:
    </p>
    <ol>
      <li><strong>Domain</strong>: your domain, such as <code>bookmarks.example.com</code>, for HTTPS from anywhere. Or <code>localhost</code> to try it on this machine.</li>
      <li><strong>Email</strong>: only an account with this address can become the administrator. Leave it empty and the first account to sign up does.</li>
      <li><strong>Page previews</strong>: the screenshot service, about 1 GB of memory.</li>
      <li><strong>Separate file storage</strong>: a bundled S3 store for uploads instead of the database.</li>
    </ol>
    <p>Give the answers up front to skip the questions, for a script or a provisioning tool:</p>
    <DevCode :code="GET_ANSWERS" language="bash" label="Terminal" />
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Option</th><th>Does</th></tr></thead>
        <tbody>
          <tr v-for="row in OPTIONS" :key="row.flag">
            <td><code>{{ row.flag }}</code></td>
            <td>{{ row.does }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p>
      <strong>To upgrade</strong>, run the same command again in the same place. The deployment files are
      replaced by the new release's (the old ones are kept in <code>webbites/.previous</code>), and
      <code>.env</code> is kept with its <code>WEBBITES_VERSION</code> moved on.
    </p>
    <div class="docs-note">
      <p>
        Want to read it before running it? It is short:
        <a :href="GET_URL" target="_blank" rel="noopener">deploy/get.sh</a>. Or download it first:
        <code>curl -fsSLO {{ GET_URL }}</code>, read it, then <code>sh get.sh</code>.
      </p>
    </div>
  </section>

  <section>
    <h2 id="cli">The <code>webbites-server</code> command</h2>
    <p>
      The <NuxtLink to="/developers/docs/self-hosting-app">WebBites Server app</NuxtLink> is also a command-line
      tool, so a server without a desktop can use it too. Download it for Linux:
    </p>
    <DevCode :code="CLI_DOWNLOAD" language="bash" label="Terminal" />
    <p>Then:</p>
    <DevCode :code="CLI" language="bash" label="Terminal" />
    <p>
      Every command takes <code>--dir &lt;folder&gt;</code>; the default is the folder used last, or
      <code>~/WebBites</code>. It manages installs made the other ways too: point it at their folder.
    </p>
    <p>
      <code>webbites-server ui</code> starts the same setup page as the app, on <code>127.0.0.1</code> only.
      From your own computer, reach it through an SSH tunnel to the port it prints:
    </p>
    <DevCode :code="TUNNEL" language="bash" label="Your computer" />
  </section>

  <section>
    <h2 id="reach">How people reach it</h2>
    <p class="docs-lead">
      The single-file setup (<code>compose.yaml</code>: the install script, by hand and Synology) works three
      ways. All three are set in <code>.env</code>; <code>compose.yaml</code> is the same for everyone.
    </p>
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Way</th><th>In <code>.env</code></th><th>Notes</th></tr></thead>
        <tbody>
          <tr>
            <td>Standalone, on your domain</td>
            <td><code>PUBLIC_URL=https://notes.example.com</code></td>
            <td>Caddy gets and renews the certificate. Ports 80 and 443 must be free on the machine and reachable from the internet.</td>
          </tr>
          <tr>
            <td>On a local network: an IP address, a hostname or Tailscale, no domain</td>
            <td><code>PUBLIC_URL=http://192.168.1.50:8180</code><br><code>HTTP_PORT=8180</code><br><code>HTTPS_PORT=127.0.0.1:0</code></td>
            <td>Plain http, no certificate. See <a href="#local-network">On a local network</a>.</td>
          </tr>
          <tr>
            <td>Behind a reverse proxy you already run</td>
            <td><code>PUBLIC_URL=https://notes.example.com</code><br><code>BEHIND_PROXY=true</code><br><code>HTTP_PORT=8180</code><br><code>HTTPS_PORT=127.0.0.1:0</code></td>
            <td>Your proxy does the HTTPS and forwards plain http to <code>HTTP_PORT</code>. Use <code>HTTP_PORT=127.0.0.1:8180</code> when the proxy runs on the same machine. See <a href="#behind-a-proxy">Behind a reverse proxy</a>.</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p>
      <code>PUBLIC_URL</code> is the address people type. It goes into links, cookies, sign-in and MCP
      callbacks and shared links. It is not where Caddy listens: inside its container Caddy always listens on
      80 (and on 443 only when it does the HTTPS itself), and <code>HTTP_PORT</code> and <code>HTTPS_PORT</code>
      only choose the port on the machine that maps to those.
    </p>
    <p>
      <code>HTTP_PORT</code> (default 80) and <code>HTTPS_PORT</code> (default 443) each take a port number or
      <code>address:port</code>, such as <code>127.0.0.1:8180</code> to publish on the machine itself only. To
      publish no HTTPS at all, set <code>HTTPS_PORT=127.0.0.1:0</code>: Docker then picks a random port on the
      loopback address, and nothing is reachable from the network. Only Caddy publishes ports; no other
      container does. Standalone needs both, 80 and 443, reachable from the internet to get its certificate.
    </p>

    <h3 id="behind-a-proxy">Behind a reverse proxy</h3>
    <p>
      With <code>BEHIND_PROXY=true</code>, Caddy serves plain http on :80 only and redirects nothing, so there
      are no redirect loops. It trusts <code>X-Forwarded-For</code> and <code>X-Forwarded-Proto</code> from
      private addresses (<code>TRUSTED_PROXIES</code> defaults to <code>private_ranges</code>), so the app sees
      the real client and https. Set <code>TRUSTED_PROXIES</code> to your proxy's address range (CIDR) to be
      stricter, or to <code>none</code> to trust nobody. A standalone install trusts nobody unless you set
      <code>TRUSTED_PROXIES</code>, for example for a CDN in front of it. <code>CADDY_SITE_ADDRESS</code>
      overrides the address Caddy serves, for setups none of this covers.
    </p>
    <p>Your proxy must:</p>
    <ul>
      <li>forward to <code>http://&lt;this machine&gt;:8180</code> (your <code>HTTP_PORT</code>), plain http;</li>
      <li>keep the <code>Host</code> header;</li>
      <li>allow WebSockets (Parse's live updates use them, on <code>/parse</code>);</li>
      <li>allow uploads of up to 600 MB;</li>
      <li>send <code>X-Forwarded-For</code> and <code>X-Forwarded-Proto</code>.</li>
    </ul>
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Proxy</th><th>Notes</th></tr></thead>
        <tbody>
          <tr>
            <td>Synology Reverse Proxy</td>
            <td>Control Panel → Login Portal → Advanced → Reverse Proxy. Turn WebSockets on in the entry's Custom Header tab: Create → WebSocket. See <a href="#synology">Synology Container Manager</a>.</td>
          </tr>
          <tr>
            <td>Nginx Proxy Manager</td>
            <td>A proxy host with scheme http, the machine's address and <code>HTTP_PORT</code>. Turn Websockets Support on; Block Common Exploits can stay off.</td>
          </tr>
          <tr>
            <td>Traefik</td>
            <td>A router for your domain to a service with the url <code>http://&lt;machine&gt;:8180</code>. No extra middleware needed.</td>
          </tr>
          <tr>
            <td>Another Caddy</td>
            <td><code>notes.example.com { reverse_proxy 192.168.1.50:8180 }</code></td>
          </tr>
          <tr>
            <td>Dokploy</td>
            <td>Point a domain at the service and port that serve WebBites, and let Dokploy do the HTTPS.</td>
          </tr>
          <tr>
            <td>Cloudflare Tunnel</td>
            <td>A public hostname with the service <code>http://localhost:8180</code> (<code>cloudflared</code> running on the same machine). Cloudflare limits uploads to 100 MB on its free plans.</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p>
      Session cookies are <code>Secure</code> whenever <code>PUBLIC_URL</code> is https (or
      <code>http://localhost</code>), whatever Caddy itself sees, so sign-in works behind a proxy that ends
      HTTPS.
    </p>

    <h3 id="local-network">On a local network</h3>
    <p>
      Plain http works on a LAN: set <code>PUBLIC_URL</code> to the address people will type, port included.
      Browsers, though, treat only https and <code>localhost</code> / <code>127.0.0.1</code> as secure
      contexts. Over <code>http://192.168.1.50:8180</code> or <code>http://nas.local:8180</code>:
    </p>
    <ul>
      <li>Cookies cannot be <code>Secure</code>. WebBites then sets them without it, and sign-in works.</li>
      <li>The async Clipboard API (some copy buttons use it), service workers (offline use, installing as an app) and some other browser features are unavailable or limited.</li>
      <li>The browser extension and the iOS and macOS apps cannot use your own server yet (see <NuxtLink to="/developers/docs/self-hosting#not-yet">What is different</NuxtLink>). When they can, expect them to need https: the extension may refuse servers that are not https, and the apps may refuse plain http (App Transport Security) unless the address is a local-network one.</li>
    </ul>
    <p>For all of that to work privately, use Tailscale.</p>

    <h3 id="tailscale">Private access with Tailscale</h3>
    <p>
      With Tailscale only your own devices reach WebBites, and nothing is exposed to the internet. Either use
      the machine's tailnet IP or MagicDNS name over plain http, as a local-network address (the same browser
      limits apply; the install script offers the tailnet IP when Tailscale is installed), or let Tailscale do
      the HTTPS, for a real https address:
    </p>
    <DevCode :code="TAILSCALE" language="bash" label="Terminal" />
    <DevCode :code="TAILSCALE_ENV" language="bash" label=".env" />
    <p>
      That is the behind-a-proxy setup with Tailscale as the proxy: secure-context features work, and with
      <code>HTTP_PORT</code> on <code>127.0.0.1</code> nothing is reachable from the LAN either. Your tailnet
      needs MagicDNS and HTTPS certificates turned on. <code>tailscale cert</code> gives you the certificate
      files instead, if you would rather use them in a proxy of your own.
    </p>
  </section>

  <section>
    <h2 id="install-script">The install script</h2>
    <p>For the single-file setup, on a server or a NAS. On a machine with Docker, run:</p>
    <DevCode :code="SCRIPT" language="bash" label="Terminal" />
    <p>It:</p>
    <ol>
      <li>Asks how you will reach WebBites (standalone, behind your proxy, or on your local network: see <a href="#reach">How people reach it</a>) and at which address.</li>
      <li>Checks the machine, before anything is written or downloaded: the CPU (x86-64 with SSE4.2 and AVX, or Arm 64-bit), memory (fails under 1.5 GB, warns under 3 GB), free disk (fails under 4 GB, warns under 10 GB), that Docker runs with Compose 2.3 or newer, that the ports are free on the machine (it suggests a free one if not), and that Docker can still create the two networks WebBites needs.</li>
      <li>Writes <code>.env</code> with fresh secrets, readable by its owner only (<code>chmod 600</code>).</li>
      <li>Downloads <code>compose.yaml</code> (with <code>--database-uri</code>, <code>compose.external-db.yaml</code>, saved as <code>compose.yaml</code>).</li>
      <li>Pulls the images and starts WebBites. Behind a proxy, it then prints what to set in the proxy.</li>
    </ol>
    <p>
      Give the answers up front for a script or a provisioning tool. Each option also reads the
      <code>WB_*</code> variable shown, which suits unattended installs:
    </p>
    <DevCode :code="SCRIPT_ANSWERS" language="bash" label="Terminal" />
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Option</th><th>Variable</th><th>Does</th></tr></thead>
        <tbody>
          <tr v-for="row in SCRIPT_OPTIONS" :key="row.flag">
            <td><code>{{ row.flag }}</code></td>
            <td><code v-if="row.env">{{ row.env }}</code></td>
            <td>{{ row.does }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p>
      <strong>It is safe to run again.</strong> It never overwrites an existing <code>.env</code> or
      <code>compose.yaml</code> (only <code>--update-compose</code> replaces <code>compose.yaml</code>, and keeps
      the old one as <code>compose.yaml.bak</code>), never stops anything that is running, and never touches
      your firewall or your reverse proxy: it only prints what to set there. A failed check stops it before
      anything is written; <code>--force</code> carries on anyway.
    </p>
    <p>
      <strong>To upgrade</strong>, run it again in the same place with <code>--update-compose</code>: it keeps
      <code>.env</code>, fetches the current <code>compose.yaml</code>, pulls and starts. With your own database
      (<code>DATABASE_URI</code> in <code>.env</code>), it fetches the file without the bundled MongoDB.
    </p>
    <div class="docs-note">
      <p>
        Want to read it before running it? <a :href="SCRIPT_URL" target="_blank" rel="noopener">install.sh</a>.
        Or download it first: <code>curl -fsSLO {{ SCRIPT_URL }}</code>, read it, then <code>sh install.sh</code>.
      </p>
    </div>
  </section>

  <section>
    <h2 id="by-hand">By hand with compose.yaml</h2>
    <p>
      Make a folder, download <code>compose.yaml</code> into it and write a <code>.env</code> next to it with
      how people reach it and fresh secrets. Change <code>PUBLIC_URL</code> to your domain first, swap in the
      lines for a local network or a reverse proxy from <a href="#reach">How people reach it</a>, or use
      <code>http://localhost</code> to try it on one machine.
    </p>
    <DevCode :code="INSTALL" language="bash" label="Terminal" />
    <p>
      That is the whole install. <code>compose.yaml</code> is the setup, the same for everyone, and is shown in
      full below. <code>.env</code> holds what is yours: the address and the secrets. Keep it private and back
      it up; upgrading replaces <code>compose.yaml</code> and never touches it. Every setting is listed in the
      <NuxtLink to="/developers/docs/self-hosting-operations#settings-reference">Settings reference</NuxtLink>.
    </p>
    <p>
      It needs <strong>Docker Compose 2.3 or newer</strong> (tested with 2.3, 2.9 and the current release), so
      Synology's Container Manager can run it: the file uses no <code>configs:</code> content and no
      <code>!reset</code> or <code>!override</code>. To use a MongoDB you already run, see
      <NuxtLink to="/developers/docs/self-hosting-operations#external-database">Your own MongoDB</NuxtLink>.
    </p>
    <p>
      The images are published on Docker Hub as <code>elrumo/webbites-web</code>,
      <code>elrumo/webbites-api</code>, <code>elrumo/webbites-parse</code> and
      <code>elrumo/webbites-screenshot</code>, for both <code>amd64</code> and <code>arm64</code>.
    </p>

    <h3 id="compose-file">The compose file</h3>
    <p>
      Download it from <a :href="COMPOSE_URL">{{ COMPOSE_URL }}</a> or copy it from here. Email, AI, file
      storage and the rest are set from the admin page, so they are not in it.
    </p>
    <DevCode :code="COMPOSE" language="yaml" label="compose.yaml" />
  </section>

  <section>
    <h2 id="synology">Synology Container Manager</h2>
    <p class="docs-lead">
      On DSM 7.2 or newer, with the Container Manager package. The NAS needs an Intel or AMD (x86-64) CPU with
      AVX for the bundled MongoDB, or see <NuxtLink to="/developers/docs/self-hosting-operations#hardware">Hardware</NuxtLink>.
      Most Arm-based models cannot run Container Manager; check the CPU notes there.
    </p>
    <ol>
      <li>In File Station, create the folder <code>docker/webbites</code>.</li>
      <li>
        Put <code>compose.yaml</code> and <code>.env</code> in it. Either over SSH, with the install script:
        <DevCode :code="SYNOLOGY_PREPARE" language="bash" label="SSH on the NAS" />
        It asks how you will reach WebBites, writes <code>.env</code> with generated secrets and
        <code>compose.yaml</code>, needs no Docker and starts nothing. Or download <code>compose.yaml</code> and
        write <code>.env</code> yourself, as in <a href="#by-hand">By hand</a>.
      </li>
      <li>
        In Container Manager → Project → Create: name <code>webbites</code>, path the folder, and
        <strong>Use existing docker-compose.yml</strong>. It reads <code>.env</code> from that folder. Leave the
        Web Station portal option off, then Build. Keep the name <code>webbites</code>: <code>compose.yaml</code>
        sets <code>name: webbites</code> too, and the volumes are named after it, so upgrades find your data.
      </li>
    </ol>
    <p>
      <strong>DSM already uses ports 80 and 443 itself</strong>, so do not use standalone. Use the local network
      way, or put WebBites behind DSM's own reverse proxy:
    </p>
    <ul>
      <li>Control Panel → Login Portal → Advanced → Reverse Proxy → Create. Source: HTTPS, your domain, port 443. Destination: HTTP, <code>localhost</code>, port 8180.</li>
      <li>In the same entry's Custom Header tab: Create → WebSocket.</li>
      <li>In <code>.env</code>: <code>PUBLIC_URL=https://your-domain</code>, <code>BEHIND_PROXY=true</code>, <code>HTTP_PORT=8180</code>, <code>HTTPS_PORT=127.0.0.1:0</code>.</li>
      <li>A certificate for the domain in Control Panel → Security → Certificate.</li>
    </ul>
    <p>
      <strong>Compose version.</strong> The file needs Compose 2.3 or newer; Container Manager ships 2.9 or
      newer, so it loads. An error saying <code>configs.caddyfile Additional property content is not allowed</code>
      means an old copy of <code>compose.yaml</code> (from before December 2026): download the current one.
    </p>
    <p>
      <strong>Hardware.</strong> The Celeron J4125 and other CPUs without AVX cannot run the bundled MongoDB:
      see <NuxtLink to="/developers/docs/self-hosting-operations#hardware">Hardware</NuxtLink> for what to do.
    </p>
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Problem</th><th>Fix</th></tr></thead>
        <tbody>
          <tr>
            <td><code>port is already allocated</code></td>
            <td>Something else uses that port. Change <code>HTTP_PORT</code> in <code>.env</code> (and the reverse proxy's destination port).</td>
          </tr>
          <tr>
            <td><code>all predefined address pools have been fully subnetted</code></td>
            <td>See <NuxtLink to="/developers/docs/self-hosting-operations#docker-subnets">Docker says it has no address range left</NuxtLink>.</td>
          </tr>
          <tr>
            <td>No <code>docker compose</code> on the command line, but the Project works</td>
            <td>That is fine: manage WebBites from Container Manager.</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <section>
    <h2 id="from-a-clone">From a clone</h2>
    <DevCode :code="CLONE" language="bash" label="Terminal" />
    <p>
      <code>install.sh</code> asks the same questions as the one-line installer, takes the same options, and
      never overwrites an existing <code>.env</code>. To upgrade, <code>git pull</code>, then
      <code>docker compose pull</code> and <code>docker compose up -d</code> in <code>deploy/</code>.
    </p>
  </section>

  <section>
    <h2 id="then">Then</h2>
    <p>
      Open the address it prints and <strong>create your account straight away</strong>: the first account
      becomes the administrator. See <NuxtLink to="/developers/docs/self-hosting#first-account">Claim the install</NuxtLink>,
      then <NuxtLink to="/developers/docs/self-hosting-operations">configuration, backups and upgrades</NuxtLink>.
    </p>
  </section>
</template>

<script setup>
import DevCode from '~/components/developers/DevCode.vue'
import { SELF_HOST_REPO_URL, SELF_HOST_COMPOSE_URL as COMPOSE_URL, SELF_HOST_GET_URL as GET_URL, SELF_HOST_DOWNLOAD_URL } from '~/utils/devApi'
// The same file the site serves for download, so the page and the download never differ.
// Relative, not ~~/: ~~ is the root of whichever project is being built, which is not this one when another project extends this app.
import COMPOSE from '../../../public/self-hosting/compose.yaml?raw'

const GET = `curl -fsSL ${GET_URL} | sh`

const GET_ANSWERS = `curl -fsSL ${GET_URL} \\
  | sh -s -- --domain bookmarks.example.com --email you@example.com --yes`

const OPTIONS = [
  { flag: '--domain <name>', does: 'Your domain, or localhost.' },
  { flag: '--email <address>', does: 'The only address that can become the administrator.' },
  { flag: '--http-port <port>', does: 'For localhost: the port to use if 80 is taken (for example 8080).' },
  { flag: '--no-screenshots', does: 'No page previews; saves about 1 GB of memory.' },
  { flag: '--rustfs', does: 'Keep uploads in the bundled S3 store.' },
  { flag: '--yes', does: 'Ask nothing; use the answers given and the defaults.' },
  { flag: '--dir <folder>', does: 'Where WebBites lives (default ./webbites).' },
  { flag: '--version <x.y.z>', does: 'A specific release instead of the latest.' },
  { flag: '--no-start', does: 'Set up or upgrade the files only; start later with docker compose up -d.' },
]

const CLI_DOWNLOAD = `# x64 servers; use linux-arm64 on Arm
curl -fsSL ${SELF_HOST_DOWNLOAD_URL('WebBites-Server-linux-amd64.tar.gz')} | tar xz
sudo install WebBites-Server-linux-amd64/webbites-server /usr/local/bin/`

const CLI = `webbites-server install          # the same questions (or --domain ... --email ... --yes)
webbites-server status           # running? which version, which address
webbites-server update           # to the latest release (--version x.y.z for another)
webbites-server start | stop | restart
webbites-server logs api -f      # one part's logs: web, api, parse, mongo, ...
webbites-server ui               # the setup page, through an SSH tunnel`

const TUNNEL = `ssh -L 8765:127.0.0.1:<port> you@your-server
# then open the address it printed, with 8765 in place of its port`

const SCRIPT_URL = 'https://webbites.io/self-hosting/install.sh'

const SCRIPT = `curl -fsSL ${SCRIPT_URL} | sh`

const SCRIPT_ANSWERS = `curl -fsSL ${SCRIPT_URL} \\
  | sh -s -- --mode proxy --url https://notes.example.com --http-port 8180 --email you@example.com --yes`

const SCRIPT_OPTIONS = [
  { flag: '--dir <folder>', env: 'WB_DIR', does: 'Where to install (default ./webbites).' },
  { flag: '--mode <mode>', env: 'WB_MODE', does: 'standalone, proxy or local. Without it, an https --url means standalone and anything else local.' },
  { flag: '--url <url>', env: 'WB_URL', does: 'The address people will type, such as https://notes.example.com.' },
  { flag: '--domain <name>', env: '', does: 'Short for --url https://<name>, standalone unless --mode says otherwise.' },
  { flag: '--http-port <port>', env: 'WB_HTTP_PORT', does: 'Host port for http: 80 in standalone, otherwise a free one from 8180. A number or address:port.' },
  { flag: '--https-port <n|off>', env: 'WB_HTTPS_PORT', does: 'Host port for https, standalone only (default 443). The other ways publish no HTTPS.' },
  { flag: '--email <address>', env: 'WB_EMAIL', does: 'The only address that can become the administrator.' },
  { flag: '--mongo-image <image>', env: 'WB_MONGO_IMAGE', does: 'A MongoDB image instead of mongo:7. See Hardware first.' },
  { flag: '--database-uri <uri>', env: 'WB_DATABASE_URI', does: 'Use your own MongoDB (mongodb:// or mongodb+srv://), with no bundled one.' },
  { flag: '--version <x.y.z>', env: 'WB_VERSION', does: 'Pin the WebBites images (default latest).' },
  { flag: '--prepare-only', env: 'WB_PREPARE_ONLY=1', does: 'Write .env and compose.yaml, check nothing about Docker, start nothing. For Synology Container Manager.' },
  { flag: '--no-start', env: 'WB_NO_START=1', does: 'Write the files and check Docker, but do not start.' },
  { flag: '--update-compose', env: '', does: 'Replace compose.yaml in an existing install (the old one is kept as compose.yaml.bak).' },
  { flag: '--force', env: '', does: 'Carry on past failed checks.' },
  { flag: '--yes', env: 'WB_YES=1', does: 'Ask nothing; take the answers given and the defaults.' },
]

const TAILSCALE = `tailscale serve --bg --https=443 http://127.0.0.1:8180`

const TAILSCALE_ENV = `PUBLIC_URL=https://<machine>.<tailnet>.ts.net
BEHIND_PROXY=true
HTTP_PORT=127.0.0.1:8180
HTTPS_PORT=127.0.0.1:0`

const SYNOLOGY_PREPARE = `cd /volume1/docker/webbites && curl -fsSL ${SCRIPT_URL} | sudo sh -s -- --prepare-only --dir .`

const INSTALL = `mkdir webbites && cd webbites
curl -fsSLO ${COMPOSE_URL}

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

docker compose up -d`

const CLONE = `git clone ${SELF_HOST_REPO_URL}.git
cd webbites_public/deploy
./install.sh            # or: ./install.sh --domain bookmarks.example.com --email you@example.com --yes
docker compose pull
docker compose up -d`
</script>
