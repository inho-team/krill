import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'

export const releases = 'https://github.com/inho-team/pitter/releases'
export const latest = 'https://api.github.com/repos/inho-team/pitter/releases/latest'

function version(s: string) {
  if (typeof s !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(s)) throw Error('Invalid version')
  return s.split('.').map(Number)
}

type Release = {
  tag_name: string
  draft: boolean
  prerelease: boolean
  assets: { name: string; state: string; digest: string; browser_download_url: string }[]
}

export function updateFor(data: Release, current: string, platform: string, arch: string) {
  if (data.draft !== false || data.prerelease !== false || !data.tag_name.startsWith('v'))
    throw Error('Invalid release')
  const next = data.tag_name.slice(1)
  const installed = version(current)
  const delta = version(next)
    .map((n, i) => n - installed[i]!)
    .find((n) => n !== 0)
  if (!delta || delta < 0) return null
  const name =
    platform === 'darwin' && arch === 'arm64'
      ? 'pitter-mac-arm64.dmg'
      : platform === 'win32' && arch === 'x64'
        ? 'pitter-win-x64.exe'
        : undefined
  const asset = data.assets.find((a) => a.name === name && a.state === 'uploaded')
  const url = releases + '/download/' + data.tag_name + '/' + name
  if (!name || !asset || asset.browser_download_url !== url || !/^sha256:[a-f0-9]{64}$/.test(asset.digest))
    throw Error('Invalid asset')
  return { next, name, url, digest: asset.digest }
}

export async function verifyDownload(path: string, digest: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  if ('sha256:' + hash.digest('hex') !== digest) throw Error('Checksum mismatch')
}
