// Image annotation coordinates and PNG drawing code ported from Orca 791edad3a27. The license is in apps/web/NOTICE.md.
const NATIVE_CHAT_NOTE_IMAGE_MAX_EDGE = 2000
const GENERATED_NOTE_IMAGE_MAX_BYTES = 3.75 * 1024 * 1024

export type Note = { number: number; mark: Mark; text: string }
export type Mark =
  { kind: 'pin'; x: number; y: number } | { kind: 'box'; x: number; y: number; width: number; height: number }

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** A box from two corners in either order; a drag shorter than `minSize` (relative) is a pin. */
export function markFromDrag(start: { x: number; y: number }, end: { x: number; y: number }, minSize = 0.01): Mark {
  const x = clamp01(Math.min(start.x, end.x))
  const y = clamp01(Math.min(start.y, end.y))
  const width = clamp01(Math.max(start.x, end.x)) - x
  const height = clamp01(Math.max(start.y, end.y)) - y
  if (width < minSize && height < minSize) {
    return { kind: 'pin', x: clamp01(start.x), y: clamp01(start.y) }
  }
  return { kind: 'box', x, y, width, height }
}

/** Moves a mark by a relative step, keeping it on the media. */
export function moveMark(mark: Mark, dx: number, dy: number): Mark {
  if (mark.kind === 'pin') {
    return { kind: 'pin', x: clamp01(mark.x + dx), y: clamp01(mark.y + dy) }
  }
  return {
    ...mark,
    x: Math.min(1 - mark.width, Math.max(0, mark.x + dx)),
    y: Math.min(1 - mark.height, Math.max(0, mark.y + dy)),
  }
}

export function imageSize(width: number, height: number) {
  const scale = Math.min(1, NATIVE_CHAT_NOTE_IMAGE_MAX_EDGE / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}
// Drawn into the image the agent receives, so these are fixed colors rather than theme tokens.
const MARK_BLUE = '#2f5bd3'
const MARK_FILL = 'rgba(47, 91, 211, 0.16)'
const MARK_EDGE = '#ffffff'

/** Where a mark's number badge sits, in output pixels: a pin's badge above-right of its tip, a box's
 *  at its top-left corner; always whole inside the image, so a mark at an edge keeps its number. */
export function badgePoint(mark: Mark, width: number, height: number, radius: number): { x: number; y: number } {
  const inside = (value: number, size: number): number =>
    Math.min(Math.max(value, radius), Math.max(radius, size - radius))
  const point =
    mark.kind === 'box'
      ? { x: mark.x * width, y: mark.y * height }
      : { x: mark.x * width + radius * 0.8, y: mark.y * height - radius * 1.1 }
  return { x: inside(point.x, width), y: inside(point.y, height) }
}

/** Smaller steps tried when a marked image encodes over the byte budget. */
const FIT_STEPS = 4
const FIT_SCALE = 0.75

/** Draws `source` with each note's numbered mark into a PNG within the edge and byte limits agents
 *  accept; an image that encodes too large is drawn again smaller. */
export async function drawNotes(
  source: ImageBitmapSource,
  sourceSize: { width: number; height: number },
  notes: readonly Note[],
): Promise<Blob> {
  let { width, height } = imageSize(sourceSize.width, sourceSize.height)
  for (let step = 0; ; step += 1) {
    const blob = await drawNotesImageAt(source, width, height, notes)
    if (blob.size <= GENERATED_NOTE_IMAGE_MAX_BYTES) {
      return blob
    }
    if (step >= FIT_STEPS) {
      throw new Error('The marked image is too large to send.')
    }
    width = Math.max(1, Math.round(width * FIT_SCALE))
    height = Math.max(1, Math.round(height * FIT_SCALE))
  }
}

async function drawNotesImageAt(
  source: ImageBitmapSource,
  width: number,
  height: number,
  notes: readonly Note[],
): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    const context = canvas.getContext('2d')
    if (!context) {
      throw new Error('Canvas drawing is unavailable.')
    }
    // Decoded straight to the output size: a full-size second decode of a large source would cost
    // up to ~160 MB more at 33 MP (measured), this costs about the output's own size.
    const bitmap = await createImageBitmap(source, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: 'high',
    })
    try {
      context.drawImage(bitmap, 0, 0)
    } finally {
      bitmap.close()
    }
    const unit = Math.max(width, height) / 1000
    const radius = Math.max(9, 14 * unit)
    for (const note of notes) {
      const { mark } = note
      context.lineWidth = Math.max(2, 3 * unit)
      if (mark.kind === 'box') {
        const box = [mark.x * width, mark.y * height, mark.width * width, mark.height * height] as const
        context.fillStyle = MARK_FILL
        context.fillRect(...box)
        context.strokeStyle = MARK_BLUE
        context.strokeRect(...box)
      } else {
        const badge = badgePoint(mark, width, height, radius)
        context.strokeStyle = MARK_BLUE
        context.beginPath()
        context.moveTo(mark.x * width, mark.y * height)
        context.lineTo(badge.x, badge.y)
        context.stroke()
      }
      const badge = badgePoint(mark, width, height, radius)
      context.beginPath()
      context.arc(badge.x, badge.y, radius, 0, Math.PI * 2)
      context.fillStyle = MARK_BLUE
      context.fill()
      context.lineWidth = Math.max(2, 2.5 * unit)
      context.strokeStyle = MARK_EDGE
      context.stroke()
      context.fillStyle = MARK_EDGE
      context.font = `600 ${Math.round(radius * 1.15)}px system-ui, sans-serif`
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.fillText(String(note.number), badge.x, badge.y + radius * 0.05)
    }
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('The marked image could not be encoded.'))),
        'image/png',
      ),
    )
  } finally {
    // Release the backing store at once rather than waiting for collection.
    canvas.width = 0
    canvas.height = 0
  }
}

export function nextImageName(name: string, files: File[]) {
  const base = Array.from(
    name
      .replace(/[\r\n/\\]/g, ' ')
      .replace(/\.[^.]+$/, '')
      .replace(/-notes(?:-\d+)?$/, '') || 'image',
  )
    .slice(0, 48)
    .join('')
  const taken = new Set([name, ...files.map((f) => f.name)])
  let index = 1
  while (true) {
    const candidate = base + '-notes' + (index === 1 ? '' : '-' + index) + '.png'
    if (!taken.has(candidate)) return candidate
    index++
  }
}

export function lastNumber(draft: string) {
  let found = false,
    max = 0
  for (const line of draft.split(/\r?\n/)) {
    const match = found && /^(\d{1,6})\. /.exec(line)
    if (match) max = Math.max(max, Number(match[1]))
    else found = /^Notes on .+ \(numbered marks in the attached image\):$/.test(line)
  }
  return max
}

export function notesText(name: string, notes: Note[], coordinates = false) {
  const percent = (v: number) => Number((v * 100).toFixed(4)) + '%'
  return [
    'Notes on ' +
      name.replace(/[\r\n]+/g, ' ') +
      ' (' +
      (coordinates ? 'positions from top left' : 'numbered marks in the attached image') +
      '):',
    ...notes.map(({ number, mark: m, text }) => {
      const location =
        '[' +
        m.kind +
        ' x=' +
        percent(m.x) +
        ', y=' +
        percent(m.y) +
        (m.kind === 'box' ? ', width=' + percent(m.width) + ', height=' + percent(m.height) : '') +
        '] '
      return number + '. ' + (coordinates ? location : '') + text.trim().replace(/\r?\n/g, ' ')
    }),
  ].join('\n')
}
