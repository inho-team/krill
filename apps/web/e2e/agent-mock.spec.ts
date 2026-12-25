import { registerMarkdownKeys } from './markdown-key-cases.js'
import { registerChatShortcuts } from './chat-shortcut-cases.js'
import { registerAgentLayoutTests } from './agent-layout-cases.js'
import { registerAgentComposerTests } from './agent-composer-cases.js'
import { registerAgentInteractionsTests } from './agent-interactions-cases.js'

registerAgentLayoutTests()
registerAgentComposerTests()
registerAgentInteractionsTests()
registerChatShortcuts()
registerMarkdownKeys()
