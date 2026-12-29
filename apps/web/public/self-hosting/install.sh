#!/usr/bin/env sh
# WebBites installer for the single-file setup (compose.yaml). It checks the machine, asks how you
# will reach WebBites, writes .env with fresh secrets, downloads compose.yaml and starts it.
#
#   curl -fsSL https://webbites.io/self-hosting/install.sh | sh
#   curl -fsSL https://webbites.io/self-hosting/install.sh | sh -s -- --mode local --yes
#
# It never overwrites an existing .env or compose.yaml, never stops anything that is running, and
# never touches your firewall or your reverse proxy: it only prints what to set there.
#
# Options (each also reads the WB_* variable shown, which suits unattended installs):
#   --dir <folder>          where to install (WB_DIR; default ./webbites)
#   --mode <m>              standalone | proxy | local (WB_MODE)
#                             standalone  Caddy serves your domain and gets its HTTPS certificate
#                             proxy       a reverse proxy you already run does HTTPS, WebBites gets plain http
#                             local       plain http on a local address, a hostname or Tailscale
#   --url <url>             the address people will type, e.g. https://notes.example.com (WB_URL)
#   --http-port <n>         host port for http (WB_HTTP_PORT; default 80, or a free one in proxy/local)
#   --https-port <n|off>    host port for https (WB_HTTPS_PORT; standalone only, default 443)
#   --email <address>       the only address that may become the administrator (WB_EMAIL)
#   --mongo-image <image>   MongoDB image to use instead of mongo:7 (WB_MONGO_IMAGE)
#   --database-uri <uri>    use your own MongoDB, with no bundled one (WB_DATABASE_URI)
#   --version <x.y.z>       pin the WebBites images (WB_VERSION; default latest)
#   --prepare-only          write .env and compose.yaml, check nothing about Docker, start nothing:
#                           for Synology Container Manager (WB_PREPARE_ONLY=1)
#   --no-start              write the files, check Docker, but do not start (WB_NO_START=1)
#   --update-compose        replace compose.yaml in an existing install (the old one is kept as .bak)
#   --force                 carry on past failed checks
#   --yes                   ask nothing, take the defaults (WB_YES=1)
#   --help
set -eu

BASE="${WB_BASE_URL:-https://webbites.io/self-hosting}"
DIR="${WB_DIR:-}"
MODE="${WB_MODE:-}"
URL="${WB_URL:-}"
HTTP_PORT="${WB_HTTP_PORT:-}"
HTTPS_PORT="${WB_HTTPS_PORT:-}"
EMAIL="${WB_EMAIL:-}"
MONGO_IMAGE="${WB_MONGO_IMAGE:-}"
DATABASE_URI="${WB_DATABASE_URI:-}"
VERSION="${WB_VERSION:-}"
PREPARE_ONLY="${WB_PREPARE_ONLY:-}"
NO_START="${WB_NO_START:-}"
ASSUME_YES="${WB_YES:-}"
UPDATE_COMPOSE=""
FORCE=""

usage() { sed -n '2,32p' "$0" | sed 's/^# \{0,1\}//'; }
say() { printf '%s\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="${2:?--dir needs a value}"; shift 2 ;;
    --mode) MODE="${2:?--mode needs a value}"; shift 2 ;;
    --url) URL="${2:?--url needs a value}"; shift 2 ;;
    --domain) URL="https://${2:?--domain needs a value}"; MODE="${MODE:-standalone}"; shift 2 ;;
    --http-port) HTTP_PORT="${2:?--http-port needs a value}"; shift 2 ;;
    --https-port) HTTPS_PORT="${2:?--https-port needs a value}"; shift 2 ;;
    --email) EMAIL="${2:?--email needs a value}"; shift 2 ;;
    --mongo-image) MONGO_IMAGE="${2:?--mongo-image needs a value}"; shift 2 ;;
    --database-uri) DATABASE_URI="${2:?--database-uri needs a value}"; shift 2 ;;
    --version) VERSION="${2:?--version needs a value}"; VERSION="${VERSION#v}"; shift 2 ;;
    --prepare-only) PREPARE_ONLY=1; shift ;;
    --no-start) NO_START=1; shift ;;
    --update-compose) UPDATE_COMPOSE=1; shift ;;
    --force) FORCE=1; shift ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

