# 모바일 re_editor 실기 관문

Android는 profile APK를 사용한다. iOS는 Xcode에서 `spikes/mobile-editor/ios/Runner.xcworkspace`를 열고 Runner의 Signing에서 개인 팀을 선택한다. 기기를 선택한 뒤 Product › Scheme › Edit Scheme의 Run 구성을 Profile로 설정해 실행한다. 무료 개인 팀 설치는 7일 뒤 만료된다.

앱을 새로 실행해 메모리부터 재고 열기, 스크롤, 입력을 각각 누른다. 5,000번째 줄과 빈 문자열 버튼으로 입력 위치를 옮긴다. 체크리스트에서 기기, OS, 키보드 버전을 기록하고 사용한 키보드마다 결과와 실패 메모를 남긴다. 측정 JSON과 체크리스트 JSON을 각각 복사한다.

RSS는 바이트 단위이며 빈 편집 영역과 1만 줄 편집기에서 각각 1.5초 간격으로 잰 세 표본의 중앙값이다. 입력은 한 프레임에 문자 하나를 편집해 그 프레임의 빌드·레이아웃·그리기가 끝날 때까지 잰다. 문서의 빈 문자열은 실기용 버튼을 누를 때 한 줄에 넣으므로 자동 측정은 원본 픽스처로 한다.

`tool/bridge_size.sh c5a1a91^ c5a1a91`은 브리지 편집기 API 연결 전후의 앱 크기를 잰다. 출력 JSON 세 줄은 이전 크기, 이후 크기, 증가분 순서다. 브리지 동작은 제품 앱의 `integration_test/editor_bridge_smoke_test.dart`를 Android와 iOS 기기에서 실행해 확인한다.
