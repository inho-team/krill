// 브라우저에서 도는 채팅 그림 틀. orca(MIT) 고정 커밋 클론에서 가져온다. NOTICE.md 참고.
// scripts/bundle.mjs가 out/visual-frame.mjs로 묶는다. node: 모듈과 외부 패키지를 끌어오면 묶기가 실패한다.
export {
  buildNativeChatVisualDocument,
  nativeChatVisualThemeMessage,
  newNativeChatVisualChannel,
  readNativeChatVisualFrameMessage,
} from '../../../docs/references/orca/src/shared/native-chat/visuals/native-chat-visual-shell'
export { createNativeChatVisualHeightGovernor } from '../../../docs/references/orca/src/shared/native-chat/visuals/native-chat-visual-height-governor'
