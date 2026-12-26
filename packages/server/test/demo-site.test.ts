import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { openDemoSite } from '../src/capture/demo-site.js'

async function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-demo-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'web')
  mkdirSync(join(root, 'assets'), { recursive: true })
  writeFileSync(join(dir, 'secret.txt'), 'secret')
  writeFileSync(join(root, 'index.html'), '<p>screen</p>')
  writeFileSync(join(root, 'assets/a.js'), '1')
  symlinkSync(join(dir, 'secret.txt'), join(root, 'link.txt'))
  const site = await openDemoSite(root)
  onTestFinished(site.close)
  return site
}

/** fetch normalizes '..', so send the path exactly as written. */
const raw = (url: string, path: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Promise<number>((ok, bad) => {
    const { hostname, port } = new URL(url)
    request({ hostname, port, path, headers, method }, (res) => {
      res.resume()
      ok(res.statusCode!)
    })
      .on('error', bad)
      .end()
  })

test('serves only web files', async () => {
  const site = await rig()
  const page = await fetch(`${site.url}/?mock=1`)
  expect([page.status, await page.text()]).toEqual([200, '<p>screen</p>'])
  expect(page.headers.get('cache-control')).toBe('no-store')
  expect(page.headers.get('content-security-policy')).toContain("connect-src 'self' data: blob:")
  expect((await fetch(`${site.url}/assets/a.js`)).headers.get('content-type')).toContain('text/javascript')
  for (const path of ['/api/v1/hosts', '/cli/v1/tickets', '/none.js', '/assets', '/%'])
    expect(await raw(site.url, path), path).toBe(404)
})

test('refuses paths outside the folder, another Host and writes', async () => {
  const site = await rig()
  for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt', '/link.txt'])
    expect(await raw(site.url, path), path).toBe(404)
  expect(await raw(site.url, '/', { host: 'evil.example' })).toBe(404)
  expect(await raw(site.url, '/', {}, 'POST')).toBe(404)
})

test('accepts nothing after closing', async () => {
  const site = await rig()
  site.close()
  await expect(raw(site.url, '/')).rejects.toThrow()
})
