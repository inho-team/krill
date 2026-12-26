# krill B5 PWA design (short version)

- Date: 2026-12-19
- Status: approved by the user (2026-12-19)
- Parent design: [2026-12-18-krill-design.md](2026-12-18-krill-design.md), section 7

## Intent

On the phone, use krill as an app installed on the home screen (PWA) instead of a browser tab. Away from home, connect to the external address from B1c (`https://<mac>.ts.net:47843`) with Tailscale turned on on the phone, as now (user decision). The PWA is also the base for the later web push bundle (iPhone web push works only in home screen apps).

## Goals, non-goals, anti-goals

- **Goals:** add to the home screen in iOS Safari and Android Chrome, open in a standalone window (no address bar), register the device and use the current mobile screens as they are.
- **Non-goals:** a path in without Tailscale (done in the Cloudflare access bundle), web push (web push bundle), working offline.
- **Anti-goals:** the service worker caches API or terminal responses or old screens and hides the Mac's changed state. An old screen keeps showing after an update.

## Approach

1. **A hand-written manifest + a small service worker (chosen).** Adds no dependencies and controls exactly what is cached.
2. `vite-plugin-pwa` (Workbox). Convenient, but its defaults cache broadly, so many settings must be removed to avoid the anti-goals.
3. A manifest without a service worker. Hard to meet Android Chrome's install conditions and to show an offline notice.

## Decided

- **Manifest:** name `krill`, `display: standalone`, `start_url: /`, `scope: /`. `theme_color` and `background_color` are the mockup's `--bg` (dark `#0E0F12`, light `#FAFAF8`). `apple-touch-icon` and `apple-mobile-web-app-*` meta tags for iOS, and handling of the status bar area (safe-area).
- **Icons:** make the 192, 512, maskable and 180 (apple) PNGs from `public/krill-mark.svg`.
- **Service worker:** caches only the built app shell (HTML, JS, CSS, fonts, icons). `/api/` and WebSocket do not go through it. HTML uses the network first and falls back to the cached shell on failure. When a new build arrives, it takes over on the next launch (old caches are deleted).
- **Not connected screen:** if the shell loads but cannot reach the server, show "Cannot connect to the Mac" (with advice to check that Tailscale is on and the Mac is awake) and a retry button. Korean and English.
- **Registration flow:** an iPhone home screen app does not share cookies with Safari. So when the standalone window has no registration cookie, it shows a code entry screen, and you register by typing the 8-character code from krill on the Mac inside the app. The registration screen opened in Safari by QR says "If you add this to the home screen, you register once more inside the app".
- **Server:** static files already go out from the external listener without authentication (`packages/server/src/external.ts`). Just check the MIME type of `manifest.webmanifest` and `Cache-Control: no-cache` for `sw.js`, and fix them if needed.
- **Mac window (Electron):** does not register the service worker (only external addresses do).
- **Checks:** in Safari on an iOS simulator and Chrome on an Android emulator, use the real Tailscale address to go through install → standalone window → registration inside the app → terminal and agent screens → the not connected screen after stopping the server → picking up a new build. The mock e2e covers the manifest, service worker registration, and not caching `/api`.
- **Order:** start after B4 is finished.

## Left to the builder

How the icon PNGs are made, how service worker caches are named and versioned, the detailed layout of the not connected screen (using mockup tokens), and copy for screens not in the mockup.
