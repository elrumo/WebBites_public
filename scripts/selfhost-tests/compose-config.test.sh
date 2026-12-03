#!/usr/bin/env bash
# Static checks of the self-hosting compose files, no stack needed (only Docker, for the Caddy checks).
#
#   scripts/selfhost-tests/compose-config.test.sh
#   COMPOSE_BINS="docker /path/to/docker-compose-v2.9.0" scripts/selfhost-tests/compose-config.test.sh
#
# COMPOSE_BINS is a list of Compose commands to validate with. An entry that is `docker` runs
# `docker compose`; anything else is run as a standalone binary (use DOCKER_HOST for it).
# CI passes the oldest supported release (2.3) and a Synology-era one (2.9) next to the current one.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SH="$ROOT/apps/web/public/self-hosting"
BINS="${COMPOSE_BINS:-docker}"
PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); printf '  pass  %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL  %s\n' "$1"; [ -z "${2:-}" ] || printf '%s\n' "$2" | sed 's/^/          /'; }

dc() { # $1 bin, rest: args
  local bin="$1"; shift
  if [ "$bin" = docker ]; then docker compose "$@"; else "$bin" "$@"; fi
}

SECRETS="MONGO_PASSWORD=m PARSE_APP_ID=a PARSE_JS_KEY=j PARSE_MASTER_KEY=pm CUSTOM_API_KEY=c AUDIO_TOKEN_SECRET=at SHARE_LINK_SECRET=sl BACKUP_ENCRYPTION_KEY=b SETTINGS_ENCRYPTION_KEY=s MEILI_MASTER_KEY=mm SCREENSHOT_API_KEY=sa"

echo "== no features newer Compose versions need"
for f in compose.yaml compose.external-db.yaml; do
  txt="$(grep -v '^[[:space:]]*#' "$SH/$f")"
  case "$txt" in *'!reset'*|*'!override'*) bad "$f uses !reset/!override" ;; *) ok "$f: no !reset / !override" ;; esac
  case "$txt" in *'configs:'*) bad "$f uses configs: (content needs Compose 2.23)" ;; *) ok "$f: no configs block" ;; esac
  case "$txt" in *'required: false'*|*'include:'*|*'develop:'*) bad "$f uses required:false / include / develop" ;; *) ok "$f: no required:false / include / develop" ;; esac
  if printf '%s\n' "$txt" | sed 's/\$\$//g' | grep -Eq '\$\{[^}]*\$\{'; then bad "$f nests \${...} defaults (Compose before 2.12 cannot)"; else ok "$f: no nested \${...}"; fi
done

echo "== the external-db file is in step with compose.yaml"
sh "$ROOT/scripts/build-compose-variants.sh" --check && ok "compose.external-db.yaml is current" || bad "compose.external-db.yaml is stale"
grep -q 'mongo' <(grep -v '^[[:space:]]*#' "$SH/compose.external-db.yaml" | grep -v 'DATABASE_URI\|mongodb://') \
  && bad "external-db file still mentions the bundled mongo" || ok "external-db file has no mongo service, volume or dependency"

