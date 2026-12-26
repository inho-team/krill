# 출처 고지

이 폴더의 Rust 코드는 같은 팀의 비공개 저장소 `inho-team/videos`의 `engine/`에서 가져왔다.

- 기준 커밋: `1157b625`
- 가져온 크레이트: `vengine-core`, `-error`, `-audio`, `-encode`, `-text`, `-image`, `-overlay`, `-policy`, `-narration`, `-render`, `-cli`와 장면 크레이트 10종(`crates/scenes/*`), `vengine-3d`의 GLB 렌더 부분
- 가져오지 않은 것: 3D의 CAD·물리·Blender 부분(`-cycles` 포함), 검수(`-qa`), 쇼츠(`-shorts`), 측정(`-measure`), 화면 목록(`-catalog`), 채널 테마와 그 그림·소리, 채널 설정, 표본, 운영 파이프라인

## 가져온 뒤 고친 것

| 대상        | 내용                                                                                   |
| ----------- | -------------------------------------------------------------------------------------- |
| 렌더        | 검수·화면 목록 의존을 끊었다. 렌더 기록의 해시(`proof`)는 `vengine-render`로 옮겼다 |
| 렌더        | 화자 검사를 하지 않는다. `render --progress`를 더했다                                  |
| 렌더        | 장면이 프레임을 그리지 못하면 렌더를 실패로 끝낸다(`SceneRenderer::failure`)             |
| 3D          | C++ 라이브러리(OpenCASCADE, openNURBS)와 rapier3d를 쓰지 않는다. `solid`·`operations`·`fillet`·`earthwork`·`physics`·`cycles`와 `.3dm`을 지웠다 |
| 3D          | GLB의 노드 하나를 고르는 `node`, 시각에 따라 노드를 바꾸는 `stages`, 비쳐 보이는 `opacity`를 더했다. 텍스처가 없는 재질의 금속성과 거칠기도 읽는다 |
| 검사        | 설명판 경고, 사실 확인, 화면 목록 검사를 지웠다. `screen` 값은 받기만 한다             |
| 테마        | 중립 테마를 내장했다. 테마 폴더나 채널 파일이 없으면 내장 테마를 쓴다                  |
| 기준값      | 내장 설정 파일을 없애고 음량 기준을 상수로 뒀다                                        |
| 엔딩 출처   | 채널 이름과 무관하게 모은다                                                            |
| 명령        | `check`, `render`, `frame`, `schema`, `narration split·draft`, `data fetch·imagery`만 남겼다 |
| 내레이션    | 문안(`prompt`), 합성 계획(`plan`)과 옛 모델 경로를 지웠다. 임시 음성을 220Hz 음에서 무음으로 바꿨다 |
| 명령        | `schema overlay`로 오버레이 종류와 필드를 보인다                                       |
| 시험        | 채널 이름을 중립 이름으로 바꿨다. 뺀 자료에 기대는 시험을 지우고 예제 회차 시험을 더했다 |

## 실행할 때 쓰는 외부 프로그램과 데이터

- FFmpeg(`ffmpeg` 명령과 라이브러리). 기기에 설치된 것을 쓰고 함께 배포하지 않는다.
- `narration split`: whisper-cli와 모델, `uv`로 받는 sherpa-onnx·praat-parselmouth·numpy, 3D-Speaker 화자 모델(`scripts/setup-voice.sh`)
- `data fetch`: Natural Earth 나라 경계와 음영기복(퍼블릭 도메인)
- `data imagery`: EOX Sentinel-2 cloudless, USGS, 브이월드 타일. 장면의 `credit`에 출처를 적는다.

Rust 의존 크레이트의 목록과 버전은 `Cargo.lock`에 있다.

## 가상 도시 장면

`vengine-cinematic/src/city.py`는 팀 저장소 `inho-team/videos`의 `1157b625`에서 `engine/ops/model3d/v3d/district.py`의 배치와 `cycles_render.py`의 건물, 재질, 대기 합성 코드를 가져와 수정했다. 회차에서 전달한 시각에 따라 카메라와 교통을 움직이고, 하나의 Blender 프로세스가 여러 프레임을 처리한다.

[Prithvi-Web/cinematic-city-blender](https://github.com/Prithvi-Web/cinematic-city-blender/tree/e507bb439a4e7f8b549265dad5738ed6b8b5b3d0)의 `source/assets/kit_roof.py`에서 배기구 단면을 가져왔다. `source/assets/traffic.py`의 차간 거리 계산을 차선별 정상 주행 속도 계산으로 단순화했고, 가감속 곡선을 카메라 이동에 적용했다. [MIT 라이선스 전문](crates/scenes/vengine-cinematic/LICENSE-Cinematic-City)을 앱에 함께 배포한다.
