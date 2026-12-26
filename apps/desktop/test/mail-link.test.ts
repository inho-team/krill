import { expect, test } from 'vitest'
import { mailLink } from '../src/mail-link.js'

const link = (to: string) => `pitter-mail:${encodeURIComponent(to)}`

test('gives back web and mail addresses only', () => {
  expect(mailLink(link('https://a.example.com/?q=1&r=%20'))).toBe('https://a.example.com/?q=1&r=%20')
  expect(mailLink(link('mailto:me@example.com'))).toBe('mailto:me@example.com')
  for (const bad of ['javascript:alert(1)', 'file:///etc/hosts', 'pitter-mail:https://a.example.com', 'data:,a', 'a'])
    expect(mailLink(link(bad)), bad).toBeUndefined()
})

test('ignores other addresses, broken encoding and very long links', () => {
  expect(mailLink('https://a.example.com')).toBeUndefined()
  expect(mailLink('pitter-mail:%E0%A4%A')).toBeUndefined()
  expect(mailLink(link(`https://a.example.com/${'a'.repeat(9000)}`))).toBeUndefined()
})
