<template>
  <section>
    <h2 id="overview">Overview</h2>
    <p class="docs-lead">
      If you already run a Kubernetes cluster, install WebBites with its Helm chart. It runs the same images and
      services as the Docker Compose setup, so the admin page, the API, MCP and the apps work the same way.
      For a single server, the <NuxtLink to="/developers/docs/self-hosting-terminal#one-command">one-command install</NuxtLink>
      is simpler.
    </p>
    <ul>
      <li><strong>Kubernetes 1.25 or newer</strong>, and <strong>Helm 3.8 or newer</strong> (Helm 4 works).</li>
      <li>An <strong>ingress controller</strong> (ingress-nginx, Traefik, the k3s default...) and a way to get a certificate, such as cert-manager. The chart creates an Ingress, but it does not get certificates.</li>
      <li>A default <strong>StorageClass</strong>, or the name of one: MongoDB, Redis and Meilisearch each get a volume.</li>
      <li>About <strong>2 GB of memory</strong> to spare (3 GB with page previews), on nodes that suit the bundled MongoDB: see <NuxtLink to="/developers/docs/self-hosting-operations#hardware">Hardware</NuxtLink>.</li>
      <li>A domain that points at your ingress controller.</li>
    </ul>
  </section>

  <section>
    <h2 id="install">Install</h2>
    <DevCode :code="INSTALL" language="bash" label="Terminal" />
    <p>
      <code>publicUrl</code> is the only value you have to set. Pin a release with <code>--version</code> (chart
      versions match the releases). From a clone, install <code>./deploy/helm/webbites</code> instead.
    </p>
    <DevCode :code="CHECK" language="bash" label="Terminal" />
    <p>
      Then open your address and <strong>create your account straight away: the first account becomes the
      administrator.</strong> With <code>initialAdminEmail</code> set, only that address can claim it. Email, AI,
      file storage and the rest are set from <strong>/admin → Settings</strong>, with no redeploy.
    </p>
    <p>If you set more than a few values, put them in a file and pass it with <code>-f</code>:</p>
    <DevCode :code="VALUES" language="yaml" label="webbites.yaml" />
    <DevCode :code="INSTALL_FILE" language="bash" label="Terminal" />
    <p>
      Every value, and what it does, is in
      <a :href="`${REPO_URL}/blob/master/deploy/helm/webbites/values.yaml`" target="_blank" rel="noopener">values.yaml</a>.
    </p>
  </section>

  <section>
    <h2 id="what-runs">What runs</h2>
    <div class="docs-table-wrap">
      <table class="docs-table">
        <thead><tr><th>Workload</th><th>Kind</th><th>Notes</th></tr></thead>
        <tbody>
          <tr v-for="row in WORKLOADS" :key="row.name">
            <td><code>{{ row.name }}</code></td>
            <td>{{ row.kind }}</td>
            <td>{{ row.notes }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p>
      The Ingress sends every request to the router, a Caddy with the same routes as the Compose setup. HTTPS ends
      at your ingress controller. To use the Gateway API or a LoadBalancer instead, set
      <code>ingress.enabled=false</code> and point them at the <code>webbites-router</code> Service, on port 80.
    </p>
  </section>

  <section>
    <h2 id="secrets">Secrets</h2>
    <p>
      On first install the chart generates the same secrets the install script writes into <code>.env</code>:
      the database password, the Parse keys and the encryption keys. They go into a Secret called
      <code>webbites-secrets</code>. Upgrades keep them, and <code>helm uninstall</code> deliberately leaves the
      Secret behind, because your data cannot be read without it. Back it up with your data:
    </p>
    <DevCode :code="SECRET_BACKUP" language="bash" label="Terminal" />
    <div class="docs-note warn">
      <strong>Argo CD</strong> renders charts without reading the cluster, so it would make new secrets on every
      sync. With Argo CD, or to manage the secrets yourself (Sealed Secrets, External Secrets), create the Secret
      first and name it in <code>existingSecret</code>. It needs these keys, each a random hex string
      (<code>openssl rand -hex 32</code>): {{ SECRET_KEYS }}, and with RustFS <code>RUSTFS_ACCESS_KEY</code> and
      <code>RUSTFS_SECRET_KEY</code>.
    </div>
  </section>

  <section>
    <h2 id="settings">Settings</h2>
    <p>
      Most settings live on the admin page. Those you would put in <code>.env</code> with Compose go in
      <code>config</code> (plain values) and <code>settingsSecrets</code> (passwords and keys), under the same names
      as the <NuxtLink to="/developers/docs/self-hosting-operations#settings-reference">Settings reference</NuxtLink>.
      Each secret reaches only the services that use it. To keep the secret ones in a Secret of your own instead,
      name it in <code>existingSettingsSecret</code>.
    </p>
    <DevCode :code="SETTINGS" language="yaml" label="webbites.yaml" />
    <h3 id="storage">File storage</h3>
    <p>
      Files live in MongoDB by default. <code>rustfs.enabled=true</code> adds the bundled S3-compatible store: the
      chart creates the bucket and serves it at <code>/s3</code> on your address. For AWS S3, Cloudflare R2,
      Backblaze or MinIO, leave RustFS off, set <code>FILES_DRIVER: s3</code> and the <code>S3_*</code> settings in
      <code>config</code>, and put <code>S3_ACCESS_KEY</code> and <code>S3_SECRET_KEY</code> in
      <code>settingsSecrets</code>.
    </p>
    <h3 id="external">Your own MongoDB or Redis</h3>
    <DevCode :code="EXTERNAL" language="yaml" label="webbites.yaml" />
    <p>Redis holds developer API keys and queued jobs, so it needs persistence (AOF): it is not just a cache.</p>
  </section>

  <section>
    <h2 id="network">Network policies and client addresses</h2>
    <p>
      With Compose, the screenshot service has a network of its own, so a page that tricks the headless browser
      cannot reach the database. The chart does the same with NetworkPolicies, which are on by default:
    </p>
    <ul>
      <li>Only the API can call the screenshot service. That service can reach the internet and DNS, but no private address, so no pod, Service, node or anything else on your network. Change <code>networkPolicy.screenshotDeniedCidrs</code> if it should screenshot pages on your LAN.</li>
      <li>web, api, parse and the databases accept connections only from the release's own pods. Only the router takes traffic from outside.</li>
    </ul>
    <p>
      They need a CNI that enforces NetworkPolicy (Calico, Cilium, the k3s default...). Without one they are
      ignored.
    </p>
    <p>
      Parse finds the visitor's address by counting proxies: 2 by default, the ingress controller and the router.
      If a load balancer that adds <code>X-Forwarded-For</code> sits in front of the ingress controller, set
      <code>parse.trustProxyHops=3</code>.
    </p>
  </section>

  <section>
    <h2 id="upgrade">Upgrade</h2>
    <DevCode :code="UPGRADE" language="bash" label="Terminal" />
    <p>
      Each chart version runs the images of the same release (<code>image.tag</code> overrides that). The API and
      Parse stop before their new versions start, and run any data upgrades they need on start. Back up before a
      major version. <code>helm rollback</code> takes you back, but MongoDB data that a newer version has upgraded
      may not open in an older one.
    </p>
  </section>

  <section>
    <h2 id="backups">Backups</h2>
    <p>
      The same things matter as with Compose: MongoDB, Redis and the secrets, plus your bucket if you use RustFS or
      S3. Meilisearch can be rebuilt from the admin page.
    </p>
    <DevCode :code="BACKUP" language="bash" label="Terminal" />
    <p>To restore MongoDB into a running install:</p>
    <DevCode :code="RESTORE" language="bash" label="Terminal" />
    <p>Volume snapshots (Velero, or your storage's own) work too, as long as you keep the secrets with them.</p>
  </section>

  <section>
    <h2 id="from-compose">Moving from Compose</h2>
    <ol>
      <li>Back up the old install (<NuxtLink to="/developers/docs/self-hosting-operations#backups">Backups and restore</NuxtLink>) and keep its <code>.env</code>.</li>
      <li>Create the Secret from the old <code>.env</code>, so the new install can read the old data:</li>
    </ol>
    <DevCode :code="FROM_COMPOSE" language="bash" label="Terminal" />
    <ol start="3">
      <li>Install with the same <code>publicUrl</code> and <code>--set existingSecret=webbites-secrets</code>.</li>
      <li>Restore the MongoDB dump as above. If you used RustFS, copy the files into the <code>webbites</code> bucket.</li>
      <li>Rebuild search: <strong>Admin → Search index → Sync now</strong>.</li>
    </ol>
  </section>

  <section>
    <h2 id="uninstall">Uninstall</h2>
    <DevCode :code="UNINSTALL" language="bash" label="Terminal" />
    <p>
      This keeps the volumes and the <code>webbites-secrets</code> Secret, so if you install again in the same
      namespace under the same release name, your data is still there. To delete everything for good, delete the
      namespace.
    </p>
  </section>
</template>

<script setup>
import DevCode from '~/components/developers/DevCode.vue'
import { SELF_HOST_REPO_URL as REPO_URL, SELF_HOST_HELM_CHART as CHART } from '~/utils/devApi'

const INSTALL = `helm install webbites ${CHART} \\
  --namespace webbites --create-namespace \\
  --set publicUrl=https://bookmarks.example.com \\
  --set initialAdminEmail=you@example.com \\
  --set ingress.className=nginx \\
  --set-string 'ingress.annotations.cert-manager\\.io/cluster-issuer=letsencrypt'`

const CHECK = `kubectl -n webbites get pods        # wait until everything is Running and ready
helm test webbites -n webbites      # the API, Parse and the web app answer through the router`

const VALUES = `publicUrl: https://bookmarks.example.com
initialAdminEmail: you@example.com

ingress:
  className: nginx
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt
    # Uploads (PDF, audio, imports) can be up to 600 MB, and audio streams long.
    nginx.ingress.kubernetes.io/proxy-body-size: 600m
    nginx.ingress.kubernetes.io/proxy-read-timeout: "120"

mongodb:
  persistence:
    size: 20Gi`

const INSTALL_FILE = `helm install webbites ${CHART} -n webbites --create-namespace -f webbites.yaml`

const WORKLOADS = [
  { name: 'router', kind: 'Deployment', notes: 'Caddy with the Compose setup\'s routes: sends each request to web, api or parse.' },
  { name: 'web', kind: 'Deployment', notes: 'Holds no state, so web.replicas can be more than one.' },
  { name: 'api', kind: 'Deployment', notes: 'Always one copy, replaced rather than overlapped: its scheduled jobs must not run twice.' },
  { name: 'parse', kind: 'Deployment', notes: 'Always one copy, replaced rather than overlapped: several Parse instances are not supported yet.' },
  { name: 'mongodb, redis, meilisearch', kind: 'StatefulSet', notes: 'One pod each, each on a volume of its own. MongoDB and Redis can be yours instead.' },
  { name: 'screenshot', kind: 'Deployment', notes: 'Optional (screenshot.enabled, on by default): page previews and JavaScript rendering.' },
  { name: 'rustfs', kind: 'StatefulSet', notes: 'Optional (rustfs.enabled): S3-compatible file storage, with a Job that creates the bucket.' },
]

const SECRET_BACKUP = 'kubectl -n webbites get secret webbites-secrets -o yaml > webbites-secrets.yaml'

const SECRET_KEYS = 'MONGO_PASSWORD, PARSE_APP_ID, PARSE_JS_KEY, PARSE_MASTER_KEY, CUSTOM_API_KEY, AUDIO_TOKEN_SECRET, SHARE_LINK_SECRET, BACKUP_ENCRYPTION_KEY, SETTINGS_ENCRYPTION_KEY, MEILI_MASTER_KEY, SCREENSHOT_API_KEY'

const SETTINGS = `config:
  MAIL_PROVIDER: smtp
  MAIL_FROM: WebBites <bookmarks@example.com>
  SMTP_HOST: smtp.example.com
  SMTP_USER: bookmarks@example.com
  AI_API_BASE_URL: https://api.openai.com/v1
  AI_TEXT_MODEL: gpt-4.1-mini
settingsSecrets:
  SMTP_PASS: "..."
  AI_API_KEY: "..."`

const EXTERNAL = `mongodb:
  enabled: false
externalMongodb:
  uri: mongodb://user:password@mongo.example.com:27017/webbites?authSource=admin
  # or: existingSecret: my-mongo, existingSecretKey: uri
redis:
  enabled: false
externalRedis:
  url: redis://:password@redis.example.com:6379
  # or: existingSecret: my-redis, existingSecretKey: url`

const UPGRADE = `helm upgrade webbites ${CHART} -n webbites --reuse-values --version 0.9.0`

const BACKUP = `NS=webbites
STAMP=$(date +%F)
MONGO_PASSWORD="$(kubectl -n $NS get secret webbites-secrets -o jsonpath='{.data.MONGO_PASSWORD}' | base64 -d)"

# MongoDB, a consistent dump
kubectl -n $NS exec webbites-mongodb-0 -- mongodump -u webbites -p "$MONGO_PASSWORD" \\
  --authenticationDatabase admin --archive --gzip > "webbites-mongo-$STAMP.archive.gz"

# Redis: write the append-only file, then copy the data folder out
kubectl -n $NS exec webbites-redis-0 -- redis-cli BGREWRITEAOF
kubectl -n $NS exec webbites-redis-0 -- tar -C /data -czf - . > "webbites-redis-$STAMP.tar.gz"

# The secrets
kubectl -n $NS get secret webbites-secrets -o yaml > "webbites-secrets-$STAMP.yaml"`

const RESTORE = `kubectl -n $NS exec -i webbites-mongodb-0 -- mongorestore -u webbites -p "$MONGO_PASSWORD" \\
  --authenticationDatabase admin --archive --gzip --drop < webbites-mongo-2026-01-31.archive.gz`

const FROM_COMPOSE = `kubectl create namespace webbites
grep -E '^(MONGO_PASSWORD|PARSE_APP_ID|PARSE_JS_KEY|PARSE_MASTER_KEY|CUSTOM_API_KEY|AUDIO_TOKEN_SECRET|SHARE_LINK_SECRET|BACKUP_ENCRYPTION_KEY|SETTINGS_ENCRYPTION_KEY|MEILI_MASTER_KEY|SCREENSHOT_API_KEY|RUSTFS_ACCESS_KEY|RUSTFS_SECRET_KEY)=' .env \\
  > webbites-secrets.env
kubectl -n webbites create secret generic webbites-secrets --from-env-file=webbites-secrets.env`

const UNINSTALL = `helm uninstall webbites -n webbites
# and, to delete the data and secrets too:
kubectl delete namespace webbites`
</script>
