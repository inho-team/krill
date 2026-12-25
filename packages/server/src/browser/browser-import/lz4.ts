import { ImportError } from './error.js'

const MAGIC = Buffer.from('mozLz40\0', 'latin1')
const MAX = 256 * 1024 * 1024

/** Firefox가 세션 파일에 쓰는 LZ4 블록을 푼다. */
export function unpackMozLz4(file: Buffer): Buffer {
  const size = file.length < 12 || !file.subarray(0, 8).equals(MAGIC) ? Infinity : file.readUInt32LE(8)
  if (size > MAX) throw new ImportError('unreadable')
  const src = file.subarray(12)
  const out = Buffer.alloc(size)
  let from = 0
  let to = 0
  const byte = () => {
    const b = src[from++]
    if (b === undefined) throw new ImportError('unreadable')
    return b
  }
  const length = (n: number) => {
    if (n < 15) return n
    for (let more = 255; more === 255; n += more) more = byte()
    return n
  }
  while (from < src.length) {
    const token = byte()
    const plain = length(token >> 4)
    if (from + plain > src.length || to + plain > size) throw new ImportError('unreadable')
    src.copy(out, to, from, from + plain)
    from += plain
    to += plain
    // 마지막 토막은 글자만 있다.
    if (from >= src.length) break
    const back = byte() | (byte() << 8)
    const run = length(token & 15) + 4
    if (!back || back > to || to + run > size) throw new ImportError('unreadable')
    // 겹치는 자리를 되풀이하므로 한 바이트씩 옮긴다.
    for (let i = 0; i < run; i++, to++) out[to] = out[to - back]!
  }
  if (to !== size) throw new ImportError('unreadable')
  return out
}
