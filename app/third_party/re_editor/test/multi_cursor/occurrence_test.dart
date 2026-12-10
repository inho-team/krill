import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:flutter_test/flutter_test.dart';

import 'support.dart';

void main() {
  test('cmd_d_on_caret_selects_word', () {
    final c = mc('foo b¦ar foo');
    expect(c.addNextOccurrence(), isTrue);
    expect(marked(c), 'foo ⟪bar⟫ foo');
  });

  test('cmd_d_adds_next_and_wraps', () {
    final c = mc('ab x ⟪ab⟫ ab');
    expect(c.addNextOccurrence(), isTrue);
    expect(marked(c), 'ab x «ab» ⟪ab⟫');
    expect(c.addNextOccurrence(), isTrue);
    expect(marked(c), '⟪ab⟫ x «ab» «ab»');
    expect(c.addNextOccurrence(), isFalse);
  });

  test('cmd_d_touching_matches_stay_separate', () {
    final c = mc('⟪aa⟫aa');
    expect(c.addNextOccurrence(), isTrue);
    expect(marked(c), '«aa»⟪aa⟫');
  });

  test('cmd_d_case_sensitive', () {
    final c = mc('⟪Ab⟫ ab Ab');
    expect(c.addNextOccurrence(), isTrue);
    expect(marked(c), '«Ab» ab ⟪Ab⟫');
  });

  test('cmd_d_multiline_text', () {
    final c = mc('⟪a\nb⟫\na\nb');
    expect(c.addNextOccurrence(), isTrue);
    expect(marked(c), '«a\nb»\n⟪a\nb⟫');
  });

  test('cmd_d_expands_a_fold_containing_the_match', () {
    final c = mc('⟪foo⟫\nheader\nfoo\nother\nbar');
    c.collapseChunk(3, 5);
    c.collapseChunk(1, 3);
    c.selection = sel(0, 0, 0, 3);
    expect(c.addNextOccurrence(), isTrue);
    expect(marked(c), '«foo»\nheader\n⟪foo⟫\nother\nbar');
    expect(c.codeLines[c.displayLineOf(3)].chunkParent, isTrue);
  });

  test('select_all_occurrences_keeps_primary_place', () {
    final c = mc('ab ab ⟪ab⟫ ab');
    expect(c.selectAllOccurrences(), 4);
    expect(c.selections.primaryIndex, 2);
  });

  test('select_all_avoids_matches_overlapping_the_primary', () {
    final c = mc('a⟪aa⟫aa');
    expect(c.selectAllOccurrences(), 2);
    expect(marked(c), 'a⟪aa⟫«aa»');
  });

  testWidgets('shortcuts_cmd_d_cmd_shift_l_esc', (t) async {
    final c = mc('¦x y x x');
    await pumpEditor(t, c);
    await sendChord(t, [LogicalKeyboardKey.metaLeft], LogicalKeyboardKey.keyD);
    expect(c.selectedText, 'x');
    await sendChord(t, [
      LogicalKeyboardKey.metaLeft,
      LogicalKeyboardKey.shiftLeft,
    ], LogicalKeyboardKey.keyL);
    expect(c.selections.items, hasLength(3));
    await t.sendKeyEvent(LogicalKeyboardKey.escape);
    expect(marked(c), '⟪x⟫ y x x');
  }, variant: macOS);

  testWidgets('cmd_d_does_not_delete_line_and_cmd_shift_k_deletes_all_blocks', (
    t,
  ) async {
    final c = mc('¦x\ny\nx\nz');
    await pumpEditor(t, c);
    await sendChord(t, [LogicalKeyboardKey.metaLeft], LogicalKeyboardKey.keyD);
    expect(c.text, 'x\ny\nx\nz');
    c.setSelections([caret(0, 0), caret(2, 0)], primaryIndex: 1);
    await sendChord(t, [
      LogicalKeyboardKey.metaLeft,
      LogicalKeyboardKey.shiftLeft,
    ], LogicalKeyboardKey.keyK);
    expect(c.text, 'y\nz');
    c.undo();
    expect(marked(c), '|x\ny\n¦x\nz');
      await t.pump(const Duration(milliseconds: 100));
  }, variant: macOS);
}
