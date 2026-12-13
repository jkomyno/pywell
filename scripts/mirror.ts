// Copy the installed Pyodide runtime and a few pinned packages into one directory that any static host can serve.
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { closure, distributionURL, get, runtimeFiles, withTorch } from '../packages/pywell/src/distribution.js'

export interface MirrorOptions {
  /** Parent of the content-hashed directory. */
  output: string
  /** Names from the package index. Their dependencies are included. */
  packages?: readonly string[]
  /** A directory to read package files from before downloading them. It is never changed. */
  cache?: string
  /** The installed `pyodide` package. */
  runtime?: string
}

const installed = fileURLToPath(new URL('../packages/pywell/node_modules/pyodide', import.meta.url))
const indexFile = 'pyodide-lock.json'
const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')

async function readCached(path: string): Promise<Uint8Array | undefined> {
  try {
    return await readFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/** Compare an earlier mirror with the files it should hold. Return false if there is none. */
async function verifyExisting(path: string, digests: ReadonlyMap<string, string>): Promise<boolean> {
  let names: string[]
  try {
    names = await readdir(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
  const invalid = names.filter((name) => !digests.has(name))
  for (const [name, digest] of digests) {
    const data = await readFile(join(path, name)).catch(() => undefined)
    if (!data || sha256(data) !== digest) invalid.push(name)
  }
  if (invalid.length) {
    throw new Error(`${path} has missing, changed or unknown files: ${invalid.join(', ')}. Remove it and try again.`)
  }
  return true
}

/** Write the mirror, or verify the one that is already there, and return its path. */
export async function createMirror({ output, packages = [], cache, runtime = installed }: MirrorOptions) {
  const { version }: { version: string } = JSON.parse(await readFile(join(runtime, 'package.json'), 'utf8'))
  const base = distributionURL()
  if (!base.includes(`/v${version}/`)) throw new Error(`Pyodide ${version} is installed, but pywell uses ${base}`)

  const files = new Map<string, Uint8Array | string>()
  for (const name of runtimeFiles) files.set(name, await readFile(join(runtime, name)))
  const index = withTorch(JSON.parse(String(files.get(indexFile))))
  const reduced: typeof index = { info: index.info, packages: {} }
  const wheels = new Map<string, { url: URL; digest: string }>()
  for (const key of closure(index, packages).sort()) {
    const item = index.packages[key]
    const url = new URL(item.file_name, base)
    const name = basename(url.pathname)
    reduced.packages[key] = { ...item, file_name: name }
    wheels.set(name, { url, digest: item.sha256 })
  }
  files.set(indexFile, JSON.stringify(reduced, null, 2) + '\n')

  const digests = new Map([...files].map(([name, data]) => [name, sha256(data)]))
  for (const [name, { digest }] of wheels) digests.set(name, digest)
  const sorted = Object.fromEntries([...digests].sort(([a], [b]) => (a < b ? -1 : 1)))
  const manifest = JSON.stringify({ pyodide: version, files: sorted }, null, 2) + '\n'
  files.set('manifest.json', manifest)
  digests.set('manifest.json', sha256(manifest))

  const name = `pyodide-${version}-${sha256(manifest).slice(0, 16)}`
  const path = resolve(output, name)
  if (await verifyExisting(path, digests)) return path

  await mkdir(output, { recursive: true })
  // Build the mirror beside its destination, so a failure never leaves a partial one there.
  const staging = await mkdtemp(resolve(output, '.mirror-'))
  try {
    // mkdtemp makes a private directory. A web server must be able to read the one inside it.
    const draft = join(staging, name)
    await mkdir(draft)
    for (const [file, { url, digest }] of wheels) {
      const local = cache === undefined ? undefined : join(cache, file)
      const cached = local ? await readCached(local) : undefined
      const data = cached ?? new Uint8Array(await (await get(url)).arrayBuffer())
      const actual = sha256(data)
      if (actual !== digest) {
        throw new Error(`${cached ? local : url} has SHA-256 ${actual}. Expected ${digest}.`)
      }
      await writeFile(join(draft, file), data)
    }
    for (const [file, data] of files) await writeFile(join(draft, file), data)
    await rename(draft, path)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
  return path
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ options: { cache: { type: 'string' } }, allowPositionals: true })
  const [output, ...packages] = positionals
  if (!output) throw new Error('Usage: pnpm mirror OUTPUT [package names…] [--cache DIRECTORY]')
  console.log(await createMirror({ output, packages, cache: values.cache }))
}
