# 제작 모듈

`vengine_core`는 회차, 시간표, 테마에 맞춰 장면과 음원을 배치한다. 기존 `audio`, `wav`, `encode`, `Encoder`, `Error` 경로를 유지한다.

- `vengine-error`는 제작 오류 타입을 제공하며 엔진 내부 의존성이 없다.
- `vengine-audio`는 공통 오류만 사용한다. `Mixer::new(1.0).mix()`는 무음 샘플 48,000개를 반환한다. 없는 WAV를 읽거나 외부 디코더가 실패하면 오류를 반환한다.
- `vengine-encode`는 오디오 샘플 주파수, 정책과 공통 오류만 사용한다. `Encoder::start`에 출력 경로, 크기, 초당 프레임 수와 WAV를 전달한다. `push`로 RGBA 프레임을 보내고 `finish`로 MP4를 완성한다. FFmpeg 실행과 프레임 전송 실패를 호출자에게 알린다.
- `atelier::Canvas`의 그림 도구와 팔레트는 `brush`와 `palette`에서 관리한다. 인물은 `portrait`, `features`, `hair`에서, 인쇄 표현과 질감은 `print`, `texture`에서, 풍경은 `landscape`에서 다룬다. `illustration`은 마스크와 재질 지도를 사용해 그리기 순서를 정한다.

장면별 구현과 QA 판정은 이 계층에 의존할 수 있다. 제작 바탕에서는 이들을 참조하지 않는다. `packages/video-engine/`에서 `cargo test -p vengine-core -p vengine-audio -p vengine-encode -p vengine-error`로 검사한다.

## 프레임 출력과 인코더 진단

영상 렌더는 가용 병렬도만큼 프레임을 미리 그리고 번호순으로 글자 상자와 RGBA를 처리한다. 프레임 전달이 끝날 때마다 다음 작업을 시작한다. Rayon 작업자 안에서 호출하면 같은 작업 풀을 기다리지 않도록 직렬 처리한다. 표준 오류에서 draw_sum_ms는 작업별 그리기 시간의 합이고 ordered_wait_ms, push_ms, finish_ms는 각각 결과 대기, 프레임 쓰기, 인코더 종료에 걸린 시간이다. 병렬 작업 시간이 겹치므로 이 수치를 합산해 총시간으로 쓰지 않는다.

- `vengine inspect-encoders`는 1920×1080, 30fps로 두 프레임을 인코딩하고 각 코덱의 성공 여부와 실패 사유를 JSON으로 출력한다.
- 기본 인코더는 libx264 medium CRF 18이다. 검토용 `vengine render episode.json --encoder videotoolbox` 또는 `--encoder nvenc`는 실제 해상도와 프레임률을 검사한 뒤 8 Mbps를 목표로 인코딩한다. 지정한 장치를 쓸 수 없으면 실패한다.
- `--encoder auto`는 VideoToolbox, NVENC 순서로 검사하고 둘 다 실패하면 libx264를 쓴다. 인코딩을 시작한 뒤에는 실패해도 코덱을 바꾸지 않는다. 실제 선택은 표준 오류의 encoder 필드에 표시한다. `--no-page-numbers`와 `--stills-only`에는 인코더 옵션을 지정할 수 없다. 제작 파이프라인은 기존 기본값을 쓴다.

macOS에서는 연결된 유닉스 도메인 소켓 두 개로 FFmpeg의 표준 입력에 RGBA를 보낸다. 송신과 수신 버퍼를 각각 512 KiB로 요청한다. 운영체제가 버퍼 설정을 거절하거나 다른 운영체제에서 실행하면 일반 파이프를 사용한다. 표준 오류의 `frame_transport`에 실제로 선택한 경로가 표시된다. 소켓에 일부만 썼을 때에는 남은 바이트만 보낸다. 프레임마다 ENOBUFS 오류에 한해 1, 2, 4, 8, 16, 32 ms 동안 차례로 기다리고 다시 시도한다. 그래도 실패하면 인코딩을 중단하고 불완전한 출력을 정리한다.

## 장면을 준비할 때 사진과 지형 재사용하기

`VENGINE_SCENE_CACHE`를 설정하면 `check --deep`, `frame`, `render`에서 크기 조정과 알파 처리가 끝난 사진 및 지구본용 축소 지형을 공유한다. 색 보정은 사진을 복원한 뒤 적용한다. 전체 해상도 지형과 평면 지도의 판은 이 저장소에 쓰지 않는다. 지도 장면끼리는 같은 프로세스에서 직전에 파싱한 8MiB 이하의 GeoJSON 원문이 일치하면 국경 좌표를 공유한다.

- `scene::raster::RasterSlot`은 원본 내용과 실행 파일, 변환 종류, 채널 수, 사진 크기와 맞춤 방식 또는 지형 축소 배수로 결과를 구별한다. 읽을 때 체크섬과 크기를 검증하고 실패하면 원본에서 다시 만든다. 장면 검증과 원본 읽기는 매번 수행한다.
- 캐시 경로의 `vengine-prepare-v1`에는 최대 64개 파일을 저장한다. 한 파일의 픽셀은 32MiB까지이며 같은 슬롯에 배정된 결과는 이전 파일을 교체한다. 미공개 이미지가 들어가므로 개인 폴더를 사용한다. 이 폴더를 지우면 준비 캐시만 초기화할 수 있다.
- 표준 오류에 `prepare_cache image hit` 또는 `prepare_cache shade hit`가 나오면 해당 결과를 재사용했다. `packages/video-engine/`에서 `cargo test -p vengine-core -p vengine-image -p vengine-map --locked`로 검사한다.
