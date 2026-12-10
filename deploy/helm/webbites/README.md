# WebBites Helm chart

WebBites, the open-source bookmark manager, on Kubernetes: the same images and services as
[`deploy/docker-compose.yml`](../../docker-compose.yml).

```sh
helm install webbites oci://registry-1.docker.io/elrumo/webbites \
  --namespace webbites --create-namespace \
  --set publicUrl=https://bookmarks.example.com
```

`publicUrl` is the only required value. Every other one is described in [`values.yaml`](values.yaml).
The full guide (ingress and certificates, secrets, settings, network policies, upgrades, backups, moving
from Compose) is [docs/kubernetes.md](../../../docs/kubernetes.md), also at
[webbites.io/developers/docs/self-hosting-kubernetes](https://www.webbites.io/developers/docs/self-hosting-kubernetes).

## In short

- Your ingress controller terminates HTTPS and sends everything to the **router**, a Caddy with the routes
  of [`deploy/Caddyfile`](../../Caddyfile). Keep the two in step: `scripts/selfhost-tests/helm.test.sh`
  fails when they differ.
- The secrets are **generated on first install and kept** on upgrade and uninstall. Argo CD cannot keep
  them: create the Secret yourself and set `existingSecret`.
- `api` and `parse` run one copy each, replaced rather than overlapped. `web` can scale.
- MongoDB, Redis and Meilisearch are StatefulSets with a volume each; MongoDB and Redis can be your own.
- NetworkPolicies keep the screenshot service away from everything but the internet.

## Developing the chart

```sh
scripts/selfhost-tests/helm.test.sh     # lint, render every setup, validate, check the router
helm template webbites deploy/helm/webbites --set publicUrl=https://b.example.com | less
```

A release tag (`v1.2.3`) packages the chart as version `1.2.3` with `appVersion` `1.2.3`, pushes it to
`oci://registry-1.docker.io/elrumo/webbites` and attaches it to the GitHub release
(`.github/workflows/images.yml`). The `version` in `Chart.yaml` only matters for installs from a clone.
