# Use the official Bun image as a parent image (much faster than Node + npm).
# Pinned to the 1.4 series to match the bun.lock in this repo; bump deliberately.
FROM oven/bun:1.4-alpine AS base

# Install dependencies
FROM base AS deps
WORKDIR /app

# Copy package files first for better layer caching
COPY package.json bun.lock* ./

# Install build tools and dependencies without caching
# Python and build tools for native dependencies. sharp needs no step of its own: its prebuilt
# binaries are ordinary (optional) dependencies.
RUN apk add --no-cache \
        libc6-compat \
        python3 \
        make \
        g++ && \
    bun install --frozen-lockfile --ignore-scripts

# Build the application
FROM base AS builder
WORKDIR /app

# Copy dependencies from deps stage
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/package.json ./

# Copy config files first (changes less frequently)
COPY tsconfig.json ./
COPY nitro.config.* ./

# Copy templates (changes occasionally)
COPY emailTemplates ./emailTemplates

# Imported by server/utils/mcpToolCatalogue.ts
COPY docs/mcp-tools.json ./docs/mcp-tools.json

# Copy source code last (changes most frequently)
COPY server ./server

# Build with Bun (without Sentry). `nitro build` is a Node-shebang CLI: with a real Node on PATH
# `bun run` hands it to Node, which stays stable under QEMU/Rosetta when building amd64 on an arm64
# machine (Bun itself segfaults there). Node is only in this build stage, not in the image.
RUN apk add --no-cache nodejs
RUN bun run build

# Setup the runtime environment
# Use Bun for runtime since Nitro preset is set to 'bun'
FROM oven/bun:1.4-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# ffmpeg transcodes uploaded audio to AAC and reads its length and waveform
# (server/utils/audioFile.ts). Without it a voice note recorded in Chrome stays
# WebM/Opus, which no Apple client can play.
# tini as PID 1 forwards SIGTERM to Bun and reaps children (ffmpeg), so the
# graceful shutdown in server/plugins/shutdown.ts actually gets the signal.
RUN apk add --no-cache ffmpeg tini

# Create a non-root user in a single layer
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nitro -u 1001

# Copy only necessary files for production
COPY --from=builder --chown=nitro:nodejs /app/.output ./.output
COPY --from=builder --chown=nitro:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nitro:nodejs /app/package.json ./
COPY --from=builder --chown=nitro:nodejs /app/emailTemplates ./emailTemplates

# OCR language data (tesseract). Read from the working directory, so image text extraction
# works without reaching a CDN.
COPY --chown=nitro:nodejs *.traineddata ./

# Use the non-root user
USER nitro

EXPOSE 3000
ENV PORT=3000
ENV HOST=0.0.0.0

# Requests taking longer than 10 s were cut off by Bun's default idle timeout
# while the handler kept running (the save pipeline's internal calls wait up to
# 120 s). 255 s is Bun's maximum.
ENV NITRO_BUN_IDLE_TIMEOUT=255

# /health answers 503 while draining on shutdown.
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=8 \
  CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["bun", ".output/server/index.mjs"]