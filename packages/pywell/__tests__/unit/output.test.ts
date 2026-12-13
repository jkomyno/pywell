import { expect, it } from 'vitest'
import { createOutput } from '../../src/output.js'

it('decodes fragmented UTF-8 independently on both streams', () => {
  const received: string[] = []
  const write = createOutput((stream, text) => received.push(stream + ':' + text), 10, 2)
  const snake = new TextEncoder().encode('🐍')
  write('stdout', snake.subarray(0, 1))
  write('stderr', new TextEncoder().encode('oops'))
  write('stdout', snake.subarray(1))
  expect(received).toEqual(['stderr:oops', 'stdout:🐍'])
})

it('discards excess bytes and excess writes without failing the Python stream', () => {
  for (const [bytes, messages] of [
    [2, 4],
    [8, 1],
  ]) {
    const received: string[] = []
    const write = createOutput((stream, text) => received.push(stream + ':' + text), bytes, messages)
    for (let i = 0; i < 5; i++) expect(write('stdout', new TextEncoder().encode('ok'))).toBe(2)
    expect(received).toEqual(['stdout:ok', expect.stringContaining('stderr:\nOutput limit')])
  }
})
