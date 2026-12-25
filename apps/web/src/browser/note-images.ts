import type { PickedBox } from '@pitter/protocol'

/** 요소 둘레에 함께 담는 자리. 앱이 찍는 그림과 같다. */
const PAD = 8

const base64Of = async (blob: Blob): Promise<string> => {
  const url = await new Promise<string>((ok, no) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result))
    r.onerror = () => no(r.error ?? new Error('그림을 읽지 못했다'))
    r.readAsDataURL(blob)
  })
  return url.slice(url.indexOf(',') + 1)
}

/** 붙인 그림을 base64 PNG로 바꾼다. 보내는 쪽은 PNG만 안다. */
export async function pngOf(file: Blob): Promise<string> {
  if (file.type === 'image/png') return base64Of(file)
  const image = await createImageBitmap(file)
  const canvas = new OffscreenCanvas(image.width, image.height)
  canvas.getContext('2d')!.drawImage(image, 0, 0)
  return base64Of(await canvas.convertToBlob({ type: 'image/png' }))
}

/** 화면 전체를 찍은 그림에서 요소의 자리만 자른다. 화면 밖이면 빈 글. */
export async function cropBox(shot: string, box: PickedBox): Promise<string> {
  const image = new Image()
  image.src = shot
  await image.decode()
  const pad = PAD * window.devicePixelRatio
  const left = Math.max(0, Math.floor(box.x * image.width - pad))
  const top = Math.max(0, Math.floor(box.y * image.height - pad))
  const w = Math.min(image.width, Math.ceil((box.x + box.width) * image.width + pad)) - left
  const h = Math.min(image.height, Math.ceil((box.y + box.height) * image.height + pad)) - top
  if (w < 1 || h < 1) return ''
  const canvas = new OffscreenCanvas(w, h)
  canvas.getContext('2d')!.drawImage(image, left, top, w, h, 0, 0, w, h)
  return base64Of(await canvas.convertToBlob({ type: 'image/png' }))
}
