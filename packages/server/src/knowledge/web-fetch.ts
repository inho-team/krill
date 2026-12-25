// 웹 글 받기. 이 컴퓨터와 내부망을 가리키는 주소에는 연결하지 않는다.
// 이름은 연결마다 한 번만 풀고, 검사한 바로 그 주소로 붙는다. 검사한 뒤 DNS가 바뀌어도 다른 곳으로 가지 않는다.
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { pipeline } from 'node:stream/promises'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import type { KnowledgeReason } from '@pitter/protocol'

/** 압축을 풀기 전과 푼 뒤 모두의 크기 한도. */
export const PAGE_MAX = 10 * 1024 * 1024
const HOPS_MAX = 5

export type Page = { url: string; kind: 'web' | 'pdf' | 'text'; charset?: string; bytes: Buffer }

export class FetchError extends Error {
  constructor(
    readonly reason: KnowledgeReason,
    message: string,
  ) {
    super(message)
  }
}

type Address = { address: string; family: number }
export type FetchOptions = {
  signal?: AbortSignal
  /** 전체 제한 시간(ms). */
  ms?: number
  /** 아래는 시험에서만 바꾼다. */
  resolve?: (host: string) => Promise<Address[]>
  allow?: (address: string) => boolean
  anyPort?: boolean
}

// IANA의 특수 주소 목록(IPv4, IPv6)에서 인터넷에 있지 않은 범위.
const special = new BlockList()
const SPECIAL4 =
  '0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4'
const SPECIAL6 = '2001::/23 2001:db8::/32 2002::/16 3fff::/20'
for (const [list, family] of [
  [SPECIAL4, 'ipv4'],
  [SPECIAL6, 'ipv6'],
] as const)
  for (const range of list.split(' ')) {
    const [net, prefix] = range.split('/')
    special.addSubnet(net!, Number(prefix), family)
  }
/** 공개 IPv6는 모두 이 안에 있다. */
const global6 = new BlockList()
global6.addSubnet('2000::', 3, 'ipv6')

export function isPublic(address: string): boolean {
  const version = isIP(address)
  if (version === 4) return !special.check(address, 'ipv4')
  return version === 6 && global6.check(address, 'ipv6') && !special.check(address, 'ipv6')
}

const blocked = () => new FetchError('blocked', '이 컴퓨터나 내부망을 가리키는 주소는 받지 않는다.')

export async function fetchPage(start: string, options: FetchOptions = {}): Promise<Page> {
  const timeout = AbortSignal.timeout(options.ms ?? 20_000)
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout
  try {
    let url = target(start, undefined, options)
    for (let hop = 0; hop <= HOPS_MAX; hop++) {
      const res = await request(url, signal, options)
      const { statusCode: status = 0, headers } = res
      if ([301, 302, 303, 307, 308].includes(status) && headers.location) {
        res.destroy()
        url = target(headers.location, url, options)
        continue
      }
      if (status !== 200) {
        res.destroy()
        throw new FetchError('network', `웹 서버가 ${status}로 답했다.`)
      }
      const type = pageType(headers['content-type'])
      if (!type) {
        res.destroy()
        throw new FetchError('broken', '글이나 PDF가 아니다.')
      }
      return { ...type, url: url.href, bytes: await body(res, signal) }
    }
    throw new FetchError('network', '주소가 계속 다른 곳으로 넘어간다.')
  } catch (e) {
    if (e instanceof FetchError) throw e
    if (timeout.aborted) throw new FetchError('timeout', '웹 글을 받는 시간이 지났다.')
    options.signal?.throwIfAborted()
    throw new FetchError('network', '웹 글을 받지 못했다.')
  }
}

/** 붙어도 되는 주소인가. 이름은 풀 때 다시 본다. */
function target(href: string, from: URL | undefined, { allow = isPublic, anyPort }: FetchOptions): URL {
  if (!URL.canParse(href, from)) throw new FetchError('network', '주소가 올바르지 않다.')
  const url = new URL(href, from)
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw blocked()
  if (!anyPort && !['', '80', '443'].includes(url.port)) throw blocked()
  // 숫자로 적은 주소는 이름 풀이를 거치지 않으므로 여기서 본다.
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && !allow(host)) throw blocked()
  return url
}

function request(url: URL, signal: AbortSignal, options: FetchOptions): Promise<http.IncomingMessage> {
  const { allow = isPublic, resolve = (host: string) => dns.lookup(host, { all: true }) } = options
  const lookup: LookupFunction = (host, { all }, done) => {
    resolve(host).then(
      (found) => {
        // 하나라도 공개 주소가 아니면 붙지 않는다.
        if (!found.length || found.some((a) => !allow(a.address))) done(blocked(), '')
        else if (all) done(null, found)
        else done(null, found[0]!.address, found[0]!.family)
      },
      (e: Error) => done(e, ''),
    )
  }
  const { get } = url.protocol === 'https:' ? https : http
  return new Promise((done, fail) => {
    const headers = {
      'user-agent': 'Mozilla/5.0',
      accept: 'text/html,*/*;q=0.8',
      'accept-encoding': 'gzip, deflate, br',
    }
    // 연결을 다시 쓰면 검사를 건너뛴다.
    get(url, { agent: false, lookup, signal, headers }, done).on('error', fail)
  })
}

function pageType(header = ''): Pick<Page, 'kind' | 'charset'> | undefined {
  const [type = ''] = header.split(';')
  const kinds = {
    'text/html': 'web',
    'application/xhtml+xml': 'web',
    'application/pdf': 'pdf',
    'text/plain': 'text',
    'text/markdown': 'text',
  } as const
  const kind = kinds[type.trim().toLowerCase() as keyof typeof kinds]
  const charset = /;\s*charset\s*=\s*"?([\w-]+)/i.exec(header)?.[1]
  return kind && { kind, ...(charset ? { charset } : {}) }
}

async function body(res: http.IncomingMessage, signal: AbortSignal): Promise<Buffer> {
  const unzip = {
    gzip: createGunzip,
    'x-gzip': createGunzip,
    deflate: createInflate,
    br: createBrotliDecompress,
  }[(res.headers['content-encoding'] ?? '').trim().toLowerCase()]
  const chunks: Buffer[] = []
  const collect = async (source: AsyncIterable<Buffer>) => {
    for await (const chunk of limited(source)) chunks.push(chunk)
  }
  if (unzip) await pipeline(res, limited, unzip(), collect, { signal })
  else await pipeline(res, collect, { signal })
  return Buffer.concat(chunks)
}

async function* limited(source: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  let size = 0
  for await (const chunk of source) {
    size += chunk.length
    if (size > PAGE_MAX) throw new FetchError('too_big', '웹 글이 너무 크다.')
    yield chunk
  }
}
