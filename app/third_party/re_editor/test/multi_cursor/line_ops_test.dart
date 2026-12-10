import 'package:flutter_test/flutter_test.dart';
import 'package:re_editor/re_editor.dart';

import 'support.dart';

void main() {
  test('newline_keeps_indent_at_each_caret', () {
    final c = mc('  a|b\n  c¦d');
    c.applyNewLine();
    expect(marked(c), '  a\n  |b\n  c\n  ¦d');
  });

  test('newline_inside_closure_at_each_caret', () {
    final c = mc('f(|)\ng(¦)');
    c.applyNewLine();
    expect(marked(c), 'f(\n  |\n)\ng(\n  ¦\n)');
  });

  test('tab_inserts_to_next_stop_per_caret', () {
    final c = mc('a|\nabc¦');
    c.applyIndent();
    expect(marked(c), 'a |\nabc ¦');
  });

  test('indent_two_carets_on_same_line_once', () {
    final c = mc('«ab\nc»d\ne|f¦g');
    c.applyIndent();
    expect(c.text, '  ab\n  cd\n  efg');
    expect(c.selections.items, hasLength(3));
  });

  test('outdent_removes_up_to_one_unit', () {
    final c = mc('   «a»\n ¦b');
    c.applyOutdent();
    expect(marked(c), ' «a»\n¦b');
  });

  test('comment_toggle_per_block', () {
    final c = mc('a|\nb\n// c¦');
    final formatter = DefaultCodeCommentFormatter(singleLinePrefix: '//');
    c.toggleComment(formatter, true);
    expect(marked(c), '// a|\nb\nc¦');
    expect(c.lastEditBatch!.edits, hasLength(2));
  });

  test('move_lines_down_moves_blocks_and_selections', () {
    final c = mc('a|\nb\nc¦\nd');
    c.moveSelectionLinesDown();
    expect(marked(c), 'b\na|\nd\nc¦');
  });

  test('move_lines_up_noop_when_block_at_top', () {
    final c = mc('a|\nb\nc¦');
    c.moveSelectionLinesUp();
    expect(marked(c), 'a|\nb\nc¦');
    expect(c.canUndo, isFalse);
  });

  test('duplicate_lines_moves_carets_to_copy', () {
    final c = mc('a|\nx\nb¦');
    c.duplicateSelectionLines();
    expect(marked(c), 'a\na|\nx\nb\nb¦');
  });

  test('duplicate_lines_up_keeps_carets_on_upper_block', () {
    final c = mc('a|\nx\nb¦');
    c.duplicateSelectionLines(down: false);
    expect(marked(c), 'a|\na\nx\nb¦\nb');
  });

  test('delete_lines_union_of_blocks', () {
    final c = mc('|a\nb\n¦c\nd');
    c.deleteSelectionLines();
    expect(marked(c), '|b\n¦d');
  });

  test('delete_lines_keeps_column_and_ignores_trailing_line_boundary', () {
    final c = mc('abc|\na\nbc\n⟪de\n⟫f');
    c.deleteSelectionLines();
    expect(marked(c), 'a|\nbc\n¦f');
  });

  test('line_edge_deletions_apply_at_each_caret', () {
    final forward = mc('a|bc\nd¦ef');
    forward.deleteLineForward();
    expect(marked(forward), 'a|\nd¦');
    final backward = mc('a|bc\nd¦ef');
    backward.deleteLineBackward();
    expect(marked(backward), '|bc\n¦ef');
  });

  test('line_ops_one_undo_node_each', () {
    const source = '  a|\nb\n  c¦\nd';
    final operations = <void Function(CodeLineEditingController)>[
      (c) => c.applyNewLine(),
      (c) => c.applyIndent(),
      (c) => c.applyOutdent(),
      (c) => c.moveSelectionLinesDown(),
      (c) => c.duplicateSelectionLines(),
      (c) => c.deleteSelectionLines(),
      (c) => c.toggleComment(
        DefaultCodeCommentFormatter(singleLinePrefix: '//'),
        true,
      ),
    ];
    for (final operation in operations) {
      final c = mc(source);
      final original = c.text;
      operation(c);
      expect(applySequential(original, c.lastEditBatch!.edits), c.text);
      final edited = c.text;
      c.undo();
      expect(marked(c), source);
      expect(applySequential(edited, c.lastEditBatch!.edits), original);
      expect(c.canUndo, isFalse);
    }
  });
}
