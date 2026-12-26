import { newNode, type WorkflowNode } from '@pitter/protocol'
import { expect, test } from 'vitest'

test('a new step goes where it does not overlap existing steps', () => {
  // The third place (604, 60) is taken although there are only two steps.
  const at = (id: string, x: number, y: number) => ({ ...newNode('flow.wait', id, []), id, x, y }) as WorkflowNode
  const nodes = [at('s1', 24, 60), at('s2', 604, 60)]
  for (let i = 0; i < 6; i++) nodes.push(newNode('flow.wait', 'w', nodes))
  for (const a of nodes)
    for (const b of nodes) if (a !== b) expect(Math.abs(a.x - b.x) >= 260 || Math.abs(a.y - b.y) >= 120).toBe(true)
})
