#!/usr/bin/env bash
# Tests apps/web/public/self-hosting/install.sh against a fake machine: a stub `docker`, `ss` and
# `df` on PATH and fake /proc files, so it needs no Docker and runs anywhere (CI included).
#
#   scripts/selfhost-tests/installer.test.sh
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SH="$ROOT/apps/web/public/self-hosting"
INSTALL="$SH/install.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); printf '  pass  %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL  %s\n' "$1"; [ -z "${2:-}" ] || printf '%s\n' "$2" | sed 's/^/          /'; }
expect_has()  { case "$3" in *"$2"*) ok "$1" ;; *) bad "$1: missing '$2'" "$3" ;; esac; }
expect_lacks(){ case "$3" in *"$2"*) bad "$1: unexpected '$2'" "$3" ;; *) ok "$1" ;; esac; }

# ---- the fake machine ------------------------------------------------------------------------
BIN="$T/bin"; mkdir -p "$BIN"
cat > "$BIN/docker" <<'EOF'
#!/bin/sh
echo "docker $*" >> "$STUB_LOG"
case "$1 $2" in
  "info "*) exit 0 ;;
  "compose version") echo "${STUB_COMPOSE:-2.29.1}"; exit 0 ;;
  "network create")
    if [ -n "${STUB_NET_FULL:-}" ]; then echo "Error response from daemon: all predefined address pools have been fully subnetted" >&2; exit 1; fi
    exit 0 ;;
  "network rm") exit 0 ;;
  "compose pull"|"compose up") exit 0 ;;
