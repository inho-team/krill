// 계산은 폰과 함께 쓰도록 protocol에 있다. 웹 화면에서 쓰는 짧은 이름만 붙인다.
export {
  KNOWLEDGE_WINDOW as WINDOW,
  KNOWLEDGE_BEFORE as BEFORE,
  knowledgeMarkedBy as markedBy,
  knowledgeFirstWindow as firstWindow,
  trimKnowledgePiece as trimPiece,
  knowledgeSections as sectionsOf,
  knowledgeWordIn as wordIn,
  knowledgeSnippet as snippet,
  type KnowledgeRange as Range,
  type KnowledgePiece as Piece,
  type KnowledgeSection as Section,
} from '@pitter/protocol'
