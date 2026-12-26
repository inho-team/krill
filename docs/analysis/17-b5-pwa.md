# B5 PWA check results

- Date: 2026-12-19
- Design: [B5 PWA design](../superpowers/specs/2026-12-19-krill-b5-pwa-design.md), plan: [B5 plan](../superpowers/plans/2026-12-19-krill-b5-pwa.md)

## What was built

- **Install information:** `apps/web/public/manifest.webmanifest` (name `krill`, standalone window, `start_url` and `scope` `/`, color `#0E0F12`) with icons 192, 512 and maskable 512, plus an `apple-touch-icon` (180) for iOS. The icons are made from `krill-mark.svg` with `apps/web/scripts/make-icons.ts`.
- **Service worker:** at build time a Vite plugin (`apps/web/src/pwa/vite-plugin.ts`) creates `dist/sw.js`. On install it precaches `/`, `/index.html` and `/assets/*` except fonts. Fonts are cached when used. Navigation uses the network first and falls back to the cached shell. `/api` and other origins are not handled. The cache name is `krill-<12 characters of the hash of the precached files>`, and when a new build activates the old caches are deleted.
- **Registration condition:** registered only in remote (device cookie) use of the build. It is not registered in the Mac window (session token), with `?mock=1`, or on the development server.
- **Offline screen:** if whoami returns 401 or 403, the registration screen appears. For other failures (such as a 502 when krill is off behind Tailscale), network errors or non-JSON responses, it shows "Can't reach krill on your Mac" and a retry button. Before, the registration screen appeared in these cases too.
- **iPhone install notice:** the registration screen in iOS Safari (when not a standalone window) shows "First add this to your home screen, then enter the code in the added app". This is because a home screen app does not share cookies with Safari. It is not shown on Android.
- **Safe areas:** `viewport-fit=cover` and a `black-translucent` status bar. The root of the mobile screen has `env(safe-area-inset-*)` padding at the top and bottom, and the bottom tabs, sheets and settings are placed relative to the inner area.
- **Server:** the remote access listener adds `Cache-Control: no-cache` to `/sw.js` and `/manifest.webmanifest`.
- **Theme:** when the theme setting is light, `theme-color` changes to `#FAFAF8`.

## How to install

1. Turn on `Allow phones over Tailscale` in krill on the Mac and turn on Tailscale on the phone too (same as B1c).
2. **iPhone:** on the registration screen opened in Safari from the QR code, press Share → Add to Home Screen **before entering the code**. Open the added krill app and enter the same code (within 5 minutes).
3. **Android:** register in Chrome, then press the menu → Install app (or Add to Home screen). The cookie carries over, so there is no need to register again.

## Tests

| Test | Result |
| --- | --- |
| Unit (`pnpm --filter @krill/web test`) | 164 passed. Added route 4, service worker 9, manifest 2, boot and screens 9 |
| Server (`external.test.ts`) | `no-cache` on `sw.js`, the manifest and HTML; fetching without authentication |
| PWA e2e (`pnpm --filter @krill/web e2e:pwa`, preview of the build) | 4 passed: installable shell, offline → retry → registration screen, only the shell comes from the cache when reloading offline, a single `krill-` cache |
| Existing fake API e2e | 15 passed (mockup coordinates unchanged) |

The PWA e2e found one real defect, which was fixed. When the server sends `Vary: Origin`, precached `/assets` files did not match module requests that carry an Origin, so the screen was blank when offline. Cache lookups now use `ignoreVary` (safe because the file names carry a hash).

## Check over real Tailscale (emulation)

The e2e server was started with `KRILL_E2E_HOST=<device> KRILL_E2E_TAILSCALE=real` and checked at the real `https://<mac>.ts.net:47843`. It was also confirmed that the test worktree and the serve 47843 entry were removed afterwards.

- **Android Chrome (Playwright Chromium, Pixel 7):** CDP `Page.getInstallabilityErrors` returned an empty list (installable), no manifest errors, the service worker controls the page, no install notice → register in the app → Teams screen → reload offline → offline screen → retry online → back in the app.
- **iPhone Safari (Playwright WebKit, iPhone 15):** the install notice appeared on the registration screen.

## Fixed after the final review

- When krill was off and Tailscale returned 502, the service worker showed that error page as is. Now, if the navigation response is 5xx, it serves the cached shell and the app shows the offline screen.
- Fixed the old screen remaining after a new build, and the `index.html` that the server returned for a missing old asset being cached in place of JS. The remote access listener adds `no-cache` to HTML responses (including the SPA fallback). The service worker uses `cache: 'no-cache'` for precaching on install and for navigation, and does not put `text/html` responses in the asset cache.

## Remaining risks

- **A real "Add to Home Screen" could not be confirmed.** Xcode on this Mac has no Simulator app (GUI), so the simulator cannot be tapped (same as B1c). The Android SDK currently has no system image and no AVD (`krill-api36`). Running as a standalone window, cookie separation of the iOS standalone window, and padding for the notch and home indicator were therefore confirmed only with emulation and code. They need to be checked on a real device or after recreating the Android AVD.
- The 502 case, where krill on the Mac is off and only Tailscale serve remains, was confirmed only with unit tests (the real serve entry is removed when the server stops).
- Minor items deferred: alerts (`position: fixed`) can overlap the bottom tabs by about 20px in the iPhone standalone window. The logo on the offline screen is not cached and appears broken. If the Mac is asleep and does not answer, navigation waits for the TCP timeout. Saving to the asset cache was wrapped in `waitUntil`.
- On iOS, if you register in Safari first and add to the home screen later, you have to register once more in the app with a new code. The same phone may then appear twice in the list of registered phones.
