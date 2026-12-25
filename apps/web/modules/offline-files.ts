import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineNuxtModule } from 'nuxt/kit'

/**
 * Writes `/offline-files.json` next to the built app: the scripts and styles
 * `public/sw.js` keeps for opening it offline, and the icons they mention.
 *
 * The icons are part of it because the app asks the server for each one as it is
 * drawn. Read from the build and not from the source, so Nuxt UI's own are there
 * too, and those of a project that extends this one.
 */
export default defineNuxtModule({
  meta: { name: 'offline-files' },
  setup(_options, nuxt) {
    if (nuxt.options.dev) return
    nuxt.hook('nitro:build:public-assets', async (nitro) => {
      const publicDir = nitro.options.output.publicDir
      const names = (await readdir(join(publicDir, '_nuxt'))).filter((name) => /\.(js|css)$/.test(name)).sort()
      const scripts = await Promise.all(names.filter((name) => name.endsWith('.js')).map((name) => readFile(join(publicDir, '_nuxt', name), 'utf8')))
      const files = names.map((name) => `/_nuxt/${name}`)
      const icons = await iconsIn(scripts.join('\n'), nuxt.options.rootDir)
      const version = createHash('sha256').update(JSON.stringify([files, icons])).digest('hex').slice(0, 16)
      await writeFile(join(publicDir, 'offline-files.json'), JSON.stringify({ version, files, icons }))
    })
  },
})

async function iconsIn(code: string, rootDir: string) {
  const require = createRequire(join(rootDir, 'package.json'))
  const installed = await readdir(join(rootDir, 'node_modules/@iconify-json')).catch(() => [])
  const sets: Record<string, unknown> = {}
  for (const collection of installed) {
    const all = JSON.parse(await readFile(require.resolve(`@iconify-json/${collection}/icons.json`), 'utf8'))
    const mentioned = new Set(Array.from(code.matchAll(new RegExp(`(?:i-|\\b)${collection}[-:]([a-z0-9]+(?:-[a-z0-9]+)*)`, 'g')), ([, name]) => name!))
    const icons: Record<string, unknown> = {}
    for (const name of mentioned) {
      const { parent, ...alias } = all.aliases?.[name] ?? {}
      const icon = all.icons[name] ?? (parent && { ...all.icons[parent], ...alias })
      if (icon) icons[name] = icon
    }
    sets[collection] = { prefix: all.prefix, width: all.width, height: all.height, icons }
  }
  return sets
}
