#!/usr/bin/env bash
# The Helm chart (deploy/helm/webbites): it lints, renders in each supported setup, the manifests
# are valid Kubernetes, the router keeps deploy/Caddyfile's routes and its Caddyfile loads, and
# bad values fail with a message instead of a broken install.
#
# Needs helm. Uses kubeconform and caddy when they are installed, or downloads them on Linux (CI).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CHART="$ROOT/deploy/helm/webbites"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "ok   $*"; }

tool() {
  # tool <name> <linux-amd64 tarball url> <binary inside>
  if command -v "$1" >/dev/null 2>&1; then command -v "$1"; return; fi
  [ "$(uname -s)" = Linux ] || fail "$1 is not installed"
  curl -fsSL "$2" | tar -xz -C "$WORK" "$3"
  echo "$WORK/$3"
}
KUBECONFORM="$(tool kubeconform https://github.com/yannh/kubeconform/releases/download/v0.6.7/kubeconform-linux-amd64.tar.gz kubeconform)"
CADDY="$(tool caddy https://github.com/caddyserver/caddy/releases/download/v2.8.4/caddy_2.8.4_linux_amd64.tar.gz caddy)"

URL=(--set publicUrl=https://bookmarks.example.com)

helm lint "$CHART" "${URL[@]}" >/dev/null || fail "helm lint"
pass "helm lint"

render() { # render <name> <helm args...>
  local name="$1"; shift
  helm template wb "$CHART" "$@" > "$WORK/$name.yaml" || fail "render $name"
  "$KUBECONFORM" -strict -summary "$WORK/$name.yaml" >/dev/null || fail "kubeconform $name"
  pass "renders and validates: $name"
}
render default "${URL[@]}"
render rustfs "${URL[@]}" --set rustfs.enabled=true --set screenshot.enabled=false \
  --set initialAdminEmail=admin@example.com --set config.MAIL_PROVIDER=smtp --set-string settingsSecrets.SMTP_PASS=x
render external --set publicUrl=http://localhost:8080 --set ingress.enabled=false --set networkPolicy.enabled=false \
  --set mongodb.enabled=false --set externalMongodb.uri=mongodb://u:p@db.example.com/webbites \
  --set redis.enabled=false --set externalRedis.existingSecret=my-redis --set existingSecret=my-secrets

# What each setup must contain, and must not.
grep -q 'name: wb-webbites-rustfs-init' "$WORK/rustfs.yaml" || fail "rustfs: no bucket job"
grep -q 'value: "https://bookmarks.example.com/s3"' "$WORK/rustfs.yaml" || fail "rustfs: S3_PUBLIC_URL"
grep -q 'wb-webbites-screenshot' "$WORK/rustfs.yaml" && fail "screenshot.enabled=false still renders it"
grep -q 'INITIAL_ADMIN_EMAIL: "admin@example.com"' "$WORK/rustfs.yaml" || fail "initialAdminEmail"
grep -q 'kind: StatefulSet' "$WORK/external.yaml" && ! grep -q 'wb-webbites-mongodb\|wb-webbites-redis' "$WORK/external.yaml" \
  || fail "external: bundled MongoDB or Redis still rendered"
grep -q 'name: wb-webbites-secrets' "$WORK/external.yaml" && fail "existingSecret: the chart still makes its own"
grep -q 'kind: Ingress' "$WORK/external.yaml" && fail "ingress.enabled=false still renders an Ingress"
pass "each setup has what it should"

# The secrets: every key, hex of install.sh's lengths, different on each render.
secret_lengths() {
  python3 - "$1" <<'EOF'
import base64, re, sys
text = open(sys.argv[1]).read()
block = re.search(r"name: wb-webbites-secrets\n(?:.*\n)*?data:\n((?:  \S+: \S+\n)+)", text).group(1)
for line in block.splitlines():
    key, value = line.strip().split(": ")
    print(key, base64.b64decode(value).decode())
EOF
}
secret_lengths "$WORK/default.yaml" > "$WORK/secrets.txt"
for spec in MONGO_PASSWORD:48 PARSE_JS_KEY:48 PARSE_MASTER_KEY:64 CUSTOM_API_KEY:64 AUDIO_TOKEN_SECRET:64 \
  SHARE_LINK_SECRET:64 BACKUP_ENCRYPTION_KEY:64 SETTINGS_ENCRYPTION_KEY:64 MEILI_MASTER_KEY:48 \
  SCREENSHOT_API_KEY:48 RUSTFS_ACCESS_KEY:20 RUSTFS_SECRET_KEY:48; do
  key="${spec%%:*}" len="${spec##*:}"
  grep -Eq "^$key [0-9a-f]{$len}\$" "$WORK/secrets.txt" || fail "secret $key is not $len hex characters"
done
grep -Eq '^PARSE_APP_ID wb_[0-9a-f]{16}$' "$WORK/secrets.txt" || fail "PARSE_APP_ID"
helm template wb "$CHART" "${URL[@]}" > "$WORK/again.yaml"
secret_lengths "$WORK/again.yaml" | cmp -s - "$WORK/secrets.txt" && fail "two renders made the same secrets"
pass "secrets are fresh hex of the right length"

# The router: deploy/Caddyfile's routes, and a Caddyfile Caddy accepts (with and without rustfs).
diff <(grep -E '^\s*path ' "$ROOT/deploy/Caddyfile" | sed -E 's/^[[:space:]]+//') \
     <(grep -E '^\s*path ' "$CHART/templates/router.yaml" | sed -E 's/^[[:space:]]+//') \
  || fail "the router's API paths differ from deploy/Caddyfile: keep templates/router.yaml in step"
for setup in default rustfs; do
  python3 - "$WORK/$setup.yaml" > "$WORK/Caddyfile.$setup" <<'EOF'
import re, sys
text = open(sys.argv[1]).read()
body = re.search(r"  Caddyfile: \|\n((?:    .*\n|\n)+)", text).group(1)
print("\n".join(line[4:] for line in body.splitlines()))
EOF
  "$CADDY" validate --config "$WORK/Caddyfile.$setup" --adapter caddyfile >/dev/null 2>&1 \
    || fail "the router's Caddyfile ($setup) does not load"
done
grep -q 'handle_path /s3/\*' "$WORK/Caddyfile.rustfs" || fail "rustfs: no /s3 route"
grep -q 'handle_path /s3/\*' "$WORK/Caddyfile.default" && fail "/s3 route without rustfs"
pass "router routes match deploy/Caddyfile and load in Caddy"

# Bad values stop the install with a reason.
expect_error() { # expect_error <message part> <helm args...>
  local want="$1"; shift
  local out
  if out="$(helm template wb "$CHART" "$@" 2>&1)"; then fail "rendered, expected: $want"; fi
  grep -q "$want" <<<"$out" || fail "expected '$want', got: $out"
}
expect_error "Set publicUrl"
expect_error "no trailing slash" --set publicUrl=https://bookmarks.example.com/
expect_error "no trailing slash" --set publicUrl=bookmarks.example.com
expect_error "externalMongodb.uri" "${URL[@]}" --set mongodb.enabled=false
expect_error "externalRedis.url" "${URL[@]}" --set redis.enabled=false
pass "bad values fail with a message"

echo "helm chart: all good"
