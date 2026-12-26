// English server text and the Korean shown for it on a Korean screen. {0} is an argument; {0*} may itself be server text.
export const desktopKorean: [en: string, ko: string][] = [
  // browser-cdp.ts
  ['The iframe is gone', 'iframe이 사라졌다'],
  ['The page was closed', '페이지가 닫혔다'],
  // browser-host.ts
  ['Not connected yet.', '아직 이어지지 않았다.'],
  ['Could not open the route to the device: {0}', '기기로 가는 길을 열지 못했다: {0}'],
  ['The previous one has not finished yet.', '앞의 것이 아직 끝나지 않았다.'],
  [
    'Saved logins could not be opened yet. Answer the dialog on the Mac, then approve again.',
    '저장한 로그인을 아직 열지 못했다. 맥의 확인 창에 답한 뒤 다시 승인한다.',
  ],
  ['Not an agent page: {0}', '에이전트 페이지가 아니다: {0}'],
  ['Not my page: {0}', '내 페이지가 아니다: {0}'],
  ['Page not found: {0}', '페이지가 없다: {0}'],
  // browser-login.ts
  ['Cannot use localStorage', 'localStorage를 쓸 수 없다'],
  ['The blank page did not open', '빈 페이지가 열리지 않았다'],
  ['Could not copy the login info.', '로그인 정보를 복사하지 못했다.'],
  // extensions/index.ts
  ['Unknown format', '모르는 형식이다'],
  // google-auth.ts
  [
    'Check the connection result in the Pitter app. You can close this window.',
    'Pitter 앱에서 연결 결과를 확인해 주세요. 이 창은 닫아도 됩니다.',
  ],
  // login-store.ts
  ['Could not open saved logins', '저장한 로그인을 열지 못했다'],
  ['Could not save logins', '로그인을 저장하지 못했다'],
  // swipe/trackpad.ts
  ['Cannot receive events', '이벤트를 받을 수 없다'],
]
