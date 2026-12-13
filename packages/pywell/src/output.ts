type Stream = 'stdout' | 'stderr'

/** Bound queued messages even when Python never yields back to the worker event loop. */
export function createOutput(
  emit: (stream: Stream, text: string) => void,
  byteLimit: number,
  messageLimit: number,
): (stream: Stream, bytes: Uint8Array) => number {
  const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() }
  let truncated = false
  return (stream, bytes) => {
    if (truncated || !bytes.length) return bytes.length
    const text = decoders[stream].decode(bytes.subarray(0, byteLimit), { stream: true })
    if (text && messageLimit > 0) {
      emit(stream, text)
      messageLimit--
    } else if (text) {
      truncated = true
    }
    byteLimit -= bytes.length
    if (truncated || byteLimit < 0) {
      truncated = true
      emit('stderr', '\nOutput limit reached. Further output from this job was discarded.\n')
    }
    return bytes.length
  }
}