FAILED=0
ok()   { printf '  ok    %s\n' "$*"; }
warn() { printf '  warn  %s\n' "$*"; }
fail() { printf '  FAIL  %s\n' "$*"; FAILED=1; }

# Prompts read the terminal, so they work when the script itself arrives on a pipe.
interactive() { [ -z "$ASSUME_YES" ] && [ -r /dev/tty ] && [ -w /dev/tty ]; }
ask() { # $1 prompt, $2 default
  if ! interactive; then printf '%s' "$2"; return; fi
  printf '%s [%s]: ' "$1" "$2" >/dev/tty
  read -r reply </dev/tty || reply=""
  printf '%s' "${reply:-$2}"
}

single_line() { case "$2" in *[[:cntrl:]]*) die "$1 must be a single line without control characters." ;; esac; }
rand_hex() { if command -v openssl >/dev/null 2>&1; then openssl rand -hex "$1"; else head -c "$1" /dev/urandom | od -An -vtx1 | tr -d ' \n'; fi; }

# Digits only, with an optional leading "address:" (127.0.0.1:8180). Echoes the port number.
port_of() { printf '%s' "${1##*:}"; }
valid_port_value() {
  case "$1" in *[!0-9.:]*|'') return 1 ;; esac
  p="$(port_of "$1")"; case "$p" in ''|*[!0-9]*) return 1 ;; esac
  [ "$p" -ge 0 ] && [ "$p" -le 65535 ]
}

[ -n "$DIR" ] || DIR="./webbites"
case "$VERSION" in *[!0-9A-Za-z._-]*) die "--version may only contain letters, digits, '.', '_' and '-'." ;; esac
case "$MODE" in ''|standalone|proxy|local) ;; *) die "--mode must be standalone, proxy or local." ;; esac
[ -z "$MONGO_IMAGE" ] || case "$MONGO_IMAGE" in *[!0-9A-Za-z._/:@-]*) die "--mongo-image doesn't look like an image name." ;; esac
[ -z "$DATABASE_URI" ] || case "$DATABASE_URI" in mongodb://*|mongodb+srv://*) ;; *) die "--database-uri must start with mongodb:// or mongodb+srv://" ;; esac
[ -z "$DATABASE_URI" ] || single_line "The database URI" "$DATABASE_URI"
[ -z "$EMAIL" ] || single_line "The email address" "$EMAIL"
[ -z "$MONGO_IMAGE" ] || [ -z "$DATABASE_URI" ] || die "--mongo-image and --database-uri exclude each other: an external database has no bundled image."

# ---- checks -----------------------------------------------------------------------------------
OS="${WB_OS:-$(uname -s 2>/dev/null || echo unknown)}"
ARCH="${WB_ARCH:-$(uname -m 2>/dev/null || echo unknown)}"

