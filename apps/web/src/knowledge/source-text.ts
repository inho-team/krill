// The calculation lives in protocol so phones can share it. This only adds the short names used on the web.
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
