import { afterEach, expect, test, vi } from 'vitest'
import { fetchListings, fileListings, publicCatalogBase } from '../src/settings/plugin-catalog.js'
const source = {
  id: 'demo',
  name: null,
  official: false,
  stale: false,
  url: 'git@github.com:demo/catalog.git',
  ref: 'release/v1',
}
afterEach(() => {
  vi.unstubAllGlobals()
})
test('reads the public GitHub list without credentials and does not follow to other origins', async () => {
  const get = vi.fn().mockResolvedValueOnce(Response.json({ name: 'Example', owner: 'demo', plugins: [] }))
  vi.stubGlobal('fetch', get)
  await expect(fetchListings(source, new AbortController().signal)).resolves.toEqual([])
  expect(get).toHaveBeenCalledWith(
    'https://raw.githubusercontent.com/demo/catalog/release/v1/orca-catalog.json',
    expect.objectContaining({ redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' }),
  )
  for (const url of [
    'https://github.com.demo.org/demo/catalog',
    'https://user@github.com/demo/catalog',
    'https://github.com/demo/catalog?token=abc',
    'https://demo.org/other',
    'file:///catalog',
  ])
    expect(publicCatalogBase({ ...source, url })).toBeUndefined()
  for (const ref of ['..', 'a/../b', 'a//b', '%2e%2e', 'a?b', 'a#b'])
    expect(publicCatalogBase({ ...source, ref })).toBeUndefined()
})
test('does not fall back to the old format for a bad v2 list, and limits file and response sizes', async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ catalogVersion: 3, name: 'Demo', owner: 'demo', plugins: [] }))
    .mockResolvedValueOnce(new Response(' '.repeat(4 * 1024 * 1024) + '{}'))
  vi.stubGlobal('fetch', get)
  for (let i = 0; i < 2; i++) await expect(fetchListings(source, new AbortController().signal)).rejects.toThrow()
  expect(get).toHaveBeenCalledTimes(2)
  await expect(fileListings(new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'large.json'))).rejects.toThrow()
})
