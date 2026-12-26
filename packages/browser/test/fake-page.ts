import type { Cdp } from '../src/index.js'

export type Sent = { method: string; params: Record<string, unknown> }
/** Imitates a page with one element (a button). answer replaces the reply to specific commands. */
export function page(answer: Record<string, (p: never) => unknown> = {}) {
  const sent: Sent[] = []
  let listener: Parameters<Cdp['on']>[0] = () => {}
  const replies: Record<string, (p: never) => unknown> = {
    'Page.getFrameTree': () => ({ frameTree: { frame: { id: 'f', loaderId: 'l', url: 'https://a.example/' } } }),
    'Page.createIsolatedWorld': () => ({ executionContextId: 7 }),
    'Page.addScriptToEvaluateOnNewDocument': () => ({ identifier: `s${sent.length}` }),
    'Page.getLayoutMetrics': () => ({
      cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 800, clientHeight: 600 },
      visualViewport: { clientWidth: 800 },
      cssVisualViewport: { clientWidth: 800 },
    }),
    'Accessibility.getFullAXTree': () => ({
      nodes: [
        { nodeId: '1', ignored: false, role: { value: 'RootWebArea' }, name: { value: 'a' }, childIds: ['2'] },
        {
          nodeId: '2',
          parentId: '1',
          ignored: false,
          role: { value: 'button' },
          name: { value: 'Save' },
          backendDOMNodeId: 5,
          childIds: [],
        },
      ],
    }),
    'DOMSnapshot.captureSnapshot': () => ({
      strings: ['f', 'BUTTON'],
      documents: [
        {
          frameId: 0,
          nodes: { nodeName: [1], backendNodeId: [5], attributes: [[]] },
          layout: { nodeIndex: [0], bounds: [[10, 10, 50, 20]] },
        },
      ],
    }),
    'DOM.resolveNode': () => ({ object: { objectId: 'o' } }),
    'DOM.getBoxModel': () => ({ model: { border: [10, 10, 60, 10, 60, 30, 10, 30] } }),
    'Runtime.callFunctionOn': () => ({ result: { objectId: 'o', value: { x: 5, y: 5 } } }),
    'Runtime.evaluate': () => ({ result: { value: 1 } }),
    ...answer,
  }
  const cdp: Cdp = {
    send: async (method, params = {}) => {
      sent.push({ method, params: params as Record<string, unknown> })
      return (await replies[method]?.(params as never)) ?? {}
    },
    on: (l) => {
      listener = l
      return () => {}
    },
  }
  return { cdp, sent, emit: (method: string, p: object, sessionId?: string) => listener(method, p, sessionId) }
}
