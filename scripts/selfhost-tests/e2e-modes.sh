#!/usr/bin/env bash
# Starts the real stack from apps/web/public/self-hosting/compose.yaml once per deployment mode and
# checks routing, redirects, WebSockets and the auth cookie against it.
#
#   scripts/selfhost-tests/e2e-modes.sh [local] [proxy] [standalone] [external-db]
#
# Needs Docker, curl and openssl. Images come from WEBBITES_VERSION (default: latest from Docker
# Hub; use a locally built tag to test unreleased changes). Each mode gets its own project name and
# ports, and everything is removed afterwards (volumes included).
#
#   COMPOSE="docker compose"   the Compose to test (e.g. a standalone docker-compose v2.9 binary)
#   MONGO_IMAGE=mongo:4.4      run the same checks against another database image
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SH="$ROOT/apps/web/public/self-hosting"
COMPOSE="${COMPOSE:-docker compose}"
export WEBBITES_VERSION="${WEBBITES_VERSION:-latest}"
MODES=("$@"); [ ${#MODES[@]} -gt 0 ] || MODES=(local proxy standalone)
FAILS=0
pass() { printf '  pass  %s\n' "$*"; }
bad()  { printf '  FAIL  %s\n' "$*"; FAILS=$((FAILS + 1)); }
check() { # $1 label, $2 expected, $3 actual
  if [ "$2" = "$3" ]; then pass "$1"; else bad "$1: expected '$2', got '$3'"; fi
}
starts() { case "$2" in "$3"*) pass "$1" ;; *) bad "$1: expected it to start with '$3', got '$2'" ;; esac; }
hex() { openssl rand -hex "$1"; }

write_env() { # $1 dir, rest: extra lines
  d="$1"; shift
  {
    printf '%s\n' "$@"
    echo "WEBBITES_VERSION=$WEBBITES_VERSION"
    [ -z "${MONGO_IMAGE:-}" ] || echo "MONGO_IMAGE=$MONGO_IMAGE"
    echo "MONGO_PASSWORD=$(hex 12)"; echo "PARSE_APP_ID=$(hex 8)"; echo "PARSE_JS_KEY=$(hex 12)"
    echo "PARSE_MASTER_KEY=$(hex 16)"; echo "CUSTOM_API_KEY=$(hex 16)"; echo "AUDIO_TOKEN_SECRET=$(hex 16)"
    echo "SHARE_LINK_SECRET=$(hex 16)"; echo "BACKUP_ENCRYPTION_KEY=$(hex 16)"; echo "SETTINGS_ENCRYPTION_KEY=$(hex 16)"
    echo "MEILI_MASTER_KEY=$(hex 12)"; echo "SCREENSHOT_API_KEY=$(hex 12)"
  } > "$d/.env"
}

wait_healthy() { # $1 url
  for _ in $(seq 1 90); do
    [ "$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$@" 2>/dev/null)" = "200" ] && return 0
    sleep 3
  done
  return 1
}

# signup, then sign in with the session token (that is the call that sets the cookie).
# $1 base, rest: extra curl args (Host, Origin, forwarded headers)
auth_cookie() {
  local base="$1"; shift
  local u="e2e$RANDOM"
  local tok
  tok="$(curl -s -m 30 -X POST "$base/api/auth/signup" -H 'content-type: application/json' "$@" \
    -d "{\"email\":\"$u@example.com\",\"password\":\"Passw0rd!long1\",\"userName\":\"$u\"}" \
    | sed -n 's/.*"sessionToken":"\([^"]*\)".*/\1/p')"
  [ -n "$tok" ] || { echo "no-token"; return; }
  curl -s -m 30 -i -X POST "$base/api/auth/login" -H 'content-type: application/json' "$@" \
    -d "{\"sessionToken\":\"$tok\"}" | tr -d '\r' | grep -i '^set-cookie: parse.session' | head -n 1
}

