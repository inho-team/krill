import { expect, test } from 'vitest'
import { CloudflarePatch, cloudflareIssue } from '../src/cloudflare.js'

test('a team name pasted as an address (with a trailing /) is reduced to the name', () => {
  expect(CloudflarePatch.parse({ team: 'https://MyTeam.cloudflareaccess.com/' })).toEqual({ team: 'myteam' })
  expect(CloudflarePatch.parse({ team: 'myteam.cloudflareaccess.com' })).toEqual({ team: 'myteam' })
})

test('a host name pasted as an address keeps the name only, and a long run of slashes is refused at once', () => {
  expect(CloudflarePatch.parse({ hostname: ' https://Krill.example.com// ' })).toEqual({
    hostname: 'krill.example.com',
  })
  const at = performance.now()
  expect(CloudflarePatch.safeParse({ hostname: `${'/'.repeat(200_000)}x` }).success).toBe(false)
  expect(performance.now() - at).toBeLessThan(1000)
})

test('a failed validation tells which field is wrong', () => {
  const r = CloudflarePatch.safeParse({ hostname: 'krill.example.com', aud: 'short' })
  expect(r.success).toBe(false)
  if (!r.success) expect(cloudflareIssue(r.error)).toBe('aud')
})
