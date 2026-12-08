# Rust ADE 준비를 위한 orca·herdr 분석

orca와 herdr 소스를 고정된 버전으로 읽고 정리한 분석 문서 모음이다. 모든 근거 링크는 아래 표의 커밋 해시를 기준으로 한다.

## 고정 소스

스크립트 `scripts/check-analysis-links.sh`가 이 표에서 해시를 읽는다. 표 형식을 바꾸지 않는다.

| 저장소 | 태그 | 해시 |
| --- | --- | --- |
| herdrdev/herdr | v0.9.5 | 2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01 |
| herdrdev/herdr-app | v0.1.20 | 4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e |
| herdrdev/herdr-core | v0.1.23 | d21484342a1431b018f41e753b328ad049983649 |
| stablyai/orca | v1.4.295 | 4eaacae04356849f4e104fa013bbd31551631ed6 |

herdr-app은 herdr-core를 Cargo 의존성으로 두지 않고 설치된 `hc` 바이너리를 찾아 쓴다. 앱이 요구하는 것은 최소 버전(`distribution/core-version` = 0.1.11)뿐이라, 앱 v0.1.20 출시(2026-12-03) 시점의 최신 core 태그인 v0.1.23(2026-12-01)을 고정했다.

로컬 사본은 `~/orca/external/herdr`, `~/orca/external/herdr-app`, `~/orca/external/herdr-core`, `~/orca/external/orca`에 blobless clone으로 둔다.

## 문서 목차

분석 문서는 다음 네 편이다.

1. herdr 분석 ([01-herdr.md](01-herdr.md)) — 완료
2. orca 분석 ([02-orca.md](02-orca.md)) — 완료
3. 비교와 요구사항 초안 ([03-requirements.md](03-requirements.md)) — 완료
4. Rust GUI 프레임워크 후보 비교 ([04-gui-frameworks.md](04-gui-frameworks.md)) — 완료

## 근거 규칙 요약

- 문서는 한국어로 쓴다.
- 코드 근거 링크 형식은 `https://github.com/<owner>/<repo>/blob/<40자 해시>/<경로>#L<시작>[-L<끝>]`이다.
- 링크 대상 저장소는 `herdrdev/herdr`, `herdrdev/herdr-app`, `herdrdev/herdr-core`, `stablyai/orca`뿐이며, 해시는 위 표의 값과 같아야 한다.
- 문서에 `/Users/` 같은 절대 경로를 쓰지 않고 `~`로 적는다.
- 작성 후 `scripts/check-analysis-links.sh docs/analysis/*.md`로 링크를 검사한다.
