import { workflowTemplate, type Member, type Workflow, type WorkflowNode } from '@pitter/protocol'
import type { Lang } from '../i18n/index.js'

type Kind = 'review' | 'release' | 'blank' | 'routine'
type Copy = { name: string; steps: Record<string, [string, string]> }

function korean(kind: Kind, people: Member[]): Copy {
  const name = (i: number) => people[i]?.name ?? '담당자'
  switch (kind) {
    case 'blank':
      return { name: '새 워크플로우', steps: { n1: ['직접 실행', '직접 실행합니다.'] } }
    case 'review':
      return {
        name: '티켓 검토',
        steps: {
          n1: ['티켓 상태 변경', '진행 중으로 이동할 때'],
          n2: ['담당자에게 맡기기', '티켓 작업 진행'],
          n3: ['리뷰 요청', name(0) + '에게 전달'],
          n4: ['검토로 이동', '티켓 상태를 검토로 변경'],
        },
      }
    case 'release':
      return {
        name: '릴리스 진행',
        steps: {
          n1: ['티켓 상태 변경', 'release 태그가 있는 티켓이 진행 중으로 이동할 때'],
          n2: [name(0) + '에게 맡기기', '릴리스 노트 초안 작성'],
          n3: ['병렬 실행', '두 작업이 모두 끝나면 합류'],
          n4: [name(1) + '에게 맡기기', '빌드 및 Windows ZIP 파일 만들기'],
          n5: [name(2) + '에게 맡기기', '품질 점검표에 따라 직접 확인'],
          n6: ['사람 확인', '릴리스 승인 필요'],
          n7: ['PR과 태그 만들기', 'chore/release → main'],
          n8: ['폰 알림', '릴리스 요약 전송'],
        },
      }
    case 'routine':
      return {
        name: '개인 업무 절차',
        steps: {
          a1: ['티켓 배정', name(0) + '에게 배정될 때'],
          a2: ['관련 자료 수집', '위키, 관련 PR, 이전 릴리스'],
          a3: ['계획 작성', '티켓에 할 일 목록 남기기'],
          a4: ['작업 진행', '격리 환경에서 편집 및 명령 실행'],
          a5: ['자체 점검', '빌드 및 린트 검사'],
          a7: ['리뷰 요청', (people[1]?.name ?? '팀장') + '에게 전달'],
          a8: ['티켓 완료', '티켓 상태를 완료로 변경'],
          a9: ['결과 보고', '폰으로 요약 전송'],
        },
      }
  }
}

// 기존 서버에는 템플릿 원본 여부가 없다. 기본 단계의 ID, 종류와 원문이 맞는 필드만 번역한다.
export function displayWorkflow(lang: Lang, wf: Workflow, members: Member[]): Workflow {
  if (lang !== 'ko' || wf.process) return wf
  const byId = (id: string) => wf.nodes.find((n) => n.id === id)
  const kind: Kind =
    wf.scope === 'member'
      ? 'routine'
      : byId('n1')?.kind === 'trigger.manual'
        ? 'blank'
        : byId('n3')?.kind === 'flow.parallel'
          ? 'release'
          : 'review'
  const ids = kind === 'routine' ? ['a2', 'a7'] : kind === 'release' ? ['n2', 'n4', 'n5'] : ['n3']
  const people = ids.flatMap((id) => members.filter((m) => m.id === byId(id)?.config.who))
  const original = workflowTemplate(wf.scope, kind, people)
  if (!original.nodes.every((n) => byId(n.id)?.kind === n.kind)) return wf
  const copy = korean(kind, people)
  return {
    ...wf,
    name: wf.name === original.name ? copy.name : wf.name,
    nodes: wf.nodes.map((n) => {
      const base = original.nodes.find((x) => x.id === n.id)
      const labels = copy.steps[n.id]
      if (!base || !labels) return n
      return { ...n, title: n.title === base.title ? labels[0] : n.title, sub: n.sub === base.sub ? labels[1] : n.sub }
    }),
  }
}

// 화면에서 바꾸지 않은 필드는 원래 언어로 저장한다.
export function originalLabels(raw: Workflow, shown: Workflow, draft: { name: string; nodes: WorkflowNode[] }) {
  return {
    name: draft.name === shown.name ? raw.name : draft.name,
    nodes: draft.nodes.map((n) => {
      const before = shown.nodes.find((x) => x.id === n.id)
      const source = raw.nodes.find((x) => x.id === n.id)
      if (!before || !source) return n
      return {
        ...n,
        title: n.title === before.title ? source.title : n.title,
        sub: n.sub === before.sub ? source.sub : n.sub,
      }
    }),
  }
}
