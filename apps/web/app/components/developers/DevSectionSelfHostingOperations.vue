<template>
  <section>
    <h2 id="configuration">Configuration</h2>
    <p>Settings come from three places, strongest first:</p>
    <ol>
      <li><strong>The environment</strong>: the variables in <code>compose.yaml</code>, most of which read their value from <code>.env</code>. A setting defined here is locked on the admin page as “Set by the environment”.</li>
      <li><strong>The admin page</strong> (<code>/admin → Settings</code>), stored in MongoDB. Secrets are encrypted with <code>SETTINGS_ENCRYPTION_KEY</code>.</li>
      <li><strong>Built-in defaults.</strong></li>
    </ol>
    <p>An empty variable counts as not set, so <code>FOO=</code> in <code>.env</code> locks nothing.</p>

    <h3 id="admin-page">What the admin page can change</h3>
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Group</th><th>Covers</th></tr></thead>
        <tbody>
          <tr><td>Email</td><td>SMTP or Mailgun, and the sender address</td></tr>
          <tr><td>AI endpoint</td><td>Any OpenAI-style endpoint (or a local model), and the text, multimodal and embedding models</td></tr>
          <tr><td>File storage</td><td>MongoDB, or any S3-compatible bucket</td></tr>
          <tr><td>Search</td><td>Meilisearch host and key</td></tr>
          <tr><td>Screenshots</td><td>The screenshot service address and key</td></tr>
          <tr><td>Name and contact</td><td>App name and support email</td></tr>
        </tbody>
      </table>
    </div>
    <p>
      After saving, the page shows a <strong>Restart</strong> button where a service needs one. Docker
      starts it again; no Docker socket is mounted anywhere.
    </p>

    <h3 id="env-file">What stays in .env</h3>
    <p>
      Things the services need before the page can load, or that must not be editable from a browser: the
      public address (<code>PUBLIC_URL</code>), <code>WEBBITES_VERSION</code>, <code>INITIAL_ADMIN_EMAIL</code>
      and the generated secrets (Parse keys, <code>MONGO_PASSWORD</code>, <code>SETTINGS_ENCRYPTION_KEY</code>,
      <code>BACKUP_ENCRYPTION_KEY</code> and so on). Every one is listed in the
      <a href="#settings-reference">Settings reference</a>.
    </p>
    <p>
      A few optional integrations have no admin field: <code>TMDB_API_KEY</code> (movies),
      <code>TWITCH_CLIENT_ID</code> and <code>TWITCH_CLIENT_SECRET</code> (games) and <code>SENTRY_DSN</code>.
      Add them to <code>.env</code> and to the <code>environment:</code> of the services that use them in
      <code>compose.yaml</code>: <code>web</code> and <code>api</code> for the first three, <code>api</code>
      and <code>parse</code> for Sentry.
    </p>
    <div class="docs-note warn">
      Losing <code>SETTINGS_ENCRYPTION_KEY</code> or <code>BACKUP_ENCRYPTION_KEY</code> makes what they
      protect unreadable. Back up <code>.env</code>, keep it private (<code>chmod 600</code>) and out of git.
    </div>
  </section>

  <section>
    <h2 id="settings-reference">Settings reference</h2>
    <p class="docs-lead">
      Everything <code>compose.yaml</code> reads from <code>.env</code>. Applies to says which installs use it:
      the three ways are in <NuxtLink to="/developers/docs/self-hosting-terminal#reach">How people reach it</NuxtLink>.
    </p>
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Variable</th><th>Default</th><th>What it does</th><th>Applies to</th></tr></thead>
        <tbody>
          <tr v-for="row in SETTINGS" :key="row.name">
            <td><code>{{ row.name }}</code></td>
            <td>{{ row.default }}</td>
            <td>{{ row.does }}</td>
            <td>{{ row.applies }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="docs-note warn">
      The secrets from <code>PARSE_APP_ID</code> down are required, and the install script generates them. Do
      not change them after the first start without reading what each one protects: some sign or encrypt
      what is already stored.
    </div>
  </section>

  <section>
    <h2 id="hardware">Hardware</h2>
    <p class="docs-lead">
      The images are built for 64-bit x86 (<code>amd64</code>) and 64-bit Arm (<code>arm64</code>).
    </p>
    <ul>
      <li><strong>x86-64</strong>: needs SSE4.2 (Node.js and the image libraries) and, for the bundled MongoDB 7 (and any MongoDB 5 or newer), <strong>AVX</strong>.</li>
      <li><strong>Arm 64-bit</strong> works. MongoDB 5 and newer need Armv8.2-A: a Raspberry Pi 5 qualifies, a Raspberry Pi 4 and older do not.</li>
      <li><strong>Memory</strong>: 2 GB at least, 3 GB with the screenshot service.</li>
      <li><strong>Disk</strong>: about 3 GB for the images, plus your data.</li>
    </ul>
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Container</th><th>Runs on</th><th>Needs AVX</th></tr></thead>
        <tbody>
          <tr><td><code>web</code>, <code>api</code></td><td>Bun, from the official <code>oven/bun</code> images, which ship Bun's baseline build for x86-64</td><td>No (nor AVX2)</td></tr>
          <tr><td><code>parse</code></td><td>Node.js 22</td><td>No</td></tr>
          <tr><td><code>screenshot</code></td><td>Chromium (Playwright)</td><td>Not known to</td></tr>
          <tr><td><code>caddy</code>, <code>redis</code>, <code>meilisearch</code></td><td>Caddy, Redis, Meilisearch</td><td>Not known to</td></tr>
          <tr><td><code>mongo</code></td><td>MongoDB 7, the official image</td><td>Yes</td></tr>
        </tbody>
      </table>
    </div>
    <p>
      CPUs without AVX include the Intel Celeron J4125 and other Gemini Lake chips, many older Atom and Celeron
      NAS CPUs, and some virtual machines (Proxmox's <code>kvm64</code> CPU type: set the VM's CPU type to
      <code>host</code>). To check, on the machine itself (it prints <code>avx</code>, or nothing if the CPU has
      none; the install script checks too):
    </p>
    <DevCode :code="AVX_CHECK" language="bash" label="Terminal" />

    <h3 id="no-avx">Without AVX</h3>
    <p>In this order of preference:</p>
    <ol>
      <li>Run MongoDB on another machine or service with a supported CPU (any supported MongoDB version, MongoDB Atlas included), and point WebBites at it: see <a href="#external-database">Your own MongoDB</a>.</li>
      <li>Run the whole install on another machine.</li>
      <li>Advanced, and not supported by WebBites: set <code>MONGO_IMAGE</code> to a MongoDB image you trust that runs without AVX. Read <a href="#mongodb-versions">MongoDB versions</a> first.</li>
    </ol>
    <p>
      The default is always a supported MongoDB, and WebBites never downgrades MongoDB for you. MongoDB 4.4,
      the last version that runs without AVX, reached end of life in February 2024: we do not recommend it for
      production or for anything exposed to the internet.
    </p>

    <h3 id="mongodb-versions">MongoDB versions</h3>
    <p>
      Parse Server 9.11.0, which WebBites ships, lists MongoDB 6, 7 and 8 as the versions it is tested against
      (6 only until its own end of life). The official <code>mongodb</code> Node.js driver it uses, 6.20, still
      connects to 4.4, but 4.4 is not in Parse Server's tested list. Someone ran the stack on MongoDB 4.4.29 on a
      J4125 NAS, and Parse, the API and the web app passed their health checks: that shows it starts, not that
      everything works.
    </p>
    <p>
      WebBites' own end-to-end test (<code>scripts/selfhost-tests/e2e-modes.sh</code> with
      <code>MONGO_IMAGE=mongo:4.4</code>, run on an Arm machine, not on a CPU without AVX) also passed: the stack
      started, Caddy routed to every service, WebSockets and app sign-up and sign-in worked, and a workout of what
      Parse asks the database for succeeded (create, <code>$all</code> and regex queries, count, update with
      Increment and AddUnique, ordering, a <code>$unwind</code>/<code>$group</code> aggregation, the stored schema,
      delete). That is a smoke test, not proof: backups, imports, search indexing and automations were not
      exercised against 4.4. Since 4.4 is past its end of life, it stays unsupported and is never the default.
    </p>
    <p>
      Community builds without AVX exist, for example <code>l33tlamer/mongodb-without-avx</code> and
      <code>dsteinkopf/mongodb-without-avx</code> on Docker Hub, built from the GitHub project
      <code>GermanAizek/mongodb-without-avx</code>: MongoDB 5 and 6 era source builds with the AVX requirement
      patched out. They are unofficial, third-party patched builds of MongoDB's SSPL source, with no guarantee of
      security updates and unclear provenance, and WebBites has not tested them. You can try one through
      <code>MONGO_IMAGE</code> at your own risk; we do not recommend them for production.
    </p>
    <p>
      FerretDB (the MongoDB wire protocol on PostgreSQL) is not supported: it is untested with Parse Server and
      lacks features Parse relies on.
    </p>
    <div class="docs-note warn">
      Never point a newer data directory at an older MongoDB: a database volume created by MongoDB 7 cannot be
      opened by 4.4. WebBites and the install script never change an existing database volume. Back up before
      changing <code>MONGO_IMAGE</code>, and move between versions with <code>mongodump</code> and
      <code>mongorestore</code>.
    </div>
    <p>
      <code>MONGO_IMAGE</code> must be a MongoDB image (default <code>mongo:7</code>). The container's health
      check works with both the <code>mongosh</code> shell (MongoDB 5 and newer) and the older <code>mongo</code>
      shell.
    </p>
  </section>

  <section>
    <h2 id="external-database">Your own MongoDB</h2>
    <p>
      To use a MongoDB you already run, or MongoDB Atlas, instead of the bundled one, set
      <code>DATABASE_URI</code> in <code>.env</code> (URL-encode special characters in the password):
    </p>
    <DevCode :code="EXTERNAL_ENV" language="bash" label=".env" />
    <p>and use <code>compose.external-db.yaml</code>, saved as <code>compose.yaml</code>:</p>
    <DevCode :code="EXTERNAL_FILE" language="bash" label="Terminal" />
    <p>
      The install script does this with <code>--database-uri</code>. The file is <code>compose.yaml</code>
      without the <code>mongo</code> service, its volume and <code>parse</code>'s startup dependency on it, so
      <code>MONGO_PASSWORD</code> is not needed. The database must be:
    </p>
    <ul>
      <li>MongoDB 6, 7 or 8, what Parse Server supports;</li>
      <li>reachable from the Docker network: a container on a Docker network you share with WebBites, a LAN address, or Atlas with this machine's IP address allowed;</li>
      <li>used with a user that can create the <code>parse</code> database and its collections and indexes.</li>
    </ul>
    <p>
      If the database runs in another container on the same machine, put <code>parse</code> on its network
      with a <code>compose.override.yaml</code> next to <code>compose.yaml</code> (Compose reads it by itself):
    </p>
    <DevCode :code="EXTERNAL_NETWORK" language="yaml" label="compose.override.yaml" />
    <p>
      <strong>Moving from the bundled database.</strong> Copy the data with <code>mongodump</code> and
      <code>mongorestore</code>, then switch. Keep the old <code>mongo_data</code> volume until you have checked
      everything:
    </p>
    <DevCode :code="EXTERNAL_MOVE" language="bash" label="Terminal" />
    <p>WebBites was tested end to end against an external <code>mongo:7</code> in a separate container.</p>
  </section>

  <section>
    <h2 id="upgrading">Upgrading</h2>
    <p>
      Images are tagged with the release version, and <code>WEBBITES_VERSION</code> in <code>.env</code>
      picks one. The app and the one-line installer pin it to the release they installed; <code>install.sh</code>
      from a clone, the install script without <code>--version</code> and a hand-written <code>.env</code> without
      it use <code>latest</code>. How to move to a new release depends on how you installed:
    </p>
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Installed with</th><th>Upgrade</th></tr></thead>
        <tbody>
          <tr><td>The WebBites Server app</td><td><strong>Update</strong> on the banner, or <strong>Update to x.y.z…</strong> in the menu</td></tr>
          <tr><td>The one-line installer</td><td>Run the same <code>curl … get.sh | sh</code> again in the same place</td></tr>
          <tr><td>The <code>webbites-server</code> command</td><td><code>webbites-server update</code> (<code>--version x.y.z</code> for a given one)</td></tr>
          <tr><td>The install script</td><td>Run it again in the same place with <code>--update-compose</code> (it keeps the file for your own database if <code>.env</code> has <code>DATABASE_URI</code>)</td></tr>
          <tr><td>compose.yaml by hand</td><td>The commands below</td></tr>
          <tr><td>A clone</td><td><code>git pull</code>, then <code>docker compose pull</code> and <code>docker compose up -d</code> in <code>deploy/</code></td></tr>
        </tbody>
      </table>
    </div>
    <p>
      The first three keep the previous release's files in <code>.previous</code> in the WebBites folder and
      never touch <code>.env</code> beyond <code>WEBBITES_VERSION</code>. By hand:
    </p>
    <DevCode :code="UPGRADE" language="bash" label="Terminal" />
    <p>
      With your own database, fetch the other file instead:
      <code>curl -fsSL {{ EXTERNAL_DB_URL }} -o compose.yaml</code>.
    </p>
    <p>
      If you edited <code>compose.yaml</code> (no screenshot service, say), see what changed before replacing
      it: <code>curl -fsSL {{ SELF_HOST_COMPOSE_URL }} | diff compose.yaml -</code>. A trusted proxy needs no
      edit any more: it is <code>BEHIND_PROXY</code> or <code>TRUSTED_PROXIES</code> in <code>.env</code>.
    </p>
    <p>
      Existing installs need no new settings: <code>.env</code> and the volumes are never touched, and every
      setting added since has a default that keeps the old behaviour (ports 80 and 443, automatic HTTPS for an
      https <code>PUBLIC_URL</code>). An install with <code>PUBLIC_URL=http://localhost</code> keeps working too.
    </p>
    <p>
      Compose recreates only containers whose image or settings changed, and Parse and the API run any data
      upgrades they need when they start.
    </p>
    <ul>
      <li><strong>Pin versions.</strong> Set <code>WEBBITES_VERSION=1.2.3</code> so a restart never pulls something new by surprise, and bump it deliberately.</li>
      <li><strong>Back up first</strong>, especially across a major version.</li>
      <li><strong>Roll back</strong> by setting the previous version and running <code>docker compose up -d</code>. If the new version changed the data format, restore your backup.</li>
    </ul>
  </section>

  <section>
    <h2 id="backups">Backups and restore</h2>
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Holds</th><th>If lost</th></tr></thead>
        <tbody>
          <tr><td><code>mongo_data</code>: accounts, bookmarks, boards, notes, settings, and files unless you use S3</td><td>Everything is gone</td></tr>
          <tr><td><code>redis_data</code>: developer API keys, queued jobs</td><td>API keys stop working; users create new ones</td></tr>
          <tr><td>Your S3 bucket, if you chose one: files</td><td>Images and attachments are gone</td></tr>
          <tr><td><code>meili_data</code>: the search index</td><td>Nothing: rebuild it from Admin → Search index → Sync now</td></tr>
          <tr><td><code>.env</code>: every secret</td><td>Encrypted settings and backups cannot be read</td></tr>
        </tbody>
      </table>
    </div>
    <p>The three that matter, while the stack runs:</p>
    <DevCode :code="BACKUP" language="bash" label="Backup" />
    <p>Restore on a fresh install (or after deleting the volumes), with the original <code>.env</code> in place:</p>
    <DevCode :code="RESTORE" language="bash" label="Restore" />
    <p>
      With your own MongoDB (<code>DATABASE_URI</code>) there is no <code>mongo</code> container: back the
      database up where it runs, for example with <code>mongodump --uri "$DATABASE_URI" --archive --gzip</code>
      from a machine with MongoDB's tools, and restore with <code>mongorestore --uri … --archive --gzip --drop</code>.
      Redis and <code>.env</code> are backed up as above.
    </p>
    <p>
      Keep backups somewhere that is not this machine, encrypted: they contain everything, including your
      users' data. Test a restore once, on a spare machine, before you need it.
    </p>
  </section>

  <section>
    <h2 id="security">Security</h2>
    <ul>
      <li><strong>One door.</strong> Only Caddy is reachable, on <code>HTTP_PORT</code> and <code>HTTPS_PORT</code> (80 and 443 by default). The API's internal routes are not forwarded and refuse requests without the internal key anyway.</li>
      <li><strong>The master key.</strong> <code>PARSE_MASTER_KEY</code> bypasses every permission. It is only honoured from private network ranges, which includes the containers and excludes the internet.</li>
      <li><strong>No telemetry.</strong> No analytics and no error reporting by default; <code>SENTRY_DSN</code> sends reports only to a Sentry you run. Nothing contacts webbites.io.</li>
      <li><strong>Fetching pages.</strong> The server refuses private and loopback addresses, including after redirects, and the screenshot browser runs on its own network.</li>
      <li><strong>Behind another proxy</strong> (Cloudflare, a load balancer)? Set <code>BEHIND_PROXY=true</code>, which trusts private addresses, or <code>TRUSTED_PROXIES</code> to the proxy's address ranges (a CDN in front of a standalone install needs this), or rate limits see the wrong address. See <NuxtLink to="/developers/docs/self-hosting-terminal#behind-a-proxy">Behind a reverse proxy</NuxtLink>.</li>
    </ul>
    <p>
      Report vulnerabilities as described in
      <a :href="SECURITY_URL" target="_blank" rel="noopener">SECURITY.md</a>.
    </p>
  </section>

  <section>
    <h2 id="troubleshooting">Troubleshooting</h2>

    <h3 id="docker-subnets">Docker says it has no address range left</h3>
    <p>When <code>docker compose up</code> creates WebBites' networks, it fails with:</p>
    <DevCode :code="SUBNET_ERROR" language="bash" label="Error" />
    <p>
      WebBites needs two networks: the default one and a private one for the screenshot service. Docker's
      default pools give each network a /16 from 172.17 to 172.31 (about 15 networks) plus /20s from
      192.168, and a busy NAS or server runs out. The install script checks for this before it downloads
      anything. Fixes, simplest first:
    </p>
    <ol>
      <li>Remove unused networks with <code>docker network prune</code>. It removes only networks no container uses, and asks before removing anything.</li>
      <li>
        Give Docker smaller ranges, so many more fit. In <code>/etc/docker/daemon.json</code> (on Synology,
        <code>/var/packages/ContainerManager/etc/dockerd.json</code> for DSM 7.2's Container Manager, or
        <code>/var/packages/Docker/etc/dockerd.json</code> for the older Docker package), add this, merged with
        the keys already there:
        <DevCode :code="SUBNET_POOLS" language="json" label="daemon.json" />
        Then restart Docker: <code>sudo systemctl restart docker</code> on most Linux systems; on Synology,
        Package Center → Container Manager → Action → Stop, then Run, or
        <code>sudo synopkg restart ContainerManager</code>. Existing networks keep their ranges.
      </li>
      <li>
        Or pin WebBites' networks to ranges you know are free, in the <code>networks:</code> block at the bottom
        of <code>compose.yaml</code>. Check that they are unused first with <code>docker network ls</code> and
        <code>docker network inspect</code>. Downloading a new <code>compose.yaml</code> undoes this edit, so
        make it again after an upgrade.
        <DevCode :code="SUBNET_PIN" language="yaml" label="compose.yaml" />
      </li>
    </ol>
  </section>

  <section>
    <h2 id="moving">Moving from webbites.io</h2>
    <ol>
      <li>In the hosted app, go to <strong>Settings → Backups</strong> and back up now (or download a backup). The zip holds <code>bookmarks.html</code>: every live bookmark in the standard browser format.</li>
      <li>On your install, click <strong>Import</strong> and choose <code>bookmarks.html</code>. Each address is fetched and processed again, so titles, summaries, screenshots and search are rebuilt by your server. A large library takes a while, and a lot of AI calls if you configured an endpoint.</li>
    </ol>
    <p>
      Boards, tags and notes are in the backup's JSON files but have no importer yet, and accounts,
      passwords, developer keys and MCP connections have to be created again.
    </p>
  </section>

  <section>
    <h2 id="tests">How this is tested</h2>
    <p>
      The scripts in <code>scripts/selfhost-tests/</code> in the repository test the single-file setup. CI runs
      the first two; the other two start real stacks (Docker, <code>curl</code> and <code>openssl</code>) and
      remove everything afterwards.
    </p>
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Script</th><th>Checks</th></tr></thead>
        <tbody>
          <tr><td><code>installer.test.sh</code></td><td>The install script on a fake machine, with no Docker needed: AVX, ports, Docker's address pools, Compose versions, memory and disk, and that an existing install is left alone.</td></tr>
          <tr><td><code>compose-config.test.sh</code></td><td>Both compose files load on Compose 2.3, 2.9 and the current release; the Caddyfile of each way renders and Caddy validates it; ports.</td></tr>
          <tr><td><code>e2e-modes.sh</code></td><td>Starts the real stack standalone, on a local network, behind a proxy and with an external database, and checks routing, WebSockets, redirects, session cookies and a database workout.</td></tr>
          <tr><td><code>upgrade.test.sh</code></td><td>An install made with the old <code>compose.yaml</code> upgrades to the current one with the same <code>.env</code>, volumes and data.</td></tr>
        </tbody>
      </table>
    </div>
    <DevCode :code="TESTS" language="bash" label="Terminal" />
  </section>
