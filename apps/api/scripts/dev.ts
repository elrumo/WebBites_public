/**
 * `nitro dev`, plus HTTPS.
 *
 * Nitro 3's CLI dropped `--https --ssl-cert --ssl-key`, but its dev server
 * still takes TLS options when started from the builder API. This is the
 * CLI's own dev command (nitro/dist/cli/_chunks/dev.mjs) with them passed on.
 *
 *   bun scripts/dev.ts [--port 3003] [--https] [--cert .cert/cert.pem] [--key .cert/key.pem]
 *
 * PORT and HOST work as with `nitro dev`. The dev worker's runtime comes from
 * NITRO_DEV_RUNNER (`bun-process` in package.json, to match production).
 */
import { resolve } from 'node:path'
import { build, createDevServer, createNitro, prepare } from 'nitro/builder'

const args = process.argv.slice(2)
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? undefined : args[i + 1]
}

const rootDir = resolve(arg('dir') || '.')
const port = Number(arg('port') || process.env.PORT) || 3003
const hostname = arg('host') || process.env.HOST
const https = args.includes('--https')
const tls = https
  ? { cert: resolve(rootDir, arg('cert') || '.cert/cert.pem'), key: resolve(rootDir, arg('key') || '.cert/key.pem') }
  : undefined

type Nitro = Awaited<ReturnType<typeof createNitro>>
let nitro: Nitro | undefined

async function reload() {
  if (nitro) {
    console.info('Restarting dev server...')
    if ('unwatch' in nitro.options._c12) await (nitro.options._c12 as any).unwatch()
    await nitro.close()
  }
  nitro = await createNitro(
    { rootDir, dev: true, _cli: { command: 'dev' } } as any,
    {
      watch: true,
      c12: {
        async onUpdate({ getDiff, newConfig }: any) {
          const diff = getDiff()
          if (!diff.length) return
          const hmr = diff.every((e: any) => /^runtimeConfig\.|routeRules\./.test(e.key))
          await (hmr ? nitro!.updateConfig(newConfig.config || {}) : reload())
        },
      },
    } as any,
  )
  nitro.hooks.hookOnce('restart', reload)
  await createDevServer(nitro).listen({ port, hostname, ...(tls ? { protocol: 'https', tls } : {}) })
  await prepare(nitro)
  await build(nitro)
}

process.on('uncaughtException', (error: any) => {
  if (error?.syscall !== 'watch') throw error
  console.warn('[dev] file watcher error:', error.message)
})

await reload()