esac
exit 0
EOF
cat > "$BIN/ss" <<'EOF'
#!/bin/sh
for p in ${STUB_PORTS:-}; do printf 'LISTEN 0 4096 0.0.0.0:%s 0.0.0.0:*\n' "$p"; done
EOF
cat > "$BIN/df" <<'EOF'
#!/bin/sh
printf 'Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/x 1 1 %s 1%% /\n' "${STUB_DF_KB:-50000000}"
EOF
chmod +x "$BIN"/*
printf 'processor\t: 0\nflags\t\t: fpu sse sse2 ssse3 sse4_1 sse4_2 avx avx2 aes\n' > "$T/cpu-avx"
printf 'processor\t: 0\nflags\t\t: fpu sse sse2 ssse3 sse4_1 sse4_2 aes\n' > "$T/cpu-noavx"
printf 'processor\t: 0\nflags\t\t: fpu sse sse2 ssse3\n' > "$T/cpu-old"
printf 'MemTotal:        8000000 kB\n' > "$T/mem-8g"
printf 'MemTotal:        1000000 kB\n' > "$T/mem-1g"

# run <name> [env...] -- args  -> sets OUT and RC; each run gets a fresh install dir $D
run() {
  D="$T/inst-$1"; rm -rf "$D"; shift
  local envs=()
  while [ "$1" != "--" ]; do envs+=("$1"); shift; done; shift
  : > "$T/log"
  OUT="$(env -i PATH="$BIN:/usr/bin:/bin" HOME="$T" STUB_LOG="$T/log" WB_OS=Linux WB_ARCH=x86_64 WB_CPUINFO="$T/cpu-avx" WB_MEMINFO="$T/mem-8g" \
        WB_COMPOSE_DIR="$SH" ${envs[@]+"${envs[@]}"} sh "$INSTALL" --dir "$D" --yes "$@" 2>&1)"
  RC=$?
}
env_of() { sed -n "s/^$1=//p" "$D/.env"; }

echo "== standalone HTTPS"
run standalone -- --mode standalone --url https://notes.example.com --email me@example.com
[ $RC = 0 ] && ok "installs" || bad "installs (rc=$RC)" "$OUT"
[ "$(env_of PUBLIC_URL)" = "https://notes.example.com" ] && ok "PUBLIC_URL" || bad "PUBLIC_URL"
[ "$(env_of HTTP_PORT)/$(env_of HTTPS_PORT)" = "80/443" ] && ok "ports 80 and 443" || bad "ports"
expect_lacks "no proxy flag" BEHIND_PROXY "$(cat "$D/.env")"
[ "$(ls -l "$D/.env" | cut -c1-10)" = "-rw-------" ] && ok ".env is private (600)" || bad ".env mode"
[ "$(cut -d= -f2- "$D/.env" | sort | uniq -d | wc -l | tr -d ' ')" = "0" ] && ok "secrets are all different" || bad "duplicate secrets"
grep -q "^docker compose up" "$T/log" && ok "starts the stack" || bad "did not start" "$(cat "$T/log")"
expect_lacks "never stops, removes or kills anything" "docker stop" "$(cat "$T/log")"
expect_lacks "never removes containers" "docker rm" "$(cat "$T/log")"

echo "== standalone refuses http and a missing https port"
run std-http -- --mode standalone --url http://notes.example.com
[ $RC != 0 ] && ok "http address refused" || bad "http address accepted"
run std-off -- --mode standalone --url https://notes.example.com --https-port off
[ $RC != 0 ] && ok "https off refused (no certificate without it)" || bad "https off accepted"

echo "== local network, non-standard port"
run local -- --mode local --url http://192.168.1.130:8180
[ $RC = 0 ] && ok "installs" || bad "installs (rc=$RC)" "$OUT"
[ "$(env_of HTTP_PORT)" = "8180" ] && ok "HTTP_PORT taken from the address" || bad "HTTP_PORT=$(env_of HTTP_PORT)"
[ "$(env_of HTTPS_PORT)" = "127.0.0.1:0" ] && ok "HTTPS not published" || bad "HTTPS_PORT=$(env_of HTTPS_PORT)"
expect_lacks "no proxy flag" BEHIND_PROXY "$(cat "$D/.env")"

echo "== behind a reverse proxy (unattended, from variables)"
run proxy WB_MODE=proxy WB_URL=https://notes.example.com WB_YES=1 -- --no-start
[ $RC = 0 ] && ok "installs from WB_* variables" || bad "rc=$RC" "$OUT"
[ "$(env_of BEHIND_PROXY)" = "true" ] && ok "BEHIND_PROXY=true" || bad "BEHIND_PROXY"
[ "$(env_of HTTPS_PORT)" = "127.0.0.1:0" ] && ok "HTTPS not published" || bad "HTTPS_PORT"
[ "$(env_of HTTP_PORT)" = "8180" ] && ok "a free port was chosen (8180)" || bad "HTTP_PORT=$(env_of HTTP_PORT)"
grep -q "compose up" "$T/log" && bad "--no-start still started" || ok "--no-start leaves it stopped"

echo "== occupied ports"
run busy STUB_PORTS="80 443" -- --mode standalone --url https://notes.example.com
[ $RC != 0 ] && ok "standalone refuses when 80/443 are taken" || bad "went ahead with 80/443 taken"
expect_has "names the port" "Port 80" "$OUT"
expect_has "suggests a free one" "A free one: 8180" "$OUT"
[ ! -f "$D/.env" ] && ok "wrote nothing" || bad ".env written despite failure"
run busy2 STUB_PORTS="8180 8181" -- --mode proxy --url https://notes.example.com
[ "$(env_of HTTP_PORT)" = "8182" ] && ok "proxy mode skips taken ports (8182)" || bad "HTTP_PORT=$(env_of HTTP_PORT)" "$OUT"
run busy3 STUB_PORTS="80 443" -- --mode local --url http://192.168.1.130:8181
[ $RC = 0 ] && ok "local mode on 8181 does not care that 80/443 are taken" || bad "rc=$RC" "$OUT"
run busy4 STUB_PORTS="80 443" -- --mode standalone --url https://notes.example.com --force
[ $RC = 0 ] && ok "--force carries on" || bad "--force rc=$RC"

echo "== CPU without AVX"
run noavx WB_CPUINFO="$T/cpu-noavx" -- --mode local --url http://192.168.1.130:8180
[ $RC != 0 ] && ok "refused with the bundled MongoDB 7" || bad "accepted no-AVX with mongo:7"
expect_has "explains" "no AVX" "$OUT"
expect_has "offers the external database" "--database-uri" "$OUT"
[ ! -f "$D/.env" ] && ok "wrote nothing" || bad ".env written"
run noavx-ext WB_CPUINFO="$T/cpu-noavx" -- --mode local --url http://192.168.1.130:8180 --database-uri 'mongodb://u:p@db.lan:27017/parse'
[ $RC = 0 ] && ok "fine with an external database" || bad "rc=$RC" "$OUT"
[ "$(env_of DATABASE_URI)" = "mongodb://u:p@db.lan:27017/parse" ] && ok "DATABASE_URI written" || bad "DATABASE_URI"
expect_lacks "no bundled-database password" MONGO_PASSWORD "$(cat "$D/.env")"
grep -q "BEGIN local-db\|^  mongo:" "$D/compose.yaml" && bad "external install got the bundled mongo" || ok "compose.yaml is the external-db variant"
run noavx-img WB_CPUINFO="$T/cpu-noavx" -- --mode local --url http://192.168.1.130:8180 --mongo-image mongo:4.4
[ $RC = 0 ] && ok "allowed with an explicit image" || bad "rc=$RC" "$OUT"
expect_has "warns that it is on you" "make sure mongo:4.4 runs" "$OUT"
[ "$(env_of MONGO_IMAGE)" = "mongo:4.4" ] && ok "MONGO_IMAGE written" || bad "MONGO_IMAGE"
run oldcpu WB_CPUINFO="$T/cpu-old" -- --mode local --url http://192.168.1.130:8180 --database-uri 'mongodb://db/x'
[ $RC != 0 ] && ok "refuses a CPU without SSE4.2" || bad "accepted a CPU without SSE4.2"
run both -- --mongo-image mongo:4.4 --database-uri 'mongodb://db/x'
[ $RC != 0 ] && ok "image and external database exclude each other" || bad "both accepted"

echo "== Docker network pool exhausted"
run pool STUB_NET_FULL=1 -- --mode local --url http://192.168.1.130:8180
[ $RC != 0 ] && ok "refused" || bad "went ahead with no address pool"
expect_has "says so" "no address range left" "$OUT"
expect_lacks "created nothing" "docker compose up" "$(cat "$T/log")"

echo "== Docker Compose versions"
run oldc STUB_COMPOSE=2.2.3 -- --mode local --url http://192.168.1.130:8180
[ $RC != 0 ] && ok "2.2.3 refused" || bad "2.2.3 accepted"
run minc STUB_COMPOSE=2.3.0 -- --mode local --url http://192.168.1.130:8180
[ $RC = 0 ] && ok "2.3.0 accepted" || bad "2.3.0 rc=$RC" "$OUT"
run synology STUB_COMPOSE=v2.9.0 -- --mode local --url http://192.168.1.130:8180
[ $RC = 0 ] && ok "2.9.0 (Synology) accepted" || bad "2.9.0 rc=$RC" "$OUT"

echo "== RAM and disk"
run ram WB_MEMINFO="$T/mem-1g" -- --mode local --url http://192.168.1.130:8180
[ $RC != 0 ] && ok "1 GB of RAM refused" || bad "1 GB accepted"
run disk STUB_DF_KB=2000000 -- --mode local --url http://192.168.1.130:8180
[ $RC != 0 ] && ok "2 GB of disk refused" || bad "2 GB disk accepted"

echo "== preparation only (Synology Container Manager)"
D="$T/inst-prep"; rm -rf "$D"
OUT="$(env -i PATH="/usr/bin:/bin" HOME="$T" WB_OS=Linux WB_ARCH=x86_64 WB_CPUINFO="$T/cpu-avx" WB_MEMINFO="$T/mem-8g" WB_COMPOSE_DIR="$SH" \
      sh "$INSTALL" --dir "$D" --yes --prepare-only --mode local --url http://192.168.1.130:8180 2>&1)"; RC=$?
[ $RC = 0 ] && ok "works without Docker on PATH" || bad "rc=$RC" "$OUT"
[ -f "$D/.env" ] && [ -f "$D/compose.yaml" ] && ok "writes .env and compose.yaml" || bad "files missing"
expect_has "tells the Synology steps" "Container Manager" "$OUT"

echo "== existing installs are preserved"
run exist -- --mode local --url http://192.168.1.130:8180 --no-start
cp "$D/.env" "$T/env.before"; echo "# mine" >> "$D/compose.yaml"; cp "$D/compose.yaml" "$T/compose.before"
OUT="$(env -i PATH="$BIN:/usr/bin:/bin" HOME="$T" STUB_LOG="$T/log" WB_OS=Linux WB_ARCH=x86_64 WB_CPUINFO="$T/cpu-avx" WB_MEMINFO="$T/mem-8g" WB_COMPOSE_DIR="$SH" \
      sh "$INSTALL" --dir "$D" --yes --no-start --mode standalone --url https://other.example.com 2>&1)"
cmp -s "$D/.env" "$T/env.before" && ok ".env untouched (secrets kept)" || bad ".env changed"
cmp -s "$D/compose.yaml" "$T/compose.before" && ok "compose.yaml untouched" || bad "compose.yaml changed"
expect_has "says so" "existing install" "$OUT"
OUT="$(env -i PATH="$BIN:/usr/bin:/bin" HOME="$T" STUB_LOG="$T/log" WB_OS=Linux WB_ARCH=x86_64 WB_CPUINFO="$T/cpu-avx" WB_MEMINFO="$T/mem-8g" WB_COMPOSE_DIR="$SH" \
      sh "$INSTALL" --dir "$D" --yes --no-start --update-compose 2>&1)"
cmp -s "$D/compose.yaml.bak" "$T/compose.before" && ok "--update-compose keeps the old file as .bak" || bad "no .bak"
cmp -s "$D/compose.yaml" "$SH/compose.yaml" && ok "--update-compose fetched the current file" || bad "not updated"
cmp -s "$D/.env" "$T/env.before" && ok ".env still untouched" || bad ".env changed by update"

echo "== an existing install with its own database keeps the external-db compose file"
run extdb -- --mode local --url http://192.168.1.130:8180 --database-uri 'mongodb://u:p@db.lan:27017/parse' --no-start
OUT="$(env -i PATH="$BIN:/usr/bin:/bin" HOME="$T" STUB_LOG="$T/log" WB_OS=Linux WB_ARCH=x86_64 WB_CPUINFO="$T/cpu-avx" WB_MEMINFO="$T/mem-8g" WB_COMPOSE_DIR="$SH" \
      sh "$INSTALL" --dir "$D" --yes --no-start --update-compose 2>&1)"
if grep -q '^  mongo:' "$D/compose.yaml"; then bad "--update-compose put the bundled mongo back for an external-database install"; else ok "--update-compose keeps the external-db variant (read from .env)"; fi

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
