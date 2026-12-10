<p align="center">
  <img src="assets/brand/logo.png" alt="krill" width="420">
</p>

# krill

Rust로 만드는 가벼운 ADE(Agent Development Environment)다. 구조와 사용 방식은 [orca](https://github.com/stablyai/orca)를, 시각 디자인은 [herdr](https://github.com/herdrdev/herdr)를 참고한다.

- Rust 데몬과 네이티브 데스크톱 GUI로 구성한다. 데몬만으로도 동작해 서버에서 상시 실행하고, 노트북 GUI와 모바일 앱(iOS·Android)에서 원격으로 접속한다.
- 지원 OS는 macOS와 Windows다.

## 현재 상태

구현 중이다(버전 0.3.0). 데몬·CLI, 원격 연결, 데스크톱(macOS·Windows)·모바일(iOS·Android) 앱, 편집기 기본 기능이 들어가 있다. 진행된 계획과 남은 계획은 [docs/krill/status.md](docs/krill/status.md)에 있다. orca와 herdr를 분석한 문서는 [docs/analysis](docs/analysis/README.md)에 있다.

## 브랜드 에셋

| 파일 | 용도 |
| --- | --- |
| [`assets/brand/icon.png`](assets/brand/icon.png) | 앱 아이콘 원본(1024×1024) |
| [`assets/brand/icon-256.png`](assets/brand/icon-256.png) | 작은 아이콘(256×256) |
| [`assets/brand/mark.png`](assets/brand/mark.png) | 심볼만 있는 마크 |
| [`assets/brand/logo.png`](assets/brand/logo.png) | 심볼과 워드마크를 합친 가로 로고 |
