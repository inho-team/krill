# 폰 앱에 알림 보내기

컴퓨터의 Pitter가 Apple(APNs)과 Google(FCM)에 직접 알림을 보냅니다. 중간에 다른 서버를 두지 않으므로 보낼 때 쓰는 키를 직접 발급해 컴퓨터에 두어야 합니다. 쓰는 폰의 것만 준비하면 됩니다.

키는 다른 사람에게 보내거나 저장소에 커밋하지 마세요. 키를 가진 사람은 이 앱에 알림을 보낼 수 있습니다.

## 키를 두는 곳

Pitter를 실행하는 컴퓨터의 데이터 폴더 안에 `push-keys` 폴더를 만듭니다. macOS에서는 `~/Library/Application Support/Pitter/push-keys`입니다.

| 파일 | 내용 |
| --- | --- |
| `AuthKey_<키 ID>.p8` | Apple에서 받은 파일 그대로. 이름을 바꾸지 않습니다 |
| `apple-team.txt` | 앱을 서명한 Apple 팀의 10자리 ID 한 줄 |
| `firebase.json` | Firebase 서비스 계정 키. 받은 파일의 이름을 바꿉니다 |

서버를 다시 켜지 않아도 다음 알림부터 씁니다.

## iPhone과 iPad

1. [Apple Developer의 Keys](https://developer.apple.com/account/resources/authkeys/list)에서 새 키를 만들고 **Apple Push Notifications service (APNs)** 를 켭니다. 환경은 Sandbox와 Production을 모두 고릅니다.
2. `.p8` 파일을 내려받습니다. 한 번만 받을 수 있으니 잃어버리면 새로 만듭니다.
3. 파일을 `push-keys`에 넣고, 같은 폴더의 `apple-team.txt`에 팀 ID를 적습니다. 팀 ID는 개발자 계정의 Membership details에 있습니다.

앱을 서명한 팀과 키를 만든 팀이 같아야 합니다.

## Android

1. [Firebase 콘솔](https://console.firebase.google.com/)에서 프로젝트를 만들고 패키지 이름 `dev.pitter.mobile`로 Android 앱을 더합니다.
2. `google-services.json`을 내려받아 저장소의 `apps/mobile`에 두고 앱을 다시 빌드해 설치합니다. 이 파일이 없이 빌드한 앱은 알림을 받지 못합니다.
3. 프로젝트 설정의 **서비스 계정**에서 새 비공개 키를 만들어 `push-keys/firebase.json`으로 저장합니다.

## 켜고 확인하기

폰의 **더보기 → 설정 → 알림 받기**를 켜고 **시험 알림 보내기**를 누릅니다. 어떤 일을 알릴지와 방해 금지 시간은 컴퓨터의 설정을 함께 씁니다. 보내지 못한 이유는 컴퓨터의 Pitter 로그에 남습니다.

## Apple과 Google이 볼 수 있는 것

알림의 제목과 본문은 두 회사의 서버를 거치고 잠긴 화면에도 뜹니다. 그래서 알림의 종류와 Bot 이름, 앱이 열 화면을 가리키는 내부 ID만 보냅니다. 대화 제목, 질문, 명령, 파일 이름, 사이트 주소는 보내지 않습니다.