</template>

<script setup>
import DevCode from '~/components/developers/DevCode.vue'
import { SELF_HOST_REPO_URL, SELF_HOST_COMPOSE_URL } from '~/utils/devApi'

const SECURITY_URL = `${SELF_HOST_REPO_URL}/blob/main/SECURITY.md`
const EXTERNAL_DB_URL = 'https://webbites.io/self-hosting/compose.external-db.yaml'

const GENERATED = 'Required, generated'
const ALL = 'All installs'
const SETTINGS = [
  { name: 'PUBLIC_URL', default: 'Required', does: 'The address people type: it goes into links, cookies, sign-in and MCP callbacks. An https address also gets Caddy\'s automatic HTTPS, unless BEHIND_PROXY is on.', applies: ALL },
  { name: 'HTTP_PORT', default: '80', does: 'Host port, or address:port, for Caddy\'s http.', applies: ALL },
  { name: 'HTTPS_PORT', default: '443', does: 'Host port, or address:port, for Caddy\'s https. 127.0.0.1:0 publishes none to the network.', applies: 'All installs; standalone needs 443' },
  { name: 'BEHIND_PROXY', default: 'Empty (off)', does: 'true: Caddy serves plain http on :80 and trusts forwarded headers from private addresses.', applies: 'Behind a reverse proxy' },
  { name: 'TRUSTED_PROXIES', default: 'Empty: nobody, or private_ranges with BEHIND_PROXY', does: 'Address ranges (CIDR) whose X-Forwarded-For and X-Forwarded-Proto Caddy trusts. none trusts nobody.', applies: 'Behind a proxy or a CDN' },
  { name: 'CADDY_SITE_ADDRESS', default: 'Empty: from PUBLIC_URL and BEHIND_PROXY', does: 'Overrides the address Caddy serves.', applies: 'Unusual setups' },
  { name: 'INITIAL_ADMIN_EMAIL', default: 'Empty', does: 'The only address that can claim the administrator account. Empty: the first account to sign up.', applies: ALL },
  { name: 'WEBBITES_VERSION', default: 'latest', does: 'The tag of the WebBites images (web, api, parse, screenshot).', applies: ALL },
  { name: 'MONGO_IMAGE', default: 'mongo:7', does: 'The image of the bundled MongoDB. Read Hardware before changing it.', applies: 'compose.yaml' },
  { name: 'DATABASE_URI', default: 'Empty: the bundled MongoDB', does: 'A MongoDB of your own.', applies: 'Required in compose.external-db.yaml' },
  { name: 'MONGO_PASSWORD', default: 'Required with the bundled MongoDB', does: 'Password of the bundled MongoDB\'s webbites user. Not needed with DATABASE_URI.', applies: 'compose.yaml' },
  { name: 'PARSE_APP_ID', default: GENERATED, does: 'Identifies the Parse app to the web app and the API.', applies: ALL },
  { name: 'PARSE_JS_KEY', default: GENERATED, does: 'The Parse JavaScript key the web app uses.', applies: ALL },
  { name: 'PARSE_MASTER_KEY', default: GENERATED, does: 'Full access to Parse, for the services among themselves (server to server).', applies: ALL },
  { name: 'CUSTOM_API_KEY', default: GENERATED, does: 'Authenticates the services to each other (server to server).', applies: ALL },
  { name: 'AUDIO_TOKEN_SECRET', default: GENERATED, does: 'Signs audio links.', applies: ALL },
  { name: 'SHARE_LINK_SECRET', default: GENERATED, does: 'Signs share links.', applies: ALL },
  { name: 'BACKUP_ENCRYPTION_KEY', default: GENERATED, does: 'Encrypts backups. Without it they cannot be read.', applies: ALL },
  { name: 'SETTINGS_ENCRYPTION_KEY', default: GENERATED, does: 'Encrypts admin settings such as SMTP and AI keys. Without it they cannot be read.', applies: ALL },
  { name: 'MEILI_MASTER_KEY', default: GENERATED, does: 'Meilisearch\'s master key: search.', applies: ALL },
  { name: 'SCREENSHOT_API_KEY', default: GENERATED, does: 'Between the API and the screenshot service.', applies: ALL },
]

