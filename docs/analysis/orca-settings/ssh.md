# SSH 호스트 설정 대조

[고정한 Orca 소스](https://github.com/stablyai/orca/tree/2bff2a6317e7cfbd7edc011fe96d4649975b696e/src/renderer/src/components/settings/ssh)의 일반 설정과 공통 고급 입력 폼을 함께 확인했다. 아래 표의 번호는 [화면 요소 표](controls.tsv)에서 분류가 `ssh`인 49개 항목의 원본 줄 번호다. 취소 버튼과 중복 메뉴도 포함되므로 행 수로 이식률을 계산하지 않는다.

| 원본 파일 | 줄 번호 | Pitter에서 할 수 있는 일과 남은 차이 |
| --- | --- | --- |
| SshPaneToolbar | 72, 76, 82, 91 | 수동 추가를 지원한다. 새로고침은 등록된 목록만 가져온다. 설정 파일 가져오기와 삭제한 대상 복원 메뉴는 없다. |
| SshPaneToolbar | 147, 163, 166, 176 | 여러 항목을 선택해 시험하거나 제거하는 기능이 없다. |
| SshPaneToolbar | 223, 240 | 이름으로 검색한다. 검색어를 지우거나 Escape로 필터를 해제한다. |
| SshHostDeltaMoveDialog | 151, 154 | 추가 프로젝트 이동을 제공하지 않는다. |
| SshHostKeepServerVersionDialog | 80, 83 | 원격 서버 버전 유지를 제공하지 않는다. |
| SshHostRecoverServerAction | 185, 221 | 서버 복구를 제공하지 않는다. |
| SshHostRestartServerAction | 88, 91 | 서버 재시작을 제공하지 않는다. |
| SshTargetServerStatus | 65, 76, 82, 114, 117, 123, 128, 133, 138 | SSH 연결 상태는 확인할 수 있다. 관리형 서버의 프로젝트 이동, 버전 충돌과 복구는 다루지 않는다. |
| SshDestructiveActionDialog | 98, 101 | 개별 호스트 제거 전 이름과 영향 범위를 확인하고 취소할 수 있다. |
| SshManagedHostRemoveDialog | 74, 77 | 관리형 호스트의 편집과 제거를 차단한다. 관리 화면으로 바로 이동하지는 않는다. |
| SshRestoreRemovedHostsDialog | 96, 106 | 원격 API로 제거한 호스트의 이름은 조회할 수 있으나 복원 작업은 제공하지 않는다. |
| SshTargetCard | 173, 180, 186 | 사용자가 확인하면 연결한다. 연결 중에는 다시 연결할 수 없다. 연결 종료는 Orca에서 한다. |
| SshTargetCard | 211, 259, 273, 285, 295 | 편집과 제거를 개별 처리한다. 상태 확인은 기존 상태만 읽는다. 실제 접속 시험이나 다중 선택은 제공하지 않는다. |
| SshTargetForm | 167, 178, 196, 207, 224, 255, 258 | 이름, 주소, 사용자, 포트, 개인 키 파일 경로를 편집하고 저장 전에 검토하거나 취소한다. 주소에 쓴 사용자와 포트는 입력을 마치면 해당 칸에 반영한다. |
| SshTargetList | 112 | 수동 등록 및 설정 파일 출처별 일괄 선택은 없다. 가져온 항목을 편집하면 수동 관리 전환을 알린다. |

## 공통 고급 입력 폼과 원격 API

[공통 입력 폼](https://github.com/stablyai/orca/blob/2bff2a6317e7cfbd7edc011fe96d4649975b696e/src/renderer/src/components/ssh-host-form/SshHostAdvancedFields.tsx)과 [편집 요청 스키마](https://github.com/stablyai/orca/blob/2bff2a6317e7cfbd7edc011fe96d4649975b696e/src/shared/rpc-contract/ssh/ssh-params.ts)의 범위가 다르다.

| 구분 | 원격 필드 | 처리 방식 |
| --- | --- | --- |
| 접속 대상 | label, configHost, host, username, port | 별칭과 실제 주소를 구분하고 포트는 1~65535 범위로 제한한다. |
| 인증 | identityFile, identityAgent, identitiesOnly, gssapiAuthentication | 기기의 키 경로와 소켓 경로를 입력한다. 개인 키 내용이나 암호를 위한 필드는 없다. |
| 경유 | jumpHost, proxyCommand | 기존 명령을 브라우저로 보내지 않는다. 값을 비워 두면 유지하며 별도 체크로 삭제한다. |
| 연결 재사용 | systemSshConnectionReuse, systemSshProxyConnectionReuse | 시스템 SSH 연결 재사용을 꺼 두면 Windows용 프록시 재사용 설정을 바꿀 수 없다. |
| 실행 환경 | relayGracePeriodSeconds, remoteRuntime | 0 또는 60~604800초를 허용한다. 기기 기본값, 고정 Node.js, 레거시 환경을 선택한다. |
| 기기 제어 | allowRemoteCliControl | 원본 폼처럼 새 호스트에서 기본으로 켠다. 저장 전 허용 사실을 다시 표시한다. 브라우저 라우팅 정책과의 연동은 남아 있다. |

시작 시 재연결 옵션인 `reconnectOnLaunch`는 원본 폼에 있지만 이 버전의 원격 편집 요청은 받지 않는다. 등록 세대가 없는 이전 호스트는 이름과 상태만 볼 수 있다. 변경 전에 최신 내용을 다시 읽고 등록 세대와 수정 여부를 확인한다. 재조회와 쓰기는 독립된 요청이다.

[입력 화면](../../../apps/web/src/settings/SshPanel.tsx), [입력값 처리](../../../apps/web/src/settings/ssh-fields.ts), [원격 호출](../../../packages/orca-client/src/ssh-settings.ts), [검증 규칙](../../../packages/protocol/src/ssh-settings.ts)을 함께 확인할 수 있다. 실제 기기에 SSH 연결을 만들거나 호스트 목록을 수정하는 시험은 수행하지 않았다.
