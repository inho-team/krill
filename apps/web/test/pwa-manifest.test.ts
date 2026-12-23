import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const root = join(import.meta.dirname, '..')
const pub = (f: string) => join(root, 'public', f)

/** PNG IHDR의 너비·높이. */
function pngSize(file: string): [number, number] {
  const b = readFileSync(file)
  expect(b.subarray(1, 4).toString()).toBe('PNG')
  return [b.readUInt32BE(16), b.readUInt32BE(20)]
}

test('manifest has the install values and icons', () => {
  const m = JSON.parse(readFileSync(pub('manifest.webmanifest'), 'utf8'))
  expect(m).toMatchObject({
    name: 'Pitter',
    short_name: 'Pitter',
    display: 'standalone',
    start_url: '/',
    scope: '/',
    theme_color: '#272727',
    background_color: '#272727',
  })
  expect(m.icons).toHaveLength(3)
  expect(m.icons.filter((i: { purpose?: string }) => i.purpose === 'maskable')).toHaveLength(1)
  for (const i of m.icons as { src: string; sizes: string }[]) {
    const [w, h] = pngSize(pub(i.src.replace(/^\//, '')))
    expect(`${w}x${h}`).toBe(i.sizes)
  }
  expect(pngSize(pub('apple-touch-icon.png'))).toEqual([180, 180])
})

test('index.html links manifest, apple icon and safe-area viewport', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8')
  expect(html).toContain('rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials"')
  expect(html).toContain('rel="apple-touch-icon" href="/apple-touch-icon.png"')
  expect(html).toContain('viewport-fit=cover')
  expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"')
  expect(html).toContain('name="apple-mobile-web-app-status-bar-style" content="black-translucent"')
  expect(html).toContain('name="theme-color" content="#272727"')
})

test('화면 안의 틀은 다른 주소로 가지 못한다(채팅 그림)', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8')
  expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="frame-src 'none'" />`)
})
