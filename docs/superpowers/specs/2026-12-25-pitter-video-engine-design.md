# Pitter 영상 엔진 설계

- 날짜: 2026-12-25
- 상태: 구현함(2026-12-25). 결과는 [영상 엔진 결과](../../analysis/49-video-engine.md)
- 원본: 비공개 저장소 `inho-team/videos`의 `engine/`(커밋 `1157b625`)

## 의도

Pitter에서 영상을 만들 수 있게 한다. 장면 JSON(`episode.json`)과 문장별 내레이션 WAV를 주면 MP4, 자막(SRT), 음성 트랙이 나온다. 에이전트는 `pitter video` 명령으로, 워크플로는 노드로, 사용자는 웹 화면으로 같은 엔진을 쓴다.

videos 저장소의 제작 체계를 모두 옮기지 않는다. 영상을 만드는 엔진만 옮긴다. 기획, 자료 수집, 검수, 쇼츠, 썸네일, 게시는 이번 범위가 아니다.

## 사용자가 정한 것

| 항목       | 결정                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------- |
| 넣는 방식  | 엔진 Rust 소스를 Pitter 저장소로 복사한다                                                      |
| 공개 범위  | 코드만 공개한다. 채널 테마, 오프닝 그림, 효과음, 채널 설정은 가져오지 않고 중립 기본 테마를 둔다 |
| 기능 범위  | 검사, 렌더, 한 장 미리보기, 필드 목록, 내레이션 분할과 임시 음성                               |
| 노출 위치  | 서버 API와 `pitter video` 명령, 워크플로 노드, 웹 화면                                         |
| ffmpeg     | 기기에 설치된 것을 쓴다. 우선 macOS arm64에서만 동작한다                                       |
| 작업 방식  | 설계 승인 뒤 구현한다. 푸시와 병합은 따로 허락받는다                                           |

## 확인한 사실

엔진 쪽(원본 커밋 기준, 코드를 읽어 확인했고 빌드하지 않았다).

- 엔진은 Rust 워크스페이스다. 크레이트 약 27개, 약 8만 줄이다.
- `vengine-render`가 `vengine-qa`에서 꼭 필요로 하는 것은 입력과 산출물의 해시를 만드는 `proof`(약 35줄)뿐이다. 나머지 사용처는 경고와 특정 채널 전용 검사다.
- 장면의 `screen` 필드는 선택이다. 화면 목록(`vengine-catalog`) 없이도 검사와 렌더가 된다.
- `vengine-policy`가 빌드 때 채널 설정 파일과 기준값 파일을 내장한다. 렌더에 꼭 필요한 값은 음량 목표(-14 LUFS)와 최대 피크(-1.5 dB) 둘이다.
- 테마는 `<테마 폴더>/<channel>.toml`로 찾는다. 파일이 없으면 렌더가 실패한다. 기본 테마 폴더는 빌드한 소스 위치로 고정된다.
- 글꼴 가족 이름 `Pretendard`가 코드에 고정돼 있다. 없으면 AppleSDGothicNeo로 대체한다.
- 엔딩 출처를 만드는 코드가 채널 이름 4개를 하드코딩한다. 다른 이름이면 출처가 조용히 빠진다.
- `render`는 진행률을 출력하지 않고 `--json`도 없다. `check`, `frame`, `schema`는 `--json`이 있다.
- 종료 코드는 0 성공, 1 오류, 2 검증 실패, 3 분할 일치도 낮음이다.
- 60초 이상인 가로·단일 화자 렌더는 `uv`로 도는 파이썬 화자 검사를 거치고, 끄는 옵션이 없다.
- `narration split`은 ffmpeg, whisper-cli, `uv`(Python 3.12), 화자 모델이 필요하다.
- `map` 장면은 `data fetch`로 받은 지도 데이터가 있어야 한다.
- `footage` 장면은 FFmpeg 라이브러리에 링크한다(기능 플래그 `footage`, 기본 켜짐).
- 엔진 시험의 상당수가 채널 테마, 화면 목록 예시, 큰 표본 폴더(4.9GB)에 기댄다.

