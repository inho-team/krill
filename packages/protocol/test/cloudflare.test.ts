import { expect, test } from 'vitest'
import { CloudflarePatch, cloudflareIssue } from '../src/cloudflare.js'

test('팀 이름은 주소로 붙여 넣어도(끝의 / 포함) 이름만 남긴다', () => {
  expect(CloudflarePatch.parse({ team: 'https://MyTeam.cloudflareaccess.com/' })).toEqual({ team: 'myteam' })
  expect(CloudflarePatch.parse({ team: 'myteam.cloudflareaccess.com' })).toEqual({ team: 'myteam' })
})

test('검증 실패는 어느 칸이 틀렸는지 알린다', () => {
  const r = CloudflarePatch.safeParse({ hostname: 'krill.example.com', aud: 'short' })
  expect(r.success).toBe(false)
  if (!r.success) expect(cloudflareIssue(r.error)).toBe('aud')
})
