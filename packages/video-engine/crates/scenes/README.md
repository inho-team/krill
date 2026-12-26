# 장면 크레이트 (scenes 모듈)

장면 종류마다 크레이트 하나를 둔다. 모두 `vengine-core`(영상 제작 바탕)와 공통 층(`vengine-policy`, `vengine-measure`)에만 기대고, 서로는 아래 표의 경우에만 기댄다. 검사: `engine/ops/tests/test_modules.py`(scenes 크레이트는 이 폴더에 있어야 하고, core·scenes·공통 층에만 기댄다).

| 크레이트 | 장면 종류 |
|---|---|
| `vengine-cinematic` | `cinematic`(Blender Cycles로 그리는 가상 도시) |
| `vengine-map` | `map` |
| `vengine-chart` | `chart` |
| `vengine-board` | `board` |
| `vengine-footage` | `footage`(FFmpeg C++ 디코더) |
| `vengine-document` | `document` |
| `vengine-flow` | `flow` |
| `vengine-panels` | `panels` |
| `vengine-title` | `title`, `card` |
| `vengine-cuts` | 장면 안 컷 전환(`cuts[]`) |
| `vengine-backdrop` | 장면 종류 없음. `chart`·`flow`·`card`가 함께 쓰는 흐린 사진·영상 배경(`backdrop`) |

새 장면 종류를 더하는 방법은 `packages/video-engine/README.md`를 본다.

## 장면끼리 기대는 곳: footage

| 쓰는 쪽 | 쓰는 것 | 하는 일 |
|---|---|---|
| `vengine-map` (`extras.rs`) | `FootageScene`, `clip_duration` | 지도 위 영상 삽입 |
| `vengine-backdrop` | `FootageScene` | 차트·흐름도·카드 배경 영상(`vengine-chart`, `vengine-flow`, `vengine-title`이 이 크레이트를 쓴다) |
| `vengine-cuts` | `FootageScene`, `clip_duration` | 영상 클립 컷 |

모두 선택 기능 `footage`로 켜고, 끄면 영상 없이 빌드된다(`vengine-cli --no-default-features`).

**바꾸지 않기로 한 것(2026-12-19, 로드맵 5단계):** `FootageScene`을 core의 장면 합성 트레이트 뒤로 숨기는 안을 검토했다. 그러려면 core가 영상 디코딩 접점(클립 길이, 프레임 요청)을 알아야 하고, 지도·차트의 영상 삽입 경로가 트레이트 호출로 바뀐다. 지금 의존은 같은 scenes 층 안이고 선택 기능이라 층 규칙에도 맞는다. 렌더 결과가 바뀔 위험에 비해 얻는 것이 없어서 그대로 둔다. 장면 크레이트가 footage가 아닌 다른 장면 크레이트에 기대야 할 일이 생기면 그때 다시 본다.