Pitter 쪽.

- 저장소에 Rust 소스가 없다. CI에도 cargo 단계가 없다.
- 서버가 자식 프로세스를 직접 띄우는 본보기는 `cloudflared.ts`다. 워크플로의 `action.shell`은 프로세스를 띄우지 않고 에이전트에게 글을 보낸다.
- 서버에 디스크의 큰 파일을 내려주는 API가 없다. 맥 창의 `<video>`는 Bearer 헤더를 붙이지 못한다.
- 새 영역의 저장은 표를 만들지 않고 `docs` 표를 쓴다.
- 워크플로 실행에는 노드 결과를 다음 노드로 넘기는 자리가 없다.
- 모바일 웹은 동결됐다(2026-12-23 결정).
- 컴파일한 실행 파일을 데스크톱 앱에 직접 넣은 예가 없다.
- 앱이 있는 컴퓨터에서만 쓰는 명령의 본보기는 `pitter browser`다.

## 접근 방식

```
웹 화면 ─┐
pitter video ─┼─▶ 서버 VideoService ─▶ vengine(자식 프로세스) ─▶ MP4·SRT·WAV
워크플로 노드 ─┘        │
                        └─ 작업 기록(docs 표), 진행 소식(WebSocket)
```

엔진은 명령 줄 실행 파일로 둔다. 서버는 인자 배열로 실행하고 종료 코드와 출력으로 결과를 읽는다. 엔진을 Node 모듈로 묶지 않는다.

## 엔진 (`packages/video-engine`)

### 가져오는 것과 빼는 것

| 구분   | 크레이트                                                                                                                     |
| ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| 가져옴 | `vengine-core`, `-error`, `-audio`, `-encode`, `-text`, `-image`, `-overlay`, `-policy`, `-narration`, `-render`, `-cli`      |
| 가져옴 | 장면 10종: `map`, `chart`, `board`, `footage`, `document`, `flow`, `panels`, `title`, `cuts`, `backdrop`                     |
| 뺌     | `vengine-3d`, `-cycles`, `-qa`, `-shorts`, `-measure`, `-catalog`                                                            |
| 뺌     | 채널 테마와 그 그림·소리, 채널 설정, 화면 목록 데이터, 표본 폴더, 운영 파이프라인(`ops`), 기준본 도구                        |

크레이트 이름과 실행 파일 이름 `vengine`은 그대로 둔다. 원본의 수정을 다시 가져올 때 차이를 줄인다.

### 남기는 명령

`check`, `render`, `frame`, `schema`, `narration split`, `narration draft`, `data fetch`, `data imagery`.

`data` 두 명령은 처음 정한 범위에 없었다. 지도 장면이 이 데이터 없이는 그려지지 않고 오류 문구도 이 명령을 안내하므로 남긴다.

### 복사본에서 고치는 것

| 대상             | 바꾸는 내용                                                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 검수 의존        | `proof`를 `vengine-render`로 옮긴다. 설명판 경고, 사실 확인, 역사 대조는 지운다                                              |
| 화면 목록 의존   | `--catalog`와 `screen` 검증을 지운다. `screen` 값은 받되 쓰지 않는다                                                         |
| 3D               | `model3d` 기능과 의존성 줄을 지운다. `model3d` 장면은 지원하지 않는다는 검증 오류를 낸다                                     |
| 기준값           | 내장 파일을 없애고 음량 목표와 최대 피크를 코드 상수로 둔다. 채널별 설정 조회는 지운다                                       |
| 테마             | 중립 테마 하나를 실행 파일에 내장한다. `<channel>.toml`이 없으면 내장 테마를 쓴다                                            |
| 테마 폴더        | 소스 위치 기본값을 없앤다. `--themes`가 없으면 내장 테마만 쓴다                                                              |
| 엔딩 출처        | 채널 이름과 무관하게 출처를 모은다                                                                                           |
| 렌더 진행률      | `render --progress`를 더한다. stderr에 `{"type":"progress","frame":n,"total":N}` 한 줄씩, 1초에 한 번 이하로 낸다            |
| 렌더의 화자 검사 | 렌더에서는 하지 않는다. `narration split`에서는 그대로 한다                                                                  |
| 안내 문구        | 지운 명령과 videos 저장소 경로를 가리키는 문구를 고친다                                                                      |
| 내장 파일        | `narration prompt` 전용 내장 파일과 그 명령을 지운다. 화자 검사 스크립트는 `packages/video-engine` 안으로 옮긴다             |

