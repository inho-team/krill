# 영상 엔진 (vengine)

장면 JSON(`episode.json`)과 문장별 내레이션 WAV로 MP4, 자막(SRT), 음성 트랙을 만든다. Pitter 서버가 자식 프로세스로 실행한다. 출처와 가져온 뒤 고친 내용은 [NOTICE.md](NOTICE.md)에 있다.

## 빌드와 시험

macOS에서 Rust와 Homebrew FFmpeg(`brew install ffmpeg`)가 필요하다. FFmpeg가 다른 곳에 있으면 `FFMPEG_DIR`로 알린다.

```sh
node packages/video-engine/scripts/build.mjs   # out/bin/vengine
cd packages/video-engine && CARGO_TARGET_DIR=out/target cargo test --release --locked
```

`pnpm check`는 이 폴더를 빌드하지 않는다. CI는 맥 전용 단계에서 시험한다.

## 명령

| 명령                                    | 하는 일                                                        |
| --------------------------------------- | -------------------------------------------------------------- |
| `vengine schema [종류] [--json]`        | `episode.json`의 필드, 장면 종류와 오버레이(`overlay`)         |
| `vengine check <episode> [--deep] [--json]` | 렌더 전 검사. 문제가 있으면 종료 코드 2                    |
| `vengine frame <episode> --at <시각> --out <png>` | 한 시각의 프레임                                     |
| `vengine render <episode> [--progress]` | MP4·SRT·WAV·렌더 기록. `--no-page-numbers`면 장면 번호를 끈다  |
| `vengine narration draft <episode>`     | 내레이션 전 확인용 무음 WAV(`draft/audio`)                     |
| `vengine narration split <wav> <episode>` | 통짜 녹음을 문장별 WAV로 나눈다. 일치도가 낮으면 종료 코드 3 |
| `vengine data fetch`, `data imagery <episode>` | 지도 장면의 원본 데이터와 위성 사진 타일                |

종료 코드는 0 성공, 1 오류, 2 검증 실패, 3 분할 일치도 낮음이다.

`render --progress`는 표준 오류에 `{"type":"progress","frame":n,"total":N}`을 1초에 한 번 이하로 쓴다.

## 예제

```sh
V=packages/video-engine/out/bin/vengine
cp -R packages/video-engine/examples/hello /tmp/hello
$V narration draft /tmp/hello/episode.json
$V check /tmp/hello/episode.json --audio /tmp/hello/draft/audio --deep
$V render /tmp/hello/episode.json --audio /tmp/hello/draft/audio
```

소재를 단계별로 깎는 예제는 `examples/milling`에 있다.

3D 장면은 `examples/model3d`에 있다. `bracket.glb`는 `bracket.sculta`에서 만들었다. 모델을 고치면 다시 만든다(Sculta 0.4.7).

```sh
cd packages/video-engine/examples/model3d
sculta eval --unit mm --scene --strict --out bracket.glb bracket.sculta
```

## 테마와 글꼴

`--themes <폴더>`를 주고 그 폴더에 `<channel>.toml`이 있으면 그 테마를 쓴다. 없으면 내장 테마([default.toml](crates/vengine-core/themes/default.toml))를 쓴다. 테마 파일의 형식은 `crates/vengine-core/src/theme.rs`에 있다.

글꼴은 `~/Library/Fonts`의 Pretendard를 쓰고, 없으면 시스템의 AppleSDGothicNeo로 그린다.

## 준비물

| 쓰는 곳           | 준비물                                                                    |
| ----------------- | ------------------------------------------------------------------------- |
| 모든 명령         | `ffmpeg`(PATH)와 FFmpeg 라이브러리                                        |
| `map` 장면        | `vengine data fetch`(캐시는 `~/.cache/video-engine`, `VENGINE_CACHE_DIR`로 바꾼다) |
| `model3d` 장면    | GPU(Metal). 모델은 GLB로 준비한다. 만들 때 쓴 Sculta는 렌더에 필요 없다    |
| `narration split` | whisper-cli와 모델, `uv`, 화자 모델(`scripts/setup-voice.sh`)             |

## 구조

| 크레이트                                                   | 하는 일                                             |
| ---------------------------------------------------------- | --------------------------------------------------- |
| `vengine-core`, `-error`, `-audio`, `-encode`, `-policy`   | 장면 모델·검증, 타임라인, 효과, 오디오, 인코딩      |
| `vengine-text`, `-image`, `-overlay`                       | 한글 글자, 그림 읽기, 자막과 장면 번호              |
| `crates/scenes/*`                                          | 장면 종류별 그리기([README](crates/scenes/README.md)) |
| `vengine-3d`                                               | `model3d` 장면: GLB 읽기, 부품·단계·카메라 움직임, GPU 렌더 |
| `vengine-narration`                                        | 문장 WAV 나누기·정렬, 화자 검사                     |
| `vengine-render`                                           | 장면 등록표, 스키마, 검증, 렌더, 렌더 전 검사       |
| `vengine-cli`                                              | 실행 파일 `vengine`                                 |

새 장면 종류는 그 크레이트에 `KindDef`를 두고 `vengine-render/src/registry.rs`의 `kinds()`에 한 줄을 더한다.

## 가상의 강남 대로를 렌더링한다

[예제 회차](examples/cinematic/episode.json)의 `cinematic` 장면은 Blender 5.3의 Cycles를 사용한다. 도시 생성 코드는 엔진에 포함된다. Blender는 환경 변수 `BLENDER`, 기본 앱 경로 `/Applications/Blender.app/Contents/MacOS/Blender`, PATH의 `blender` 순으로 찾는다. 다른 장면에는 Blender가 필요 없다.

```sh
cd packages/video-engine
out/bin/vengine schema cinematic
ep=examples/cinematic/episode.json
audio=examples/cinematic/draft/audio
out/bin/vengine narration draft "$ep"
out/bin/vengine check "$ep" --audio "$audio" --deep
out/bin/vengine frame "$ep" --audio "$audio" --at 1 --out out/city.png
out/bin/vengine render "$ep" --audio "$audio" --progress --out out/city.mp4
```

`check --deep`은 장면 설정을 검사한다. Blender는 첫 프레임에서 실행된다. `quality`가 `draft`이면 4샘플로 건물을 단순하게 그리고, `cinematic`이면 24샘플로 외벽과 옥상을 더 자세히 그린다. 실제 지리 데이터는 사용하지 않는다. 차량은 차선별로 일정한 속도로 달리고 보행자는 보도 위에서 움직인다. 신호와 차선 변경은 모사하지 않는다.

렌더링을 다시 시작하면 `$VENGINE_CACHE_DIR/cinematic`(기본 `~/.cache/video-engine/cinematic`)에 저장한 PNG를 재사용한다. 설정이나 해상도, 장면 길이, 생성 코드가 바뀌면 다시 그린다. 캐시에는 자동 용량 제한이 없으므로 긴 영상은 여유 공간을 확인한다.
