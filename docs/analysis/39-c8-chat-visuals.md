# 6-1단계: 채팅 시각화와 마크다운 결과

설계: [채팅 시각화와 마크다운](../superpowers/specs/2026-12-20-krill-chat-visuals-design.md) · 계획: [구현 계획](../superpowers/plans/2026-12-20-krill-chat-visuals.md)

## 전제 확인(2026-12-20)

### 그림 읽기

krill로 만든 시험용 Claude 채팅이 그림 폴더를 받고, 그 폴더에 쓴 HTML과 PNG를 krill의 연결로 읽는다.

| 기기 | 그림 HTML | 그림 안의 이미지 | `/clear` 뒤 앞 그림 |
| --- | --- | --- | --- |
| 맥북 | 됨 | 됨 | 명령이 거절돼 확인 못 함 |
| 맥미니 | 됨 | 됨 | 읽힘 |

`/clear`는 명령으로 보내는 글이어서 시험의 보내기로는 맥북에서 거절됐고, 맥미니에서는 뒤이은 차례가 시간 안에 끝나지 않았다. `/clear` 뒤에 만든 그림은 실제 화면에서 다시 확인한다. 파일서버는 에이전트 로그인이 풀려 있어 확인하지 않았다.

### 틀 격리

`spikes/c8-visual-frame/server.mjs`로 확인했다. `frame-src 'none'`을 meta로 넣은 화면에서 `sandbox="allow-scripts"` 틀을 띄우고, 틀이 스스로 주소 바꾸기·`data:` 이동·meta refresh·링크 누르기를 한다.

| 환경 | 격리된 틀이 뜬다 | 밖으로 나간 요청 |
| --- | --- | --- |
| Chromium 161 | 됨 | 0 |
| WebKit(Safari 27.2) | 됨 | 0 |
| Electron 45.8 | 됨 | 0 |
| iOS 시뮬레이터 Safari | 됨 | 0 |
| Android 에뮬레이터 Chrome 133 | 됨 | 0 |

Chromium, WebKit, Electron에서 `frame-src`를 빼면 세 요청이 모두 나간다. 막는 것은 `sandbox`가 아니라 `frame-src`다. Chromium 계열은 막힌 틀이 오류 화면으로 바뀌고, WebKit은 그림이 그대로 남는다.

## 화면 묶음 크기

| | 원본 | gzip |
| --- | --- | --- |
| 시작 전 | 1,071.08 kB | 298.02 kB |
| 마크다운 뒤 | 1,258.60 kB | 356.33 kB |