### 빌드와 시험

- `packages/video-engine`은 `package.json` 없는 폴더다(`packages/screen-mac`과 같다).
- 빌드 스크립트 `scripts/build.mjs`가 `cargo build --release --locked`를 돌린다. 산출물은 `out/target`에 둔다. 무시 목록을 바꾸지 않는다.
- 빌드에는 Rust와 Homebrew ffmpeg가 필요하다.
- 가져온 크레이트의 시험 가운데 채널 테마, 화면 목록, 표본 폴더에 기대는 것은 중립 테마로 고치거나 지운다.
- `cargo test`는 `pnpm check`에 넣지 않는다. CI에 맥 전용 단계로 둔다(Swift 시험과 같은 방식).
- 서버와 명령의 시험은 가짜 실행기로 돈다. 엔진이 없어도 `pnpm check`가 통과한다.
- 출처는 `packages/video-engine/NOTICE.md`에 원본 저장소와 커밋, 고친 내용을 적는다.

## 서버

### VideoService (`packages/server/src/video.ts`)

- 오래 도는 일(`render`, `split`)은 작업으로 만든다. 한 번에 하나만 돌리고 나머지는 줄을 선다.
- 짧은 일(`check`, `frame`, `schema`, `draft`)은 요청 안에서 끝낸다. 제한 시간은 60초다.
- 실행은 `cloudflared.ts`를 따른다. 셸 없이 인자 배열로 띄운다. 취소는 그 PID에만 SIGTERM을 보내고 5초 뒤 SIGKILL을 보낸다.
- 작업은 `docs` 표의 `kind='video'`에 둔다. 끝난 작업은 50개만 남긴다. 산출물 파일은 지우지 않는다.
- 앱을 다시 켜면 돌던 작업을 실패로 닫는다. 서버를 끌 때 도는 엔진을 끝낸다.
- 엔진 경로와 사용자 테마 폴더(`<데이터 폴더>/video/themes`)는 `startPitterServer` 옵션으로 받는다.

### 작업

```ts
type VideoJob = {
  id: string
  kind: 'render' | 'split'
  episode: string // episode.json 절대 경로
  status: 'queued' | 'running' | 'done' | 'failed' | 'canceled'
  progress?: { frame: number; total: number }
  outputs?: { name: string; bytes: number }[] // out.mp4, out.srt …
  error?: { code: number; message: string } // 엔진 종료 코드와 마지막 문구
  createdAt: number
  startedAt?: number
  endedAt?: number
}
```

### 라우트

| 메서드와 경로                          | 하는 일                                         |
| -------------------------------------- | ----------------------------------------------- |
| `GET /video/status`                    | 엔진, ffmpeg, whisper-cli, uv가 있는지 알려 준다 |
| `GET /video/schema`                    | 필드 목록                                       |
| `POST /video/check`                    | 검사 결과(오류와 경고)                          |
| `POST /video/frame`                    | 한 장을 PNG로 만들어 경로와 시각을 돌려준다     |
| `POST /video/draft`                    | 임시 음성을 만든다                              |
| `POST /video/jobs`                     | 렌더나 분할 작업을 만든다                       |
| `GET /video/jobs`, `GET /video/jobs/:id` | 작업 목록과 하나                              |
| `POST /video/jobs/:id/cancel`          | 취소                                            |
| `POST /video/jobs/:id/link`            | 산출물을 받을 주소를 만든다                     |
| `GET /video/file/:token`               | 산출물을 내려준다(Range 지원)                   |

