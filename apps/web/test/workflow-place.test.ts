import type { WorkflowNode } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { newNode } from '../src/workflow/kinds.js'

test('새 단계는 이미 있는 단계와 겹치지 않는 자리에 놓인다', () => {
  // 셋째 자리(604, 60)가 이미 찼는데 단계는 둘뿐이다.
  const at = (id: string, x: number, y: number) => ({ ...newNode('flow.wait', id, []), id, x, y }) as WorkflowNode
  const nodes = [at('s1', 24, 60), at('s2', 604, 60)]
  for (let i = 0; i < 6; i++) nodes.push(newNode('flow.wait', 'w', nodes))
  for (const a of nodes)
    for (const b of nodes) if (a !== b) expect(Math.abs(a.x - b.x) >= 260 || Math.abs(a.y - b.y) >= 120).toBe(true)
})
