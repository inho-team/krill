import { expect, test } from 'vitest'
import { createTailscale, TAILSCALE_HTTPS_PORT } from '../src/remote/tailscale.js'

function fakeExec(out: Record<string, string>, fail = false) {
  const runs: string[][] = []
  return {
    runs,
    exec: async (args: string[]) => {
      runs.push(args)
      if (fail) throw new Error('not found')
      return out[args[0]!] ?? ''
    },
  }
}

test('status reads https url from tailscale', async () => {
  const f = fakeExec({ status: JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) })
  const ts = createTailscale(f.exec)
  expect(await ts.status()).toEqual({ ok: true, url: `https://mac.tail1.ts.net:${TAILSCALE_HTTPS_PORT}` })
})

test('enable runs tailscale serve on 47843 only', async () => {
  const f = fakeExec({})
  await createTailscale(f.exec).serve(47801)
  expect(TAILSCALE_HTTPS_PORT).toBe(47843)
  expect(f.runs).toEqual([['serve', '--bg', '--https=47843', 'http://127.0.0.1:47801']])
})

test('disable runs serve off', async () => {
  const f = fakeExec({})
  await createTailscale(f.exec).unserve()
  expect(f.runs).toEqual([['serve', '--https=47843', 'off']])
})

test('missing tailscale reports missing', async () => {
  const ts = createTailscale(null)
  expect(await ts.status()).toEqual({ ok: false, reason: 'missing' })
  await expect(ts.serve(1)).rejects.toThrow(/tailscale/)
})
