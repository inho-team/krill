import { expect, test } from 'vitest'
import { sshPayload } from '../src/settings/ssh-fields.js'
const base = { label: '', host: '', port: 22, username: '', allowRemoteCliControl: false }
test('builds a display name from the SSH address and alias, and prefers a value typed by hand', () => {
  expect(sshPayload({ ...base, host: 'user@dev:2222' })).toMatchObject({
    host: 'dev',
    port: 2222,
    username: 'user',
    label: 'user@dev:2222',
  })
  expect(sshPayload({ ...base, host: 'ssh://user@[::1]:2222' })).toMatchObject({
    host: '::1',
    label: 'user@[::1]:2222',
  })
  expect(sshPayload({ ...base, host: 'ssh://user@dev:2222', port: 23, username: 'me' })).toMatchObject({
    port: 23,
    label: 'me@dev:23',
  })
  expect(sshPayload({ ...base, host: 'dev', configHost: 'alias' })?.label).toBe('alias')
  for (const host of ['ssh://u:password@dev', 'dev:0', 'dev:99999', 'dev:word', 'ssh://bad:65536', '-bad', 'bad host'])
    expect(sshPayload({ ...base, host })).toBeUndefined()
})
