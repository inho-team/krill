import 'package:flutter_test/flutter_test.dart';
import 'package:re_editor/re_editor.dart';

void main() {
  test('p9_tab_indent', () {
    final controller = CodeLineEditingController.fromText(
      'a',
      const CodeLineOptions(useTabs: true),
    );
    controller.applyIndent();
    expect(controller.text, '\ta');
    controller.applyOutdent();
    expect(controller.text, 'a');
  });

  test('p10_single_insert_batch_uses_utf16', () {
    final controller = CodeLineEditingController.fromText('ab\n😀cd');
    controller.selection = const CodeLineSelection.collapsed(
      index: 1,
      offset: 2,
    );
    controller.replaceSelection('X');
    expect(controller.lastEditBatch?.edits, [
      const CodeTextEdit(1, 2, 1, 2, 'X'),
    ]);
    expect(controller.text, 'ab\n😀Xcd');
    controller.undo();
    expect(controller.lastEditBatch?.edits, [
      const CodeTextEdit(1, 2, 1, 3, ''),
    ]);
  });

  test('p10_local_edits_are_one_undo_step', () {
    final controller = CodeLineEditingController.fromText('abc def');
    const edits = [
      CodeTextEdit(0, 4, 0, 7, 'y'),
      CodeTextEdit(0, 0, 0, 3, 'x'),
    ];
    controller.applyLocalEdits(edits, caretAfter: (line: 0, character: 1));
    expect(controller.text, 'x y');
    expect(controller.lastEditBatch?.edits, edits);
    expect(controller.selection.extentOffset, 1);
    controller.undo();
    expect(controller.text, 'abc def');
  });

  test('p10_external_edits_not_undoable', () {
    final controller = CodeLineEditingController.fromText('ab');
    controller.applyExternalEdits([const CodeTextEdit(0, 1, 0, 1, 'X')]);
    expect(controller.lastEditBatch, isNull);
    expect(controller.selection.extentOffset, 2);
    controller.undo();
    expect(controller.text, 'aXb');
  });

  test('p10_doc_display_line_roundtrip_and_fold_only_is_null', () {
    final controller = CodeLineEditingController.fromText(
      '0\n1\n2\n3\n4\n5\n6',
    );
    controller.collapseChunk(2, 6);
    expect(controller.lastEditBatch, isNull);
    expect(controller.docLineOf(2), 2);
    expect(controller.docLineOf(3), 6);
    expect(controller.displayLineOf(4), 2);
    controller.selection = const CodeLineSelection.collapsed(
      index: 3,
      offset: 1,
    );
    controller.replaceSelection('X');
    expect(controller.lastEditBatch?.edits.single.startLine, 6);
    controller.applyLocalEdits([const CodeTextEdit(3, 0, 3, 1, 'Y')]);
    expect(controller.displayLineOf(4), 4);
    expect(controller.text.split('\n')[3], 'Y');
  });

  test('p11_duplicate_lines_selects_copy', () {
    final controller = CodeLineEditingController.fromText('a\nb\nc');
    controller.selection = const CodeLineSelection(
      baseIndex: 0,
      baseOffset: 0,
      extentIndex: 1,
      extentOffset: 1,
    );
    controller.duplicateSelectionLines();
    expect(controller.text, 'a\nb\na\nb\nc');
    expect(controller.selection.baseIndex, 2);
    expect(controller.lastEditBatch?.edits, hasLength(1));
    controller.duplicateSelectionLines(down: false);
    expect(controller.text, 'a\nb\na\nb\na\nb\nc');
    expect(controller.selection.baseIndex, 2);
  });
}
