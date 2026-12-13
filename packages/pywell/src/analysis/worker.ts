import init from 'ty_wasm'
import type { Request, Reply } from './protocol.js'
import { TyWorkspace } from './workspace.js'

let workspace: Promise<TyWorkspace> | undefined

async function initialize({ initialFiles, previewStubs }: Request): Promise<TyWorkspace> {
  const [stubs] = await Promise.all([previewStubs ? import('../stubs/index.js') : undefined, init()])
  const engine = new TyWorkspace(stubs?.previewStubs)
  if (initialFiles) engine.setFiles(initialFiles)
  return engine
}

function execute(engine: TyWorkspace, request: Request): Reply {
  const { id, type } = request
  switch (type) {
    case 'files':
      engine.setFiles(request.files)
      return { id, type }
    case 'check':
      return { id, type, diagnostics: engine.check(request.source) }
    case 'hover':
      return { id, type, result: engine.hover(request.source, request.offset) }
    case 'complete':
      return { id, type, completions: engine.complete(request.source, request.offset) }
    case 'signature':
      return { id, type, help: engine.signature(request.source, request.offset) }
    case 'definition':
      return { id, type, definitions: engine.definition(request.source, request.offset) }
  }
}

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  workspace ??= initialize(data)
  let ready = false
  try {
    const engine = await workspace
    ready = true
    self.postMessage(execute(engine, data))
  } catch (error) {
    self.postMessage({
      id: data.id,
      type: 'error',
      fatal: !ready || error instanceof WebAssembly.RuntimeError,
      message: error instanceof Error ? error.message : String(error),
    } satisfies Reply)
  }
}
