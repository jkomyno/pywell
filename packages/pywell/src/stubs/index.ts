import { matplotlib } from './matplotlib.js'
import { numpy } from './numpy.js'
import { torch } from './torch.js'

/** Partial, original declarations keyed by import path. The analysis worker loads this module only on request. */
export const previewStubs: Record<string, string> = { ...numpy, ...matplotlib, ...torch }
