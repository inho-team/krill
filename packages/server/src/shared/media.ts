/** Range 머리말의 구간 하나. last는 끝에서 센 바이트 수다. 없으면 파일 전체다. */
export function byteRange(
  header: string | undefined,
): { start?: number; end?: number; last?: number } | 'bad' | undefined {
  if (header === undefined) return undefined
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '')) return 'bad'
  const [a, b] = [Number(m[1]), Number(m[2])]
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return 'bad'
  if (m[1] === '') return b > 0 ? { last: b } : 'bad'
  if (m[2] === '') return { start: a }
  return b >= a ? { start: a, end: b } : 'bad'
}

const MEDIA: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
}
/** 화면이 그대로 보일 수 있는 형식만 이름을 준다. 나머지는 내려받는 바이트다. */
export const mediaType = (path: string): string =>
  MEDIA[/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream'
