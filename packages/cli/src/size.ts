import { DesignSize } from '@pitter/protocol'
import { UsageError } from './args.js'

/** A window size written like 1440x900. */
export function sizeOf(s: string): DesignSize {
  const m = /^(\d+)x(\d+)$/.exec(s)
  const size = DesignSize.safeParse({ width: Number(m?.[1]), height: Number(m?.[2]) })
  if (!size.success)
    throw new UsageError(`Write --size like 1440x900, with width 280–3840 and height 400–2400: ${s || '(empty)'}`)
  return size.data
}