cpu_flags() {
  if [ "$OS" = "Darwin" ] && [ -z "${WB_CPUINFO:-}" ]; then
    sysctl -n machdep.cpu.features machdep.cpu.leaf7_features 2>/dev/null | tr '[:upper:]' '[:lower:]' | tr '. ' '__' | tr '_' ' '
  else
    sed -n 's/^[Ff]lags[[:space:]]*:\(.*\)/\1/p; s/^[Ff]eatures[[:space:]]*:\(.*\)/\1/p' "${WB_CPUINFO:-/proc/cpuinfo}" 2>/dev/null | head -n 1
  fi
}
has_flag() { case " $FLAGS " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

check_cpu() {
  FLAGS="$(cpu_flags)"
  case "$ARCH" in
    x86_64|amd64)
      if [ -z "$FLAGS" ]; then warn "Could not read the CPU's instruction sets, so AVX support is unknown."; return; fi
      if has_flag sse4_2 || has_flag sse4.2; then ok "x86-64 CPU with SSE4.2 (needed by Node and the image libraries)"
      else fail "This x86-64 CPU has no SSE4.2, which Node.js and the image libraries need."; fi
      if has_flag avx; then ok "AVX available (MongoDB 5 and newer need it)"
      else
        if [ -n "$DATABASE_URI" ]; then ok "No AVX, but you use your own MongoDB, so the bundled one is not started"
        elif [ -n "$MONGO_IMAGE" ]; then warn "No AVX: make sure $MONGO_IMAGE runs without it (MongoDB 5+ official images do not)"
        else
          fail "This CPU has no AVX, so the bundled MongoDB ($(mongo_default)) will crash with 'illegal instruction'."
          say "          Use a MongoDB on another machine:   --database-uri mongodb://user:password@host:27017/parse"
          say "          or choose your own image:           --mongo-image <image>   (see the guide's Hardware section;"
          say "          MongoDB 4.4 runs here but is end-of-life, so it is not the default and not recommended)."
        fi
      fi
      ;;
    aarch64|arm64)
      if [ "$OS" = "Linux" ] && [ -n "$FLAGS" ] && ! has_flag asimdhp && ! has_flag fphp; then
        warn "This Arm CPU looks older than ARMv8.2 (Raspberry Pi 4 and earlier). MongoDB 5+ may not start on it."
      else ok "Arm 64-bit CPU"; fi ;;
    *) warn "CPU architecture $ARCH: the WebBites images are built for x86-64 and Arm 64-bit only." ;;
  esac
}
mongo_default() { printf 'mongo:7'; }

check_ram() {
  kb=""
  if [ "$OS" = "Darwin" ] && [ -z "${WB_MEMINFO:-}" ]; then kb=$(( $(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1024 ))
  else kb="$(sed -n 's/^MemTotal:[[:space:]]*\([0-9]*\) kB.*/\1/p' "${WB_MEMINFO:-/proc/meminfo}" 2>/dev/null | head -n 1)"; fi
  [ -n "$kb" ] || { warn "Could not read the amount of RAM."; return; }
  mb=$(( kb / 1024 ))
  if [ "$mb" -lt 1500 ]; then fail "${mb} MB of RAM: WebBites needs at least 2 GB (3 GB with the screenshot service)."
  elif [ "$mb" -lt 3000 ]; then warn "${mb} MB of RAM: enough without the screenshot service, tight with it (about 1 GB more)."
  else ok "${mb} MB of RAM"; fi
}

check_disk() {
  target="$DIR"; while [ ! -d "$target" ] && [ "$target" != "." ] && [ "$target" != "/" ]; do target="$(dirname "$target")"; done
  kb="$(df -Pk "$target" 2>/dev/null | awk 'NR==2 {print $4}')"
  [ -n "$kb" ] || { warn "Could not read the free disk space."; return; }
  mb=$(( kb / 1024 ))
  if [ "$mb" -lt 4000 ]; then fail "${mb} MB free in $target: the images alone need about 3 GB."
  elif [ "$mb" -lt 10000 ]; then warn "${mb} MB free in $target: enough to install, little room for your data."
  else ok "$((mb / 1024)) GB free in $target"; fi
}

compose_at_least() { # $1 "2.3.4" -> succeeds when it is at least 2.3
  v="${1#v}"; major="${v%%.*}"; rest="${v#*.}"; minor="${rest%%.*}"
  case "$major$minor" in ''|*[!0-9]*) return 1 ;; esac
  [ "$major" -gt 2 ] || { [ "$major" -eq 2 ] && [ "$minor" -ge 3 ]; }
}
check_docker() {
  if ! command -v docker >/dev/null 2>&1; then fail "Docker is not installed (https://docs.docker.com/engine/install/)."; return; fi
  if ! docker info >/dev/null 2>&1; then fail "Docker is installed but not answering. Is the daemon running, and may you use it (sudo)?"; return; fi
  cv="$(docker compose version --short 2>/dev/null || true)"
  if [ -z "$cv" ]; then fail "'docker compose' is missing. Install Docker Compose v2 (Synology: update Container Manager)."
  elif compose_at_least "$cv"; then ok "Docker Compose $cv (2.3 or newer needed)"
  else fail "Docker Compose $cv is older than 2.3."; fi
}

