# 출처 고지

`@krill/orca-client`는 orca(https://github.com/stablyai/orca)의 클라이언트 코드를 고정 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`의 클론(`docs/references/orca`, 커밋하지 않음)에서 직접 import해 esbuild로 묶는다(`src/orca.ts`, `scripts/bundle.mjs`). 코드는 저장소에 복사하지 않았다. 묶을 때 클론이 고정 커밋인지 확인하고, 다르면 멈춘다.

클론 준비: `git clone https://github.com/stablyai/orca docs/references/orca && git -C docs/references/orca checkout 2bff2a6317e7cfbd7edc011fe96d4649975b696e` orca의 라이선스는 아래와 같다.

```
MIT License

Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 터널 클라이언트로 묶는 orca 파일(`src/orca.ts`의 터널 export)

- `src/main/browser/network/tunnels/browser-network-tunnel-client.ts`와 그것이 끌어오는 터널 프레임·스트림·흐름 제어 파일들
- `src/main/browser/network/tunnels/browser-network-tunnel-stream-state.ts`(흐름 제어 값)
- `src/main/browser/network/tunnels/remote-browser-socks-upstream.ts`(`pipeUpstreamToClient`)
- `src/shared/browser/runtime/browser-runtime-capabilities.ts`
- `src/shared/remote-runtime/protocol/workspace-ports-runtime-capabilities.ts`
- `src/shared/browser/client-hosting/browser-client-host-protocol.ts`(`BrowserNetworkTunnelEvent`)

모두 위 MIT 라이선스 아래 같은 고정 커밋에서 가져온다.
