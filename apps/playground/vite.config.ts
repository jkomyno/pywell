import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, defineConfig, type Plugin } from 'vite'
import { servePython } from '../../scripts/dev-runtime.js'
import type { OfflineOptions } from 'pywell/service-worker'

/** Compile the service worker with a list of the files that this build emitted. */
function offline(): Plugin {
  return {
    name: 'offline',
    apply: 'build',
    async writeBundle({ dir }, bundle) {
      if (!dir) throw new Error('The service worker needs an output directory')
      const names = Object.keys(bundle).sort()
      const contents = await Promise.all(names.map((name) => readFile(join(dir, name))))
      // Only the default Latin fonts are needed up front. Cache other subsets as the browser requests them.
      const markup = contents.filter((_, i) => /\.(html|css)$/.test(names[i])).join('\n')
      const shell: Record<string, string> = {}
      const assets: Record<string, string> = {}
      for (const [i, name] of names.entries()) {
        const integrity = 'sha256-' + createHash('sha256').update(contents[i]).digest('base64')
        if (name === 'index.html') shell['./'] = integrity
        else if (markup.includes(basename(name)) && (!name.endsWith('.woff2') || /-latin-(wght|wdth)-/.test(name)))
          shell[name] = integrity
        else assets[name] = integrity
      }
      const version = createHash('sha256').update(JSON.stringify({ shell, assets })).digest('hex').slice(0, 16)
      const options: OfflineOptions = { version, shell, assets }
      await build({
        configFile: false,
        logLevel: 'warn',
        define: { __OFFLINE__: JSON.stringify(options) },
        build: {
          outDir: dir,
          emptyOutDir: false,
          copyPublicDir: false,
          lib: {
            entry: fileURLToPath(new URL('src/sw.ts', import.meta.url)),
            formats: ['es'],
            fileName: () => 'sw.js',
          },
        },
      })
    },
  }
}

export default defineConfig({
  plugins: [offline(), { name: 'local-python', configureServer: servePython }],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['pywell', 'ty_wasm'] },
})
