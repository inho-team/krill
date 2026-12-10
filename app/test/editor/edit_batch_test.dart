import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/edit_batch.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:re_editor/re_editor.dart';

void main() {
  test('changes_from_batch_keep_order_and_utf16', () {
    const edits = [CodeTextEdit(3, 2, 3, 2, '한'), CodeTextEdit(0, 0, 1, 0, '')];
    final changes = changesFromBatch(CodeEditBatch(edits));
    expect(changes[0].range!.start.toJson(), {'line': 3, 'character': 2});
    expect(changes[0].text, '한');
    expect(changes[1].range!.end.toJson(), {'line': 1, 'character': 0});
    expect(editsFromChanges(changes), edits);
  });

  test('full_replace_change_gives_empty_edits', () {
    expect(editsFromChanges([const Change(text: 'all')]), isEmpty);
  });
}
