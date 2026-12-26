// English server text and the Korean shown for it on a Korean screen. {0} is an argument; {0*} may itself be server text.
export const protocolKorean: [en: string, ko: string][] = [
  // bot-tool.ts
  ['The first value must be a program name', '첫 값은 프로그램 이름이어야 한다'],
  ['More than {0} files.', '파일이 {0}개를 넘는다.'],
  ['Path not allowed: {0}', '받을 수 없는 경로다: {0}'],
  ['Paths differ only in case: {0}', '대소문자만 다른 경로가 있다: {0}'],
  ['Not a text file: {0}', '글 파일이 아니다: {0}'],
  [
    'Contains a value that looks like a token or key: {0}. Remove it and upload again.',
    '토큰이나 키로 보이는 값이 있다: {0}. 빼고 다시 올린다.',
  ],
  ['The files add up to more than {0}KB.', '파일을 합쳐 {0}KB를 넘는다.'],
  ['{0} is missing.', '{0}이 없다.'],
  ['{0} is not JSON.', '{0}이 JSON이 아니다.'],
  ['Check {0*} in {1} (name, description, run).', '{1}의 {0}을 확인한다(name, description, run).'],
  ['the contents', '내용'],
  // channel.ts
  [
    'Check the name of the tagged team or bot and whether it is in the channel.',
    '태그한 팀이나 봇의 이름과 채널 참여 여부를 확인해 주세요.',
  ],
  ['Check the channel participants.', '채널 참여자를 확인해 주세요.'],
  ['Choose the work procedure on the server.', '서버에서 업무 절차를 선택해 주세요.'],
  ['The member was not found.', '팀원을 찾을 수 없어요.'],
  ['Check the channel participants and the assignee.', '채널 참여자와 담당자를 확인해 주세요.'],
  ['Check the selected teams and bots.', '선택한 팀과 봇을 확인해 주세요.'],
  ['The team changed. Check the participants again.', '팀 구성이 바뀌었어요. 참여자를 다시 확인해 주세요.'],
  ['A channel with the same name exists.', '같은 이름의 채널이 있어요.'],
  ['The channel was not found.', '채널을 찾을 수 없어요.'],
  ['Check the channel and the worktree to work in.', '채널과 작업할 워크트리를 확인해 주세요.'],
  ['The thread was not found.', '스레드를 찾을 수 없어요.'],
  ['Choose the assigned member again.', '담당 팀원을 다시 지정해 주세요.'],
  // cli-task.ts
  ['The name is invalid.', '이름이 잘못됐다.'],
  ['The body is empty.', '본문이 비어 있다.'],
  ['The title is empty.', '제목이 비어 있다.'],
  ['Either choose a worktree or create a new one, not both.', '워크트리를 정하거나 새로 만드는 것 중 하나만 된다.'],
  ['Effort must be given together with a model.', '강도는 모델과 함께 준다.'],
  // cli.ts
  ['A status or a link is required.', '상태나 링크가 필요하다.'],
  ['Give either agent or member, not both.', 'agent와 member 가운데 하나만 준다.'],
  ['Stopped', '멈춤'],
  ['Closed', '닫음'],
  ['Contains a line break or a control character.', '줄바꿈이나 제어 문자가 있다.'],
  ['Text, Enter or a single Ctrl+C is required.', '글이나 Enter, 또는 Ctrl+C 하나가 필요하다.'],
  // computer.ts
  ['The reason is empty.', '이유가 비어 있다.'],
  ['One element number or coordinate is required.', '요소 번호나 좌표 하나가 필요하다.'],
  [
    'Give both the start and the end as element numbers, or both as coordinates.',
    '시작과 끝을 모두 요소 번호로, 또는 모두 좌표로 준다.',
  ],
  // connection.ts
  ['The address cannot contain spaces.', '주소에 공백을 쓸 수 없다.'],
  ['The user name cannot contain spaces.', '사용자 이름에 공백을 쓸 수 없다.'],
  ['The path or the contents of a private key file are required.', '개인 키 파일의 경로나 내용이 필요하다.'],
  // device-frame.ts
  ['Device frame is shorter than {0} bytes ({1} bytes)', '기기 프레임이 {0}바이트보다 짧습니다({1}바이트)'],
  ['Unknown device frame kind: {0}', '모르는 기기 프레임 kind: {0}'],
  // files.ts
  ['Not a relative path inside the worktree.', '워크트리 안의 상대 경로가 아니다.'],
  // knowledge.ts
  ['The ID is not valid.', 'ID가 올바르지 않다.'],
  ['The name cannot contain /, \\, : or control characters.', '이름에 /, \\, :와 제어 문자를 쓸 수 없다.'],
  ['The name cannot start with a dot.', '이름은 점으로 시작할 수 없다.'],
  ['The name cannot end with a dot.', '이름은 점으로 끝날 수 없다.'],
  ['Not an http or https address.', 'http나 https 주소가 아니다.'],
  ['Nothing to change.', '바꿀 것이 없다.'],
  ['The text is empty.', '글이 비어 있다.'],
  // program-status.ts
  ['app not allowed in a status signal: {0}', '상태 신호에 쓸 수 없는 app: {0}'],
  // push.ts
  ['Only https addresses are accepted', 'https 주소만 받는다'],
  // remote-files.ts
  ['A path starting with / is required.', '/로 시작하는 경로가 필요하다.'],
  // scene.ts
  ['Not a UTF-8 text file: {0}', 'UTF-8 글 파일이 아니다: {0}'],
  ['The files add up to more than {0}MB.', '파일을 합쳐 {0}MB를 넘는다.'],
  [
    'File type not allowed: {0}. Only json, js, png, jpg, webp and glb are accepted.',
    '받지 않는 파일이다: {0}. json, js, png, jpg, webp, glb만 된다.',
  ],
  ['{0} has unknown fields: {1}', '{0}에 모르는 칸이 있다: {1}'],
  ['Check {0*} in {1}.', '{1}의 {0}을 확인한다.'],
  // workflow.ts
  ['Node ids overlap', '노드 id가 겹친다'],
  ['Edge connects a missing node: {0}', '없는 노드를 잇는 선: {0}'],
]