# A workout of what Parse asks the database for: writes, an update with operators, queries with
# $all / regex / count / order, a user with a session, an aggregation, and a delete. It runs against
# whichever MongoDB is under the stack, so it is what qualifies (or disqualifies) another image.
# $1 base, $2 env file, rest: extra curl args
db_workout() {
  local base="$1" envf="$2"; shift 2
  local app mk; app="$(sed -n 's/^PARSE_APP_ID=//p' "$envf")"; mk="$(sed -n 's/^PARSE_MASTER_KEY=//p' "$envf")"
  local P=(-s -m 30 -H "X-Parse-Application-Id: $app" -H "X-Parse-Master-Key: $mk" -H 'content-type: application/json' "$@")
  local id res
  id="$(curl "${P[@]}" -X POST "$base/parse/classes/E2EProbe" -d '{"title":"Hello Probe","tags":["a","b"],"n":1}' | sed -n 's/.*"objectId":"\([^"]*\)".*/\1/p')"
  [ -n "$id" ] && pass "db: create an object" || { bad "db: create an object"; return; }
  curl "${P[@]}" -X POST "$base/parse/classes/E2EProbe" -d '{"title":"Other","tags":["b"],"n":5}' >/dev/null
  res="$(curl "${P[@]}" -G "$base/parse/classes/E2EProbe" --data-urlencode 'where={"tags":{"$all":["a","b"]}}' --data-urlencode 'count=1' --data-urlencode 'limit=0')"
  case "$res" in *'"count":1'*) pass "db: query with \$all and count" ;; *) bad "db: \$all query" "$res" ;; esac
  res="$(curl "${P[@]}" -G "$base/parse/classes/E2EProbe" --data-urlencode 'where={"title":{"$regex":"^hello","$options":"i"}}')"
  case "$res" in *'Hello Probe'*) pass "db: case-insensitive regex query" ;; *) bad "db: regex query" "$res" ;; esac
  res="$(curl "${P[@]}" -X PUT "$base/parse/classes/E2EProbe/$id" -d '{"n":{"__op":"Increment","amount":2},"tags":{"__op":"AddUnique","objects":["c"]}}')"
  case "$res" in *updatedAt*) pass "db: update with Increment and AddUnique" ;; *) bad "db: update" "$res" ;; esac
  res="$(curl "${P[@]}" -G "$base/parse/classes/E2EProbe" --data-urlencode 'order=-n' --data-urlencode 'keys=title,n')"
  case "$res" in *'"n":5'*'"n":3'*) pass "db: ordered query sees the update" ;; *) bad "db: order/update" "$res" ;; esac
  res="$(curl "${P[@]}" -G "$base/parse/aggregate/E2EProbe" --data-urlencode 'pipeline=[{"$unwind":"$tags"},{"$group":{"_id":"$tags","c":{"$sum":1}}}]')"
  case "$res" in *'"c":2'*) pass "db: aggregation (\$unwind, \$group)" ;; *) bad "db: aggregate" "$res" ;; esac
  # Users are created through the app (see auth_cookie), not Parse's own sign-up, which WebBites
  # keeps closed. Here: the schema Parse keeps in the database and a query on the user class.
  res="$(curl "${P[@]}" "$base/parse/schemas/E2EProbe")"
  case "$res" in *'"tags":{"type":"Array"}'*) pass "db: Parse keeps its schema in the database" ;; *) bad "db: schema" "$res" ;; esac
  res="$(curl "${P[@]}" -G "$base/parse/classes/_User" --data-urlencode 'count=1' --data-urlencode 'limit=0')"
  case "$res" in *'"count":'*) pass "db: counting users works" ;; *) bad "db: user count" "$res" ;; esac
  res="$(curl "${P[@]}" -X DELETE "$base/parse/classes/E2EProbe/$id")"
  [ "$res" = "{}" ] && pass "db: delete" || bad "db: delete" "$res"
}