const AVX_CHECK = `grep -o -w avx /proc/cpuinfo | head -1`

const EXTERNAL_ENV = `DATABASE_URI=mongodb://user:password@db.example.com:27017/parse?authSource=admin
# or MongoDB Atlas:
# DATABASE_URI=mongodb+srv://user:password@cluster0.example.mongodb.net/parse`

const EXTERNAL_FILE = `cd webbites
curl -fsSL ${EXTERNAL_DB_URL} -o compose.yaml
docker compose up -d`

const EXTERNAL_NETWORK = `services:
  parse:
    networks: [default, db]
networks:
  db:
    external: true
    name: the-database-network`

const EXTERNAL_MOVE = `cd webbites
set -a; . ./.env; set +a
docker compose stop caddy web api parse   # nothing writes during the copy

docker compose exec -T mongo mongodump -u webbites -p "$MONGO_PASSWORD" --authenticationDatabase admin \\
  --db parse --archive --gzip > parse.archive.gz
# mongorestore from the bundled container; any machine with MongoDB's tools that reaches the new database works too
docker compose exec -T mongo mongorestore --uri "mongodb://user:password@db.example.com:27017/?authSource=admin" \\
  --archive --gzip < parse.archive.gz

# Then add DATABASE_URI to .env and switch files. The old mongo_data volume stays.
docker compose down
curl -fsSL ${EXTERNAL_DB_URL} -o compose.yaml
docker compose up -d`

