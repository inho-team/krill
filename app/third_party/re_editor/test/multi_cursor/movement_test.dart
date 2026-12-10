import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'support.dart';

void main() {
  test('move_right_each_caret', () {
    final c = mc('a|bc\nd¦ef');
    c.moveCursor(AxisDirection.right);
    expect(marked(c), 'ab|c\nde¦f');
  });

  test('move_down_each_caret_clamps', () {
    final c = mc('abc|\nx¦\nyy');
    c.moveCursor(AxisDirection.down);
    expect(marked(c), 'abc\nx|\ny¦y');
  });

  test('extend_word_forward_each', () {
    final c = mc('|ab cd\n¦ef gh');
    // The upstream rightward shortcut uses the Backward method.
    c.extendSelectionToWordBoundaryBackward();
    expect(marked(c), '«ab» cd\n⟪ef⟫ gh');
  });

  test('line_start_merges_carets_on_same_line', () {
    final c = mc('a|b¦c');
    c.moveCursorToLineStart();
    expect(marked(c), '¦abc');
  });

  test('page_down_collapses_to_primary_first', () {
    final c = mc('a¦\nb|\nc');
    c.moveCursorToPageDown();
    expect(marked(c), 'a\nb¦\nc');
  });

  test('movement_adds_no_undo_node', () {
    final c = mc('a|b\nc¦d');
    var notifications = 0;
    c.addListener(() => notifications++);
    c.moveCursor(AxisDirection.left);
    expect(notifications, 1);
    expect(c.canUndo, isFalse);
    expect(c.lastEditBatch, isNull);
  });
}
