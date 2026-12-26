import { expect, test } from 'vitest'
import { CloudflarePatch, cloudflareIssue } from '../src/cloudflare.js'

test('a team name pasted as an address (with a trailing /) is reduced to the name', () => {
  expect(CloudflarePatch.parse({ team: 'https://MyTeam.cloudflareaccess.com/' })).toEqual({ team: 'myteam' })
  expect(CloudflarePatch.parse({ team: 'myteam.cloudflareaccess.com' })).toEqual({ team: 'myteam' })
})

test('a failed validation tells which field is wrong', () => {
  const r = CloudflarePatch.safeParse({ hostname: 'krill.example.com', aud: 'short' })
  expect(r.success).toBe(false)
  if (!r.success) expect(cloudflareIssue(r.error)).toBe('aud')
})
