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
test('버전 순서와 운영체제에 맞는 파일을 고른다', () => {
  expect(mac()?.name).toBe(assets[0]!.name)
  expect(updateFor(release, '0.9.9', 'win32', 'x64')?.name).toBe(assets[1]!.name)
  for (const v of ['0.10.0', '1.0.0']) expect(updateFor(release, v, 'darwin', 'arm64')).toBeNull()
})
test('미완성 릴리스와 지원하지 않는 기기를 거부한다', () => {
  for (const patch of [{ draft: true }, { prerelease: true }, { tag_name: 'v0.11.0-rc' }, { assets: [] }])
    expect(() => mac(patch)).toThrow()
  expect(() => updateFor(release, '0.9.9', 'darwin', 'x64')).toThrow()
})
test('다른 다운로드 주소, 미완료 파일, 잘못된 체크섬을 거부한다', () => {
  for (const patch of [{ browser_download_url: 'https://example.org/app' }, { state: 'new' }, { digest: '' }])
    expect(() => mac({ assets: [{ ...assets[0]!, ...patch }] })).toThrow()
})
test('내려받은 파일이 달라지면 설치 전에 중단한다', async () => {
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
