# Pitter에서 Google 캘린더 연결하기

Pitter 서버가 실행되는 Mac에서 Google 계정 하나의 기본 캘린더를 연결할 수 있습니다. 연결하면 이 서버와 페어링된 기기에서도 해당 캘린더를 보고 일정 내용을 수정할 수 있습니다. 연결 전에 등록된 기기를 확인하세요.

## 처음 연결할 때

1. [Google Cloud 콘솔](https://console.cloud.google.com/)에서 사용할 프로젝트를 선택하고 Google Calendar API를 사용 설정합니다.
2. Google Auth Platform에서 앱의 동의 화면과 사용 대상을 설정합니다. 외부 앱을 테스트 중이면 연결할 계정을 테스트 사용자로 추가합니다.
3. [데스크톱 앱용 OAuth 클라이언트](https://developers.google.com/identity/protocols/oauth2/native-app)를 만들고 JSON 파일을 다운로드합니다. 웹 애플리케이션이나 서비스 계정의 키 파일은 사용할 수 없습니다. JSON 파일은 저장소에 커밋하거나 다른 사람에게 보내지 마세요.
4. Mac의 Pitter에서 **티켓 → 일정 → Google 캘린더 → Google 계정 연결**을 누릅니다. 다운로드한 파일을 선택하고 기본 브라우저에서 권한을 승인합니다. 앱이 실행되는 Mac의 브라우저에서 3분 안에 승인을 마쳐 주세요.
5. Pitter로 돌아와 기본 캘린더의 일정이 보이는지 확인합니다. 다른 기기에서 이미 일정 화면을 열어 두었다면 창으로 돌아오거나 화면을 다시 열어 주세요.

Pitter는 [Google 캘린더 권한](https://developers.google.com/workspace/calendar/api/auth) 중 소유한 캘린더의 일정을 읽고 쓰는 `calendar.events.owned`를 요청합니다. 실제 조회와 저장에는 기본 캘린더만 사용합니다. 설치본에서는 Electron의 safeStorage로 연결 정보를 암호화합니다. 개발 버전은 앱을 닫으면 다시 연결해야 합니다. 개발 환경에서 `PITTER_GOOGLE_CLIENT_FILE`에 데스크톱 클라이언트 JSON의 경로를 설정하면 파일 선택을 생략합니다.

## 일정 관리

- **+ Google**을 누르거나 새 일정 편집기의 저장 위치에서 **Google 기본 캘린더**를 선택합니다. 제목과 메모, 날짜, 시간, 반복 주기를 Google에 저장합니다. 종일 일정은 시작 시간과 종료 시간을 모두 비워 둡니다.
- Google에서 변경한 일정은 캘린더 화면이 열려 있고 편집 중이 아닐 때 1분마다 다시 읽습니다. 월을 바꾸거나 창에 다시 초점을 맞추면 바로 조회합니다. **Google 캘린더 → 새로고침**으로도 갱신합니다.
- Google의 반복 일정은 선택한 회차만 수정하거나 삭제합니다. 참석자가 있는 일정, 여러 날에 걸친 일정, 잠긴 일정과 특수 유형의 일정은 Google에서 수정합니다.
- 다른 곳에서 먼저 수정한 일정은 덮어쓰지 않습니다. 충돌 안내가 나오면 편집을 취소하고 최신 내용을 확인한 후 다시 수정합니다. 인터넷 연결이 끊긴 경우 새로고침으로 저장 여부를 확인한 후 다시 시도합니다.
- Pitter에 저장한 일정, 티켓, 태그, 알림과 AI 예약은 자동으로 Google에 전송되지 않습니다. Google 일정도 Pitter의 AI 작업을 실행하지 않습니다.

## 연결 해제

Mac에서 **Google 캘린더 → 연결 해제**를 누르면 Pitter가 저장한 연결 정보가 삭제됩니다. Google의 원본 일정과 Pitter의 자체 일정은 유지됩니다. Google 계정에 부여한 권한까지 철회하려면 [Google 계정 연결 관리](https://myaccount.google.com/connections)에서 해당 앱의 액세스 권한을 삭제하세요.
