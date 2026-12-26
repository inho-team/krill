// Frame for chat visuals that runs in the browser. Taken from the pinned orca (MIT) clone. See NOTICE.md.
// scripts/bundle.mjs bundles it into out/visual-frame.mjs. Bundling fails if it pulls in node: modules or external packages.
export {
  buildNativeChatVisualDocument,
  nativeChatVisualThemeMessage,
  newNativeChatVisualChannel,
  readNativeChatVisualFrameMessage,
} from '../../../docs/references/orca/src/shared/native-chat/visuals/native-chat-visual-shell'
export { createNativeChatVisualHeightGovernor } from '../../../docs/references/orca/src/shared/native-chat/visuals/native-chat-visual-height-governor'