run_mode() {
  local mode="$1" proj dir base loc code cookie ws r rendered
  local host_hdr=()
  proj="wbmode-$mode"; dir="$(mktemp -d)"
  cp "$SH/compose.yaml" "$dir/compose.yaml"
  echo "== $mode"
  case "$mode" in
    local)
      write_env "$dir" "PUBLIC_URL=http://192.0.2.10:18181" "HTTP_PORT=18181" "HTTPS_PORT=127.0.0.1:0"
      base="http://127.0.0.1:18181"; host_hdr=(-H "Host: 192.0.2.10:18181" -H "Origin: http://192.0.2.10:18181") ;;
    proxy)
      write_env "$dir" "PUBLIC_URL=https://notes.test" "BEHIND_PROXY=true" "HTTP_PORT=127.0.0.1:18182" "HTTPS_PORT=127.0.0.1:0"
      base="http://127.0.0.1:18182"
      host_hdr=(-H "Host: notes.test" -H "Origin: https://notes.test" -H "X-Forwarded-Proto: https" -H "X-Forwarded-For: 203.0.113.9") ;;
    standalone)
      write_env "$dir" "PUBLIC_URL=https://localhost" "HTTP_PORT=18183" "HTTPS_PORT=18443"
      base="https://localhost:18443"; host_hdr=(-k -H "Origin: https://localhost") ;;
    external-db)
      # A MongoDB of its own, started here, and the external-db compose file.
      docker rm -f wbext-mongo >/dev/null 2>&1
      docker network create wbext-net >/dev/null 2>&1
      docker run -d --name wbext-mongo --network wbext-net -e MONGO_INITDB_ROOT_USERNAME=ext -e MONGO_INITDB_ROOT_PASSWORD=extpass "${MONGO_IMAGE:-mongo:7}" >/dev/null
      cp "$SH/compose.external-db.yaml" "$dir/compose.yaml"
      write_env "$dir" "PUBLIC_URL=http://192.0.2.10:18184" "HTTP_PORT=18184" "HTTPS_PORT=127.0.0.1:0" \
        "DATABASE_URI=mongodb://ext:extpass@wbext-mongo:27017/parse?authSource=admin"
      # Put the stack's parse on the external database's network too.
      cat > "$dir/compose.override.yaml" <<'EOF'
services:
  parse:
    networks: [default, ext]
networks:
  ext:
    external: true
    name: wbext-net
