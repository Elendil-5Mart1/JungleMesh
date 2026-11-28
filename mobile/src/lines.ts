//* Messages between the app and the worker: one JSON text per line, over a stream of bytes
// The chunks are cut anywhere, even in the middle of a character (é = 2 bytes, an emoji = 4): the bytes are kept
// as they are and only decoded once the whole line is there. Decoding each chunk turned the cut character into ��.
import b4a from 'b4a'

const NEWLINE = 10

export const createLineReader = (onLine: (line: string) => void) => {
  let parts: Uint8Array[] = [] // start of a line whose end has not arrived yet
  return (chunk: Uint8Array): void => {
    let from = 0
    for (let end = chunk.indexOf(NEWLINE); end !== -1; end = chunk.indexOf(NEWLINE, from)) {
      const line = b4a.toString(b4a.concat([...parts, chunk.subarray(from, end)]))
      parts = []
      from = end + 1
      if (!line) continue
      try {
        onLine(line)
      } catch (err) {
        console.error('ipc: line ignored', err) // one bad line must not block the next ones
      }
    }
    if (from < chunk.length) parts.push(b4a.from(chunk.subarray(from))) // a copy: the stream may reuse its buffer
  }
}