port_in_use() { # $1 port
  p="$1"
  if command -v ss >/dev/null 2>&1; then ss -ltnH 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$p\$" && return 0 || return 1; fi
  if command -v lsof >/dev/null 2>&1; then lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1 && return 0 || return 1; fi
  if command -v netstat >/dev/null 2>&1; then netstat -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$p\$" && return 0 || return 1; fi
  if command -v nc >/dev/null 2>&1; then nc -z 127.0.0.1 "$p" >/dev/null 2>&1 && return 0 || return 1; fi
  return 1
}
free_port_from() { # first free port from $1 upwards, tried a few times
  p="$1"; n=0
  while [ "$n" -lt 40 ]; do port_in_use "$p" || { printf '%s' "$p"; return; }; p=$((p + 1)); n=$((n + 1)); done
  printf '%s' "$1"
}
check_port() { # $1 label, $2 value (maybe addr:port)
  p="$(port_of "$2")"; [ "$p" = "0" ] && return
  if port_in_use "$p"; then
    fail "Port $p ($1) is already in use on this machine."
    say "          A free one: $(free_port_from 8180). Pass it with --http-port, or stop whatever uses $p."
  else ok "Port $p ($1) is free"; fi
}

check_networks() {
  a="wbprobe-a-$$"; b="wbprobe-b-$$"
  if out="$(docker network create "$a" 2>&1)" && out2="$(docker network create "$b" 2>&1)"; then
    ok "Docker can allocate the two networks WebBites needs"
  else
    fail "Docker has no address range left for new networks ($(printf '%s' "${out2:-$out}" | head -n 1))."
    say "          Free some with 'docker network prune', or give Docker smaller ranges: see Troubleshooting in the guide."
  fi
  docker network rm "$a" "$b" >/dev/null 2>&1 || true
}

# ---- decide how it is reached -----------------------------------------------------------------
existing=""; [ -f "$DIR/.env" ] && existing=1

lan_address() {
  if command -v tailscale >/dev/null 2>&1; then t="$(tailscale ip -4 2>/dev/null | head -n 1)"; [ -z "$t" ] || { printf '%s' "$t"; return; }; fi
  a="$(hostname -I 2>/dev/null | awk '{print $1}')"
  [ -n "$a" ] || a="$(ip route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n 1)"
  [ -n "$a" ] || a="$(ipconfig getifaddr en0 2>/dev/null || true)"
  printf '%s' "${a:-localhost}"
}

