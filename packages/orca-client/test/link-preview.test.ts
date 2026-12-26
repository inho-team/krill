import { expect, test, vi } from 'vitest'
import { callOrca } from '../src/rpc.js'
import { readLinkPreview } from '../src/link-preview.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
test("passes only allowed links to the preview RPC of the conversation's device", async () => {
  const signal = new AbortController().signal
  expect(await readLinkPreview({}, 'http://server.local/')).toBeNull()
  expect(callOrca).not.toHaveBeenCalled()
  const page = {
    url: 'https://example.org/',
    title: 'Example',
    description: null,
    imageDataUrl: null,
    faviconDataUrl: null,
    siteName: null,
  }
  vi.mocked(callOrca)
    .mockResolvedValueOnce({ kind: 'page', preview: page })
    .mockResolvedValueOnce({ kind: 'unavailable' })
  expect(await readLinkPreview({}, page.url + '#details', signal)).toEqual(page)
  expect(callOrca).toHaveBeenCalledWith({}, 'linkPreview.get', { url: page.url }, expect.anything(), {
    timeoutMs: 15000,
    signal,
  })
  expect(await readLinkPreview({}, page.url)).toBeNull()
})