- 화면에는 `video.changed` 메시지로 작업 목록을 민다. 진행률은 1초에 한 번 이하로 민다.
- 화면용 라우트는 `createApi`에 둔다. 폰에서도 같은 API를 쓸 수 있다. 화면은 이번에 넓은 화면에만 만든다.
- 명령용 라우트는 `/cli/v1/video/*`에 둔다. 앱이 있는 컴퓨터에서 부른 것만 받는다(`pitter browser`와 같다).

## 명령 (`pitter video`)

```
pitter video status
pitter video schema [종류] [--json]
pitter video check <episode.json> [--deep] [--json]
pitter video frame <episode.json> --at <시각> --out <png>
pitter video draft <episode.json>
pitter video render <episode.json> [--out <mp4>] [--audio <폴더>] [--final] [--wait]
pitter video split <episode.json> --take <wav> [--wait]
pitter video jobs [--json]
pitter video show <작업> [--json]
pitter video wait <작업>
pitter video cancel <작업>
```

- `--final`은 장면 번호를 끈다(게시본). 없으면 번호를 그린다(검토본).
- `--wait`와 `wait`는 50초 단위로 나눠 묻는다(`pitter task`와 같다).
- 종료 코드는 `pitter`의 관례를 따른다. 0 성공, 1 실패, 2 사용법 오류다. 엔진의 종료 코드는 결과에 담는다.
- 다른 기기에 설치된 명령에서는 거절한다. 스킬 `pitter-video`도 다른 기기로 보내지 않는다.
- 스킬 본문은 `episode.json` 쓰는 법을 싣지 않는다. `pitter video schema`로 읽게 한다.

## 워크플로 노드 (`action.video`)

- config는 `episode`(절대 경로, `{{ticket.*}}` 변수 가능), `final`(게시본 여부), `timeoutMin`(기본 60)이다.
- 렌더 작업을 만들고 끝날 때까지 기다린다. 성공하면 다음 노드로 간다. 실패하면 실행이 실패로 끝난다.
- 실행을 취소하면 렌더 작업도 취소한다.
- 만든 파일의 경로를 다음 노드로 넘기지 않는다. 산출물 위치는 `episode.json` 옆으로 정해져 있다.

## 웹 화면

- 레일에 Videos 단추를 두고 대화상자로 연다(`Schedule`과 같은 방식).
- 왼쪽은 작업 목록이다. 상태를 모양과 글자로 함께 보이고, 도는 작업은 진행률을 보인다. 순서는 만든 시각이고 상태가 바뀌어도 바꾸지 않는다.
- 오른쪽은 고른 작업이다. 끝난 렌더는 영상을 재생하고 산출물 목록을 보인다. 실패한 작업은 엔진 문구를 보인다.
- 새 렌더는 `episode.json` 경로를 적고, 먼저 검사 결과를 보인 뒤 시작한다.
- 엔진이나 ffmpeg가 없으면 시작 단추를 끄고 옆에 이유를 적는다.
- 영상은 `link`로 받은 주소로 재생한다.
- 640px 이하 화면(`MobileApp`)에는 넣지 않는다.

## 안전

- 엔진은 사용자 권한으로 돌고 `episode.json`이 가리키는 파일을 읽는다. 명령용 라우트는 앱이 있는 컴퓨터에서만 받는다.
- 산출물 주소의 토큰은 작업 하나의 파일 하나에만 쓰이고 10분 뒤 만료된다. 토큰과 경로를 로그에 남기지 않는다.
- 내려주는 파일은 그 작업의 산출물 목록에 있는 것만이다. 요청의 경로를 그대로 쓰지 않는다.
- 엔진의 인자는 배열로 넘긴다. 셸을 거치지 않는다.
- 채널 테마와 채널 설정은 공개 저장소에 들어가지 않는다. 복사한 뒤 채널 이름과 개인 경로가 남지 않았는지 검색으로 확인한다.

## 실패했을 때

