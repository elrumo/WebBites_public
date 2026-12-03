#!/usr/bin/env bash
# An install made with an earlier compose.yaml must upgrade to the current one without touching its
# data or its secrets: same .env (no new settings needed), same volumes, same ports, same users.
#
#   OLD_COMPOSE=/path/to/old/compose.yaml scripts/selfhost-tests/upgrade.test.sh
#   (default: the file as of the commit before the ports/modes rework, from git)
#
# The old file publishes 80/443, which may be taken here, so the test rewrites those two ports in
# BOTH files to the same free ones; the upgrade logic under test is unaffected.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SH="$ROOT/apps/web/public/self-hosting"
OLD_REF="${OLD_REF:-885155f}"
export WEBBITES_VERSION="${WEBBITES_VERSION:-latest}"
PROJ="wbupg$$"; D="$(mktemp -d)"
PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); printf '  pass  %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL  %s\n' "$1"; [ -z "${2:-}" ] || printf '%s\n' "$2" | sed 's/^/          /'; }
hex() { openssl rand -hex "$1"; }
dc() { (cd "$D" && env -i PATH="$PATH" HOME="$HOME" COMPOSE_PROJECT_NAME="$PROJ" docker compose "$@"); }
cleanup() { dc down -v >/dev/null 2>&1; rm -rf "$D"; }
trap cleanup EXIT

if [ -n "${OLD_COMPOSE:-}" ]; then cp "$OLD_COMPOSE" "$D/old.yaml"
else git -C "$ROOT" show "$OLD_REF:apps/web/public/self-hosting/compose.yaml" > "$D/old.yaml" || { echo "cannot read the old compose.yaml from $OLD_REF"; exit 2; }; fi
cp "$SH/compose.yaml" "$D/new.yaml"
# Free host ports for the test; an unmodified old install keeps 80/443.
sed -i.bak 's|"80:80"|"18381:80"|; s|"443:443"|"18382:443"|; s|"443:443/udp"|"18382:443/udp"|' "$D/old.yaml"
sed -i.bak 's|"${HTTP_PORT:-80}:80"|"${HTTP_PORT:-18381}:80"|; s|"${HTTPS_PORT:-443}:443"|"${HTTPS_PORT:-18382}:443"|; s|"${HTTPS_PORT:-443}:443/udp"|"${HTTPS_PORT:-18382}:443/udp"|' "$D/new.yaml"

# An .env exactly as the documented command wrote it before: nothing about ports or modes in it.
cat > "$D/.env" <<EOF
PUBLIC_URL=http://localhost
INITIAL_ADMIN_EMAIL=me@example.com
MONGO_PASSWORD=$(hex 12)
PARSE_APP_ID=$(hex 8)
PARSE_JS_KEY=$(hex 12)
PARSE_MASTER_KEY=$(hex 16)
CUSTOM_API_KEY=$(hex 16)
AUDIO_TOKEN_SECRET=$(hex 16)
SHARE_LINK_SECRET=$(hex 16)
BACKUP_ENCRYPTION_KEY=$(hex 16)
SETTINGS_ENCRYPTION_KEY=$(hex 16)
MEILI_MASTER_KEY=$(hex 12)
SCREENSHOT_API_KEY=$(hex 12)
WEBBITES_VERSION=$WEBBITES_VERSION
EOF
B=http://127.0.0.1:18381; H=(-H "Host: localhost" -H "Origin: http://localhost")
wait_up() { for _ in $(seq 1 90); do [ "$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$B/health" "${H[@]}")" = 200 ] && return 0; sleep 3; done; return 1; }

echo "== before: the old compose.yaml"
dc -f old.yaml up -d >"$D/up-old.log" 2>&1 && ok "old file starts" || { bad "old file did not start" "$(tail -n 8 "$D/up-old.log")"; exit 1; }
wait_up && ok "old stack answers" || { bad "old stack never answered"; exit 1; }
tok="$(curl -s -m 30 -X POST "$B/api/auth/signup" -H 'content-type: application/json' "${H[@]}" \
      -d '{"email":"upg@example.com","password":"Passw0rd!long1","userName":"upg"}' | sed -n 's/.*"sessionToken":"\([^"]*\)".*/\1/p')"
[ -n "$tok" ] && ok "created a user" || { bad "signup failed"; exit 1; }
vols_before="$(docker volume ls --filter "label=com.docker.compose.project=$PROJ" --format '{{.Name}}' | sort | tr '\n' ' ')"
mongo_id_before="$(dc -f old.yaml ps -q mongo)"

echo "== after: the current compose.yaml, same .env"
cp "$D/.env" "$D/env.before"
dc -f new.yaml up -d >"$D/up-new.log" 2>&1 && ok "new file starts over the old install" || { bad "new file did not start" "$(tail -n 12 "$D/up-new.log")"; exit 1; }
wait_up && ok "new stack answers" || { bad "new stack never answered"; exit 1; }
cmp -s "$D/.env" "$D/env.before" && ok ".env unchanged: no secrets regenerated, no new settings required" || bad ".env changed"
[ "$(dc -f new.yaml ps -q mongo)" = "$mongo_id_before" ] && ok "the MongoDB container was not recreated" || ok "the MongoDB container was recreated (its data lives in the volume)"
vols_after="$(docker volume ls --filter "label=com.docker.compose.project=$PROJ" --format '{{.Name}}' | sort | tr '\n' ' ')"
[ "$vols_before" = "$vols_after" ] && ok "same volumes, none added or dropped" || bad "volumes changed" "before: $vols_before
after:  $vols_after"
code="$(curl -s -m 30 -o /dev/null -w '%{http_code}' -X POST "$B/api/auth/login" -H 'content-type: application/json' "${H[@]}" -d "{\"sessionToken\":\"$tok\"}")"
[ "$code" = 200 ] && ok "the user created before the upgrade is still signed in (data survived)" || bad "session lost after upgrade: HTTP $code"
published="$(dc -f new.yaml ps caddy --format '{{.Ports}}')"
case "$published" in *"18381->80"*"18382->443"*) ok "ports unchanged (80/443 defaults, as before)" ;; *) bad "ports changed" "$published" ;; esac

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
