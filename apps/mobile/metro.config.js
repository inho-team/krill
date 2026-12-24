const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const protocol = path.resolve(__dirname, '../../packages/protocol/src') + path.sep

// packages/protocol은 Node 방식으로 './agent.js'라고 적지만 실제 파일은 agent.ts다. Metro는 이 바꿔 읽기를 하지 않는다.
config.resolver.resolveRequest = (context, name, platform) => {
  const local = context.originModulePath.startsWith(protocol) && name.startsWith('.') && name.endsWith('.js')
  return context.resolveRequest(context, local ? name.slice(0, -3) : name, platform)
}

module.exports = config
