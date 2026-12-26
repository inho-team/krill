// English server text and the Korean shown for it on a Korean screen. {0} is an argument; {0*} may itself be server text.
export const orcaKorean: [en: string, ko: string][] = [
  // adb.ts
  ['Invalid adb serial format', 'adb serial 형식이 올바르지 않다'],
  ['Stream ended at {0}/{1} bytes', '스트림이 {0}/{1}바이트에서 끝났다'],
  ['The adb stream is closed', 'adb 스트림이 닫혔다'],
  ['Unknown adb response: {0}', '알 수 없는 adb 응답: {0}'],
  ['Invalid adb response length', 'adb 응답 길이가 올바르지 않다'],
  ['Unknown sync response: {0}', '알 수 없는 sync 응답: {0}'],
  // agent-items.ts
  ['A question has no id, question or options', '질문에 id·question·options가 없다'],
  ['An option has no id or label', '선택지에 id·label이 없다'],
  ['questions is not an array', 'questions가 배열이 아니다'],
  ['Unknown question state: {0}', '모르는 질문 상태: {0}'],
  ['The item has no itemId or body.kind', 'item에 itemId·body.kind가 없다'],
  ['The session has no sessionId or agent', 'session에 sessionId·agent가 없다'],
  // agent-queue.ts
  ['A queued message has no messageId or body.blocks', '대기 중인 메시지에 messageId·body.blocks가 없다'],
  ['Unknown queue state: {0}', '모르는 대기 상태: {0}'],
  ['queuedMessages is not an array', 'queuedMessages가 배열이 아니다'],
  // agent-session.ts
  ['The result is not an object', '결과가 객체가 아니다'],
  ['agents is not an array', 'agents가 배열이 아니다'],
  ['An agent id is not a string', 'agent id가 문자열이 아니다'],
  ['The answer does not say that the conversation was cleared: {0*}', '대화를 비웠다는 답이 아니다: {0}'],
  ['{0} is not a string', '{0}가 문자열이 아니다'],
  ['Could not move the message: {0}', '옮기지 못했다: {0}'],
  ['Could not edit the message: {0}', '고치지 못했다: {0}'],
  ['Could not confirm the settings change.', '설정 변경을 확인하지 못했습니다.'],
  ['models is not an array', 'models가 배열이 아니다'],
  ['There is no page', 'page가 없다'],
  ['backgroundTasks is not an object', 'backgroundTasks가 객체가 아니다'],
  ['{0}: received a binary frame', '{0}: 바이너리 프레임이 왔다'],
  ['Unknown frame: {0}', '모르는 프레임: {0}'],
  ['The tool run record changed.', '도구 실행 기록이 바뀌었다.'],
  ['There is no tool output.', '도구 출력이 없다.'],
  ['Cannot get the skill list for this agent.', '에이전트별 스킬 목록을 확인할 수 없다.'],
  ['The command list is not an array.', '명령 목록이 배열이 아니다.'],
  [
    'The history belongs to another conversation or is outside the requested range.',
    '다른 대화의 기록이거나 요청한 범위를 벗어났다.',
  ],
  ['The start of the older history did not move.', '이전 기록의 시작점이 이동하지 않았다.'],
  // automation-settings.ts
  ['Check the automation and the device it runs on again.', '자동화와 실행 기기를 다시 확인하세요.'],
  // chat-permissions.ts
  ['Reload the new chat permission.', '새 채팅 권한을 다시 불러오세요.'],
  ['Could not confirm the change on the device.', '기기에서 변경 결과를 확인하지 못했습니다.'],
  // cleanup-rules.ts
  [
    'The cleanup rules of this project cannot be changed on this device.',
    '이 기기에서 정리 규칙을 변경할 수 없는 프로젝트입니다.',
  ],
  ['The device does not support these cleanup rules.', '기기가 지원하지 않는 정리 규칙입니다.'],
  ['The cleanup rules on the device have changed. Reload them.', '기기의 정리 규칙이 달라졌습니다. 다시 불러오세요.'],
  [
    'The cleanup rules of the project have changed. Reload them.',
    '프로젝트의 정리 규칙이 달라졌습니다. 다시 불러오세요.',
  ],
  ['Check the default rules again.', '기본 규칙을 다시 확인하세요.'],
  ['Could not confirm the per-project preview range.', '프로젝트별 미리보기 범위를 확인하지 못했습니다.'],
  ['Could not confirm the cleanup rules saved for the project.', '프로젝트에 저장된 정리 규칙을 확인하지 못했습니다.'],
  ['Could not confirm the cleanup rules on the device.', '기기에서 정리 규칙을 확인하지 못했습니다.'],
  // cli-terminals.ts
  ['The terminal did not accept the input.', '터미널이 입력을 받지 않았다.'],
  // computer.ts
  ['The connection was revoked.', '연결이 해제됐다.'],
  [
    'orca on this device cannot type into a chosen element. Click the element, then type without --element.',
    '이 기기의 orca는 요소를 골라 입력하지 못한다. 요소를 click한 뒤 --element 없이 입력한다.',
  ],
  // device-tools.ts
  [
    'This item cannot be changed. Reload the device settings.',
    '변경할 수 없는 항목입니다. 기기 설정을 다시 불러오세요.',
  ],
  // emulator.ts
  ['no info', 'info 없음'],
  ['not a loopback address (127.0.0.1:port)', '루프백(127.0.0.1:포트) 주소가 아니다'],
  ['no device id', '기기 id 없음'],
  ['could not attach (attached=false)', '붙지 못했다(attached=false)'],
  ['no screen address', '화면 주소 없음'],
  ['the screen and input ports differ', '화면과 입력 포트가 다르다'],
  // errors.ts
  ['{0}: cannot tell whether the request was handled.', '{0}: 요청이 처리됐는지 알 수 없다.'],
  [
    'The conversation cannot be cleared right now. Send /clear again after the current work or pending question is finished.',
    '지금은 대화를 비울 수 없다. 하던 일이나 기다리는 질문이 끝난 뒤 /clear를 다시 보낸다.',
  ],
  [
    'Auto-approval is not available on this device or account. Choose another permission.',
    '이 기기나 계정에서는 자동 승인을 쓸 수 없다. 다른 권한을 고른다.',
  ],
  ['This question is already finished or has changed.', '이미 끝났거나 바뀐 질문이다.'],
  ['This message was already delivered or is gone.', '이미 전달됐거나 없어진 메시지다.'],
  ['This message changed in the meantime.', '그 사이 바뀐 메시지다.'],
  ['Update orca on this device to answer.', '이 기기의 orca를 업데이트해야 답할 수 있어요.'],
  // files.ts
  ['does not match the length of contentBase64', 'contentBase64의 길이와 다르다'],
  ['The formatter returned empty text.', '포맷터가 빈 글을 반환했습니다.'],
  // git.ts
  ['there is no compared commit', '비교한 커밋이 없다'],
  [
    'orca on this device cannot discard staged changes. Update orca.',
    '이 기기의 orca는 스테이지한 변경을 버리지 못한다. orca를 업데이트한다.',
  ],
  // host-preferences.ts
  ['This setting cannot be changed on this device.', '이 기기에서 바꿀 수 없는 설정입니다.'],
  ['Change bot authors with the individual command.', '봇 작성자는 개별 명령으로 변경하세요.'],
  ['Turn off inheriting the whole shell environment first.', '먼저 셸 환경 전체 상속을 끄세요.'],
  ['Reload the environment variable list.', '환경 변수 목록을 다시 불러오세요.'],
  ['Choose a built-in terminal theme.', '기본 제공 터미널 테마를 선택하세요.'],
  ['Check the length and line breaks of the MiniMax settings.', 'MiniMax 설정의 길이와 줄바꿈을 확인해 주세요.'],
  ['Unsupported idle time.', '지원하지 않는 유휴 시간입니다.'],
  ['This value cannot be used as a branch prefix.', '브랜치 접두사에 사용할 수 없는 값입니다.'],
  ['The device does not support custom prefixes.', '기기에서 사용자 지정 접두사를 지원하지 않습니다.'],
  ['Bot authors cannot be changed on this device.', '이 기기에서 봇 작성자를 변경할 수 없습니다.'],
  ['You can add up to 500 bot authors.', '봇 작성자는 500명까지 등록할 수 있습니다.'],
  ['Could not confirm the bot author change.', '봇 작성자 변경 결과를 확인하지 못했습니다.'],
  // launch-details.ts
  ['Unsupported agent.', '지원하지 않는 에이전트입니다.'],
  ['Reload the launch settings.', '실행 설정을 다시 불러오세요.'],
  ['This agent does not support this setting.', '이 에이전트에서 지원하지 않는 설정입니다.'],
  ['Cannot confirm the change on the device.', '기기에서 변경 결과를 확인할 수 없습니다.'],
  // launch-models.ts
  ['This model does not support this option.', '이 모델에서 지원하지 않는 옵션입니다.'],
  // launch-preferences.ts
  ['This agent cannot be used.', '사용할 수 없는 에이전트입니다.'],
  ['This agent does not support choosing a model.', '이 에이전트에서 모델 선택을 지원하지 않습니다.'],
  // listing.ts
  ['Invalid assistant repository name.', '비서 저장소 이름이 올바르지 않습니다.'],
  ['The assistant repository was not found.', '비서 전용 저장소를 찾을 수 없습니다.'],
  ['The assistant worktree was not found.', '비서 전용 워크트리를 찾을 수 없습니다.'],
  ['The quick command has changed.', '빠른 명령이 변경되었습니다.'],
  ['Cannot confirm the saved quick command.', '저장된 빠른 명령을 확인할 수 없습니다.'],
  // mcp-management.ts
  ['Check the MCP settings again.', 'MCP 설정을 다시 확인하세요.'],
  // mcp-scope.ts
  ['Duplicate workspace IDs.', '워크스페이스 ID가 중복됩니다.'],
  ['Check the workspace settings again.', '워크스페이스 설정을 다시 확인하세요.'],
  // pairing.ts
  [
    'Cannot read the pairing code (it must be in the orca://pair?... format).',
    '페어링 코드를 읽을 수 없다(orca://pair?... 형식이어야 한다).',
  ],
  ['Cannot read the exchanged pairing code.', '교환한 페어링 코드를 읽을 수 없다.'],
  // project-action-catalog.ts
  ['This agent does not support querying the device.', '기기 조회를 지원하지 않는 에이전트입니다.'],
  ['This agent cannot be used on the device.', '기기에서 사용할 수 없는 에이전트입니다.'],
  ['Check the workspace of the project.', '프로젝트의 작업 공간을 확인하세요.'],
  ['Could not get the model list from the device.', '기기에서 모델 목록을 확인하지 못했습니다.'],
  ['No selectable model was found on the device.', '기기에서 선택 가능한 모델을 찾지 못했습니다.'],
  // project-action-models.ts
  ['Choose a model this agent supports.', '이 에이전트가 지원하는 모델을 선택하세요.'],
  ['Choose a reasoning effort the model supports.', '모델이 지원하는 추론 강도를 선택하세요.'],
  [
    'Check the model or reasoning effort option in the launch arguments first.',
    '실행 인수의 모델이나 추론 강도 옵션을 먼저 확인하세요.',
  ],
  // project-action.ts
  ['Check the Git project.', 'Git 프로젝트를 확인하세요.'],
  ['The Git settings on the device have changed. Reload them.', '기기의 Git 설정이 바뀌었습니다. 다시 불러오세요.'],
  ['The model list cannot be queried for this project.', '이 프로젝트에서는 모델 목록을 조회할 수 없습니다.'],
  ['Check the account model list again.', '계정 모델 목록을 다시 확인하세요.'],
  ['Change structured arguments in Orca.', '구조화된 인수는 Orca에서 변경하세요.'],
  ['Choose an agent that supports generating Git text.', 'Git 문구 생성을 지원하는 에이전트를 선택하세요.'],
  [
    'Change agents with a linked model or permission in Orca.',
    '모델이나 권한이 연결된 에이전트는 Orca에서 변경하세요.',
  ],
  [
    'Cannot confirm the action settings saved on the device. Reload them.',
    '기기에 저장된 작업 설정을 확인할 수 없습니다. 다시 불러오세요.',
  ],
  // project-hooks.ts
  ['Check the local project and hook settings on the device.', '기기의 로컬 프로젝트와 훅 설정을 확인하세요.'],
  ['Cannot read the shared commands.', '공유 명령을 확인할 수 없습니다.'],
  ['Check the local setup command on the device again.', '기기의 로컬 준비 명령을 다시 확인하세요.'],
  ['The hook settings have changed on the device. Reload them.', '기기에서 훅 설정이 변경되었습니다. 다시 불러오세요.'],
  ['Could not confirm that the hooks were saved. Reload them.', '훅 저장 결과를 확인하지 못했습니다. 다시 불러오세요.'],
  // project-integrations.ts
  ['Check the local Git project.', '로컬 Git 프로젝트를 확인하세요.'],
  ['Check the Jira connection.', 'Jira 연결을 확인하세요.'],
  ['The connection settings were changed elsewhere.', '다른 곳에서 연결 설정을 바꿨습니다.'],
  ['Choose a registered GitHub account.', '등록된 GitHub 계정을 선택하세요.'],
  ['Cannot verify the GitHub account.', 'GitHub 계정을 확인할 수 없습니다.'],
  ['Choose the Jira project again.', 'Jira 프로젝트를 다시 선택하세요.'],
  ['The saved result on the device is different.', '기기의 저장 결과가 다릅니다.'],
  ['The upstream repository has changed.', '업스트림 저장소가 바뀌었습니다.'],
  ['Cannot find the main worktree.', '기본 워크트리를 확인할 수 없습니다.'],
  // project-preferences.ts
  ['This setting cannot be changed for this project.', '이 프로젝트에서는 해당 설정을 바꿀 수 없습니다.'],
  ['Check the icon format.', '아이콘 형식을 확인하세요.'],
  [
    'The dictation dictionary has changed. Reload the project.',
    '받아쓰기 사전이 변경되었습니다. 프로젝트를 다시 불러오세요.',
  ],
  ['The shared paths have changed. Reload the project.', '공유 경로가 변경되었습니다. 프로젝트를 다시 불러오세요.'],
  ['Choose the base branch again.', '기준 브랜치를 다시 선택하세요.'],
  ['This browser profile cannot be chosen on this device.', '이 기기에서 선택할 수 없는 브라우저 프로필입니다.'],
  ['Could not confirm the source control settings of the project.', '프로젝트의 소스 제어 설정을 확인하지 못했습니다.'],
  ['Cannot confirm that the icon was reset.', '아이콘 초기화 결과를 확인할 수 없습니다.'],
  [
    'Could not confirm the change on the device. Reload the project settings.',
    '기기에서 변경 결과를 확인하지 못했습니다. 프로젝트 설정을 다시 불러오세요.',
  ],
  // provider-preferences.ts
  ['Duplicate account IDs.', '계정 ID가 중복됩니다.'],
  ['The account list has changed. Reload it.', '계정 목록이 바뀌었습니다. 새로 불러오세요.'],
  ['Check whether the account is paused.', '계정 일시 중지 상태를 확인하세요.'],
  ['The account order cannot be changed.', '계정 순서를 바꿀 수 없습니다.'],
  ['Check the account settings on the device again.', '기기에서 계정 설정을 다시 확인하세요.'],
  // quick-commands.ts
  ['Duplicate quick command IDs.', '빠른 명령 ID가 중복됩니다.'],
  ['The command was changed on the device. Reload it.', '기기에서 명령이 변경되었습니다. 다시 불러오세요.'],
  ['This agent does not support quick commands.', '이 에이전트는 빠른 명령을 지원하지 않습니다.'],
  ['The selected project cannot be used.', '선택한 프로젝트를 사용할 수 없습니다.'],
  [
    'Could not confirm the quick command change on the device.',
    '기기에서 빠른 명령의 변경 결과를 확인하지 못했습니다.',
  ],
  // rpc.ts
  ['setOrcaClientHome must be called first.', 'setOrcaClientHome을 먼저 불러야 한다.'],
  // scrcpy.ts
  [
    'The sha256 of the scrcpy-server jar differs from the pinned value: {0}',
    'scrcpy-server jar의 sha256이 고정값과 다르다: {0}',
  ],
  ['The scrcpy session ended before meta', 'scrcpy 세션이 meta 전에 끝났다'],
  ['The scrcpy server ended', 'scrcpy 서버가 끝났다'],
  ['Did not receive the scrcpy video meta (timed out)', 'scrcpy 영상 meta를 받지 못했다(시간 초과)'],
  // serve-sim.ts
  ['The serve-sim video configuration is truncated', 'serve-sim 영상 설정이 잘렸다'],
  ['The length of a serve-sim video chunk does not match', 'serve-sim 영상 조각의 길이가 맞지 않는다'],
  // speech.ts
  ['Dictation is turned off in orca on this device.', '이 기기의 orca에서 받아쓰기가 꺼져 있다.'],
  ['No dictation model is selected.', '받아쓰기 모델을 고르지 않았다.'],
  [
    'The dictation model is in use elsewhere. Try again in a moment.',
    '받아쓰기 모델을 다른 곳에서 쓰고 있다. 잠시 뒤 다시 한다.',
  ],
  [
    'Several dictations are already running on this device. Try again in a moment.',
    '이 기기에서 받아쓰기가 이미 여러 개 돌고 있다. 잠시 뒤 다시 한다.',
  ],
  [
    'Dictation was interrupted. It was started again on another screen or was idle for too long.',
    '받아쓰기가 끊겼다. 다른 화면에서 새로 시작했거나 오래 멈춰 있었다.',
  ],
  ['Dictation was cancelled.', '받아쓰기가 취소됐다.'],
  ['The key state has changed.', '키 상태가 바뀌었습니다.'],
  ['The model state has changed.', '모델 상태가 바뀌었습니다.'],
  // ssh-settings.ts
  ['Check the SSH target again.', 'SSH 대상을 다시 확인하세요.'],
  ['This SSH target cannot be edited.', '수정할 수 없는 SSH 대상입니다.'],
  ['The SSH target has changed.', 'SSH 대상이 변경되었습니다.'],
  ['This SSH target is not registered.', '등록되지 않은 SSH 대상입니다.'],
  ['A connected host cannot be removed.', '연결 중인 호스트는 제거할 수 없습니다.'],
  ['Check the proxy settings.', '프록시 설정을 확인하세요.'],
  // task-scope.ts
  ['The list contains duplicate identifiers.', '목록에 중복된 식별자가 있습니다.'],
  ['The list or selection has changed. Reload it.', '목록이나 선택이 바뀌었습니다. 다시 불러오세요.'],
  ['Choose only one repository per project.', '프로젝트마다 하나의 저장소만 선택하세요.'],
  ['Could not confirm that the task filter was saved.', '작업 필터 저장 결과를 확인하지 못했습니다.'],
  // terminal-attachments.ts
  ['Cannot attach to the terminal.', '터미널에 첨부할 수 없습니다.'],
  ['The connection was lost while attaching.', '첨부 중 연결이 끊겼습니다.'],
  ['The attachment length is different.', '첨부 파일 길이가 다릅니다.'],
  ['Cannot confirm the attachment path.', '첨부 경로를 확인할 수 없습니다.'],
  // terminal-chat.ts
  ['Another message is being sent to this pane.', '이 칸에 다른 메시지를 보내고 있습니다.'],
  [
    'The target has changed or needs approval. Check the terminal.',
    '전송 대상이 바뀌었거나 승인이 필요합니다. 터미널을 확인하세요.',
  ],
  ['Could not open the terminal picker.', '터미널 선택기를 열지 못했습니다.'],
  ['There is nothing to send.', '전송할 내용이 없습니다.'],
  // terminal-launch.ts
  ['Work cannot be handed off to a terminal on this device.', '이 기기에서는 터미널로 작업을 넘길 수 없습니다.'],
  ['The terminal belongs to a different worktree.', '터미널의 워크트리가 다릅니다.'],
  // terminal-stream.ts
  ['{0}: unknown frame: {1}', '{0}: 모르는 프레임: {1}'],
  ['{0}: received a binary frame on a desktop subscription', '{0}: 데스크톱 구독에 바이너리 프레임이 왔다'],
  // tunnel.ts
  ['{0}: the host closed the tunnel (generation {1})', '{0}: 호스트가 터널을 닫았다(세대 {1})'],
  ['The tunnel is closed', '터널이 닫혔다'],
  ['The tunnel was closed', '터널을 닫았다'],
  ['{0}: received binary before ready', '{0}: ready 전에 바이너리를 받았다'],
  ['{0}: socket closed {1*} {2*}', '{0}: 소켓 닫힘 {1} {2}'],
  ['{0}: timed out waiting for ready', '{0}: ready 시간 초과'],
  // usage-history.ts
  ['The response does not match the requested usage range.', '요청한 사용량 범위와 응답이 다릅니다.'],
  // visibility.ts
  ['Choose a local Git project.', '로컬 Git 프로젝트를 선택하세요.'],
  ['Reload the visibility rules.', '표시 규칙을 다시 불러오세요.'],
  ['Check for duplicate folders or invalid paths.', '중복된 폴더나 잘못된 경로를 확인하세요.'],
  ['Only registered folders can be changed.', '등록된 폴더만 변경할 수 있습니다.'],
  ['Could not confirm that it was saved on the device.', '기기에서 저장 결과를 확인하지 못했습니다.'],
  // visual-read.ts
  ['Stopped reading the visual.', '그림 읽기를 멈췄다.'],
  // worktree-remove.ts
  ['cannot tell whether it was deleted', '지웠는지 알 수 없다'],
  // joined
  ['not in the scrcpy://<serial> format', 'scrcpy://<serial> 형식이 아니다'],
]
