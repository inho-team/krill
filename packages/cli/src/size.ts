import { DesignSize } from '@pitter/protocol'
import { UsageError } from './args.js'

/** 1440x900처럼 적은 화면 크기. */
export function sizeOf(s: string): DesignSize {
  const m = /^(\d+)x(\d+)$/.exec(s)
  const size = DesignSize.safeParse({ width: Number(m?.[1]), height: Number(m?.[2]) })
  if (!size.success)
    throw new UsageError(`--size는 1440x900처럼 적는다. 폭 280–3840, 높이 400–2400이다: ${s || '(빈 값)'}`)
  return size.data
}