for bin in $BINS; do
  v="$(dc "$bin" version --short 2>/dev/null || dc "$bin" version 2>/dev/null | head -n 1)"
  echo "== docker compose $v"
  for mode in "PUBLIC_URL=https://notes.example.com" "PUBLIC_URL=http://192.168.1.130:8180 HTTP_PORT=8180 HTTPS_PORT=127.0.0.1:0" \
              "PUBLIC_URL=https://notes.example.com BEHIND_PROXY=true HTTP_PORT=127.0.0.1:8180 HTTPS_PORT=127.0.0.1:0"; do
    out="$(cd "$SH" && env -i PATH="$PATH" HOME="$HOME" DOCKER_HOST="${DOCKER_HOST:-}" $SECRETS $mode bash -c "$(declare -f dc); dc '$bin' -f compose.yaml config --quiet" 2>&1)"
    [ -z "$out" ] && ok "compose.yaml validates: ${mode%% *}" || bad "compose.yaml: $mode" "$out"
  done
  out="$(cd "$SH" && env -i PATH="$PATH" HOME="$HOME" DOCKER_HOST="${DOCKER_HOST:-}" $SECRETS PUBLIC_URL=http://x DATABASE_URI=mongodb://u:p@db/x bash -c "$(declare -f dc); dc '$bin' -f compose.external-db.yaml config --quiet" 2>&1)"
  [ -z "$out" ] && ok "compose.external-db.yaml validates with DATABASE_URI" || bad "external-db file" "$out"
  out="$(cd "$SH" && env -i PATH="$PATH" HOME="$HOME" DOCKER_HOST="${DOCKER_HOST:-}" $SECRETS PUBLIC_URL=http://x bash -c "$(declare -f dc); dc '$bin' -f compose.external-db.yaml config --quiet" 2>&1)"
  [ -n "$out" ] && ok "external-db file requires DATABASE_URI" || bad "external-db file accepted a missing DATABASE_URI"
  out="$(cd "$SH" && env -i PATH="$PATH" HOME="$HOME" DOCKER_HOST="${DOCKER_HOST:-}" $SECRETS bash -c "$(declare -f dc); dc '$bin' -f compose.yaml config --quiet" 2>&1)"
  [ -n "$out" ] && ok "compose.yaml requires PUBLIC_URL" || bad "compose.yaml accepted a missing PUBLIC_URL"
done

echo "== the Caddyfile each mode produces (run in the caddy image, then validated by Caddy)"
if ! docker info >/dev/null 2>&1; then echo "  skip  Docker is not running"; else
render() { # env assignments as args; prints the rendered Caddyfile then Caddy's verdict
  local json script
  json="$(cd "$SH" && env -i PATH="$PATH" HOME="$HOME" $SECRETS PUBLIC_URL=x "$@" docker compose -f compose.yaml config --format json 2>/dev/null)" || return 1
  # The service's own command, run in the caddy image with its environment exported first (values
  # may span lines, so they travel quoted inside the script). Only the final `exec caddy run` is
  # swapped for printing the file and asking Caddy to validate it.
  script="$(printf '%s' "$json" | python3 -c '
import json, shlex, sys
c = json.load(sys.stdin)["services"]["caddy"]
pre = "".join("export %s=%s\n" % (k, shlex.quote(v)) for k, v in c["environment"].items())
# `config` keeps the $$ escapes that Compose turns into a single $ when it creates the container
body = c["command"][2].replace("$$", "$").replace("exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile",
       "cat /etc/caddy/Caddyfile; caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1 | tail -n 1")
print(pre + body)')"
  docker run --rm caddy:2.8-alpine sh -c "$script" 2>&1
}
r="$(render PUBLIC_URL=https://notes.example.com)"
case "$r" in "https://notes.example.com {"*) ok "standalone: Caddy serves the public https address (automatic HTTPS)" ;; *) bad "standalone site address" "$r" ;; esac
case "$r" in *trusted_proxies*) bad "standalone trusts proxies by default" ;; *) ok "standalone: trusts no proxy" ;; esac
case "$r" in *"Valid configuration"*) ok "standalone: Caddy validates it" ;; *) bad "standalone: invalid" "$r" ;; esac
r="$(render PUBLIC_URL=http://192.168.1.130:8180)"
case "$r" in "http://:80 {"*) ok "local: Caddy listens on :80 inside, not on the public port 8180" ;; *) bad "local site address" "$r" ;; esac
case "$r" in *"Valid configuration"*) ok "local: Caddy validates it" ;; *) bad "local: invalid" "$r" ;; esac
r="$(render PUBLIC_URL=https://notes.example.com BEHIND_PROXY=true)"
case "$r" in "{"*"trusted_proxies static private_ranges"*"http://:80 {"*) ok "proxy: plain http on :80 with private proxies trusted" ;; *) bad "proxy rendering" "$r" ;; esac
case "$r" in *"Valid configuration"*) ok "proxy: Caddy validates it" ;; *) bad "proxy: invalid" "$r" ;; esac
r="$(render PUBLIC_URL=https://notes.example.com BEHIND_PROXY=true TRUSTED_PROXIES=172.16.0.0/12)"
case "$r" in *"trusted_proxies static 172.16.0.0/12"*) ok "proxy: TRUSTED_PROXIES narrows trust" ;; *) bad "TRUSTED_PROXIES" "$r" ;; esac
r="$(render PUBLIC_URL=https://notes.example.com BEHIND_PROXY=true TRUSTED_PROXIES=none)"
case "$r" in *trusted_proxies*) bad "TRUSTED_PROXIES=none still trusts" ;; *) ok "proxy: TRUSTED_PROXIES=none trusts nobody" ;; esac
r="$(render PUBLIC_URL=https://notes.example.com CADDY_SITE_ADDRESS=https://notes.example.com:8443)"
case "$r" in "https://notes.example.com:8443 {"*) ok "CADDY_SITE_ADDRESS overrides the listening address" ;; *) bad "override" "$r" ;; esac
r="$(render PUBLIC_URL=https://notes.example.com TRUSTED_PROXIES=10.0.0.0/8)"
case "$r" in "{"*"trusted_proxies static 10.0.0.0/8"*"https://notes.example.com {"*) ok "standalone behind a CDN: TRUSTED_PROXIES honoured" ;; *) bad "standalone TRUSTED_PROXIES" "$r" ;; esac
case "$r" in *"@api"*"/v1/*"*"handle /parse*"*) ok "routes are unchanged (API, Parse, web)" ;; *) bad "routes missing" "$r" ;; esac
fi

