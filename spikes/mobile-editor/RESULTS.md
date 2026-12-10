# 모바일 편집기 관문 결과

2026-12-10에 시험 앱을 Flutter 3.50.2로 빌드했다. iOS 26.5의 arm64 시뮬레이터에 Debug 앱을 설치하고 측정과 체크리스트 진입 화면이 표시되는 것을 확인했다. 사용자 요청에 따라 키보드 관문은 iOS 시뮬레이터와 Android 에뮬레이터에서 진행한다. 관문 판정은 대기 중이다.

## B1 브리지

| 타깃 | 결과 |
| --- | --- |
| `aarch64-apple-ios-sim` | 앱 빌드와 스모크 3개 통과. Rust `probe.rs`, Kotlin `Probe.kt`, C# `Probe.cs`에서 각각 비어 있지 않은 span을 반환했다. 시뮬레이터 정적 라이브러리에 arm64와 x86_64 슬라이스가 있었다. |
| `aarch64-apple-ios` | 기기용 릴리스 빌드 대기 중 |
| `aarch64-linux-android` | 제품 앱 APK 브리지 빌드와 스모크 대기 중 |
| `x86_64-linux-android` | 제품 앱 APK 브리지 빌드 대기 중 |

## B2 앱 크기

비교 대상은 `c5a1a91^`와 `c5a1a91`이다. Android 릴리스 빌드가 Gradle 캐시 잠금과 겹쳐 이번 비교에서 크기 JSON을 얻지 못했다.

## Android 관문

Android 35 arm64 Google Play 이미지 리비전 9와 별도 AVD를 준비했다. Profile APK와 측정 결과는 대기 중이다.
