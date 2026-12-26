import { expect, test } from 'vitest'
import { releases, updateFor, verifyDownload } from '../src/release.js'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const digest = 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
const assets = ['pitter-mac-arm64.dmg', 'pitter-win-x64.exe'].map((name) => ({
  name,
  digest,
  state: 'uploaded',
  browser_download_url: releases + '/download/v0.10.0/' + name,
}))
const release = { tag_name: 'v0.10.0', draft: false, prerelease: false, assets }
const mac = (patch: Partial<typeof release> = {}) => updateFor({ ...release, ...patch }, '0.9.9', 'darwin', 'arm64')
test('chooses the file matching the version order and operating system', () => {
  expect(mac()?.name).toBe(assets[0]!.name)
  expect(updateFor(release, '0.9.9', 'win32', 'x64')?.name).toBe(assets[1]!.name)
  for (const v of ['0.10.0', '1.0.0']) expect(updateFor(release, v, 'darwin', 'arm64')).toBeNull()
})
test('rejects incomplete releases and unsupported machines', () => {
  for (const patch of [{ draft: true }, { prerelease: true }, { tag_name: 'v0.11.0-rc' }, { assets: [] }])
    expect(() => mac(patch)).toThrow()
  expect(() => updateFor(release, '0.9.9', 'darwin', 'x64')).toThrow()
})
test('rejects other download addresses, incomplete files and bad checksums', () => {
  for (const patch of [{ browser_download_url: 'https://example.org/app' }, { state: 'new' }, { digest: '' }])
    expect(() => mac({ assets: [{ ...assets[0]!, ...patch }] })).toThrow()
})
test('stops before installing if the downloaded file changed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'krill-verify-'))
  try {
    const path = join(dir, 'sample')
    await writeFile(path, 'abc')
    await verifyDownload(path, digest)
    await writeFile(path, 'abcd')
    await expect(verifyDownload(path, digest)).rejects.toThrow('Checksum')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
