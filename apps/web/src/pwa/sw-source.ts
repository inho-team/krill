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
  return `// Pitter 서비스 워커(빌드 때 생성). 앱 껍데기만 캐시하고 /api는 거치지 않는다.
const CACHE = ${JSON.stringify(`pitter-${version}`)}
const PRECACHE = ${JSON.stringify(precache)}
const route = ${route.toString()}

self.addEventListener('install', (e) => {
  self.skipWaiting()
  // HTTP 캐시에 남은 옛 파일을 새 캐시에 넣지 않도록 서버에 다시 묻는다.
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(PRECACHE.map((u) => new Request(new URL(u, self.location.origin), { cache: 'no-cache' })))),
  )
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => /^(pitter|krill)-/.test(n) && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  )
})

// 웹 푸시: 푸시마다 알림을 반드시 띄운다(iOS는 띄우지 않으면 구독을 끊는다).
self.addEventListener('push', (e) => {
  let d = {}
  try {
    d = (e.data && e.data.json()) || {}
  } catch (_) {
    d = {}
  }
  e.waitUntil(
    self.registration.showNotification(d.title || 'Pitter', {
      body: d.body || '',
      tag: d.tag || undefined,
      // 같은 tag로 바뀐 알림도 다시 울린다(Needs you 다음 Work done 등).
      renotify: !!d.tag,
      data: d.space ? { space: d.space } : d.chat ? { chat: d.chat } : undefined,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
    }),
  )
})

// 알림을 누르면 열린 Pitter 창을 앞으로, 없으면 새로 연다. 공간이나 채팅 알림이면 그것을 연다.
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const { space, chat } = e.notification.data || {}
  const path = space
    ? '/?space=' + encodeURIComponent(space)
    : chat
      ? '/?chatHost=' + encodeURIComponent(chat.hostId) + '&chat=' + encodeURIComponent(chat.sessionId)
      : '/'
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const mine = list.find((c) => c.url.startsWith(self.location.origin))
      if (!mine) return self.clients.openWindow(path)
      if (space) mine.postMessage({ type: 'open-space', space })
      else if (chat) mine.postMessage({ type: 'open-chat', chat })
      return mine.focus()
    }),
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method && req.method !== 'GET') return
  const kind = route(new URL(req.url), self.location.origin, req.mode === 'navigate')
  if (kind === 'shell') {
    // 네트워크 먼저. 닿지 않거나 5xx(Tailscale 너머 Pitter 꺼짐의 502 등)면 캐시한 껍데기를 띄워
    // 앱이 연결 안 됨 화면을 보이게 한다.
    const shell = () => caches.open(CACHE).then((c) => c.match('/index.html'))
    e.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((res) => (res.status >= 500 ? shell().then((hit) => hit || res) : res))
        .catch(shell),
    )
  } else if (kind === 'cache') {
    e.respondWith(
      caches.open(CACHE).then((c) =>
        // 서버가 Vary: Origin을 보내도 해시 붙은 파일은 같으므로 Vary를 무시한다(모듈 요청은 Origin을 붙인다).
        c.match(req, { ignoreVary: true }).then(
          (hit) =>
            hit ||
            fetch(req).then((res) => {
              // 없는 옛 자산에 서버가 index.html(200)로 답하면 JS 자리에 HTML이 캐시되므로 넣지 않는다.
              const html = (res.headers.get('content-type') || '').startsWith('text/html')
              if (res.ok && !html) e.waitUntil(c.put(req, res.clone()))
              return res
            }),
        ),
      ),
    )
  }
})
`
}
