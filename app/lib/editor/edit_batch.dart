import 'package:re_editor/re_editor.dart';

import 'protocol.dart';

List<Change> changesFromBatch(CodeEditBatch batch) => [
  for (final edit in batch.edits)
    Change(
      range: DocRange(
        Pos(edit.startLine, edit.startCharacter),
        Pos(edit.endLine, edit.endCharacter),
      ),
      text: edit.text,
    ),
];

List<CodeTextEdit> editsFromChanges(List<Change> changes) {
  if (changes.any((change) => change.range == null)) return const [];
  return [
    for (final change in changes)
      CodeTextEdit(
        change.range!.start.line,
        change.range!.start.character,
        change.range!.end.line,
        change.range!.end.character,
        change.text,
      ),
  ];
}
