import { expect, test } from 'vitest'
import { PagePreview, previewUrl } from '../src/link-preview.js'
test('drops only the document position from public web addresses and rejects local addresses and credentials', () => {
  expect(previewUrl('https://example.org/page?k=1#x')).toBe('https://example.org/page?k=1')
  for (const url of [
    'file:///etc/hosts',
    'https://user:name@example.org',
    'http://localhost',
    'http://a.localhost',
    'http://a.internal.',
    'http://a.LAN',
    'https://api.home.arpa',
    'http://127.1',
    'http://[::1]',
    'http://10.1.1.1',
    'http://machine',
    'not-a-url',
  ])
    expect(previewUrl(url)).toBeNull()
})
test('does not load external images and SVG directly', () => {
  const page = {
    url: 'https://example.org',
    title: 'Title',
    description: null,
    siteName: null,
    imageDataUrl: 'https://example.org/image',
    faviconDataUrl: 'data:image/svg+xml;base64,YQ==',
  }
  expect(PagePreview.parse(page)).toMatchObject({ imageDataUrl: null, faviconDataUrl: null })
  const imageDataUrl = 'data:image/png;base64,YQ=='
  expect(PagePreview.parse({ ...page, imageDataUrl }).imageDataUrl).toBe(imageDataUrl)
})