echo "== ports"
if docker info >/dev/null 2>&1; then
  pj="wbports$$"; d="$(mktemp -d)"; cp "$SH/compose.yaml" "$d/compose.yaml"
  docker run -d --name "$pj-busy" -p 18291:80 nginx:alpine >/dev/null 2>&1
  out="$(cd "$d" && env -i PATH="$PATH" HOME="$HOME" $SECRETS COMPOSE_PROJECT_NAME="$pj" PUBLIC_URL=http://x HTTP_PORT=18291 HTTPS_PORT=127.0.0.1:0 \
        docker compose up -d --no-deps --no-recreate caddy 2>&1)"
  case "$out" in *"already allocated"*|*"address already in use"*|*"port is already"*) ok "an occupied HTTP_PORT fails loudly (and names the port)" ;; *) bad "occupied port was not reported" "$out" ;; esac
  out="$(cd "$d" && env -i PATH="$PATH" HOME="$HOME" $SECRETS COMPOSE_PROJECT_NAME="$pj" PUBLIC_URL=http://x HTTP_PORT=18292 HTTPS_PORT=127.0.0.1:0 \
        docker compose up -d --no-deps caddy 2>&1)"
  ps="$(cd "$d" && env -i PATH="$PATH" HOME="$HOME" $SECRETS COMPOSE_PROJECT_NAME="$pj" PUBLIC_URL=http://x docker compose ps caddy --format '{{.Ports}}' 2>&1)"
  case "$ps" in *"18292->80"*) ok "another HTTP_PORT works" ;; *) bad "HTTP_PORT=18292" "$ps$out" ;; esac
  case "$ps" in *"127.0.0.1:"*"->443"*) ok "HTTPS_PORT=127.0.0.1:0 keeps 443 off the network (loopback only)" ;; *) bad "HTTPS not loopback-only" "$ps" ;; esac
  case "$ps" in *"0.0.0.0:443"*|*":::443"*) bad "port 443 is published to the network" ;; *) ok "nothing is published on host port 443" ;; esac
  (cd "$d" && env -i PATH="$PATH" HOME="$HOME" $SECRETS COMPOSE_PROJECT_NAME="$pj" PUBLIC_URL=http://x docker compose down -v >/dev/null 2>&1)
  docker rm -f "$pj-busy" >/dev/null 2>&1; rm -rf "$d"
fi

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
