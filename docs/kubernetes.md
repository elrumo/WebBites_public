# Kubernetes (Helm)

WebBites also installs on a Kubernetes cluster with a Helm chart, [`deploy/helm/webbites`](../deploy/helm/webbites).
It runs the same images and services as the Compose setup, so everything else in these docs (the admin page,
the API, the clients) works the same way.

Pick Kubernetes if you already run a cluster. For one server, the [one-line install](quickstart.md) is simpler.

## What you need

- Kubernetes 1.25 or newer, and Helm 3.8 or newer (Helm 4 works).
- An **ingress controller** (ingress-nginx, Traefik, the k3s default...) and a way to get a certificate,
  such as cert-manager. The chart only creates an Ingress; it does not get certificates itself.
- A default **StorageClass**, or the name of one: MongoDB, Redis and Meilisearch each get a volume.
- Nodes with about 2 GB of memory to spare (3 GB with screenshots), on x86-64 with AVX or Arm 64-bit
  (Armv8.2 or newer) for the bundled MongoDB. See [Hardware](https://www.webbites.io/developers/docs/self-hosting-operations#hardware).
- A domain that points at your ingress controller.

## Install

```sh
helm install webbites oci://registry-1.docker.io/elrumo/webbites \
  --namespace webbites --create-namespace \
  --set publicUrl=https://bookmarks.example.com \
  --set initialAdminEmail=you@example.com \
  --set ingress.className=nginx \
  --set-string 'ingress.annotations.cert-manager\.io/cluster-issuer=letsencrypt'
```

`publicUrl` is the only required value. Pin a version with `--version 0.9.0` (chart versions follow the
releases). From a clone, use the folder instead: `helm install webbites ./deploy/helm/webbites ...`.

Then:

```sh
kubectl -n webbites get pods          # wait for everything to be Running and ready
helm test webbites -n webbites        # checks the API, Parse and the web app answer through the router
```

Open your address and **create your account straight away: the first account becomes the administrator.**
With `initialAdminEmail` set, only that address can claim it. Email, AI, file storage and the rest are set
from **/admin → Settings**, with no redeploy.

For anything beyond a few flags, keep your settings in a file and pass it with `-f`:

```yaml
# webbites.yaml
publicUrl: https://bookmarks.example.com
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
    size: 20Gi
```

```sh
helm install webbites oci://registry-1.docker.io/elrumo/webbites -n webbites --create-namespace -f webbites.yaml
```

## What it runs

The same services as the [Compose setup](quickstart.md#what-runs), as Deployments and StatefulSets:

| Workload | Kind | Notes |
|---|---|---|
| `router` | Deployment | Caddy with the routes of `deploy/Caddyfile`: sends each request to web, api or parse. Plain http; HTTPS ends at your ingress controller. |
| `web` | Deployment | Holds no state: `web.replicas` can be more than one. |
| `api` | Deployment | Always one copy, replaced rather than overlapped on upgrade: its scheduled jobs must not run twice. |
| `parse` | Deployment | Always one copy, replaced rather than overlapped: several Parse instances are not supported yet. |
| `mongodb`, `redis`, `meilisearch` | StatefulSet | One pod each, each on a volume of its own. |
| `screenshot` | Deployment | Optional (`screenshot.enabled`), on by default. |
| `rustfs` | StatefulSet | Optional (`rustfs.enabled`): S3-compatible file storage, with a Job that creates the bucket. |

The Ingress sends everything to the router. If you use the Gateway API or a LoadBalancer instead, set
`ingress.enabled=false` and point them at the `webbites-router` Service (port 80). To look at it without
either: `kubectl -n webbites port-forward svc/webbites-router 8080:80` with `publicUrl=http://localhost:8080`.

## Secrets

On first install the chart generates the same secrets `install.sh` writes into `.env` (database password,
Parse keys, encryption keys...) into a Secret called `webbites-secrets`. Upgrades keep them, and
`helm uninstall` leaves that Secret behind on purpose: your data cannot be read without it. **Back it up**
with your data:

```sh
kubectl -n webbites get secret webbites-secrets -o yaml > webbites-secrets.yaml
```

The chart can only keep the values it generated if Helm reads them back from the cluster. **Argo CD renders
charts without doing that**, and would make new secrets on every sync. With Argo CD, or to manage them
yourself (Sealed Secrets, External Secrets...), create the Secret first and name it in `existingSecret`. It
needs these keys, each a random hex string (`openssl rand -hex 32`): `MONGO_PASSWORD`, `PARSE_APP_ID`,
`PARSE_JS_KEY`, `PARSE_MASTER_KEY`, `CUSTOM_API_KEY`, `AUDIO_TOKEN_SECRET`, `SHARE_LINK_SECRET`,
`BACKUP_ENCRYPTION_KEY`, `SETTINGS_ENCRYPTION_KEY`, `MEILI_MASTER_KEY`, `SCREENSHOT_API_KEY`, and with
RustFS `RUSTFS_ACCESS_KEY` and `RUSTFS_SECRET_KEY`. Moving from Compose? Use the values in your `.env`.

## Settings

Most settings live on the admin page. Those you would put in `.env` with Compose go in `config` (plain
values) and `settingsSecrets` (passwords and keys), with the same names as
[`.env.example`](../deploy/.env.example). Each secret reaches only the services that use it.

```yaml
config:
  MAIL_PROVIDER: smtp
  MAIL_FROM: WebBites <bookmarks@example.com>
  SMTP_HOST: smtp.example.com
  SMTP_USER: bookmarks@example.com
  AI_API_BASE_URL: https://api.openai.com/v1
  AI_TEXT_MODEL: gpt-4.1-mini
settingsSecrets:
  SMTP_PASS: "..."
  AI_API_KEY: "..."
```

Or keep the secret ones in a Secret of your own and name it in `existingSettingsSecret`.
Changing `config` or `settingsSecrets` restarts web, api and parse on the next `helm upgrade`.

### File storage

Files live in MongoDB by default. For the bundled RustFS, `--set rustfs.enabled=true`: the chart creates the
bucket and serves it at `https://your.domain/s3`. For AWS S3, Cloudflare R2, Backblaze or MinIO, leave
RustFS off and set `FILES_DRIVER: s3` and the `S3_*` settings in `config`, with `S3_ACCESS_KEY` and
`S3_SECRET_KEY` in `settingsSecrets`. See [File storage](storage.md).

### Your own MongoDB or Redis

```yaml
mongodb:
  enabled: false
externalMongodb:
  uri: mongodb://user:password@mongo.example.com:27017/webbites?authSource=admin
  # or: existingSecret: my-mongo, existingSecretKey: uri
redis:
  enabled: false
externalRedis:
  url: redis://:password@redis.example.com:6379
  # or: existingSecret: my-redis, existingSecretKey: url
```

Redis holds developer API keys and queued jobs, so it needs persistence (AOF), not just a cache.

### Every value

[`values.yaml`](../deploy/helm/webbites/values.yaml) lists them all, with what each does: images and tag,
replicas for web, resources, node selectors, tolerations and affinity for every workload, volume sizes and
StorageClasses, the ingress, and the router's trusted proxies.

## Network policies

With Compose, the screenshot service sits on a network of its own, so a page that tricks the headless
browser cannot reach the database. The chart does the same with NetworkPolicies (`networkPolicy.enabled`,
on by default):

- Only the api can call the screenshot service. It can reach the internet and DNS, but no private address:
  no pod, Service or node, and nothing else on your network. (So it cannot take screenshots of pages on your
  LAN; change `networkPolicy.screenshotDeniedCidrs` if it should.)
- web, api, parse and the databases accept connections only from the release's own pods, never from the
  screenshot service. Only the router takes traffic from outside the release.

Policies need a CNI that enforces them (Calico, Cilium, the k3s default...). Without one they are ignored.

## Client addresses

Parse counts hops to find the visitor's address: by default 2 (the ingress controller, then the router).
With a load balancer that adds `X-Forwarded-For` in front of the ingress controller, set
`parse.trustProxyHops=3`. The router believes `X-Forwarded-For` from private addresses
(`router.trustedProxies`), which is where your ingress controller connects from.

## Upgrade

```sh
helm upgrade webbites oci://registry-1.docker.io/elrumo/webbites -n webbites --reuse-values --version 0.9.0
```

Each chart version runs the images of the same release (`image.tag` overrides it). The api and Parse are
stopped before their new versions start, and run any data upgrades they need when they start. Read the
release notes first, and [back up](#backups) before a major version. To go back: `helm rollback webbites -n webbites`,
but MongoDB data a newer version has upgraded may not open in an older one.

## Backups

The same three things matter as with Compose ([Backups and restore](backups.md)): MongoDB, Redis, and the
secrets (plus your bucket with RustFS or S3). Meilisearch can be rebuilt from the admin page.

```sh
NS=webbites
STAMP=$(date +%F)
MONGO_PASSWORD="$(kubectl -n $NS get secret webbites-secrets -o jsonpath='{.data.MONGO_PASSWORD}' | base64 -d)"

# MongoDB, a consistent dump
kubectl -n $NS exec webbites-mongodb-0 -- mongodump -u webbites -p "$MONGO_PASSWORD" \
  --authenticationDatabase admin --archive --gzip > "webbites-mongo-$STAMP.archive.gz"

# Redis: write the append-only file to disk, then copy the data folder out
kubectl -n $NS exec webbites-redis-0 -- redis-cli BGREWRITEAOF
kubectl -n $NS exec webbites-redis-0 -- tar -C /data -czf - . > "webbites-redis-$STAMP.tar.gz"

# The secrets
kubectl -n $NS get secret webbites-secrets -o yaml > "webbites-secrets-$STAMP.yaml"
```

Restore MongoDB into a running install with `mongorestore`:

```sh
kubectl -n $NS exec -i webbites-mongodb-0 -- mongorestore -u webbites -p "$MONGO_PASSWORD" \
  --authenticationDatabase admin --archive --gzip --drop < webbites-mongo-2026-01-31.archive.gz
```

Volume snapshots (Velero, your storage's own snapshots) work too, as long as the secrets are kept with them.

## Moving from Compose

1. Back up on the old server ([Backups and restore](backups.md)) and keep its `.env`.
2. Create the Secret from the old `.env`, so the new install can read the old data:

   ```sh
   kubectl create namespace webbites
   grep -E '^(MONGO_PASSWORD|PARSE_APP_ID|PARSE_JS_KEY|PARSE_MASTER_KEY|CUSTOM_API_KEY|AUDIO_TOKEN_SECRET|SHARE_LINK_SECRET|BACKUP_ENCRYPTION_KEY|SETTINGS_ENCRYPTION_KEY|MEILI_MASTER_KEY|SCREENSHOT_API_KEY|RUSTFS_ACCESS_KEY|RUSTFS_SECRET_KEY)=' .env \
     > webbites-secrets.env
   kubectl -n webbites create secret generic webbites-secrets --from-env-file=webbites-secrets.env
   ```

3. Install with the same `publicUrl` and `--set existingSecret=webbites-secrets`.
4. Restore the MongoDB dump as above, then copy files if you used RustFS (the bucket is `webbites`).
5. Rebuild search: **Admin → Search index → Sync now**.

## Uninstall

```sh
helm uninstall webbites -n webbites
```

This keeps the volumes (MongoDB, Redis, Meilisearch, RustFS) and the `webbites-secrets` Secret, so a new
install in the same namespace with the same release name picks your data up again. To delete everything
for good: `kubectl delete namespace webbites`.
