import { createHash } from 'node:crypto'
import { route } from './route.js'

/** 미리 받는 파일 이름들로 캐시 버전을 만든다(순서와 무관). */
export function cacheVersion(files: readonly string[]): string {
  return createHash('sha256')
    .update([...files].sort().join('\n'))
    .digest('hex')
    .slice(0, 12)
}

/** 빌드 때 dist/sw.js로 내보낼 서비스 워커 본문. */
export function swSource(version: string, precache: readonly string[]): string {
  return `// krill 서비스 워커(빌드 때 생성). 앱 껍데기만 캐시하고 /api는 거치지 않는다.
const CACHE = ${JSON.stringify(`krill-${version}`)}
const PRECACHE = ${JSON.stringify(precache)}
const route = ${route.toString()}

self.addEventListener('install', (e) => {
  self.skipWaiting()
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)))
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith('krill-') && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method && req.method !== 'GET') return
  const kind = route(new URL(req.url), self.location.origin, req.mode === 'navigate')
  if (kind === 'shell') {
    e.respondWith(
      fetch(req).catch(() => caches.open(CACHE).then((c) => c.match('/index.html'))),
    )
  } else if (kind === 'cache') {
    e.respondWith(
      caches.open(CACHE).then((c) =>
        // 서버가 Vary: Origin을 보내도 해시 붙은 파일은 같으므로 Vary를 무시한다(모듈 요청은 Origin을 붙인다).
        c.match(req, { ignoreVary: true }).then(
          (hit) =>
            hit ||
            fetch(req).then((res) => {
              if (res.ok) c.put(req, res.clone())
              return res
            }),
        ),
      ),
    )
  }
})
`
}
