# Krill 원격 연결과 기기 페어링

원격 연결은 기본으로 꺼져 있습니다. 데몬이 실행되는 컴퓨터와 기기를 같은 네트워크나 VPN에 연결하세요. 리스너를 공인 인터넷에 노출하지 마세요.

리스너를 켜고 끄거나 새 페어링 코드를 발급하려면 데몬이 실행되는 컴퓨터에서 명령을 실행하세요. 상태 조회, 기기 목록 조회, 기기 해제는 원격 연결에서도 사용할 수 있습니다.

## 원격 연결 켜기

데몬이 실행되는 컴퓨터에서 아래 명령을 실행하세요.

```sh
krill remote enable
krill remote status
```

기본 수신 주소는 `0.0.0.0:7731`입니다. 특정 네트워크 인터페이스에서만 연결을 받으려면 `--listen`에 해당 인터페이스의 IP 주소와 포트를 지정하세요.

```sh
krill remote enable --listen 192.168.1.10:7731
```

수신 설정은 데몬이 재시작해도 유지됩니다.

## 기기 페어링

```sh
krill remote pair
```

연결할 기기에서 터미널의 QR을 스캔하거나 페어링 URI를 붙여넣으세요. 코드는 한 번만 사용할 수 있으며 5분 후 만료됩니다. 페어링한 기기는 해당 데몬의 터미널과 명령에 접근할 수 있으므로 코드는 신뢰하는 기기에만 전달하세요.

## 기기 해제와 원격 연결 끄기

```sh
krill remote devices
krill remote revoke <id>
krill remote disable
```

`devices`에서 해제할 기기의 ID를 확인한 뒤 `revoke`에 전달하세요. 해당 기기의 연결이 끊기며 다시 접속하려면 페어링해야 합니다. `disable`은 리스너를 닫고 모든 원격 연결을 종료합니다.

## Android 푸시

[게이트웨이 배포 안내](../../gateway/push/README.md)에 따라 Worker를 배포한 뒤 데몬이 실행되는 컴퓨터에서 HTTPS 주소를 설정하세요.

```sh
krill remote push-gateway https://push.example.com
krill remote status
krill remote devices
```

`krill`이 운영하는 게이트웨이를 쓰려면 주소로 `https://krill-push.krill-push-gateway.workers.dev`를 설정하세요. 직접 배포한 게이트웨이를 쓰는 경우 앱과 게이트웨이를 같은 Firebase 프로젝트에 연결하세요.

푸시가 들어간 앱을 빌드하려면 Firebase 프로젝트 `krill-bb581`의 Android 앱 `dev.krill.app`에 해당하는 `google-services.json`을 `app/android/app/`에 두고 APK를 빌드하세요.

```sh
app/tool/build_android.sh
```

설정 파일이 없으면 페어링과 세션 화면을 사용할 수 있는 푸시 비활성 APK를 빌드합니다. 설정 파일은 Git에서 제외됩니다. 설정이 있는 Android 앱은 첫 컴퓨터 연결 뒤 알림 권한을 요청합니다. 알림을 누르면 해당 세션의 채팅이 열립니다.

`status`에는 게이트웨이 주소가, `devices`의 푸시 열에는 기기별 등록 여부가 표시됩니다. 푸시를 등록한 Android 기기가 원격 연결을 끊은 상태에서 에이전트가 응답을 기다리거나 작업을 마치면 알림이 전송됩니다. 연결 중인 기기에는 앱이 화면 안에서 알립니다.

게이트웨이에 전송하는 세션 정보는 알림 종류(`kind`)와 터미널 ID뿐입니다. FCM 서비스 계정 키는 Worker secret에 보관합니다.

데몬의 푸시 발송을 끄려면 주소를 지우세요.

```sh
krill remote push-gateway --clear
```
