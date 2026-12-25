# 영상 엔진 결과

2026-12-25에 macOS(arm64)와 Homebrew FFmpeg에서 확인했다. 설계는 [영상 엔진 설계](../superpowers/specs/2026-12-25-pitter-video-engine-design.md), 엔진의 출처와 고친 내용은 [packages/video-engine/NOTICE.md](../../packages/video-engine/NOTICE.md)에 있다.

## 바뀐 것

| 전 | 지금 |
| --- | --- |
| Pitter에서 영상을 만들 수 없었다 | `episode.json`과 문장별 WAV로 MP4, 자막, 음성 트랙을 만든다 |
| 엔진이 다른 저장소에만 있었다 | 엔진 소스(`packages/video-engine`)를 함께 빌드하고 맥 설치본에 싣는다 |
| 에이전트가 쓸 명령이 없었다 | `pitter video`와 스킬 `pitter-video`로 검사, 미리보기, 렌더, 녹음 나누기를 한다 |
| 화면이 없었다 | 레일의 영상 단추로 작업 목록과 진행률을 보고, 끝난 영상을 재생하고 내려받는다 |
| 워크플로에서 쓸 수 없었다 | `action.video` 노드가 렌더를 끝낸 뒤 다음 노드로 간다 |

가져온 것은 영상을 만드는 부분뿐이다. 3D 장면(`model3d`)은 GLB만 받도록 나중에 더했다([설계](../superpowers/specs/2026-12-25-pitter-video-3d-design.md)). 자동 검수, 쇼츠, 썸네일, 게시, 채널 테마와 채널 설정은 가져오지 않았다. 테마 파일이 없으면 엔진에 든 기본 테마로 그린다.

## 쓰는 법

```sh
node packages/video-engine/scripts/build.mjs        # 개발 실행용 엔진(out/bin/vengine)
pitter video status                                  # 엔진과 준비물
pitter video check episode.json --deep               # 렌더 전 검사
pitter video draft episode.json                      # 내레이션 전 임시 음성(draft/audio)
pitter video frame episode.json --at 2.0 --out f.png --audio draft/audio
pitter video model part.sculta                       # 3D 장면에 쓸 part.glb(사용자가 설치한 sculta로)
pitter video render episode.json --wait              # out.mp4, out.srt, out.*.wav, out.render-log.json
pitter video render episode.json --final --wait      # 장면 번호 없는 out.publish.mp4
```

- 명령과 화면은 Pitter 앱이 있는 맥에서만 된다. 다른 기기에 설치한 명령은 거절하고, 그 기기에는 스킬도 놓지 않는다.
- 렌더와 녹음 나누기는 한 번에 하나만 돈다. 나머지는 줄을 선다.
- 앱을 끄면 돌던 작업은 실패로 닫힌다. 다시 시작한다.
- 테마를 바꾸려면 데이터 폴더의 `video/themes/<channel>.toml`을 둔다.

## 확인한 것

| 확인 | 방법 | 결과 |
| --- | --- | --- |
| 엔진 빌드와 엔진 시험 | `cargo test --release --locked` | 통과 |
| 예제 회차를 임시 음성만으로 끝까지 렌더 | 엔진 시험 `example.rs`, 서버 시험 `video-engine.test.ts` | 1920×1080 MP4와 산출물 5종 |
| 렌더 중 취소 | 서버 시험, 실제 앱 | 작업이 `canceled`가 되고 엔진 프로세스가 남지 않는다 |
| 명령에서 화면까지 | 격리한 데이터 폴더로 띄운 앱에서 `status`·`draft`·`check`·`frame`·`render --wait` 뒤 화면에서 재생 | 통과(재생기가 1920×1080, 17.2초를 읽었다) |
| 워크플로 노드 | 같은 앱에서 수동 실행 | `action.video`가 끝난 뒤 다음 노드까지 `done`. 음성이 없으면 엔진 문구와 함께 실패 |
| 설치본 | `pnpm --filter @pitter/desktop dist` | `Resources/video/vengine`이 있고 `codesign --verify --deep --strict` 통과, 그 파일이 Homebrew FFmpeg를 읽어 실행된다 |
| 화면 | 단위 시험 `videos.test.tsx`, e2e `videos-mock` | 통과 |
| 전체 | `pnpm check` | 통과 |

## 알아 둘 것

- 엔진은 Homebrew FFmpeg 라이브러리를 그 경로(`/opt/homebrew/opt/ffmpeg/lib`)에서 읽는다. FFmpeg가 없는 맥에서는 화면과 `status`가 이유를 알린다. FFmpeg의 주 버전이 바뀌면 엔진을 다시 빌드해야 한다.
- 글꼴은 기기의 Pretendard를 쓰고, 없으면 시스템 글꼴로 그린다. 같은 회차도 기기에 따라 글자 모양이 다를 수 있다.
- `action.video` 노드는 회차 폴더의 `audio/`를 읽는다. 음성 폴더를 따로 고르는 설정은 없다.
- `pitter video model`은 `sculta`와 `node`를 `/opt/homebrew/bin`, `/usr/local/bin`과 앱의 PATH에서만 찾는다. nvm처럼 다른 곳에 설치했다면 Finder에서 켠 앱은 찾지 못하고, 찾은 폴더를 알리는 오류를 낸다.
- 녹음 나누기에는 whisper-cli와 모델, `uv`가 필요하다. 이 문서의 확인에는 넣지 않았다(가짜 엔진으로 한 서버 시험만 있다).
- 데스크톱의 Electron 시험은 다른 작업으로 기기가 바쁠 때 시간 초과로 흔들린다. `vitest run --dir test --no-file-parallelism`으로 하나씩 돌리면 통과한다.
- 화면이 그대로인지 보는 엔진 시험은 Pretendard로 그린 값과 견준다. 글꼴이 없는 기기에서는 실패하므로 CI가 먼저 글꼴을 설치한다.
- 작업 목록은 `pitter.db`의 `video_jobs` 테이블(스키마 3단계)에 둔다.
