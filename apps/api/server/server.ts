import { defineServerEntry } from 'nitro'

/**
 * Options for the Bun server Nitro starts (`.output/server/index.mjs`).
 *
 * This file has no `fetch`, so every request still goes through the routes;
 * Nitro only reads the options below from it.
 */
export default defineServerEntry({
  bun: {
    // Requests taking longer than 10 s were cut off by Bun's default idle
    // timeout while the handler kept running (the save pipeline's internal
    // calls wait up to 120 s). 255 s is Bun's maximum. Nitro 2 read this from
    // NITRO_BUN_IDLE_TIMEOUT; Nitro 3 no longer does.
    idleTimeout: Number(process.env.NITRO_BUN_IDLE_TIMEOUT) || 255,
  },
  // server/plugins/shutdown.ts drains requests and background jobs on SIGTERM
  // and runs the `close` hook itself. srvx's own handler would stop the server
  // straight away and race it.
  gracefulShutdown: false,
})