EOF
      base="http://127.0.0.1:18184"; host_hdr=(-H "Host: 192.0.2.10:18184" -H "Origin: http://192.0.2.10:18184") ;;
    *) echo "unknown mode $mode"; return ;;
  esac

  (cd "$dir" && env -i PATH="$PATH" HOME="$HOME" COMPOSE_PROJECT_NAME="$proj" $COMPOSE up -d >"$dir/up.log" 2>&1) \
    || { bad "compose up failed"; tail -n 15 "$dir/up.log"; cleanup "$dir" "$proj" "$mode"; return; }
  pass "compose up"

  if [ "$mode" = "external-db" ]; then
    [ -z "$(cd "$dir" && env -i PATH="$PATH" HOME="$HOME" COMPOSE_PROJECT_NAME="$proj" $COMPOSE ps -q mongo 2>/dev/null)" ] \
      && pass "no bundled mongo container" || bad "a bundled mongo container is running"
  fi

  if ! wait_healthy "$base/health" "${host_hdr[@]}"; then bad "/health never answered"; cleanup "$dir" "$proj" "$mode"; return; fi
  check "/health" 200 "$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$base/health" "${host_hdr[@]}")"
  db_workout "$base" "$dir/.env" "${host_hdr[@]}"
  check "/parse/health (Parse, through Caddy)" 200 "$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$base/parse/health" "${host_hdr[@]}")"
  check "/v1/* reaches the API (401 without a key)" 401 "$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$base/v1/me" "${host_hdr[@]}")"
  check "/.well-known/oauth-authorization-server (MCP)" 200 "$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$base/.well-known/oauth-authorization-server" "${host_hdr[@]}")"
  ws="$(curl --http1.1 -s -m 8 -o /dev/null -w '%{http_code}' "$base/parse" "${host_hdr[@]}" -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' 2>/dev/null)"
  check "WebSocket upgrade on /parse (LiveQuery)" 101 "$ws"

  # The app answers / with a redirect to /login. Relative is fine; an absolute one must carry the
  # public address (a wrong scheme or host here is what makes redirect loops behind a proxy).
  loc="$(curl -s -m 10 -D - -o /dev/null "$base/" "${host_hdr[@]}" | tr -d '\r' | sed -n 's/^[Ll]ocation: //p' | head -n 1)"
  case "$mode" in
    local|external-db) public="http://192.0.2.10:" ;;
    proxy) public="https://notes.test" ;;
    standalone) public="https://localhost" ;;
  esac
  case "$loc" in
    /*) pass "/ redirects relatively ($loc): no scheme or host to get wrong" ;;
    "$public"*) pass "/ redirects to the public address ($loc)" ;;
    *) bad "/ redirects to '$loc', not the public address $public" ;;
  esac
  # Following redirects must end, not loop.
  code="$(curl -s -m 20 -L --max-redirs 6 -o /dev/null -w '%{http_code}' "$base/" "${host_hdr[@]}" 2>/dev/null)"
  case "$code" in 200|302|307) pass "redirect chain ends ($code)" ;; *) bad "redirect chain: $code" ;; esac

  cookie="$(auth_cookie "$base" "${host_hdr[@]}")"
  case "$mode" in
    local|external-db) case "$cookie" in *"Secure"*) bad "session cookie is Secure on an http address: browsers would drop it ($cookie)" ;; *parse.session*) pass "session cookie works on plain http (no Secure flag)" ;; *) bad "no session cookie ($cookie)" ;; esac ;;
    proxy|standalone) case "$cookie" in *"Secure"*) pass "session cookie is Secure for the https address" ;; *) bad "session cookie is not Secure ($cookie)" ;; esac ;;
  esac

  if [ "$mode" = "standalone" ]; then
    r="$(curl -s -m 10 -o /dev/null -w '%{http_code} %{redirect_url}' http://127.0.0.1:18183/)"
    starts "http redirects to https (automatic HTTPS kept)" "$r" "308 https://"
  fi
  if [ "$mode" = "proxy" ]; then
    # The proxy's client address must reach the app: Caddy trusts the X-Forwarded-* of private sources.
    rendered="$(cd "$dir" && env -i PATH="$PATH" HOME="$HOME" COMPOSE_PROJECT_NAME="$proj" $COMPOSE exec -T caddy cat /etc/caddy/Caddyfile)"
    case "$rendered" in *"trusted_proxies static private_ranges"*) pass "Caddy trusts private proxies (BEHIND_PROXY default)" ;; *) bad "trusted_proxies missing from the Caddyfile" ;; esac
    case "$rendered" in "{"*"http://:80 {"*) pass "Caddy listens on plain http :80 only" ;; *) bad "unexpected site address" ;; esac
  fi
  cleanup "$dir" "$proj" "$mode"
}

cleanup() {
  (cd "$1" && env -i PATH="$PATH" HOME="$HOME" COMPOSE_PROJECT_NAME="$2" $COMPOSE down -v >/dev/null 2>&1)
  if [ "$3" = "external-db" ]; then docker rm -f wbext-mongo >/dev/null 2>&1; docker network rm wbext-net >/dev/null 2>&1; fi
  rm -rf "$1"
}

for m in "${MODES[@]}"; do run_mode "$m"; done
echo
[ "$FAILS" = 0 ] && echo "all checks passed" || { echo "$FAILS check(s) failed"; exit 1; }