| 경우                         | 보이는 것                                                 |
| ---------------------------- | --------------------------------------------------------- |
| 엔진 실행 파일이 없다        | `status`가 알리고 작업을 만들지 않는다                    |
| ffmpeg가 없다                | 같은 방식으로 알리고 설치 방법을 적는다                   |
| 검증 오류(종료 코드 2)       | 엔진이 낸 줄별 문구를 그대로 보인다                       |
| 문장 WAV가 없다              | 엔진 문구와 함께 `draft`나 `split`을 안내한다             |
| 지도 데이터가 없다           | 엔진 문구를 그대로 보인다(`data fetch` 안내가 들어 있다)  |
| 분할 준비물이 없다           | whisper-cli, uv 가운데 없는 것을 알린다                   |
| 분할 일치도가 낮다(코드 3)   | 작업은 `done`이고 경고로 표시한다                         |
| 앱이 꺼졌다                  | 다시 켤 때 돌던 작업을 실패로 닫는다                      |

## 내 판단

- **화면 목록을 뺀다.** 채널 제작 기준에 묶인 자료이고 렌더에 필요하지 않다.
- **렌더에서 화자 검사를 뺀다.** 파이썬 환경과 화자 모델이 있어야 렌더가 되는 것을 피한다. 분할에서는 음성을 자르는 판단에 쓰이므로 남긴다.
- **글꼴을 넣지 않는다.** 기기에 Pretendard가 있으면 쓰고 없으면 시스템 글꼴로 그린다.
- **영상 재생은 짧은 서명 주소로 한다.** 맥 창에 쿠키를 심는 새 인증 길을 만들지 않는다.
- **노드 결과를 넘기지 않는다.** 워크플로 실행 구조를 넓히는 일이라 따로 다룬다.
- **한 번에 하나만 렌더한다.** 렌더가 CPU를 모두 쓴다.

## 이번에 하지 않는 것

- 3D 장면, 자동 검수, 쇼츠 파생, 썸네일, 게시
- 화면 목록과 채널 테마
- TTS 합성(내레이션 WAV는 사용자가 준비한다)
- 다른 기기에서 렌더하기, Windows와 Linux
- 폰 화면
- 앱에 ffmpeg 넣기
- videos 저장소와 자동으로 맞추기

## 순서

묶음마다 실제로 써 볼 지점을 둔다.

| 묶음 | 내용                                                         | 써 볼 지점                                   |
| ---- | ------------------------------------------------------------ | -------------------------------------------- |
| V1   | 엔진 복사와 정리, 중립 테마, 진행률, 빌드, 엔진 시험         | 예제 회차를 `vengine render`로 MP4까지 만든다 |
| V2   | 서버 VideoService와 라우트, `pitter video`, 스킬, 앱에 포함  | 설치한 앱에서 `pitter video render --wait`   |
| V3   | 웹 화면                                                      | 앱에서 렌더를 시작하고 결과를 재생한다       |
| V4   | 워크플로 노드                                                | 수동 실행 워크플로로 렌더한다                |

## 구현의 첫 작업에서 확인할 것

- 가져올 크레이트 안에 다른 곳에서 가져온 코드와 그 라이선스가 있는지
- 엔딩 출처 코드가 채널 이름으로 무엇을 가르는지
- 임시 음성(`draft`)만으로 예제 회차가 끝까지 렌더되는지
- 내장 테마만으로 모든 장면 종류가 그려지는지
- 앱 서명(adhoc)이 `Resources` 안의 실행 파일까지 덮는지
- 설치본의 엔진이 Homebrew ffmpeg 라이브러리를 찾는지

## 완료 기준

- 깨끗한 체크아웃에서 `scripts/build.mjs`로 엔진이 빌드되고 CI의 엔진 시험이 통과한다.
- 저장소에 채널 테마, 채널 설정, 채널 이름, 개인 경로가 없다.
- 설치한 앱에서 예제 회차를 `pitter video render --wait`로 MP4까지 만들고, 웹 화면에서 진행률을 보고 재생한다.
- 렌더 중 취소하면 엔진 프로세스가 끝나고 작업이 `canceled`가 된다.
- 수동 실행 워크플로의 `action.video` 노드가 렌더를 끝내고 다음 노드로 간다.
- `pnpm check`가 통과한다.