if [ -z "$existing" ]; then
  if [ -z "$MODE" ]; then
    if [ -n "$URL" ]; then case "$URL" in https://*) MODE="standalone" ;; *) MODE="local" ;; esac
    elif interactive; then
      say "How will you reach WebBites?" >/dev/tty
      say "  1) standalone  - my own domain; WebBites gets its HTTPS certificate (needs ports 80 and 443)" >/dev/tty
      say "  2) proxy       - behind a reverse proxy I already run (Synology, Nginx Proxy Manager, Traefik...)" >/dev/tty
      say "  3) local       - on my network by IP, hostname or Tailscale, over plain http" >/dev/tty
      case "$(ask 'Choose' 1)" in 2|proxy) MODE=proxy ;; 3|local) MODE=local ;; *) MODE=standalone ;; esac
    else MODE="local"; fi
  fi

  case "$MODE" in
    standalone)
      [ -n "$URL" ] || URL="$(ask 'Your domain, with https://' 'https://notes.example.com')"
      case "$URL" in https://*) ;; *) die "Standalone needs an https:// address (Caddy gets the certificate). For plain http use --mode local." ;; esac
      [ -n "$HTTP_PORT" ] || HTTP_PORT=80
      [ -n "$HTTPS_PORT" ] || HTTPS_PORT=443
      [ "$HTTPS_PORT" != "off" ] || die "Standalone needs the https port: Caddy cannot get a certificate without it. Use --mode proxy."
      ;;
    proxy)
      [ -n "$URL" ] || URL="$(ask 'The public address your proxy serves, with https://' 'https://notes.example.com')"
      [ -n "$HTTP_PORT" ] || HTTP_PORT="$(ask 'Host port your proxy will forward to' "$(free_port_from 8180)")"
      HTTPS_PORT="127.0.0.1:0"
      ;;
    local)
      if [ -z "$URL" ]; then
        h="$(ask 'Address people will use (IP, hostname or Tailscale name)' "$(lan_address)")"
        [ -n "$HTTP_PORT" ] || HTTP_PORT="$(ask 'Port' "$(free_port_from 8180)")"
        if [ "$HTTP_PORT" = "80" ]; then URL="http://$h"; else URL="http://$h:$(port_of "$HTTP_PORT")"; fi
      else
        [ -n "$HTTP_PORT" ] || { case "$URL" in http://*:[0-9]*) HTTP_PORT="${URL##*:}"; HTTP_PORT="${HTTP_PORT%%/*}" ;; *) HTTP_PORT=80 ;; esac; }
      fi
      HTTPS_PORT="127.0.0.1:0"
      ;;
  esac
  URL="${URL%/}"
  case "$URL" in http://*|https://*) ;; *) die "The address must start with http:// or https://" ;; esac
  single_line "The address" "$URL"
  valid_port_value "$HTTP_PORT" || die "--http-port must be a port number (8180) or address:port (127.0.0.1:8180)."
  [ "$HTTPS_PORT" = "off" ] && HTTPS_PORT="127.0.0.1:0"
  valid_port_value "$HTTPS_PORT" || die "--https-port must be a port number, address:port, or off."
fi

# ---- run the checks before anything is downloaded ----------------------------------------------
say "Checking this machine..."
check_cpu
check_ram
check_disk
if [ -z "$PREPARE_ONLY" ]; then
  check_docker
  if [ -z "$existing" ] && command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    check_networks
  fi
  if [ -z "$existing" ]; then
    check_port "http" "$HTTP_PORT"
    [ "$MODE" != "standalone" ] || check_port "https" "$HTTPS_PORT"
  fi
else
  say "  --prepare-only: Docker, ports and networks are not checked here."
fi

if [ "$FAILED" != 0 ] && [ -z "$FORCE" ]; then
  say ""
  die "Some checks failed, so nothing was written. Fix them, or carry on anyway with --force."
fi

# ---- write the files --------------------------------------------------------------------------
mkdir -p "$DIR"
if [ -n "$existing" ]; then
  say ""
  say "Found an existing install in $DIR: .env, your secrets and your data are left alone."
else
  # The secrets below must never exist in a world-readable file, not even briefly:
  # create .env private from the first write, not only once chmod runs at the end.
  _old_umask=$(umask); umask 077
  cat > "$DIR/.env.tmp" <<EOF
# Written by install.sh ($MODE). Keep this file private and back it up: upgrading never changes it.
PUBLIC_URL=$URL
HTTP_PORT=$HTTP_PORT
HTTPS_PORT=$HTTPS_PORT
INITIAL_ADMIN_EMAIL=$EMAIL
EOF
  [ "$MODE" != "proxy" ] || printf 'BEHIND_PROXY=true\n' >> "$DIR/.env.tmp"
  [ -z "$VERSION" ] || printf 'WEBBITES_VERSION=%s\n' "$VERSION" >> "$DIR/.env.tmp"
  [ -z "$MONGO_IMAGE" ] || printf 'MONGO_IMAGE=%s\n' "$MONGO_IMAGE" >> "$DIR/.env.tmp"
  if [ -n "$DATABASE_URI" ]; then printf 'DATABASE_URI=%s\n' "$DATABASE_URI" >> "$DIR/.env.tmp"
  else printf 'MONGO_PASSWORD=%s\n' "$(rand_hex 24)" >> "$DIR/.env.tmp"; fi
  cat >> "$DIR/.env.tmp" <<EOF
PARSE_APP_ID=$(rand_hex 8)
PARSE_JS_KEY=$(rand_hex 24)
PARSE_MASTER_KEY=$(rand_hex 32)
CUSTOM_API_KEY=$(rand_hex 32)
AUDIO_TOKEN_SECRET=$(rand_hex 32)
SHARE_LINK_SECRET=$(rand_hex 32)
BACKUP_ENCRYPTION_KEY=$(rand_hex 32)
SETTINGS_ENCRYPTION_KEY=$(rand_hex 32)
MEILI_MASTER_KEY=$(rand_hex 24)
SCREENSHOT_API_KEY=$(rand_hex 24)
EOF
  chmod 600 "$DIR/.env.tmp"
  mv "$DIR/.env.tmp" "$DIR/.env"
  umask "$_old_umask"
  say ""
  say "Wrote $DIR/.env"
fi

# An existing install keeps its compose.yaml unless asked; a fresh one downloads it.
want_compose="compose.yaml"
# An existing install that uses its own database keeps getting the file without the bundled one.
[ -z "$existing" ] || [ -n "$DATABASE_URI" ] || ! grep -q '^DATABASE_URI=.' "$DIR/.env" || DATABASE_URI="from-env"
[ -z "$DATABASE_URI" ] || want_compose="compose.external-db.yaml"
if [ -n "$existing" ] && [ -z "$UPDATE_COMPOSE" ]; then
  say "compose.yaml kept. To fetch the latest: run this again with --update-compose."
else
  [ ! -f "$DIR/compose.yaml" ] || cp "$DIR/compose.yaml" "$DIR/compose.yaml.bak"
  if [ -n "${WB_COMPOSE_DIR:-}" ]; then cp "$WB_COMPOSE_DIR/$want_compose" "$DIR/compose.yaml.tmp"
  else curl -fsSL "$BASE/$want_compose" -o "$DIR/compose.yaml.tmp" || die "Could not download $BASE/$want_compose"; fi
  mv "$DIR/compose.yaml.tmp" "$DIR/compose.yaml"
  say "Wrote $DIR/compose.yaml"
fi

# ---- start, or hand over ------------------------------------------------------------------------
if [ -n "$PREPARE_ONLY" ]; then
  cat <<EOF

Prepared in $DIR. Nothing was started. In Synology Container Manager:
  Project > Create > Name: webbites > Path: $DIR > Use existing docker-compose.yml
  (Container Manager reads compose.yaml and .env from that folder), then Build.
EOF
  exit 0
fi
if [ -n "$NO_START" ]; then
  say "Not started (--no-start). Start it with:  cd $DIR && docker compose up -d"
  exit 0
fi

cd "$DIR"
say "Downloading images (a few minutes the first time)..."
docker compose pull
docker compose up -d
say ""
say "WebBites is starting. Open: $(sed -n 's/^PUBLIC_URL=//p' .env)"
say "Create your account straight away: the first one becomes the administrator."
if [ "$(sed -n 's/^BEHIND_PROXY=//p' .env)" = "true" ]; then
  say ""
  say "Your reverse proxy: forward $(sed -n 's/^PUBLIC_URL=//p' .env) to http://<this machine>:$(port_of "$(sed -n 's/^HTTP_PORT=//p' .env)"),"
  say "keep the Host header, allow WebSockets and big uploads (600 MB), and send X-Forwarded-For and X-Forwarded-Proto."
fi