const SUBNET_ERROR = `all predefined address pools have been fully subnetted`

const SUBNET_POOLS = `{
  "default-address-pools": [{ "base": "172.16.0.0/12", "size": 24 }]
}`

const SUBNET_PIN = `networks:
  default:
    ipam:
      config:
        - subnet: 172.31.250.0/24
  screenshots:
    ipam:
      config:
        - subnet: 172.31.251.0/24`

const TESTS = `scripts/selfhost-tests/installer.test.sh
COMPOSE_BINS="docker /path/to/docker-compose-v2.3.4" scripts/selfhost-tests/compose-config.test.sh
scripts/selfhost-tests/e2e-modes.sh local proxy standalone external-db   # MONGO_IMAGE=... for another database image
scripts/selfhost-tests/upgrade.test.sh                                     # OLD_COMPOSE=... for another old file`

const UPGRADE = `cd webbites
curl -fsSLO ${SELF_HOST_COMPOSE_URL}   # the release may have changed it
docker compose pull
docker compose up -d`

const BACKUP = `cd webbites
set -a; . ./.env; set +a
STAMP=$(date +%F)
PROJECT="\${COMPOSE_PROJECT_NAME:-webbites}"   # Docker's name for this install

# MongoDB (a consistent dump)
docker compose exec -T mongo mongodump -u webbites -p "$MONGO_PASSWORD" --authenticationDatabase admin \\
  --archive --gzip > "mongo-$STAMP.archive.gz"

# Redis: save, then copy the append-only file out
docker compose exec -T redis redis-cli SAVE
docker run --rm -v "\${PROJECT}_redis_data":/data -v "$PWD":/out alpine tar czf "/out/redis-$STAMP.tgz" -C /data .

# The secrets
cp .env "env-$STAMP.backup" && chmod 600 "env-$STAMP.backup"`

const RESTORE = `PROJECT="\${COMPOSE_PROJECT_NAME:-webbites}"
docker compose up -d mongo redis
docker compose exec -T mongo mongorestore -u webbites -p "$MONGO_PASSWORD" --authenticationDatabase admin \\
  --archive --gzip --drop < mongo-2025-01-01.archive.gz

docker compose stop redis
docker run --rm -v "\${PROJECT}_redis_data":/data -v "$PWD":/in alpine sh -c 'rm -rf /data/* && tar xzf /in/redis-2025-01-01.tgz -C /data'
docker compose up -d

# then open Admin → Search index → Sync now to rebuild search`
</script>
